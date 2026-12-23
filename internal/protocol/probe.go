package protocol

import "encoding/json"

// 网络质量探测：面板下发任务（t="probes"），探针每轮执行后上报（t="probe"）。

// HTTPProbe HTTP 服务检测参数（与后台 probe_config 一致）。
type HTTPProbe struct {
	URL             string            `json:"url"`
	Method          string            `json:"method"`
	Headers         map[string]string `json:"headers,omitempty"`
	Body            string            `json:"body,omitempty"`
	BodyType        string            `json:"bodyType,omitempty"`       // json / text
	ExpectedStatus  []int             `json:"expectedStatus,omitempty"` // 空 = 任意 2xx
	AssertOperator  string            `json:"assertOperator,omitempty"` // contains / not_contains
	AssertValue     string            `json:"assertValue,omitempty"`
	FollowRedirects bool              `json:"followRedirects"`
	TLSSkipVerify   bool              `json:"tlsSkipVerify"`
	TimeoutSec      int               `json:"timeoutSec"`
}

// ProbeTask 一个探测目标。
type ProbeTask struct {
	ID     string     `json:"id"`
	Type   string     `json:"type"` // tcping / ping / http
	Host   string     `json:"host,omitempty"`
	Port   int        `json:"port,omitempty"`
	Family string     `json:"family,omitempty"` // auto / ipv4 / ipv6
	HTTP   *HTTPProbe `json:"http,omitempty"`
}

// ProbeConfig 探测调度参数与任务列表。
type ProbeConfig struct {
	IntervalSec int         `json:"intervalSec"` // 每轮间隔
	Count       int         `json:"count"`       // 每轮每个目标发几次
	TimeoutSec  int         `json:"timeoutSec"`  // 单次超时
	GapMs       int         `json:"gapMs"`       // 同一目标两次之间的间隔
	Concurrency int         `json:"concurrency"` // 同时探测的目标数
	Tasks       []ProbeTask `json:"tasks"`
}

// ProbeResult 一个目标一轮的结果。延迟单位毫秒，未成功时为 nil。
type ProbeResult struct {
	ID          string   `json:"id"`
	At          int64    `json:"at"` // 秒
	Sent        int      `json:"sent"`
	Recv        int      `json:"recv"`
	Avg         *float64 `json:"avg"`
	Min         *float64 `json:"min"`
	Max         *float64 `json:"max"`
	StatusCode  int      `json:"statusCode,omitempty"`
	FailureKind string   `json:"failureKind,omitempty"` // timeout / refused / dns / unreachable / status / assertion / tls / family / no_ipv6（本机没有 IPv6，不算丢包）
	Error       string   `json:"error,omitempty"`
	Address     string   `json:"address,omitempty"` // 实际连接的 IP
}

// ProbeReport 一轮上报。
type ProbeReport struct {
	Round   int64         `json:"round"` // 本轮开始时间（秒）
	Results []ProbeResult `json:"results"`
}

// Shift 把结果里的时间整体移动 sec 秒（探针机器的时钟不准时用）。
func (r *ProbeReport) Shift(sec int64) {
	if sec == 0 {
		return
	}
	r.Round += sec
	for i := range r.Results {
		r.Results[i].At += sec
	}
}

// ProbeRun 后台"立即测试"：面板让指定探针马上跑一次，结果原样带回 ReqID。
type ProbeRun struct {
	ReqID string    `json:"reqId"`
	Task  ProbeTask `json:"task"`
	Count int       `json:"count"`
}

type ProbeRunResult struct {
	ReqID  string      `json:"reqId"`
	Result ProbeResult `json:"result"`
}

// AgentTask 面板下发的一次性任务（t="task"）：mtr 路由检测 / unlock 流媒体检测。
// 探针执行完回 t="task_result"。
type AgentTask struct {
	ID         string          `json:"id"`
	Kind       string          `json:"kind"`
	Params     json.RawMessage `json:"params"`
	TimeoutSec int             `json:"timeoutSec"`
}

type AgentTaskResult struct {
	ID     string          `json:"id"`
	Status string          `json:"status"` // done / failed
	Result json.RawMessage `json:"result,omitempty"`
	Error  string          `json:"error,omitempty"`
}

// MTRParams 路由检测参数。
type MTRParams struct {
	Host    string `json:"host"`
	Count   int    `json:"count"`   // 每跳发几次，1–30
	Family  string `json:"family"`  // auto / ipv4 / ipv6
	MaxHops int    `json:"maxHops"` // 默认 30
}

type MTRHop struct {
	Hop    int      `json:"hop"`
	Host   string   `json:"host"` // 回应的 IP，无回应为 "*"
	Sent   int      `json:"sent"`
	Recv   int      `json:"recv"`
	Loss   float64  `json:"lossPct"`
	Last   *float64 `json:"lastMs"`
	Avg    *float64 `json:"avgMs"`
	Best   *float64 `json:"bestMs"`
	Worst  *float64 `json:"worstMs"`
	StdDev *float64 `json:"stdDev"`
}

type MTRResult struct {
	Target   string   `json:"target"`
	Address  string   `json:"address"`
	Family   string   `json:"family"`
	Reached  bool     `json:"reached"`
	Hops     []MTRHop `json:"hops"`
	Started  int64    `json:"startedAt"`
	Finished int64    `json:"finishedAt"`
}

// UnlockParams 流媒体检测参数。
type UnlockParams struct {
	Services []string `json:"services"` // 为空 = 全部
	Family   string   `json:"family"`   // ipv4 / ipv6
}

type UnlockService struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Group  string `json:"group"`
	Status string `json:"status"` // unlocked / restricted / blocked / failed / network_error / unknown / ipv6_unsupported
	Region string `json:"region,omitempty"`
	Reason string `json:"reason,omitempty"`
}

type UnlockResult struct {
	Family    string          `json:"family"`
	CheckedAt int64           `json:"checkedAt"`
	Services  []UnlockService `json:"services"`
}
