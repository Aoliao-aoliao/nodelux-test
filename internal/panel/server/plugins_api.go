package server

// 第三方插件的后台接口（插件页面 /admin/plugins 用的那一组）、插件页面与页面 SDK、插件后台接口转发 /api/plugins/<id>/…、
// 开发者模式（开发包安装、data/dev-plugins 自动发现与热更新）、通知与 AI / MCP 工具接入。

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// ---------- 安装 / 卸载 ----------

const settingPluginDataVer = "plugins.dataVersions" // 只卸载、留着数据的插件：数据是第几版格式

const plugFilesLeft = "PLUGIN_FILES_LEFT"

type installOpts struct {
	source, from, devDir string
	topDir               string
	acceptPerms          bool
}

var errPlugRead = &pmError{Code: "DB_READ_FAILED", Message: dbDownText, Status: 503}

// notSaved 没存进数据库。msg 要写清楚现在是什么样：还是原来的版本、插件还在
func (p *plugMgr) notSaved(id, msg string, err error) error {
	p.s.log.Error("插件的改动没有存进数据库", "source", "plugin:"+id, "err", err)
	text := saveText(msg, err)
	if text == msg {
		text += "，请稍后再试"
	}
	return &pmError{Code: "SAVE_FAILED", Message: text, Status: 500}
}

// install 装新包或升级；升级时新版启动失败自动退回旧版
func (p *plugMgr) install(files pkgFS, o installOpts) (*plugRec, string, error) {
	p.pkgMu.Lock() // 同一时间只装 / 卸一个，免得互相覆盖目录
	defer p.pkgMu.Unlock()
	m, err := parseManifest(files, o.topDir, o.source != "dev")
	if err != nil {
		return nil, "", err
	}
	if p.unread.Load() { // 装过没有、批准过哪些权限都还不知道
		return nil, "", errPlugRead
	}
	old := p.get(m.ID)
	if old == nil && len(p.list()) >= pluginMaxInst {
		return nil, "", perr("PLUGIN_LIMIT", fmt.Sprintf("最多安装 %d 个插件", pluginMaxInst))
	}
	if old != nil {
		if o.source == "dev" && !old.dev() {
			return nil, "", perr("PLUGIN_OFFICIAL_INSTALLED", "同一个 id 已经装了正式版本，先卸载再装开发包")
		}
		if o.source != "dev" && old.dev() {
			return nil, "", perr("PLUGIN_DEV_INSTALLED", "同一个 id 装的是开发包，先卸载再装正式版本")
		}
		if cmpSemver(m.Version, old.Version) < 0 {
			return nil, "", perr("PLUGIN_DOWNGRADE", fmt.Sprintf("只接受更高版本：已装 v%s，这个包是 v%s", old.Version, m.Version))
		}
	}
	if o.source == "dev" {
		if err := p.needDevMode("开发者模式关着：先在插件页打开开发者模式"); err != nil {
			return nil, "", err
		}
	}
	now := time.Now().UnixMilli()
	rec := &plugRec{ID: m.ID, Version: m.Version, Source: o.source, From: o.from, DevDir: o.devDir, Digest: files.digest(), m: m,
		InstalledAt: now, UpdatedAt: now, DataVer: m.dataVersion(), State: "disabled"}
	action := "installed"
	if old != nil {
		action = "upgraded"
		if old.Version == m.Version {
			action = "reinstalled"
		}
		rec.InstalledAt = old.InstalledAt
		rec.DataVer = old.DataVer
		rec.Approved = old.Approved
		rec.Enabled = old.Enabled
		// 权限变了：新增的高风险权限要重新批准
		if old.approved() {
			oldSet := map[string]bool{}
			for _, g := range old.Approved {
				oldSet[g] = true
			}
			var added []string
			for _, g := range m.grants() {
				if isHighGrant(g) && !oldSet[g] && old.m.approvalRequired() {
					added = append(added, g)
				} else if isHighGrant(g) && !old.m.approvalRequired() && !oldSet[g] {
					added = append(added, g)
				}
			}
			if len(added) > 0 && o.source == "dev" && !o.acceptPerms {
				return nil, "", &pmError{Code: "PLUGIN_PERMISSIONS_CHANGED", Message: "新版本新增了权限，要确认后才能装", Status: 409,
					Details: map[string]any{"added": added, "addedTitles": grantTitles(m, added)}}
			}
			if len(added) > 0 && o.acceptPerms {
				rec.Approved = m.grants()
			}
		}
	} else {
		rec.Enabled = *m.Defaults.Fresh
		has, err := p.hasData(m.ID)
		if has {
			rec.DataVer = p.keptDataVer(m.ID)
		}
		if err != nil || rec.DataVer == 0 { // 不知道留着的数据是第几版，装上会跳过迁移
			return nil, "", errPlugRead
		}
	}
	p.mu.Lock()
	pre := p.preApproved[m.ID]
	p.mu.Unlock()
	if pre != nil && coversHigh(pre, m.grants()) {
		rec.Approved = m.grants()
	}
	if old != nil && o.source != "dev" && action == "upgraded" && !old.userSet() {
		rec.Enabled = *m.Defaults.Upgrade
	}
	// 写进暂存目录，再换上
	stage := filepath.Join(p.dataDir(), ".staging-"+m.ID+"-"+randHex(4))
	if err := writePkg(stage, files); err != nil {
		_ = os.RemoveAll(stage)
		return nil, "", fmt.Errorf("写入插件目录失败：%w", err)
	}
	dst, prev := p.pkgDir(m.ID), p.prevDir(m.ID)
	// good：上一次升级的新版一次都没启动成功过，更早那个跑得好好的版本还留着等着退回去，这时又传了一个包。
	// 这一个再起不来，该退回的还是那个跑得好好的版本，不是没启动成功过的这一版：留着的那版不动，只把没成功的这版换掉。
	var good *plugRec
	if old != nil {
		p.stop(m.ID, "upgrade")
		p.mu.Lock()
		rec.flags, rec.DataVer = old.flags, old.DataVer // 停下来以后再抄：旧版可能刚好在这时候启动完
		ran := old.ran
		p.mu.Unlock()
		if !ran {
			good = p.pendingOld(old)
		}
	}
	side := prev // 现在装着的这一版先挪到哪：平时就是「留着的旧版」的位置
	if good != nil {
		side = stage + ".old" // 也是 . 开头的：面板中途重启的话，启动时会当成临时目录清掉
	} else {
		_ = os.RemoveAll(prev)
	}
	undo := func() { // 没装成：挪开的那一版换回来，原来在跑的接着跑
		_ = os.RemoveAll(stage)
		if _, err := os.Stat(side); err == nil {
			_ = os.RemoveAll(dst)
			_ = os.Rename(side, dst)
		}
		p.apply(m.ID)
	}
	err = os.Rename(dst, side) // 旧版，或者损坏的插件留下的目录
	if err == nil || os.IsNotExist(err) {
		err = os.Rename(stage, dst)
	}
	if err != nil {
		undo()
		return nil, "", fmt.Errorf("替换插件目录失败：%w", err)
	}
	if err := p.save(rec); err != nil {
		_ = os.RemoveAll(dst)
		undo()
		if old == nil {
			return nil, "", p.notSaved(m.ID, "插件没有装上", err)
		}
		return nil, "", p.notSaved(m.ID, "没有更新成功，还是原来的 v"+old.Version, err)
	}
	if good != nil {
		_ = os.RemoveAll(side) // 没启动成功过的那一版不用留
	}
	p.mu.Lock()
	p.recs[m.ID] = rec
	delete(p.broken, m.ID)
	delete(p.preApproved, m.ID)
	p.mu.Unlock()
	p.s.ensurePluginRule(rec)
	p.apply(m.ID)
	p.waitSettled(m.ID)
	p.s.rulesChanged()
	back := old // 新版起不来时退回去的那一版
	if good != nil {
		back = good
	} else if old == nil || action == "reinstalled" || !old.Enabled { // 没有能退回去的旧版
		_ = os.RemoveAll(prev)
		return p.get(m.ID), action, nil
	}
	done, err := p.finishUpgrade(rec, back)
	if err != nil {
		return nil, "", err
	}
	if !done { // 迁移数据可能要几分钟，不让页面一直等
		go p.watchUpgrade(rec, back)
	}
	return p.get(m.ID), action, nil
}

// finishUpgrade 看新版起来了没有：启动成功了才删掉旧版；起不来就退回旧版，返回原因。
// 还没启动成功过的（在迁移数据、中途被停用、等批准权限、运行环境还在下载、数据库连不上）返回 false，旧版先留着：这时候删了，之后起不来就退不回去了。
// 调用时已持有 pkgMu。
func (p *plugMgr) finishUpgrade(rec, old *plugRec) (done bool, _ error) {
	id := rec.ID
	p.mu.Lock()
	cur, st, why, ran, dbWait, dataVer := p.recs[id], rec.State, rec.Err, rec.ran, rec.dbWait, rec.DataVer
	p.mu.Unlock()
	switch {
	case cur != rec: // 等的时候又装了一次，或者卸载了，那边会收拾
		return true, nil
	case ran || dataVer == rec.m.dataVersion() && dataVer != old.m.dataVersion():
		// 启动成功过的不退：数据已经是新版的格式，旧版读不了。
		// 后一种是数据版本其实存上了、当时却没读到（见 commitData），重新启动时才从数据库里读出来（见 boot）：这以后新版就算起不来也不能退
		_ = os.RemoveAll(p.prevDir(id))
		return true, nil
	case st != "failed" || why == nodeWaitMsg:
		return false, nil
	case dbWait:
		// 数据库连不上才没启动成，说明不了这一版能不能用，不退。这时候退回去还可能弄坏数据：数据版本说不定已经存上了
		// （提交那一刻断开，回头再看也没读到，见 commitData），把旧版的记录写回去，转好的数据就会被当成旧格式再用。
		// 新旧两版的文件都不动，等自动重启（见 retryLater）或者站长再开一次：那时候新版真的起不来再退
		return false, nil
	}
	if _, err := os.Stat(p.prevDir(id)); err != nil { // 等的时候又传过一次包，更早的旧版已经删了：没有能退回去的，留着现在的文件
		return true, nil
	}
	why = plugRetryNote.ReplaceAllString(why, "") // 马上就退回去，不会再重启它了
	p.stop(id, "retry")                           // 等新版的进程退干净，它迁移过的数据在那时还原
	dst := p.pkgDir(id)
	err := os.RemoveAll(dst)
	if err == nil {
		err = os.Rename(p.prevDir(id), dst)
	}
	if err != nil {
		p.setState(id, "failed", "start", why)
		return true, &pmError{Code: "PLUGIN_UPGRADE_FAILED", Status: 500,
			Message: fmt.Sprintf("v%s 启动失败：%s。旧版 v%s 也没能换回来（%s），请重新上传插件包", rec.Version, why, old.Version, whyText(err))}
	}
	p.mu.Lock()
	old.State, old.Failure, old.Err, old.dbWait = "disabled", "", "", false
	p.recs[id] = old
	p.mu.Unlock()
	if err := p.save(old); err != nil { // 不耽误旧版接着跑；重启后以文件里的版本为准，见 load
		p.s.log.Warn("退回旧版时，插件的安装信息没有存进数据库", "source", "plugin:"+id, "err", err)
	}
	p.apply(id)
	p.waitSettled(id)
	msg := fmt.Sprintf("v%s 启动失败，已退回 v%s：%s", rec.Version, old.Version, why)
	p.mu.Lock()
	oldSt, oldErr := old.State, old.Err
	p.mu.Unlock()
	switch oldSt { // 退回去了却没在跑的要说出来：只说「已退回」，站长会以为旧版好好地跑着
	case "enabled":
	case "failed":
		msg += "。旧版也没有启动成功：" + oldErr
	case "pending-approval": // 记录是照没启动成功的那一版拼的话（见 pendingOld），批准过的权限不一定够旧版用：不替站长补批准，只说清楚
		msg += "。旧版待批准权限，还没有运行，请到后台「插件」批准"
	case "starting":
		msg += "。旧版还在启动"
	default:
		msg += "。旧版现在没有运行"
		if oldErr != "" {
			msg += "：" + oldErr
		}
	}
	return true, &pmError{Code: "PLUGIN_UPGRADE_FAILED", Message: msg, Status: 409}
}

// watchUpgrade 在后台等新版有结果。页面早就回过了，退回旧版的话要另外说一声。
// 插件一直停用着的话会等很久，过了头一分钟就看得稀一些。
func (p *plugMgr) watchUpgrade(rec, old *plugRec) {
	defer guard(p.s.log, "插件升级收尾")
	for n := 0; !p.stopAll.Load(); n++ {
		wait := time.Second
		if n > 60 {
			wait = 5 * time.Second
		}
		time.Sleep(wait)
		p.pkgMu.Lock()
		done, err := p.finishUpgrade(rec, old)
		p.pkgMu.Unlock()
		if err != nil {
			p.s.log.Warn("插件升级失败："+err.Error(), "source", "plugin:"+rec.ID)
			p.s.pluginStatusAlert(rec.ID, old.m.Name, "插件「"+old.m.Name+"」升级失败："+err.Error())
		}
		if done {
			return
		}
	}
}

// installedText 装好以后回给页面的那句话，平时就是 def。
// 升级的新版因为数据库的问题还没启动成功的（见 finishUpgrade），不能只说「已安装」：这一版能不能用还不知道，旧版先留着，等自动重启有了结果才算数。
func (p *plugMgr) installedText(rec *plugRec, def string) string {
	p.mu.Lock()
	wait, why := rec.State == "failed" && rec.dbWait, rec.Err
	p.mu.Unlock()
	if _, err := os.Stat(p.prevDir(rec.ID)); !wait || err != nil { // 没有留着的旧版就不是升级，没有要等着确认的
		return def
	}
	return fmt.Sprintf("v%s 已经装上，但这次升级还没有确认（%s）。稍后会自动重启，新版确实起不来才退回原来的版本", rec.Version, plugRetryNote.ReplaceAllString(why, ""))
}

// installedReply 装好以后回给页面的话和内容。升级还没确认的，那句话在 notice 里再放一份：页面弹的提示是它自己拼的，只看内容、不看这句话。
func (p *plugMgr) installedReply(rec *plugRec, def, action string) (string, map[string]any) {
	msg := p.installedText(rec, def)
	data := map[string]any{"id": rec.ID, "name": rec.m.Name, "version": rec.Version, "action": action, "plugin": p.view(rec)}
	if msg != def {
		data["notice"] = msg
	}
	return msg, data
}

func (p *plugMgr) replyInstalled(w http.ResponseWriter, rec *plugRec, def, action string) {
	msg, data := p.installedReply(rec, def, action)
	okMsg(w, msg, data)
}

// pendingOld 面板重启前升级还没做完时留下的旧版：新版启动成功之前不删，起不来还能退回去。
// 返回按旧版文件拼出来的安装记录；不是这种情况的返回 nil（目录不完整、不是更低的版本、数据已经转成新版的格式也就是新版启动成功过）。
func (p *plugMgr) pendingOld(rec *plugRec) *plugRec {
	files, err := readDirPkg(p.prevDir(rec.ID))
	if err != nil {
		return nil
	}
	m, err := parseManifest(files, "", rec.Source != "dev")
	if err != nil || m.ID != rec.ID || cmpSemver(m.Version, rec.Version) >= 0 {
		return nil
	}
	old := p.copyRec(rec)
	if m.dataVersion() != rec.m.dataVersion() && old.DataVer == rec.m.dataVersion() {
		return nil
	}
	old.Version, old.Digest, old.m = m.Version, files.digest(), m
	old.Enabled, old.State, old.Failure, old.Err, old.ran = true, "disabled", "", "", false // 要退回去，一定是新版开着却起不来
	return &old
}

func coversHigh(have, want []string) bool {
	set := map[string]bool{}
	for _, g := range have {
		set[g] = true
	}
	for _, g := range want {
		if isHighGrant(g) && !set[g] {
			return false
		}
	}
	return true
}

func grantTitles(m *pmManifest, keys []string) []string {
	gg := m.grantGroups()
	want := map[string]bool{}
	for _, k := range keys {
		want[k] = true
	}
	var out []string
	for _, x := range gg["high"].([]any) {
		h := x.(map[string]any)
		for _, k := range h["keys"].([]string) {
			if want[k] {
				out = append(out, h["title"].(string))
				break
			}
		}
	}
	return out
}

func writePkg(dir string, files pkgFS) error {
	for name, b := range files {
		fp := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(fp), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(fp, b, 0o644); err != nil {
			return err
		}
	}
	return nil
}

// waitSettled 等插件从「启动中 / 停用中」落定（最多 20 秒）
func (p *plugMgr) waitSettled(id string) *plugRec {
	for i := 0; i < 80; i++ {
		r := p.get(id)
		if r == nil {
			return nil
		}
		p.mu.Lock()
		st := r.State
		p.mu.Unlock()
		if st != "starting" && st != "stopping" {
			return r
		}
		time.Sleep(250 * time.Millisecond)
	}
	return p.get(id)
}

// uninstall 停插件 → 删安装记录，按 data 处理存储与密钥 → 删目录。先删数据库：没删成的话文件还在，插件接着跑
func (p *plugMgr) uninstall(id, data string) error {
	p.pkgMu.Lock()
	defer p.pkgMu.Unlock()
	r := p.get(id)
	p.mu.Lock()
	_, isBroken := p.broken[id]
	p.mu.Unlock()
	if r == nil && !isBroken {
		return &pmError{Code: "PLUGIN_NOT_FOUND", Message: "插件不存在", Status: 404}
	}
	p.stop(id, "disabled")
	if data == "" && r != nil {
		data = firstNonEmpty(r.m.Data.OnUninstall, "keep")
	}
	if err := p.dropPkg(id, data == "delete"); err != nil {
		p.apply(id)
		return p.notSaved(id, "没有卸载成功，插件和数据都还在", err)
	}
	err := os.RemoveAll(p.pkgDir(id))
	_ = os.RemoveAll(p.prevDir(id))
	p.mu.Lock()
	delete(p.recs, id)
	delete(p.broken, id)
	delete(p.procs, id)
	p.mu.Unlock()
	p.s.dropPluginRules(func(x string) bool { return x == id })
	p.s.rulesChanged()
	if err != nil {
		return &pmError{Code: plugFilesLeft, Message: "插件已经卸载，但它的文件没删干净（" + whyText(err) + "），请手动删除数据目录里的 plugins/" + id, Status: 500}
	}
	return nil
}

// dropPkg 删掉插件的安装记录；data 为 true 时连数据、密钥、设置一起删，否则记下留着的数据是第几版。没删成时什么都没动
func (p *plugMgr) dropPkg(id string, data bool) error {
	if err := p.restoreData(id); err != nil { // 升级没做完的先还原：版本号对应的是还原后的数据
		return err
	}
	vers := map[string]int{}
	if _, err := p.s.store.GetSetting(settingPluginDataVer, &vers); err != nil {
		return err
	}
	drop := []plugStmt{{`DELETE FROM plugin_pkgs WHERE id=?`, []any{id}}}
	if data {
		drop = append(drop, dropPlugData(id)...)
		delete(vers, id)
	} else if vers[id] = p.keptDataVer(id); vers[id] == 0 {
		return errPlugRead
	}
	if err := p.s.store.SetSetting(settingPluginDataVer, vers); err != nil {
		return err
	}
	// 都是按插件删，做两遍结果一样：说不准删没删掉的再删一遍。不然会按没卸载把插件重新开起来，记录其实已经没了
	return p.inTxAgain(drop...)
}

// keptDataVer 留着的数据是第几版格式：安装记录还在看记录，卸载过的看卸载时记下的，都没有算第 1 版。0 表示数据库读不到
func (p *plugMgr) keptDataVer(id string) int {
	v := 0
	if _, err := plugRead(p.s.store.DB.QueryRow(`SELECT data_version FROM plugin_pkgs WHERE id=?`, id).Scan(&v)); err != nil {
		return 0
	}
	if v == 0 {
		vers := map[string]int{}
		if _, err := p.s.store.GetSetting(settingPluginDataVer, &vers); err != nil {
			return 0
		}
		v = vers[id]
	}
	return max(v, 1)
}

// clearData 清空插件存的数据和密钥，设置留着
func (p *plugMgr) clearData(id string) error {
	if err := p.restoreData(id); err != nil { // 升级没做完、还留着一份的，不还原的话下次启动又冒出来
		return err
	}
	// 按插件删，做两遍结果一样
	return p.inTxAgain(plugStmt{`DELETE FROM plugin_kv WHERE plugin=?`, []any{id}}, plugStmt{`DELETE FROM plugin_secrets WHERE plugin=?`, []any{id}})
}

// ---------- 开关与批准 ----------

func (r *plugRec) userSet() bool { return r.flags&1 != 0 }

func (r *plugRec) official() bool {
	return r.Source == "bundled" || (r.Source == "market" && strings.HasPrefix(r.ID, "nodelux-"))
}

func (p *plugMgr) setEnabled(id string, on bool) (*plugRec, error) {
	r := p.get(id)
	if r == nil {
		return nil, &pmError{Code: "PLUGIN_NOT_FOUND", Message: "插件不存在", Status: 404}
	}
	if on && r.dev() {
		if err := p.needDevMode("开发者模式关着：开发包不能运行"); err != nil {
			return nil, err
		}
	}
	next := p.copyRec(r)
	next.Enabled, next.UpdatedAt = on, time.Now().UnixMilli()
	if err := p.switchTo(r, next); err != nil {
		msg := "没有停用成功，插件还开着"
		if on {
			msg = "没有启用成功，插件还关着"
		}
		return nil, p.notSaved(id, msg, err)
	}
	if !on {
		p.stop(id, "disabled")
	}
	p.apply(id)
	return p.settled(id)
}

// settled 等插件启动或停完再返回；等的时候被卸载了，就说插件不存在。
func (p *plugMgr) settled(id string) (*plugRec, error) {
	if r := p.waitSettled(id); r != nil {
		return r, nil
	}
	return nil, &pmError{Code: "PLUGIN_NOT_FOUND", Message: "插件不存在", Status: 404}
}

func (p *plugMgr) copyRec(r *plugRec) plugRec {
	p.mu.Lock()
	defer p.mu.Unlock()
	return *r
}

// switchTo 改开关、批准：存进数据库才算数，没存进去的话什么都不变
func (p *plugMgr) switchTo(r *plugRec, next plugRec) error {
	next.flags |= 1
	if err := p.saveSwitch(next); err != nil {
		return err
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.dropRetry(r.ID)
	r.Enabled, r.Approved, r.flags, r.UpdatedAt = next.Enabled, next.Approved, next.flags, next.UpdatedAt
	return nil
}

func (p *plugMgr) approve(id string, grants []string, pending bool) (*plugRec, error) {
	r := p.get(id)
	if pending && r == nil {
		// 市场安装前先批准：装上时核对
		p.mu.Lock()
		p.preApproved[id] = grants
		p.mu.Unlock()
		return nil, nil
	}
	if r == nil {
		return nil, &pmError{Code: "PLUGIN_NOT_FOUND", Message: "插件不存在", Status: 404}
	}
	if pending {
		p.mu.Lock()
		p.preApproved[id] = grants
		p.mu.Unlock()
		return r, nil
	}
	if !coversHigh(grants, r.m.grants()) {
		return nil, &pmError{Code: "PLUGIN_GRANTS_MISMATCH", Message: "申请清单已变化，请刷新后重新批准", Status: 409}
	}
	next := p.copyRec(r)
	next.Approved, next.Enabled = r.m.grants(), true
	if err := p.switchTo(r, next); err != nil {
		return nil, p.notSaved(id, "没有批准成功，权限还没生效", err)
	}
	p.apply(id)
	return p.settled(id)
}

// ---------- 视图 ----------

func rawOr(b json.RawMessage, def any) any {
	if len(b) == 0 || string(b) == "null" {
		return def
	}
	var v any
	if json.Unmarshal(b, &v) != nil {
		return def
	}
	return v
}

func (p *plugMgr) view(r *plugRec) map[string]any {
	m := r.m
	p.mu.Lock()
	state, failure, errMsg := r.State, r.Failure, r.Err
	enabled := r.Enabled
	p.mu.Unlock()
	pages := []any{}
	for _, pg := range m.Contributes.Pages {
		pages = append(pages, map[string]any{"id": pg.ID, "title": pg.Title, "icon": gnIcon(pg.Icon), "display": firstNonEmpty(pg.Display, "page"),
			"href": "/admin/plugins/" + r.ID + "/pages/" + pg.ID})
	}
	tools := []any{}
	for _, t := range m.Contributes.Tools {
		tools = append(tools, map[string]any{"name": t.Name, "title": firstNonEmpty(t.Title, t.Name), "category": t.Category, "dryRun": t.DryRun, "description": t.Description})
	}
	var primary any
	if len(m.Contributes.Pages) > 0 {
		pg := m.Contributes.Pages[0]
		primary = map[string]any{"href": "/admin/plugins/" + r.ID + "/pages/" + pg.ID, "label": "打开", "detailLabel": "打开" + pg.Title}
	}
	inst := map[string]any{"source": r.Source}
	if r.From != "" {
		inst["from"] = r.From
	}
	if r.DevDir != "" && r.From == "dir" {
		inst["dir"] = r.DevDir
	}
	var errV, failV, revV any
	if errMsg != "" {
		errV = errMsg
	}
	if failure != "" {
		failV = failure
	}
	if r.Revoked != "" {
		revV = map[string]any{"reason": r.Revoked}
	}
	cat := m.Category
	return map[string]any{"id": r.ID, "type": "plugin", "name": m.Name, "description": m.Description, "version": r.Version, "source": "external",
		"official": r.official(), "dev": r.dev(), "installSource": inst, "group": firstNonEmpty(m.Group, "扩展"), "category": nilIfEmpty(cat),
		"icon": gnIcon(m.Icon), "pills": nonNil(m.Pills), "author": nilIfEmpty(m.Author), "homepage": nilIfEmpty(m.Homepage), "license": nilIfEmpty(m.License),
		"permissions": nonNil(m.Permissions), "grants": m.grants(), "grantGroups": m.grantGroups(), "approvalRequired": m.approvalRequired(),
		"hasSettingsSchema": m.settingsSchema != nil, "pages": pages, "tools": tools, "enabled": enabled, "state": state, "error": errV, "failure": failV,
		"revoked": revV, "data": map[string]any{"onUninstall": firstNonEmpty(m.Data.OnUninstall, "keep"), "retentionDays": m.Data.RetentionDays},
		"placement": "worker", "protocol": pluginProtocol, "format": 1, "primaryAction": primary, "showcase": rawOr(m.Showcase, nil),
		"details": safeDetails(m.Details), "engines": m.Engines, "resources": map[string]any{"memoryMb": m.memoryMb(), "storageMb": m.storageMb()},
		"installedAt": r.InstalledAt, "updatedAt": r.UpdatedAt}
}

// safeDetails 清单里「设置项」的链接只留站内地址，javascript: 之类的去掉。
func safeDetails(raw json.RawMessage) any {
	var d map[string]any
	if json.Unmarshal(raw, &d) != nil || d == nil {
		return map[string]any{}
	}
	list, _ := d["settings"].([]any)
	for _, x := range list {
		m := mm(x)
		if u, _ := m["href"].(string); m["href"] != nil && (!strings.HasPrefix(u, "/") || safeReturn(u) != u) {
			delete(m, "href")
		}
	}
	return d
}

func gnIcon(s string) string {
	if s == "" {
		return "extension"
	}
	return s
}

// ---------- 页面与 SDK ----------

func (p *plugMgr) unavailable(r *plugRec) string {
	label := "插件「" + r.m.Name + "」"
	p.mu.Lock()
	st, fail, msg := r.State, r.Failure, r.Err
	p.mu.Unlock()
	switch st {
	case "pending-approval":
		return label + "待批准权限，请到后台「插件」批准"
	case "starting":
		return label + "正在启动，稍后再试"
	case "stopping":
		return label + "正在停用，稍后再试"
	case "failed":
		what := map[string]string{"start": "启动失败", "stop": "停用失败", "exit": "运行中退出", "limit": "因资源限制被停止"}[fail]
		if what == "" {
			what = "运行失败"
		}
		if msg != "" {
			return label + "未运行：" + what + "（" + cutUTF8(msg, 120) + "），请到后台「插件」查看"
		}
		return label + "未运行：" + what + "，请到后台「插件」查看"
	}
	if r.Revoked != "" {
		return label + "已被官方撤回，不能运行；可到后台「插件」卸载或更新到新版本"
	}
	if msg != "" {
		return label + "未运行：" + msg
	}
	return label + "已停用，可在后台「插件」启用"
}

func pluginTokens() []string {
	b, _ := pluginSDK.ReadFile("pluginsdk/tokens.json")
	var t struct {
		Tokens []string `json:"tokens"`
	}
	_ = json.Unmarshal(b, &t)
	return t.Tokens
}

// frameData 插件页面上下文；不可用时给原因
func (p *plugMgr) frameData(id, pageID string) (map[string]any, int, string) {
	r := p.get(id)
	if r == nil {
		return nil, 404, "插件不存在或已卸载"
	}
	pg := r.m.page(pageID)
	if pg == nil {
		return nil, 404, "找不到插件页面文件：" + pageID
	}
	p.mu.Lock()
	running := r.State == "enabled"
	p.mu.Unlock()
	base := map[string]any{"plugin": map[string]any{"id": r.ID, "name": r.m.Name, "version": r.Version, "source": "external", "official": r.official()},
		"page": map[string]any{"id": pg.ID, "title": pg.Title, "icon": gnIcon(pg.Icon), "display": firstNonEmpty(pg.Display, "page")}, "dev": r.dev()}
	if !running {
		return base, 409, p.unavailable(r)
	}
	if _, err := os.Stat(filepath.Join(p.pkgDir(id), filepath.FromSlash(pg.Entry))); err != nil {
		return base, 404, "找不到插件页面文件：" + pg.Entry
	}
	base["frameSrc"] = "/_plugin/" + r.ID + "/" + r.Digest[:12] + "/" + pg.Entry
	base["nonce"] = randHex(16)
	base["tokens"] = pluginTokens()
	return base, 200, ""
}

var plugCSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; " +
	"media-src 'self' data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; " +
	"sandbox allow-scripts allow-forms allow-popups" // 和后台 iframe 一致：页面被单独打开时也碰不到面板的登录状态

func (s *Server) servePluginAsset(w http.ResponseWriter, r *http.Request) {
	p := s.plugins()
	id := r.PathValue("id")
	rest := r.PathValue("rest")
	rec := p.get(id)
	if rec == nil {
		http.NotFound(w, r)
		return
	}
	clean, okP := cleanPkgPath(rest)
	assets := rec.m.assetsDir()
	if rel, okA := strings.CutPrefix(clean, assets+"/"); !okP || !okA || hiddenPath(rel) {
		http.NotFound(w, r)
		return
	}
	fp := filepath.Join(p.pkgDir(id), filepath.FromSlash(clean))
	st, err := os.Stat(fp)
	if err != nil || st.IsDir() {
		http.NotFound(w, r)
		return
	}
	ct := mime.TypeByExtension(path.Ext(clean))
	if ct == "" {
		ct = "application/octet-stream"
	}
	if strings.HasSuffix(clean, ".js") || strings.HasSuffix(clean, ".mjs") {
		ct = "text/javascript; charset=utf-8"
	}
	h := w.Header()
	h.Set("Content-Type", ct)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", plugCSP)
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Cross-Origin-Resource-Policy", "cross-origin")
	if r.PathValue("digest") == rec.Digest[:12] && !rec.dev() {
		h.Set("Cache-Control", "private, max-age=3600")
	} else {
		h.Set("Cache-Control", "no-cache")
	}
	f, err := os.Open(fp)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	http.ServeContent(w, r, "", st.ModTime(), f)
}

func (s *Server) servePluginSDK(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("file")
	allowed := map[string]string{"nodelux-plugin-ui.js": "text/javascript; charset=utf-8", "kit.css": "text/css; charset=utf-8",
		"nodelux-plugin-ui.d.ts": "text/plain; charset=utf-8"}
	ct, okN := allowed[name]
	if !okN {
		http.NotFound(w, r)
		return
	}
	b, err := pluginSDK.ReadFile("pluginsdk/" + name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	h.Set("Content-Type", ct)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "public, max-age=3600")
	h.Set("Cross-Origin-Resource-Policy", "cross-origin")
	h.Set("Access-Control-Allow-Origin", "*")
	_, _ = w.Write(b)
}

// ---------- 插件后台接口转发 ----------

func (s *Server) pluginHTTP(w http.ResponseWriter, r *http.Request) {
	p := s.plugins()
	id := r.PathValue("id")
	rec, pp := p.running(id)
	if rec == nil {
		writeJSON(w, 404, map[string]any{"success": false, "errorCode": "PLUGIN_NOT_FOUND", "message": "插件不存在"})
		return
	}
	if !rec.m.has("http:admin") {
		writeJSON(w, 404, map[string]any{"success": false, "errorCode": "PLUGIN_HTTP_UNAVAILABLE", "message": "插件没有提供后台接口"})
		return
	}
	if pp == nil {
		writeJSON(w, 503, map[string]any{"success": false, "errorCode": "PLUGIN_DISABLED", "message": p.unavailable(rec), "state": rec.State})
		return
	}
	q := map[string]any{}
	for k, v := range r.URL.Query() {
		if len(v) > 0 {
			q[k] = v[0]
		}
	}
	var body any
	if r.Method != http.MethodGet && r.Method != http.MethodDelete || r.ContentLength > 0 {
		b, err := io.ReadAll(io.LimitReader(r.Body, 1<<20+1))
		if err != nil || len(b) > 1<<20 {
			writeJSON(w, 413, map[string]any{"success": false, "errorCode": "PLUGIN_BODY_TOO_LARGE", "message": "请求体超过 1 MiB"})
			return
		}
		if len(strings.TrimSpace(string(b))) > 0 && json.Unmarshal(b, &body) != nil {
			writeJSON(w, 400, map[string]any{"success": false, "errorCode": "BAD_REQUEST", "message": "请求体要是 JSON"})
			return
		}
	}
	dry := q["dryRun"] == "1" || q["dryRun"] == "true"
	if bm, ok := body.(map[string]any); ok && bm["dryRun"] == true {
		dry = true
	}
	admin := "admin"
	if sess := s.currentSession(r); sess != nil {
		admin = "admin:" + sess.ID[:min(8, len(sess.ID))]
	}
	params := map[string]any{"method": r.Method, "path": "/" + r.PathValue("rest"), "query": q, "body": body, "adminId": admin, "dryRun": dry}
	res, err := pp.request(r.Context(), "plugin.http.request", params, 15*time.Second)
	if err != nil {
		var we *wireErr
		code, status := "PLUGIN_HTTP_FAILED", 424
		msg := err.Error()
		if errors.As(err, &we) {
			code = we.Code
			if we.Code == "PLUGIN_TIMEOUT" {
				msg = "插件 15 秒内没有响应"
			}
			if we.Code == "PLUGIN_HTTP_UNHANDLED" {
				status = 501
			}
		}
		writeJSON(w, status, map[string]any{"success": false, "errorCode": code, "message": msg})
		return
	}
	var out struct {
		Status int             `json:"status"`
		JSON   json.RawMessage `json:"json"`
	}
	_ = json.Unmarshal(res, &out)
	if out.Status < 200 || out.Status > 599 {
		out.Status = 200
	}
	if out.Status == 502 || out.Status == 504 { // 这两个会被 CDN 换成它自己的错误页
		out.Status = 424
	}
	w.Header().Set("Cache-Control", "no-store")
	if len(out.JSON) == 0 || string(out.JSON) == "null" {
		w.WriteHeader(out.Status)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(out.Status)
	_, _ = w.Write(out.JSON)
}

// ---------- 开发者模式 ----------

func (p *plugMgr) setDevMode(on bool) error {
	if err := p.s.store.SetSetting(settingPluginDevMode, on); err != nil {
		return err
	}
	if !on {
		for _, r := range p.list() {
			if r.dev() {
				p.stop(r.ID, "disabled")
				p.apply(r.ID)
			}
		}
		return nil
	}
	p.scanDev(true)
	for _, r := range p.list() {
		if r.dev() {
			p.apply(r.ID)
		}
	}
	return nil
}

func dirFingerprint(dir string) string {
	h := sha1.New()
	n := 0
	_ = filepath.WalkDir(dir, func(fp string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(dir, fp)
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			if rel == ".nodelux" || rel == ".git" {
				return filepath.SkipDir
			}
			return nil
		}
		if n++; n > pkgMaxFiles {
			return filepath.SkipAll
		}
		if info, err := d.Info(); err == nil {
			fmt.Fprintf(h, "%s|%d|%d\n", rel, info.Size(), info.ModTime().UnixNano())
		}
		return nil
	})
	return hex.EncodeToString(h.Sum(nil))
}

// writeReload 把热更新结果写到插件目录的 .nodelux/last-reload.json
func writeReload(dir, result, msg, version string) {
	_ = os.MkdirAll(filepath.Join(dir, ".nodelux"), 0o755)
	b, _ := json.MarshalIndent(map[string]any{"result": result, "message": msg, "version": version, "at": time.Now().UnixMilli()}, "", "  ")
	_ = os.WriteFile(filepath.Join(dir, ".nodelux", "last-reload.json"), b, 0o644)
}

// installDir 从主控本机目录装开发包
func (p *plugMgr) installDir(dir string, accept bool) (*plugRec, string, error) {
	abs, err := filepath.Abs(dir)
	if err != nil || !filepath.IsAbs(dir) {
		return nil, "", perr("PLUGIN_DEV_DIR_INVALID", "要填主控本机的绝对路径")
	}
	files, err := readDirPkg(abs)
	if err != nil {
		return nil, "", err
	}
	return p.install(files, installOpts{source: "dev", from: "dir", devDir: abs, topDir: filepath.Base(abs), acceptPerms: accept})
}

// reloadResult 热更新 / 重新加载后的结论
func (p *plugMgr) reloadResult(rec *plugRec, err error) (string, string) {
	if err != nil {
		var pe *pmError
		if errors.As(err, &pe) && pe.Code == "PLUGIN_PERMISSIONS_CHANGED" {
			return "permissions-changed", pe.Message
		}
		return "failed", err.Error()
	}
	p.mu.Lock()
	st, msg := rec.State, rec.Err
	p.mu.Unlock()
	switch st {
	case "enabled", "disabled":
		return "running", ""
	case "pending-approval":
		return "pending-approval", "申请了高风险权限，到插件卡片里批准"
	}
	return "failed", msg
}

// scanDev data/dev-plugins/<id>/ 与从目录装的开发包：内容变了就重新安装
func (p *plugMgr) scanDev(force bool) {
	if on, _ := p.readDevMode(); !on { // 没读到的下一轮再看
		return
	}
	root := p.devRoot()
	_ = os.MkdirAll(root, 0o755)
	dirs := map[string]bool{}
	ents, _ := os.ReadDir(root)
	for _, e := range ents {
		if e.IsDir() && !strings.HasPrefix(e.Name(), ".") {
			dirs[filepath.Join(root, e.Name())] = true
		}
	}
	for _, r := range p.list() {
		if r.dev() && r.From == "dir" && r.DevDir != "" {
			dirs[r.DevDir] = true
		}
	}
	for dir := range dirs {
		fpr := dirFingerprint(dir)
		p.mu.Lock()
		seen := p.devSeen[dir]
		p.devSeen[dir] = fpr
		p.mu.Unlock()
		if seen == fpr && !force {
			continue
		}
		if seen == "" && !force {
			// 主控刚启动：已装且内容没变的不重装
			if r := p.recByDir(dir); r != nil {
				if files, err := readDirPkg(dir); err == nil && files.digest() == r.Digest {
					continue
				}
			}
		}
		rec, _, err := p.installDir(dir, false)
		res, msg := p.reloadResult(rec, err)
		ver := ""
		if rec != nil {
			ver = rec.Version
		}
		writeReload(dir, res, msg, ver)
		p.mu.Lock()
		if err != nil {
			p.devErrs[dir] = err.Error()
		} else {
			delete(p.devErrs, dir)
		}
		p.mu.Unlock()
		if err != nil {
			p.s.log.Warn("开发包加载失败："+err.Error(), "source", "plugin:dev", "dir", dir)
		}
	}
}

func (p *plugMgr) recByDir(dir string) *plugRec {
	for _, r := range p.list() {
		if r.DevDir == dir {
			return r
		}
	}
	return nil
}

func (p *plugMgr) devLoop(ctx context.Context) {
	t := time.NewTicker(1500 * time.Millisecond)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		p.scanDev(false)
	}
}

func (p *plugMgr) devFolders() map[string]any {
	root := p.devRoot()
	_ = os.MkdirAll(root, 0o755)
	folders := []any{}
	ents, err := os.ReadDir(root)
	var warning any
	if err != nil {
		warning = "读取 data/dev-plugins 失败：" + err.Error()
	}
	if on, err := p.readDevMode(); err != nil {
		warning = dbDownText
	} else if !on {
		warning = "开发者模式关着，不会自动安装"
	}
	for _, e := range ents {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		dir := filepath.Join(root, e.Name())
		item := map[string]any{"name": e.Name(), "state": nil, "failure": nil, "message": nil}
		p.mu.Lock()
		if msg := p.devErrs[dir]; msg != "" {
			item["message"] = msg
		}
		p.mu.Unlock()
		if r := p.recByDir(dir); r != nil {
			p.mu.Lock()
			item["state"] = r.State
			if r.Failure != "" {
				item["failure"] = r.Failure
			}
			if r.Err != "" {
				item["message"] = r.Err
			}
			p.mu.Unlock()
		}
		folders = append(folders, item)
	}
	return map[string]any{"root": "data/dev-plugins", "folders": folders, "warning": warning}
}

// ---------- 通知 ----------

func pluginRuleKey(id string) string { return "plugin:" + id }

// ensurePluginRule 声明了通知事件的插件：在通知规则里建「插件：<名称>」（已有的不动）
func (s *Server) ensurePluginRule(r *plugRec) {
	if len(r.m.Contributes.NotificationEvents) == 0 {
		return
	}
	key := pluginRuleKey(r.ID)
	rules, err := s.readRules()
	if err != nil || slices.ContainsFunc(rules, func(x map[string]any) bool { return builtinKey(x) == key }) {
		return
	}
	ev := map[string]any{}
	for _, e := range r.m.Contributes.NotificationEvents {
		ev[e.Key] = true
	}
	all := map[string]any{"mode": "all", "excludeSids": []any{}}
	rule := newRule("插件："+r.m.Name, "builtin", key+":builtin", all, map[string]any{"builtin": key},
		map[string]any{"events": ev, "params": map[string]any{}}, map[string]any{}, defActions(), true)
	_ = s.saveRule(rule)
	s.rulesChanged()
}

// dropPluginRules 删掉已卸载插件的通知规则（页面上不能删内置规则）
func (s *Server) dropPluginRules(gone func(id string) bool) {
	for _, x := range s.loadRules() {
		if id, okP := strings.CutPrefix(builtinKey(x), pluginRuleKey("")); okP && gone(id) {
			_, _ = s.store.DB.Exec(`DELETE FROM notify_rules WHERE id=?`, x["id"])
			s.rulesChanged()
			s.resetRuleState(fmt.Sprint(x["id"]))
		}
	}
}

// pluginRuleCatalog 通知规则页用的动态内置规则（插件事件）
func (s *Server) pluginRuleCatalog() map[string]any {
	out := map[string]any{}
	for _, r := range s.plugins().list() {
		if len(r.m.Contributes.NotificationEvents) == 0 {
			continue
		}
		evs := []any{}
		for _, e := range r.m.Contributes.NotificationEvents {
			evs = append(evs, map[string]any{"key": e.Key, "label": e.Title, "title": e.Title, "desc": e.Desc})
		}
		out[pluginRuleKey(r.ID)] = map[string]any{"name": "插件：" + r.m.Name, "group": "插件", "description": r.m.Description,
			"events": evs, "params": map[string]any{}, "scope": false}
	}
	return out
}

// pluginNotify ctx.notify：经「插件：<名称>」规则发出；站长关掉了或没配渠道时不报错
func (s *Server) pluginNotify(r *plugRec, ev, title, text string, test bool) (map[string]any, error) {
	e := r.m.event(ev)
	if e == nil {
		return nil, invalid("PLUGIN_NOTIFY_UNKNOWN", "通知事件 "+ev+" 没有在 contributes.notificationEvents 里声明")
	}
	title = cutUTF8(strings.TrimSpace(title), 200)
	text = cutUTF8(text, 4000)
	if title == "" {
		return nil, invalid("PLUGIN_NOTIFY_INVALID", "title 不能为空")
	}
	s.ensurePluginRule(r)
	var rule map[string]any
	for _, x := range s.rulesCached() {
		if builtinKey(x) == pluginRuleKey(r.ID) {
			rule = x
		}
	}
	if rule == nil {
		return map[string]any{"delivered": false, "held": false, "reason": "rule-missing"}, nil
	}
	if !ruleEnabled(rule) && !test {
		return map[string]any{"delivered": false, "held": false, "reason": "rule-disabled"}, nil
	}
	if v, has := mm(mm(rule["condition_json"])["events"])[ev]; has && v != true && !test {
		return map[string]any{"delivered": false, "held": false, "reason": "event-disabled"}, nil
	}
	evID := s.emit(rule, nEvent{TargetKey: "plugin:" + r.ID + ":" + ev, Phase: "notice", Severity: "info", Category: "other",
		Title: title, Body: text, Type: ev, Test: test, Payload: map[string]any{"plugin": r.ID, "event": ev}})
	if evID == "" {
		return map[string]any{"delivered": false, "held": false, "reason": "internal-error"}, nil
	}
	rows, err := s.store.DB.Query(`SELECT status FROM notify_deliveries WHERE event_id=?`, evID)
	if err != nil {
		return map[string]any{"delivered": false, "held": false, "reason": "internal-error"}, nil
	}
	defer rows.Close()
	total, queued, held := 0, 0, 0
	for rows.Next() {
		var st string
		_ = rows.Scan(&st)
		total++
		switch st {
		case "queued", "sent", "delivered", "sending":
			queued++
		case "held":
			held++
		}
	}
	switch {
	case queued > 0:
		return map[string]any{"delivered": true, "held": false, "reason": nil}, nil
	case held > 0:
		return map[string]any{"delivered": false, "held": true, "reason": "dnd"}, nil
	}
	// 没配渠道、渠道没开或节点静默：都没发出去
	return map[string]any{"delivered": false, "held": false, "reason": "no-channel"}, nil
}

// pluginStatusAlert 插件进失败态：按系统通知规则里的「插件故障」发
func (s *Server) pluginStatusAlert(id, name, body string) {
	if r := s.systemRule("pluginStatus"); r != nil {
		s.emit(r, nEvent{TargetKey: "plugin-status:" + id, Phase: "notice", Severity: "warning", Category: "other",
			Title: "插件故障：" + name, Body: body, Type: "pluginStatus"})
	}
}

// ---------- AI / MCP 工具 ----------

type plugToolRef struct {
	rec  *plugRec
	tool pmTool
}

// pluginTools 运行中插件提供的工具
func (s *Server) pluginTools() []plugToolRef {
	var out []plugToolRef
	p := s.plugins()
	for _, r := range p.list() {
		p.mu.Lock()
		on := r.State == "enabled"
		p.mu.Unlock()
		if !on || !r.m.has("tools") {
			continue
		}
		for _, t := range r.m.Contributes.Tools {
			out = append(out, plugToolRef{rec: r, tool: t})
		}
	}
	return out
}

func (s *Server) pluginTool(name string) *plugToolRef {
	for _, t := range s.pluginTools() {
		if t.tool.Name == name {
			x := t
			return &x
		}
	}
	return nil
}

// toolSchema 给 AI 看的入参；带 dryRun 的写工具多一个 dryRun 开关
func (t plugToolRef) schema() map[string]any {
	sch := map[string]any{}
	b, _ := json.Marshal(t.tool.InputSchema)
	_ = json.Unmarshal(b, &sch)
	if t.tool.Category == "write" && t.tool.DryRun {
		props, _ := sch["properties"].(map[string]any)
		if props == nil {
			props = map[string]any{}
		}
		props["dryRun"] = map[string]any{"type": "boolean", "description": "true 只预览将要发生什么，不真正写入"}
		sch["properties"] = props
	}
	stdSchema(sch)
	return sch
}

// stdSchema 把插件的参数定义换成标准 JSON Schema（就地修改）：nullable 写成类型里多一个 null，color 换成正则。
// 形状不对的 properties / required / enum 直接去掉：AI 客户端是整张工具列表一起检查的，一个插件写错会让所有工具都看不到。
func stdSchema(s map[string]any) {
	if en, _ := s["enum"].([]any); len(en) == 0 {
		delete(s, "enum")
	}
	if t, _ := s["type"].(string); s["nullable"] == true && t != "" {
		s["type"] = []any{t, "null"}
		if en, okE := s["enum"].([]any); okE {
			s["enum"] = append(en, nil)
		}
	}
	delete(s, "nullable")
	if s["format"] == "color" {
		delete(s, "format")
		if s["pattern"] == nil {
			s["pattern"] = hexColorRe.String()
		}
	}
	props, okP := s["properties"].(map[string]any)
	if !okP {
		delete(s, "properties")
	}
	for _, v := range props {
		if m, okM := v.(map[string]any); okM {
			stdSchema(m)
		}
	}
	if req, okR := s["required"].([]any); okR {
		keep := []any{}
		for _, k := range req {
			if n, okN := k.(string); okN && props[n] != nil {
				keep = append(keep, n)
			}
		}
		s["required"] = keep
	} else {
		delete(s, "required")
	}
	for _, k := range []string{"items", "additionalProperties"} {
		if m, okM := s[k].(map[string]any); okM {
			stdSchema(m)
		}
	}
}

func (t plugToolRef) title() string {
	tt := firstNonEmpty(t.tool.Title, t.tool.Name)
	if t.rec.dev() {
		tt += "（开发中）"
	}
	return tt
}

// runPluginTool 校验入参后交给插件执行
func (s *Server) runPluginTool(ctx context.Context, t plugToolRef, args map[string]any, dry bool) (any, error) {
	clean := map[string]any{}
	for k, v := range args {
		if k != "dryRun" {
			clean[k] = v
		}
	}
	if dry && !t.tool.DryRun {
		return nil, errors.New("工具 " + t.tool.Name + " 不支持 dryRun")
	}
	if msg := validateValue(t.tool.InputSchema, clean, ""); msg != "" {
		return nil, errors.New("参数不对：" + msg)
	}
	_, pp := s.plugins().running(t.rec.ID)
	if pp == nil {
		return nil, errors.New(s.plugins().unavailable(t.rec))
	}
	res, err := pp.request(ctx, "plugin.tool.run", map[string]any{"name": t.tool.Name, "args": clean, "dryRun": dry}, 30*time.Second)
	if err != nil {
		return nil, err
	}
	var v any
	_ = json.Unmarshal(res, &v)
	return v, nil
}

// mcpGroup 工具归哪个 MCP 权限：读→「查看数据」，写→「账单、插件与个性化」
func (t plugToolRef) mcpGroup() string {
	if t.tool.Category == "write" {
		return "billing"
	}
	return "view"
}

// mcpPluginTools tools/list 里的插件工具
func (s *Server) mcpPluginTools(groups map[string]bool) []any {
	out := []any{}
	seen := map[string]bool{}
	for _, t := range s.pluginTools() {
		name := t.tool.Name
		if _, taken := mcpToolGroup[name]; taken || seen[name] {
			continue // 和自带工具或先装的插件重名：调用时到不了它，不列
		}
		seen[name] = true
		if !groups[t.mcpGroup()] {
			continue
		}
		ann := map[string]any{"title": t.title(), "readOnlyHint": t.tool.Category == "read"}
		out = append(out, map[string]any{"name": t.tool.Name, "title": t.title(), "description": t.tool.Description, "inputSchema": t.schema(), "annotations": ann})
	}
	return out
}

// ---------- 路由 ----------

func (s *Server) pluginExtRoutes(m *http.ServeMux, a func(string, http.HandlerFunc)) {
	p := s.plugins()
	failPM := func(w http.ResponseWriter, err error, def string) {
		var pe *pmError
		if errors.As(err, &pe) {
			st := pe.Status
			if st == 0 {
				st = 400
			}
			out := map[string]any{"success": false, "errorCode": pe.Code, "message": pe.Message}
			if pe.Details != nil {
				out["details"] = pe.Details
			}
			writeJSON(w, st, out)
			return
		}
		var we *wireErr
		if errors.As(err, &we) {
			st := 400
			if we.Code == plugDBDown {
				st = 503
			}
			writeJSON(w, st, map[string]any{"success": false, "errorCode": we.Code, "message": we.Message})
			return
		}
		fail(w, 500, "INTERNAL", def+"："+whyText(err), err)
	}
	builtin := func(id string) map[string]any {
		for _, x := range builtinPlugins {
			if x["id"] == id {
				return x
			}
		}
		return nil
	}

	a("GET /api/admin/plugins/{$}", func(w http.ResponseWriter, r *http.Request) {
		lack, list := unread(), []any{}
		for _, x := range builtinPlugins {
			list = append(list, s.pluginView(x))
		}
		for _, rec := range p.list() {
			list = append(list, p.view(rec))
		}
		if lacking(w, func() bool { return lack() || p.unread.Load() }) { // 没读到装了哪些、开没开，不能说成没装、已停用
			return
		}
		broken := []any{}
		p.mu.Lock()
		for id, msg := range p.broken {
			broken = append(broken, map[string]any{"id": id, "error": map[string]any{"message": msg}})
		}
		p.mu.Unlock()
		writeJSON(w, 200, map[string]any{"success": true, "data": list, "broken": broken})
	})
	a("PUT /api/admin/plugins/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		var b struct {
			Enabled bool `json:"enabled"`
		}
		if readJSON(r, &b) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		if x := builtin(id); x != nil {
			defer editing(settingPlugins)()
			mm := map[string]bool{}
			_, _ = s.store.GetSetting(settingPlugins, &mm)
			mm[id] = b.Enabled
			if err := s.store.SetSetting(settingPlugins, mm); err != nil {
				fail(w, 500, "INTERNAL", "保存失败", err)
				return
			}
			s.audit(r, "plugin_toggle", map[string]any{"plugin": id, "enabled": b.Enabled})
			s.pushPluginFlags()
			okMsg(w, "已保存", s.pluginView(x))
			return
		}
		rec, err := p.setEnabled(id, b.Enabled)
		if err != nil {
			failPM(w, err, "保存失败")
			return
		}
		s.audit(r, "plugin_toggle", map[string]any{"plugin": id, "enabled": b.Enabled})
		okMsg(w, "已保存", p.view(rec))
	})
	a("PUT /api/admin/plugins/{id}/approve", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Grants  []string `json:"grants"`
			Pending bool     `json:"pending"`
		}
		if readJSON(r, &b) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		id := r.PathValue("id")
		rec, err := p.approve(id, b.Grants, b.Pending)
		if err != nil {
			failPM(w, err, "批准失败")
			return
		}
		s.audit(r, "plugin_approve", map[string]any{"plugin": id, "grants": b.Grants, "pending": b.Pending})
		if rec == nil {
			okMsg(w, "已记录批准", map[string]any{"id": id, "pending": true})
			return
		}
		okMsg(w, "已批准", p.view(rec))
	})
	a("GET /api/admin/plugins/{id}/settings", func(w http.ResponseWriter, r *http.Request) {
		rec := p.get(r.PathValue("id"))
		if rec == nil {
			fail(w, 404, "PLUGIN_NOT_FOUND", "插件不存在")
			return
		}
		v, rev, err := p.settings(rec.ID)
		if err != nil {
			failPM(w, err, "读取失败")
			return
		}
		resolved := map[string]any{}
		if props, ok := rec.m.settingsSchema["properties"].(map[string]any); ok {
			for k, x := range props {
				if d, has := x.(map[string]any)["default"]; has {
					resolved[k] = d
				}
			}
		}
		for k, x := range v {
			resolved[k] = x
		}
		ok(w, map[string]any{"schema": rec.m.settingsRaw, "settings": v, "resolved": resolved, "revision": rev})
	})
	a("PUT /api/admin/plugins/{id}/settings", func(w http.ResponseWriter, r *http.Request) {
		rec := p.get(r.PathValue("id"))
		if rec == nil {
			fail(w, 404, "PLUGIN_NOT_FOUND", "插件不存在")
			return
		}
		var b struct {
			Settings         map[string]any `json:"settings"`
			ExpectedRevision *int           `json:"expectedRevision"`
		}
		if readJSON(r, &b) != nil || b.Settings == nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		// 表单只管简单字段：数组 / 对象沿用已保存的值
		cur, _, err := p.settings(rec.ID)
		if err != nil {
			failPM(w, err, "保存失败")
			return
		}
		if props, okP := rec.m.settingsSchema["properties"].(map[string]any); okP {
			for k, x := range props {
				t, _ := x.(map[string]any)["type"].(string)
				if _, has := b.Settings[k]; !has && (t == "array" || t == "object") {
					if v, okV := cur[k]; okV {
						b.Settings[k] = v
					}
				}
			}
		}
		rev, err := p.setSettings(rec.ID, b.Settings, b.ExpectedRevision, true)
		if err != nil {
			var we *wireErr
			if errors.As(err, &we) && we.Code == "PLUGIN_SETTINGS_CONFLICT" {
				writeJSON(w, 409, map[string]any{"success": false, "errorCode": we.Code, "message": we.Message})
				return
			}
			failPM(w, err, "保存失败")
			return
		}
		s.audit(r, "plugin_settings", map[string]any{"plugin": rec.ID})
		okMsg(w, "设置已保存", map[string]any{"revision": rev, "settings": b.Settings})
	})
	a("GET /api/admin/plugins/{id}/data", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		rec := p.get(id)
		if rec == nil {
			fail(w, 404, "PLUGIN_NOT_FOUND", "插件不存在")
			return
		}
		var recs int
		_, err := plugRead(s.store.DB.QueryRow(`SELECT COUNT(*) FROM plugin_kv WHERE plugin=?`, id).Scan(&recs))
		used, err2 := p.storageUsed(id)
		secrets, err3 := p.secretList(id)
		if err := errors.Join(err, err2, err3); err != nil { // 写成 0 条的话，会让人以为数据没了
			failPM(w, err, "读取失败")
			return
		}
		ok(w, map[string]any{"records": recs, "bytes": used, "quotaMb": rec.m.storageMb(), "secrets": secrets,
			"onUninstall": firstNonEmpty(rec.m.Data.OnUninstall, "keep"), "retentionDays": rec.m.Data.RetentionDays})
	})
	a("DELETE /api/admin/plugins/{id}/data", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		rec := p.get(id)
		if rec == nil {
			fail(w, 404, "PLUGIN_NOT_FOUND", "插件不存在")
			return
		}
		p.mu.Lock()
		st := rec.State
		p.mu.Unlock()
		if st == "enabled" || st == "starting" || st == "stopping" {
			fail(w, 409, "PLUGIN_RUNNING", "先停用插件再清空数据")
			return
		}
		if err := p.clearData(id); err != nil {
			failPM(w, p.notSaved(id, "没有清空成功，数据都还在", err), "清空失败")
			return
		}
		s.audit(r, "plugin_data_clear", map[string]any{"plugin": id})
		okMsg(w, "已清空", map[string]any{"records": 0})
	})
	a("GET /api/admin/plugins/usage", func(w http.ResponseWriter, r *http.Request) {
		ps := map[string]any{}
		for _, x := range builtinPlugins {
			ps[x["id"].(string)] = map[string]any{"memoryMb": nil, "cpuPercent": nil, "hour": map[string]any{"calls": 0, "bytes": 0, "fetches": 0, "events": 0, "methods": []any{}}}
		}
		used, budget, running := int64(0), 0, false
		for _, rec := range p.list() {
			_, pp := p.running(rec.ID)
			var mem, cpu any
			p.mu.Lock()
			if x := p.procs[rec.ID]; x != nil {
				pp = x
			}
			p.mu.Unlock()
			if pp != nil {
				rss := pp.rss.Load()
				if rss == 0 {
					rss = pp.heap.Load()
				}
				mem = float64(rss>>10) / 1024
				mem = float64(int(mem.(float64)*10)) / 10
				cpu = float64(pp.cpuPct.Load()) / 10
				used += rss
				budget += rec.m.memoryMb()
				running = true
			}
			ps[rec.ID] = map[string]any{"memoryMb": mem, "cpuPercent": cpu, "hour": p.hourUsage(rec.ID)}
		}
		ok(w, map[string]any{"runner": map[string]any{"running": running, "usedMb": used >> 20, "budgetMb": budget}, "plugins": ps})
	})
	a("POST /api/admin/plugins/{id}/pages/{page}/frame", func(w http.ResponseWriter, r *http.Request) {
		data, st, msg := p.frameData(r.PathValue("id"), r.PathValue("page"))
		if st != 200 {
			code := "PLUGIN_PAGE_UNAVAILABLE"
			if st == 404 {
				code = "PLUGIN_PAGE_NOT_FOUND"
			}
			writeJSON(w, st, map[string]any{"success": false, "errorCode": code, "message": msg})
			return
		}
		ok(w, data)
	})

	// 市场与安装
	a("GET /api/admin/packages/market", func(w http.ResponseWriter, r *http.Request) {
		ok(w, s.pluginMarket(r.URL.Query().Get("refresh") == "1"))
	})
	a("POST /api/admin/packages/install", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Bundled string `json:"bundled"`
			Market  string `json:"market"`
			Type    string `json:"type"`
			Version string `json:"version"`
			SHA256  string `json:"sha256"`
		}
		if readJSON(r, &b) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		var rec *plugRec
		var action string
		var err error
		if b.Bundled == "" && b.Type == "theme" {
			meta, act, err := s.installMarketTheme(r.Context(), b.Market, b.Version, b.SHA256)
			if err != nil {
				failPM(w, err, "安装失败")
				return
			}
			s.audit(r, "frontend_theme_upload", map[string]any{"id": meta.ID, "version": meta.Version, "action": act, "source": "market"})
			okMsg(w, "已安装", map[string]any{"type": "theme", "id": meta.ID, "name": meta.Name, "version": meta.Version, "action": act})
			return
		}
		if b.Bundled != "" {
			rec, action, err = s.installBundled(b.Bundled)
		} else {
			rec, action, err = s.installMarket(r.Context(), b.Market, b.Type, b.Version, b.SHA256)
		}
		if err != nil {
			failPM(w, err, "安装失败")
			return
		}
		s.audit(r, "plugin_install", map[string]any{"plugin": rec.ID, "version": rec.Version, "action": action, "source": rec.Source})
		p.replyInstalled(w, rec, "已安装", action)
	})
	a("DELETE /api/admin/packages/{type}/{id}", func(w http.ResponseWriter, r *http.Request) {
		typ, id := r.PathValue("type"), r.PathValue("id")
		if typ == "theme" {
			s.deleteThemeHandler(w, r, id)
			return
		}
		if typ != "plugin" {
			fail(w, 400, "BAD_REQUEST", "不认识的类型")
			return
		}
		data := r.URL.Query().Get("data")
		if data != "" && data != "keep" && data != "delete" {
			fail(w, 400, "BAD_REQUEST", "data 只能是 keep 或 delete")
			return
		}
		err := p.uninstall(id, data)
		var pe *pmError
		if err == nil || errors.As(err, &pe) && pe.Code == plugFilesLeft { // 卸载掉了，只是文件没删干净
			s.audit(r, "plugin_uninstall", map[string]any{"plugin": id, "data": firstNonEmpty(data, "keep")})
		}
		if err != nil {
			failPM(w, err, "卸载失败")
			return
		}
		okMsg(w, "已卸载", map[string]any{"id": id})
	})
	a("GET /api/admin/packages/dev-mode", func(w http.ResponseWriter, r *http.Request) {
		on, err := p.readDevMode()
		if err != nil { // 不能说成关着
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		ok(w, map[string]any{"enabled": on})
	})
	a("PUT /api/admin/packages/dev-mode", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Enabled bool `json:"enabled"`
		}
		if readJSON(r, &b) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		if b.Enabled && mcpCallerOf(r) != nil {
			fail(w, 403, "FORBIDDEN", "MCP 不能打开开发者模式")
			return
		}
		if b.Enabled && s.needReauth(w, r) {
			return
		}
		if saveFailed(w, p.setDevMode(b.Enabled)) {
			return
		}
		s.audit(r, "plugin_dev_mode", map[string]any{"enabled": b.Enabled})
		okMsg(w, "已保存", map[string]any{"enabled": b.Enabled})
	})
	devFolders := func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			p.scanDev(true)
		}
		ok(w, p.devFolders())
	}
	a("GET /api/admin/packages/dev-folders", devFolders)
	a("POST /api/admin/packages/dev-folders", devFolders)
	a("POST /api/admin/packages/dev-install", func(w http.ResponseWriter, r *http.Request) {
		if err := p.needDevMode("开发者模式关着：先在插件页打开开发者模式"); err != nil {
			failPM(w, err, "安装失败")
			return
		}
		var rec *plugRec
		var action string
		var err error
		if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/") {
			r.Body = http.MaxBytesReader(w, r.Body, pkgMaxZip+1<<20)
			if e := r.ParseMultipartForm(8 << 20); e != nil {
				uploadFail(w, e, "BAD_REQUEST", "上传失败或超过 50 MiB")
				return
			}
			f, _, e := r.FormFile("package")
			if e != nil {
				fail(w, 400, "BAD_REQUEST", "缺少 package 文件")
				return
			}
			data, _ := io.ReadAll(io.LimitReader(f, pkgMaxZip+1))
			f.Close()
			files, top, e := readZipPkg(data)
			if e != nil {
				failPM(w, e, "安装失败")
				return
			}
			rec, action, err = p.install(files, installOpts{source: "dev", from: "upload", topDir: top, acceptPerms: r.FormValue("acceptPermissions") == "true"})
		} else {
			var b struct {
				Dir               string `json:"dir"`
				AcceptPermissions bool   `json:"acceptPermissions"`
			}
			if readJSON(r, &b) != nil || strings.TrimSpace(b.Dir) == "" {
				fail(w, 400, "BAD_REQUEST", "缺少插件目录")
				return
			}
			rec, action, err = p.installDir(strings.TrimSpace(b.Dir), b.AcceptPermissions)
			if err == nil {
				p.mu.Lock()
				p.devSeen[rec.DevDir] = dirFingerprint(rec.DevDir)
				p.mu.Unlock()
				res, msg := p.reloadResult(rec, nil)
				writeReload(rec.DevDir, res, msg, rec.Version)
			}
		}
		if err != nil {
			failPM(w, err, "安装失败")
			return
		}
		s.audit(r, "plugin_dev_install", map[string]any{"plugin": rec.ID, "version": rec.Version, "action": action})
		p.replyInstalled(w, rec, "已安装", action)
	})
	a("POST /api/admin/packages/dev-reload/{id}", func(w http.ResponseWriter, r *http.Request) {
		rec := p.get(r.PathValue("id"))
		if rec == nil || !rec.dev() {
			fail(w, 404, "PLUGIN_NOT_FOUND", "开发包不存在")
			return
		}
		if rec.From != "dir" {
			fail(w, 400, "PLUGIN_DEV_RELOAD_UNSUPPORTED", "上传 zip 装的开发包不能重新加载，请重新上传")
			return
		}
		var b struct {
			AcceptPermissions bool `json:"acceptPermissions"`
		}
		_ = readJSON(r, &b)
		nr, action, err := p.installDir(rec.DevDir, b.AcceptPermissions)
		res, msg := p.reloadResult(nr, err)
		writeReload(rec.DevDir, res, msg, rec.Version)
		if err != nil {
			failPM(w, err, "重新加载失败")
			return
		}
		p.mu.Lock()
		p.devSeen[nr.DevDir] = dirFingerprint(nr.DevDir)
		p.mu.Unlock()
		p.replyInstalled(w, nr, "已重新加载", action)
	})

	// 插件后台接口
	for _, meth := range []string{"GET", "POST", "PUT", "PATCH", "DELETE"} {
		a(meth+" /api/plugins/{id}/{rest...}", s.pluginHTTP)
	}
	// 插件页面文件与页面 SDK（不需要登录：页面里不放数据与秘密）
	m.HandleFunc("GET /_plugin/{id}/{digest}/{rest...}", s.servePluginAsset)
	m.HandleFunc("GET /plugin-ui-sdk/v1/{file}", s.servePluginSDK)
}

// pluginPageData /admin/plugins/<id>/pages/<page> 首屏数据
func (s *Server) pluginPageData(rest string) any {
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) != 3 || parts[1] != "pages" {
		return nil
	}
	data, st, msg := s.plugins().frameData(parts[0], parts[2])
	if st != 200 {
		if data == nil {
			data = map[string]any{"plugin": map[string]any{"id": parts[0], "name": parts[0]}, "page": map[string]any{"id": parts[2], "title": "页面不可用"}}
		}
		data["frameSrc"] = nil
		data["unavailableReason"] = msg
	}
	return data
}

// mcpPluginCall MCP 调插件工具：没有对应权限的一律拦下，只预览（dryRun）也不行
func (s *Server) mcpPluginCall(ctx context.Context, mc *mcpCaller, t plugToolRef, a map[string]any) (any, error) {
	if a == nil {
		a = map[string]any{}
	}
	dry := a["dryRun"] == true
	if g := t.mcpGroup(); mc == nil || !mc.Groups[g] {
		why := "「" + groupTitle(g) + "」权限已关闭"
		s.mcpRecord(mc, t.tool.Name, t.title(), why, "", false, true)
		return nil, mcpError("已拦截：" + why + "。" + mcpGrantHint)
	}
	res, err := s.runPluginTool(ctx, t, a, dry)
	if t.tool.Category == "write" {
		detail := "插件 " + t.rec.ID
		if dry {
			detail += "（预览）"
		}
		s.mcpRecord(mc, t.tool.Name, t.title(), detail, "", err == nil, false)
		if !dry {
			s.audit(nil, "plugin_tool", map[string]any{"plugin": t.rec.ID, "tool": t.tool.Name, "via": "mcp", "ok": err == nil})
		}
	}
	if err != nil {
		return nil, mcpError(maskCommandOutput(err.Error())) // 出错文字是插件写的，可能带着密码或令牌
	}
	return res, nil
}
