package server

import (
	"context"
	"math"
	"sync"
	"time"

	"nodelux/internal/panel/nq"
)

// 网络质量总览的计算和缓存。30 天的总览每条线路要读 720 行，节点多时算一次要几秒；
// 时间窗口是一格一格往前走的（1 小时视图每分钟走一格，30 天视图每小时走一格），窗口没动就不用重算。

// boardCell 一台节点对一个目标的数字，已经按显示的位数取整；NaN 是没有数据。
type boardCell struct {
	health string       // 每格一个字符，见 slotHealth
	slot   [][3]float32 // 每格的延迟、丢包、抖动
	all    [3]float32   // 整段的延迟、丢包、抖动
	peak   [3]float32   // 只算晚高峰
	max    float32
}

type boardCells map[string]map[string]*boardCell // 节点 → 目标

type boardKey struct {
	gran             string
	step, start, end int64
}

type boardEntry struct {
	mu   sync.Mutex // 同一个窗口同时只算一次
	used time.Time  // 由 boardCache.mu 保护
	at   time.Time
	full bool // 窗口结束已经超过 boardLate，晚到的上报也都进来了
	data boardCells
}

type boardCache struct {
	mu   sync.Mutex
	gen  int64 // 删过数据就换一批
	m    map[boardKey]*boardEntry
	seen map[string]time.Time // 24h 这些时间范围上次有人看是什么时候
}

const (
	boardKeep = 10 * time.Minute // 这么久没人看就扔掉
	boardMax  = 6
	boardLate = 90        // 秒
	boardWarm = time.Hour // 这段时间里有人看过的，窗口往前走以后先算好
)

func (c *boardCache) saw(rng string, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.seen == nil {
		c.seen = map[string]time.Time{}
	}
	c.seen[rng] = now
}

// RunBoards 提前算好有人在看的总览：节点多时现算要一到几秒，不让打开页面的人等。
func (s *Server) RunBoards(ctx context.Context) {
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-t.C:
			s.warmBoards(now)
		}
	}
}

func (s *Server) warmBoards(now time.Time) {
	c := &s.boards
	var rngs []string
	c.mu.Lock()
	for rng, at := range c.seen {
		if now.Sub(at) < boardWarm {
			rngs = append(rngs, rng)
		} else {
			delete(c.seen, rng)
		}
	}
	c.mu.Unlock()
	for _, rng := range rngs { // 1、6 小时的算得快，窗口又走得勤，不用提前算
		if spec, okR := specFor(rng, now.Unix()); okR && spec.slotSec >= 3600 {
			s.board(spec)
		}
	}
}

func (c *boardCache) entry(k boardKey, gen int64) *boardEntry {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.m == nil || c.gen != gen {
		c.m, c.gen = map[boardKey]*boardEntry{}, gen
	}
	now := time.Now()
	e := c.m[k]
	if e == nil {
		var old boardKey
		for x, o := range c.m {
			if now.Sub(o.used) > boardKeep {
				delete(c.m, x)
			} else if l := c.m[old]; l == nil || o.used.Before(l.used) {
				old = x
			}
		}
		if len(c.m) >= boardMax {
			delete(c.m, old)
		}
		e = &boardEntry{}
		c.m[k] = e
	}
	e.used = now
	return e
}

// board 全部节点（含私有的，给谁看由调用的地方筛）在一个窗口里的数字。
func (s *Server) board(spec boardSpec) boardCells {
	e := s.boards.entry(boardKey{spec.gran.Name, spec.slotSec, spec.start, spec.end}, s.nq.DataGen())
	e.mu.Lock()
	defer e.mu.Unlock()
	now := time.Now()
	late := now.Unix() < spec.end+boardLate
	if e.data != nil && (e.full || now.Sub(e.at) < respTTL || late && spec.slotSec >= 3600) { // 一格一小时的，最后一分钟晚几十秒补上看不出来
		return e.data
	}
	data, failed := boardCells{}, false
	servers, err := s.store.Servers()
	if err != nil {
		failed = true
	}
	for _, v := range servers { // 停用的也算上：重新启用时窗口可能还没动，不算的话最多要一小时后才看得到以前的数据
		ts, err := s.nq.Slots(spec.gran, v.SID, spec.start, spec.end, spec.slotSec, int(spec.slots))
		if err != nil {
			s.log.Warn("network board", "err", err)
			failed = true
			break
		}
		m := make(map[string]*boardCell, len(ts))
		for tid, x := range ts {
			m[tid] = newBoardCell(x)
		}
		data[v.SID] = m
	}
	if !failed {
		e.data, e.at, e.full = data, now, !late
	}
	return data
}

func rounded(p *float64, f func(float64) float64) float32 {
	if p == nil {
		return float32(math.NaN())
	}
	return float32(f(*p))
}

func newBoardCell(x *nq.Slots) *boardCell {
	three := func(a *nq.SlotSum) [3]float32 {
		return [3]float32{rounded(a.Lat(), r1), rounded(a.Loss(), r3), rounded(a.Jit(), r1)}
	}
	c := &boardCell{slot: make([][3]float32, len(x.Slot)), peak: three(&x.Peak)}
	var all nq.SlotSum
	var avgs []float64
	for i := range x.Slot {
		a := &x.Slot[i]
		c.slot[i] = three(a)
		all.Add(a)
		if v := a.Lat(); v != nil {
			avgs = append(avgs, *v)
		}
	}
	c.all, c.max = three(&all), rounded(all.Max, r1)
	usual := median(avgs) // 各时段的常态延迟（中位数），用于判断"突增"
	h := make([]byte, len(x.Slot))
	for i := range h {
		h[i] = slotHealth(&x.Slot[i], usual)
	}
	c.health = string(h)
	return c
}

// shown 缓存里的数字还原成接口要给的值：f 是当初取整的方法，没有数据是 null。
func shown(v float32, f func(float64) float64) any {
	if v != v {
		return nil
	}
	return f(float64(v))
}

// slotHealth 0 良好 / 1 延迟突增 / 2 丢包告警 / 3 丢包严重 / - 无数据。
func slotHealth(a *nq.SlotSum, usual *float64) byte {
	if a.Empty() {
		return '-'
	}
	if l := a.Loss(); l != nil {
		if *l >= lossCrit {
			return '3'
		}
		if *l >= lossWarn {
			return '2'
		}
	}
	if lat := a.Lat(); lat != nil && usual != nil && *lat > *usual*2 && *lat-*usual >= 30 {
		return '1'
	}
	return '0'
}
