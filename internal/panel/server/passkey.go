package server

// 通行密钥（Passkey / WebAuthn）：用指纹、面容、锁屏密码或硬件密钥登录后台，也可用于身份再验证和修改密码。
//   - 只能在 HTTPS 域名（或 localhost）下使用；每个通行密钥绑定添加时的域名，换域名要重新添加。
//   - 登录用"可发现凭据"（不用输用户名），要求设备验证用户（userVerification=required），所以不再走 2FA。
//   - 不校验设备厂商证明（attestation=none），只校验签名、域名、挑战值和签名计数。
//   - 签名校验只用 Go 标准库：ES256（P-256）、RS256（RSA ≥ 2048）、EdDSA（Ed25519）。

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	settingPasskeys = "security.passkeys"
	passkeyMax      = 10
	passkeyChalTTL  = 5 * time.Minute
)

type passkeyCred struct {
	ID         string   `json:"id"` // 凭据 ID（base64url）
	Name       string   `json:"name"`
	PublicKey  []byte   `json:"publicKey"` // COSE 公钥原文
	Alg        int64    `json:"alg"`
	SignCount  uint32   `json:"signCount"`
	RPID       string   `json:"rpId"`
	Origin     string   `json:"origin"`
	Transports []string `json:"transports,omitempty"`
	CreatedAt  int64    `json:"createdAt"`
	LastUsedAt int64    `json:"lastUsedAt"`
}

type passkeyStore struct {
	UserID string        `json:"userId"` // 管理员在 WebAuthn 里的用户 ID（随机，base64url）
	Creds  []passkeyCred `json:"creds"`
}

type passkeyChal struct {
	purpose string // register / login / reauth
	sessID  string
	rpID    string
	origin  string
	exp     time.Time
}

var (
	pkMu    sync.Mutex
	pkChals = map[string]passkeyChal{}
	b64u    = base64.RawURLEncoding
)

func (s *Server) passkeys() passkeyStore {
	var p passkeyStore
	_, _ = s.store.GetSetting(settingPasskeys, &p)
	return p
}

func (s *Server) savePasskeys(p passkeyStore) error { return s.store.SetSetting(settingPasskeys, p) }

func (s *Server) hasPasskeys() bool { return len(s.passkeys().Creds) > 0 }

// passkeyHosts 登录页用：添加过通行密钥的来源地址（sha256 摘要，不暴露域名）
func (s *Server) passkeyHosts() []string {
	out := []string{}
	seen := map[string]bool{}
	for _, c := range s.passkeys().Creds {
		h := sha256.Sum256([]byte(strings.ToLower(c.Origin)))
		x := hex.EncodeToString(h[:])
		if !seen[x] {
			seen[x] = true
			out = append(out, x)
		}
	}
	return out
}

func passkeyView(p passkeyStore) []any {
	out := []any{}
	for _, c := range p.Creds {
		var last any
		if c.LastUsedAt > 0 {
			last = time.Unix(c.LastUsedAt, 0).UTC().Format(time.RFC3339)
		}
		out = append(out, map[string]any{"id": c.ID, "name": c.Name, "rpId": c.RPID, "transports": c.Transports,
			"createdAt": time.Unix(c.CreatedAt, 0).UTC().Format(time.RFC3339), "lastUsedAt": last})
	}
	return out
}

// rpOf 当前访问的域名（WebAuthn 的 RP ID）和来源地址
func rpOf(r *http.Request) (string, string) {
	h := strings.ToLower(reqHost(r))
	if x, _, err := net.SplitHostPort(h); err == nil {
		h = x
	}
	return strings.Trim(h, "[]"), strings.ToLower(origin(r))
}

// passkeyUsable 浏览器只在 HTTPS 或 localhost 下允许通行密钥；IP 地址不能作为 RP ID
func passkeyUsable(r *http.Request) error {
	rp, _ := rpOf(r)
	if rp == "localhost" {
		return nil
	}
	if net.ParseIP(rp) != nil {
		return errors.New("通行密钥需要用域名访问（不能用 IP 地址）")
	}
	if !isHTTPS(r) {
		return errors.New("通行密钥需要通过 HTTPS 访问")
	}
	return nil
}

func newPasskeyChal(r *http.Request, purpose, sessID string) string {
	rp, org := rpOf(r)
	c := randHex(32)
	ch := b64u.EncodeToString([]byte(c))
	pkMu.Lock()
	now := time.Now()
	for k, v := range pkChals {
		if now.After(v.exp) {
			delete(pkChals, k)
		}
	}
	if len(pkChals) > 2000 { // 防止被刷爆内存
		for k := range pkChals {
			delete(pkChals, k)
			break
		}
	}
	pkChals[ch] = passkeyChal{purpose: purpose, sessID: sessID, rpID: rp, origin: org, exp: now.Add(passkeyChalTTL)}
	pkMu.Unlock()
	return ch
}

// takePasskeyChal 取出并作废挑战值（只能用一次）
func takePasskeyChal(ch, purpose, sessID string) (passkeyChal, bool) {
	pkMu.Lock()
	defer pkMu.Unlock()
	c, okC := pkChals[ch]
	if !okC {
		return c, false
	}
	delete(pkChals, ch)
	if time.Now().After(c.exp) || c.purpose != purpose || c.sessID != sessID {
		return c, false
	}
	return c, true
}

// ---------- CBOR（只解析 WebAuthn 用到的部分） ----------

var errCBOR = errors.New("CBOR 格式错误")

func cborDecode(b []byte, depth int) (any, []byte, error) {
	if len(b) == 0 || depth > 16 {
		return nil, nil, errCBOR
	}
	ib := b[0]
	major, ai := ib>>5, ib&0x1f
	b = b[1:]
	var n uint64
	switch {
	case ai < 24:
		n = uint64(ai)
	case ai == 24 && len(b) >= 1:
		n, b = uint64(b[0]), b[1:]
	case ai == 25 && len(b) >= 2:
		n, b = uint64(binary.BigEndian.Uint16(b)), b[2:]
	case ai == 26 && len(b) >= 4:
		n, b = uint64(binary.BigEndian.Uint32(b)), b[4:]
	case ai == 27 && len(b) >= 8:
		n, b = binary.BigEndian.Uint64(b), b[8:]
	default:
		return nil, nil, errCBOR
	}
	switch major {
	case 0:
		if n > 1<<62 {
			return nil, nil, errCBOR
		}
		return int64(n), b, nil
	case 1:
		if n > 1<<62 {
			return nil, nil, errCBOR
		}
		return -1 - int64(n), b, nil
	case 2, 3:
		if n > uint64(len(b)) {
			return nil, nil, errCBOR
		}
		v := b[:n]
		if major == 3 {
			return string(v), b[n:], nil
		}
		return append([]byte(nil), v...), b[n:], nil
	case 4:
		if n > uint64(len(b)) {
			return nil, nil, errCBOR
		}
		arr := make([]any, 0, n)
		for i := uint64(0); i < n; i++ {
			var v any
			var err error
			if v, b, err = cborDecode(b, depth+1); err != nil {
				return nil, nil, err
			}
			arr = append(arr, v)
		}
		return arr, b, nil
	case 5:
		if n > uint64(len(b)) {
			return nil, nil, errCBOR
		}
		m := make(map[any]any, n)
		for i := uint64(0); i < n; i++ {
			var k, v any
			var err error
			if k, b, err = cborDecode(b, depth+1); err != nil {
				return nil, nil, err
			}
			if v, b, err = cborDecode(b, depth+1); err != nil {
				return nil, nil, err
			}
			switch k.(type) {
			case int64, string:
				m[k] = v
			default:
				return nil, nil, errCBOR
			}
		}
		return m, b, nil
	case 6: // 标签：忽略标签本身
		return cborDecode(b, depth+1)
	case 7:
		switch ai {
		case 20:
			return false, b, nil
		case 21:
			return true, b, nil
		case 22, 23:
			return nil, b, nil
		case 25, 26, 27:
			return nil, b, nil // 浮点数：WebAuthn 用不到
		}
	}
	return nil, nil, errCBOR
}

// coseKey 解析 COSE 公钥，返回 Go 公钥和算法
func coseKey(raw []byte) (any, int64, error) {
	v, _, err := cborDecode(raw, 0)
	if err != nil {
		return nil, 0, err
	}
	m, okM := v.(map[any]any)
	if !okM {
		return nil, 0, errCBOR
	}
	kty, _ := m[int64(1)].(int64)
	alg, _ := m[int64(3)].(int64)
	bytesOf := func(k int64) []byte { b, _ := m[k].([]byte); return b }
	switch {
	case kty == 2 && alg == -7: // EC2 P-256
		if crv, _ := m[int64(-1)].(int64); crv != 1 {
			return nil, 0, errors.New("只支持 P-256 曲线")
		}
		x, y := bytesOf(-2), bytesOf(-3)
		if len(x) != 32 || len(y) != 32 {
			return nil, 0, errors.New("EC 公钥长度不对")
		}
		pub, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), append(append([]byte{4}, x...), y...))
		if err != nil {
			return nil, 0, errors.New("EC 公钥无效")
		}
		return pub, alg, nil
	case kty == 3 && alg == -257: // RSA
		nb, eb := bytesOf(-1), bytesOf(-2)
		if len(nb) < 256 || len(eb) == 0 || len(eb) > 4 {
			return nil, 0, errors.New("RSA 公钥无效（至少 2048 位）")
		}
		e := 0
		for _, c := range eb {
			e = e<<8 | int(c)
		}
		if e < 3 || e%2 == 0 {
			return nil, 0, errors.New("RSA 公钥无效")
		}
		return &rsa.PublicKey{N: new(big.Int).SetBytes(nb), E: e}, alg, nil
	case kty == 1 && alg == -8: // OKP Ed25519
		if crv, _ := m[int64(-1)].(int64); crv != 6 {
			return nil, 0, errors.New("只支持 Ed25519")
		}
		x := bytesOf(-2)
		if len(x) != ed25519.PublicKeySize {
			return nil, 0, errors.New("Ed25519 公钥长度不对")
		}
		return ed25519.PublicKey(x), alg, nil
	}
	return nil, 0, errors.New("不支持的公钥算法")
}

func verifyPasskeySig(pub any, alg int64, data, sig []byte) bool {
	h := sha256.Sum256(data)
	switch k := pub.(type) {
	case *ecdsa.PublicKey:
		return alg == -7 && ecdsa.VerifyASN1(k, h[:], sig)
	case *rsa.PublicKey:
		return alg == -257 && rsa.VerifyPKCS1v15(k, crypto.SHA256, h[:], sig) == nil
	case ed25519.PublicKey:
		return alg == -8 && ed25519.Verify(k, data, sig)
	}
	return false
}

type authData struct {
	rpHash [32]byte
	flags  byte
	count  uint32
	credID []byte
	cose   []byte
}

func parseAuthData(b []byte) (authData, error) {
	var a authData
	if len(b) < 37 {
		return a, errors.New("认证数据太短")
	}
	copy(a.rpHash[:], b[:32])
	a.flags, a.count = b[32], binary.BigEndian.Uint32(b[33:37])
	if a.flags&0x40 != 0 { // 带凭据数据（注册时）
		r := b[37:]
		if len(r) < 18 {
			return a, errors.New("凭据数据太短")
		}
		l := int(binary.BigEndian.Uint16(r[16:18]))
		r = r[18:]
		if l == 0 || l > 1023 || len(r) < l {
			return a, errors.New("凭据 ID 无效")
		}
		a.credID, r = r[:l], r[l:]
		_, rest, err := cborDecode(r, 0)
		if err != nil {
			return a, err
		}
		a.cose = r[:len(r)-len(rest)]
	}
	return a, nil
}

type clientData struct {
	Type        string `json:"type"`
	Challenge   string `json:"challenge"`
	Origin      string `json:"origin"`
	CrossOrigin bool   `json:"crossOrigin"`
}

// checkClientData 核对类型、挑战值、来源；返回取出的挑战
func checkClientData(raw []byte, typ, purpose, sessID string) (passkeyChal, error) {
	var cd clientData
	if json.Unmarshal(raw, &cd) != nil {
		return passkeyChal{}, errors.New("客户端数据格式错误")
	}
	if cd.Type != typ || cd.CrossOrigin {
		return passkeyChal{}, errors.New("客户端数据类型不对")
	}
	ch, okC := takePasskeyChal(cd.Challenge, purpose, sessID)
	if !okC {
		return ch, errors.New("验证已过期，请重试")
	}
	if !strings.EqualFold(cd.Origin, ch.origin) {
		return ch, errors.New("来源地址不一致")
	}
	return ch, nil
}

type pkResponse struct {
	ID       string `json:"id"`
	RawID    string `json:"rawId"`
	Type     string `json:"type"`
	Response struct {
		ClientDataJSON    string   `json:"clientDataJSON"`
		AttestationObject string   `json:"attestationObject"`
		Transports        []string `json:"transports"`
		AuthenticatorData string   `json:"authenticatorData"`
		Signature         string   `json:"signature"`
		UserHandle        string   `json:"userHandle"`
	} `json:"response"`
}

func unb64(s string) ([]byte, error) { return b64u.DecodeString(strings.TrimRight(s, "=")) }

// passkeyRegister 校验注册结果并保存
func (s *Server) passkeyRegister(sessID string, resp pkResponse) (passkeyStore, error) {
	cdj, err1 := unb64(resp.Response.ClientDataJSON)
	att, err2 := unb64(resp.Response.AttestationObject)
	raw, err3 := unb64(resp.RawID)
	if err1 != nil || err2 != nil || err3 != nil || resp.Type != "public-key" {
		return passkeyStore{}, errors.New("通行密钥数据格式错误")
	}
	ch, err := checkClientData(cdj, "webauthn.create", "register", sessID)
	if err != nil {
		return passkeyStore{}, err
	}
	v, _, err := cborDecode(att, 0)
	if err != nil {
		return passkeyStore{}, errors.New("认证数据格式错误")
	}
	m, _ := v.(map[any]any)
	adRaw, _ := m["authData"].([]byte)
	ad, err := parseAuthData(adRaw)
	if err != nil {
		return passkeyStore{}, err
	}
	if ad.rpHash != sha256.Sum256([]byte(ch.rpID)) {
		return passkeyStore{}, errors.New("域名不一致")
	}
	if ad.flags&0x01 == 0 || ad.flags&0x04 == 0 {
		return passkeyStore{}, errors.New("设备没有验证你的身份（需要指纹、面容或锁屏密码）")
	}
	if ad.credID == nil || string(ad.credID) != string(raw) {
		return passkeyStore{}, errors.New("凭据 ID 不一致")
	}
	_, alg, err := coseKey(ad.cose)
	if err != nil {
		return passkeyStore{}, err
	}
	p := s.passkeys()
	id := b64u.EncodeToString(raw)
	for _, c := range p.Creds {
		if c.ID == id {
			return passkeyStore{}, errors.New("这个通行密钥已经添加过")
		}
	}
	if len(p.Creds) >= passkeyMax {
		return passkeyStore{}, fmt.Errorf("最多添加 %d 个通行密钥", passkeyMax)
	}
	var tr []string
	for _, t := range resp.Response.Transports {
		if len(tr) < 8 && len(t) <= 20 {
			tr = append(tr, t)
		}
	}
	now := time.Now().Unix()
	p.Creds = append(p.Creds, passkeyCred{ID: id, Name: fmt.Sprintf("通行密钥 %d", len(p.Creds)+1), PublicKey: ad.cose, Alg: alg,
		SignCount: ad.count, RPID: ch.rpID, Origin: ch.origin, Transports: tr, CreatedAt: now})
	return p, s.savePasskeys(p)
}

// passkeyAssert 校验一次通行密钥签名（登录 / 再验证）
func (s *Server) passkeyAssert(purpose, sessID string, resp pkResponse) (passkeyCred, error) {
	cdj, err1 := unb64(resp.Response.ClientDataJSON)
	adRaw, err2 := unb64(resp.Response.AuthenticatorData)
	sig, err3 := unb64(resp.Response.Signature)
	raw, err4 := unb64(resp.RawID)
	if err1 != nil || err2 != nil || err3 != nil || err4 != nil || resp.Type != "public-key" {
		return passkeyCred{}, errors.New("通行密钥数据格式错误")
	}
	ch, err := checkClientData(cdj, "webauthn.get", purpose, sessID)
	if err != nil {
		return passkeyCred{}, err
	}
	id := b64u.EncodeToString(raw)
	p := s.passkeys()
	idx := -1
	for i, c := range p.Creds {
		if c.ID == id {
			idx = i
		}
	}
	if idx < 0 && s.store.ReadFailed(settingPasskeys) { // 说成已删除的话，人会去手机上把它删掉
		return passkeyCred{}, errors.New(dbDownText)
	}
	if idx < 0 {
		return passkeyCred{}, errors.New("这个通行密钥没有添加到本面板，或已被删除")
	}
	c := p.Creds[idx]
	if c.RPID != ch.rpID {
		return passkeyCred{}, errors.New("这个通行密钥属于另一个域名")
	}
	ad, err := parseAuthData(adRaw)
	if err != nil {
		return passkeyCred{}, err
	}
	if ad.rpHash != sha256.Sum256([]byte(ch.rpID)) {
		return passkeyCred{}, errors.New("域名不一致")
	}
	if ad.flags&0x01 == 0 || ad.flags&0x04 == 0 {
		return passkeyCred{}, errors.New("设备没有验证你的身份（需要指纹、面容或锁屏密码）")
	}
	pub, alg, err := coseKey(c.PublicKey)
	if err != nil || alg != c.Alg {
		return passkeyCred{}, errors.New("保存的公钥无效")
	}
	h := sha256.Sum256(cdj)
	if !verifyPasskeySig(pub, alg, append(append([]byte{}, adRaw...), h[:]...), sig) {
		return passkeyCred{}, errors.New("签名校验失败")
	}
	if (ad.count != 0 || c.SignCount != 0) && ad.count <= c.SignCount {
		return passkeyCred{}, errors.New("签名计数异常：这个通行密钥可能被复制过，请删除后重新添加")
	}
	c.SignCount, c.LastUsedAt = ad.count, time.Now().Unix()
	p.Creds[idx] = c
	_ = s.savePasskeys(p)
	return c, nil
}

func (s *Server) passkeyGetOptions(r *http.Request, purpose, sessID string, allow bool) map[string]any {
	rp, _ := rpOf(r)
	o := map[string]any{"challenge": newPasskeyChal(r, purpose, sessID), "timeout": 120000, "rpId": rp, "userVerification": "required"}
	if allow {
		list := []any{}
		for _, c := range s.passkeys().Creds {
			if c.RPID == rp {
				x := map[string]any{"type": "public-key", "id": c.ID}
				if len(c.Transports) > 0 {
					x["transports"] = c.Transports
				}
				list = append(list, x)
			}
		}
		o["allowCredentials"] = list
	}
	return o
}

// passkeyLoginHTML 经典登录页上的"使用通行密钥登录"按钮：只有这个域名添加过通行密钥时才显示
func (s *Server) passkeyLoginHTML(r *http.Request) string {
	_, org := rpOf(r)
	found := false
	for _, c := range s.passkeys().Creds {
		if strings.EqualFold(c.Origin, org) {
			found = true
		}
	}
	if !found || passkeyUsable(r) != nil {
		return ""
	}
	return passkeyLoginSnippet
}

const passkeyLoginSnippet = `<div class="mt-4 space-y-3" id="passkey-login-box" hidden>
                <div class="flex items-center gap-3 text-xs text-theme-secondary"><span class="flex-1 border-t border-theme-light"></span><span>或</span><span class="flex-1 border-t border-theme-light"></span></div>
                <button type="button" id="passkey-login" class="flex items-center justify-center w-full px-4 py-2 rounded-md border border-theme-light text-theme-main hover:bg-theme-inner transition-colors">
                    <i class="ti ti-fingerprint mr-2"></i><span>使用通行密钥登录</span>
                </button>
            </div>
<script>(function(){
if(!window.isSecureContext||!window.PublicKeyCredential||!navigator.credentials)return;
var box=document.getElementById("passkey-login-box"),btn=document.getElementById("passkey-login");box.hidden=false;
function ub(s){s=s.replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u.buffer}
function eb(a){var s="",u=new Uint8Array(a);for(var i=0;i<u.length;i++)s+=String.fromCharCode(u[i]);return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")}
function say(m,t){if(typeof notice==="function")notice(m,t);else alert(m)}
function post(u,b){return fetch(u,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)}).then(function(r){return r.json()})}
var busy=false;
btn.addEventListener("click",function(){if(busy)return;busy=true;btn.disabled=true;
post("/api/admin/v1/auth/passkey-login/options",{}).then(function(r){
 if(!r.success||!r.data||!r.data.options)throw new Error(r.message||"暂时无法使用通行密钥登录，请用密码登录");
 var o=r.data.options;return navigator.credentials.get({publicKey:{challenge:ub(o.challenge),timeout:o.timeout,rpId:o.rpId,userVerification:o.userVerification||"required"}})
}).then(function(c){if(!c)throw new Error("未完成通行密钥验证");var p=c.response,rem=document.getElementById("rememberDevice");
 var resp={id:c.id,rawId:eb(c.rawId),type:c.type,response:{clientDataJSON:eb(p.clientDataJSON),authenticatorData:eb(p.authenticatorData),signature:eb(p.signature)}};
 if(p.userHandle)resp.response.userHandle=eb(p.userHandle);
 return post("/api/admin/v1/auth/passkey-login/verify",{response:resp,rememberDevice:!!(rem&&rem.checked)})
}).then(function(r){if(!r.success)throw new Error(r.message||"通行密钥登录失败");say("登录成功，正在进入后台","success");
 var q=new URLSearchParams(location.search).get("redirect")||"";location.href=(q.charAt(0)==="/"&&q.charAt(1)!=="/"&&q.charAt(1)!=="\\")?q:"/admin/dashboard"
}).catch(function(e){say(e&&e.name==="NotAllowedError"?"已取消或超时，可重试":(e&&e.message)||"通行密钥登录失败","warning")}).then(function(){busy=false;btn.disabled=false})});
})();</script>`

func readPkResponse(r *http.Request) (pkResponse, bool, error) {
	var b struct {
		Response json.RawMessage `json:"response"`
		Remember bool            `json:"rememberDevice"`
	}
	if err := readJSON(r, &b); err != nil || len(b.Response) == 0 {
		return pkResponse{}, false, errors.New("请求格式错误")
	}
	var p pkResponse
	if json.Unmarshal(b.Response, &p) != nil {
		return pkResponse{}, false, errors.New("请求格式错误")
	}
	return p, b.Remember, nil
}

func (s *Server) passkeyRoutes(m *http.ServeMux, a func(string, http.HandlerFunc)) {
	list := func(w http.ResponseWriter) {
		ok(w, map[string]any{"passkeys": passkeyView(s.passkeys()), "max": passkeyMax})
	}
	a("GET /api/admin/v1/auth/passkeys", func(w http.ResponseWriter, r *http.Request) { list(w) })
	a("POST /api/admin/v1/auth/passkeys/actions/start", func(w http.ResponseWriter, r *http.Request) {
		if err := passkeyUsable(r); err != nil {
			fail(w, 400, "PASSKEY_UNAVAILABLE", err.Error())
			return
		}
		if s.needReauth(w, r) {
			return
		}
		p := s.passkeys()
		if len(p.Creds) >= passkeyMax {
			fail(w, 400, "PASSKEY_LIMIT", fmt.Sprintf("最多添加 %d 个通行密钥", passkeyMax))
			return
		}
		if p.UserID == "" {
			p.UserID = b64u.EncodeToString([]byte(randHex(16)))
			_ = s.savePasskeys(p)
		}
		rp, _ := rpOf(r)
		ex := []any{}
		for _, c := range p.Creds {
			if c.RPID == rp {
				ex = append(ex, map[string]any{"type": "public-key", "id": c.ID})
			}
		}
		name := cutUTF8(s.site().Name, 40)
		if name == "" {
			name = "Nodelux"
		}
		opts := map[string]any{
			"challenge": newPasskeyChal(r, "register", s.currentSession(r).ID),
			"rp":        map[string]any{"name": name, "id": rp},
			"user":      map[string]any{"id": p.UserID, "name": "admin", "displayName": name + " 管理员"},
			"pubKeyCredParams": []any{map[string]any{"type": "public-key", "alg": -7}, map[string]any{"type": "public-key", "alg": -8},
				map[string]any{"type": "public-key", "alg": -257}},
			"timeout": 120000, "attestation": "none", "excludeCredentials": ex,
			"authenticatorSelection": map[string]any{"residentKey": "required", "requireResidentKey": true, "userVerification": "required"},
		}
		ok(w, map[string]any{"options": opts})
	})
	a("POST /api/admin/v1/auth/passkeys", func(w http.ResponseWriter, r *http.Request) {
		resp, _, err := readPkResponse(r)
		if err != nil {
			fail(w, 400, "BAD_REQUEST", err.Error())
			return
		}
		if s.needReauth(w, r) {
			return
		}
		p, err := s.passkeyRegister(s.currentSession(r).ID, resp)
		if err != nil {
			s.audit(r, "passkey_add_failed", map[string]any{"reason": err.Error()})
			fail(w, 400, "PASSKEY_INVALID", err.Error())
			return
		}
		s.audit(r, "passkey_added", map[string]any{"rpId": p.Creds[len(p.Creds)-1].RPID})
		s.securityEvent("twoFactorChange", "已添加通行密钥", "后台新增了一个可用来登录的通行密钥（来源 IP "+clientIP(r)+"），不是你操作的请立即删除并修改密码")
		okMsg(w, "已添加通行密钥", map[string]any{"passkeys": passkeyView(p), "max": passkeyMax})
	})
	a("PATCH /api/admin/v1/auth/passkeys/{id}", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Name string `json:"name"`
		}
		_ = readJSON(r, &b)
		n := strings.TrimSpace(safeText(b.Name))
		if n == "" || utf8.RuneCountInString(n) > 40 {
			fail(w, 400, "INVALID_NAME", "名称 1～40 个字")
			return
		}
		p := s.passkeys()
		found := false
		for i := range p.Creds {
			if p.Creds[i].ID == r.PathValue("id") {
				p.Creds[i].Name, found = n, true
			}
		}
		if !found {
			fail(w, 404, "NOT_FOUND", "通行密钥不存在")
			return
		}
		if saveFailed(w, s.savePasskeys(p)) {
			return
		}
		okMsg(w, "已保存", map[string]any{"passkeys": passkeyView(p), "max": passkeyMax})
	})
	a("DELETE /api/admin/v1/auth/passkeys/{id}", func(w http.ResponseWriter, r *http.Request) {
		p := s.passkeys()
		var keep []passkeyCred
		for _, c := range p.Creds {
			if c.ID != r.PathValue("id") {
				keep = append(keep, c)
			}
		}
		if len(keep) == len(p.Creds) {
			fail(w, 404, "NOT_FOUND", "通行密钥不存在")
			return
		}
		p.Creds = keep
		if saveFailed(w, s.savePasskeys(p)) {
			return
		}
		s.audit(r, "passkey_deleted", nil)
		s.securityEvent("twoFactorChange", "已删除通行密钥", "后台删除了一个通行密钥（来源 IP "+clientIP(r)+"）")
		okMsg(w, "已删除", map[string]any{"passkeys": passkeyView(p), "max": passkeyMax})
	})

	// 身份再验证
	a("POST /api/admin/v1/auth/reauth/passkey/options", func(w http.ResponseWriter, r *http.Request) {
		if !s.hasPasskeys() {
			fail(w, 400, "PASSKEY_NONE", "还没有添加通行密钥")
			return
		}
		ok(w, map[string]any{"options": s.passkeyGetOptions(r, "reauth", s.currentSession(r).ID, true)})
	})
	a("POST /api/admin/v1/auth/reauth/passkey", func(w http.ResponseWriter, r *http.Request) {
		resp, _, err := readPkResponse(r)
		if err != nil {
			fail(w, 400, "BAD_REQUEST", err.Error())
			return
		}
		sess := s.currentSession(r)
		if _, err := s.passkeyAssert("reauth", sess.ID, resp); err != nil {
			s.audit(r, "reauth_failed", map[string]any{"method": "passkey", "reason": err.Error()})
			fail(w, 400, "REAUTH_INVALID", err.Error())
			return
		}
		exp := time.Now().Add(reauthTTL)
		reauthMu.Lock()
		reauthMap[sess.ID] = exp
		reauthMu.Unlock()
		ok(w, map[string]any{"fresh": true, "expiresAt": exp.UTC().Format(time.RFC3339)})
	})

	// 登录（不需要登录状态，受登录入口和登录限流保护）
	m.HandleFunc("POST /api/admin/v1/auth/passkey-login/options", s.requireEntry(func(w http.ResponseWriter, r *http.Request) {
		if !sameOrigin(r) {
			legacyFail(w, 403, "ORIGIN_MISMATCH", "请求来源不一致")
			return
		}
		if err := passkeyUsable(r); err != nil || !s.hasPasskeys() {
			legacyFail(w, 200, "PASSKEY_UNAVAILABLE", "暂时无法使用通行密钥登录，请用密码登录")
			return
		}
		if !s.loginLimit.allow(clientIP(r)) {
			legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
			return
		}
		legacyOK(w, map[string]any{"options": s.passkeyGetOptions(r, "login", "", false)})
	}))
	m.HandleFunc("POST /api/admin/v1/auth/passkey-login/verify", s.requireEntry(func(w http.ResponseWriter, r *http.Request) {
		if !sameOrigin(r) {
			legacyFail(w, 403, "ORIGIN_MISMATCH", "请求来源不一致")
			return
		}
		ip := clientIP(r)
		if !s.loginLimit.allow(ip) {
			s.accountLocked(ip)
			legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
			return
		}
		resp, remember, err := readPkResponse(r)
		if err != nil {
			legacyFail(w, 400, "BAD_REQUEST", err.Error())
			return
		}
		a, err := s.adminAuth()
		if err != nil || a.PasswordHash == "" {
			legacyFail(w, 200, "FIRST_LOGIN_REQUIRED", "首次登录需使用登录码")
			return
		}
		if !s.loginLimit.take(ip, loginMax) {
			legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
			return
		}
		if _, err := s.passkeyAssert("login", "", resp); err != nil {
			s.loginFailed(ip)
			s.audit(r, "passkey_login_failed", map[string]any{"reason": err.Error()})
			legacyFail(w, 200, "PASSKEY_INVALID", err.Error())
			return
		}
		s.loginLimit.reset(ip)
		if err := s.startSession(w, r, remember); err != nil {
			legacyFail(w, 500, "INTERNAL", "创建会话失败")
			return
		}
		s.audit(r, "passkey_login", nil)
		legacyOK(w, map[string]any{"accessToken": "cookie", "forceChangePassword": a.ForceChange})
	}))
}
