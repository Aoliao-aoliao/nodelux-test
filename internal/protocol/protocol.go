// Package protocol 是主控与探针共用的消息格式。
// Stat 的 JSON 字段与前端期望的 node.stat 完全一致，主控收到后原样转发给浏览器。
package protocol

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
)

var Version = "0.3.8"

// FeatureUpgrade 探针支持面板在线下发升级（0.3.0 起）。
const FeatureUpgrade = "upgrade"

// FeaturePanelSwitch 探针支持在线切换上报地址（0.3.6 起）。
const FeaturePanelSwitch = "panel_switch"

// PanelSwitch 面板要求探针改连新的面板地址；探针先验证新地址能连上再切换。
type PanelSwitch struct {
	URL string `json:"url"`
}

type PanelSwitchResult struct {
	URL   string `json:"url" max:"2048"`
	OK    bool   `json:"ok"`
	Error string `json:"error,omitempty"`
}

// FeatureDiag 探针支持手动诊断 TCPing / iperf3 和取消任务（0.3.1 起）。
const FeatureDiag = "diag"

// FeaturePassive 探针支持被动模式：在本机端口监听，由面板来连（0.3.2 起）。
const FeaturePassive = "passive"

// FeatureExec 探针有"允许面板运行脚本"开关，并能在本机执行面板下发的脚本（0.3.3 起）。
// 开关只能在节点上打开（nlxa exec on / 安装时 NODELUX_ALLOW_EXEC=1），面板只能要求关闭。
const FeatureExec = "exec"

// ModeSwitch 面板通知探针切换通信模式："active"（探针连面板）或 "passive"（监听 Port 等面板来连）。
type ModeSwitch struct {
	Mode string `json:"mode"`
	Port int    `json:"port,omitempty"`
}

// PassiveAuth 旧的被动模式握手（探针 0.3.7 及更早，新的见 passive.go）：面板先取一次性随机数，再用通信密钥对它签名，密钥本身不在网络上传输。
func PassiveAuth(key, nonce string) string {
	m := hmac.New(sha256.New, []byte(key))
	m.Write([]byte("nodelux-passive:" + nonce))
	return hex.EncodeToString(m.Sum(nil))
}

// Envelope 是探针与主控之间 WebSocket 上的每一条消息。
type Envelope struct {
	T   string          `json:"t"`             // hello / stat / config / ping / pong
	Seq uint64          `json:"seq,omitempty"` // 递增序号
	TS  int64           `json:"ts,omitempty"`  // 毫秒时间戳
	D   json.RawMessage `json:"d,omitempty"`
}

// Hello 是探针连上后的首包。
type Hello struct {
	Version         string   `json:"version"`
	Hostname        string   `json:"hostname"`
	MachineID       string   `json:"machineId"` // 本机唯一 ID，重装时据此找回原节点
	OS              string   `json:"os"`
	Arch            string   `json:"arch"`
	Platform        string   `json:"platform"`
	PlatformVersion string   `json:"platformVersion"`
	Kernel          string   `json:"kernel"`
	Virtualization  string   `json:"virtualization"`
	CPUModel        string   `json:"cpuModel"`
	CPUCores        int      `json:"cpuCores"`
	IPv4            string   `json:"ipv4"`
	IPv6            string   `json:"ipv6"`
	PublicIPOff     bool     `json:"publicIpOff,omitempty"`      // nlxa public-ip off：面板也不要用来源地址当公网地址
	Panel           string   `json:"panel,omitempty" max:"2048"` // 探针当前使用的面板地址
	Features        []string `json:"features,omitempty"`         // 探针支持的能力，如 "upgrade"
	AllowExec       *bool    `json:"allowExec,omitempty"`        // 运行脚本开关的当前状态（支持 FeatureExec 时才有）
	AutoUpgrade     *bool    `json:"autoUpgrade,omitempty"`      // 在节点上用 nlxa 设过自动升级时带上，面板随之更新
	Execs           []string `json:"execs,omitempty"`            // 正在跑、或跑完但结果还没送到的脚本编号
}

// ExecReq 面板要探针在本机执行一段脚本（执行方式见 ScriptRunner）。
type ExecReq struct {
	ID         string `json:"id"`
	Script     string `json:"script"`
	TimeoutSec int    `json:"timeoutSec"`
	MaxOutput  int    `json:"maxOutput"` // 输出最多保留的字节数
}

// MaxExecOutput 脚本输出经探针最多带回这么多字节：结果要装进一条 WebSocket 消息（上限 4MB），留足余量。
const MaxExecOutput = 900 << 10

// ExecResult 脚本执行结果。面板收到后回 exec_ack，探针没等到就在重连后再送一次。
type ExecResult struct {
	ID        string `json:"id"`
	ExitCode  int    `json:"exitCode"`
	Output    string `json:"output"`
	Truncated bool   `json:"truncated"`
	TimedOut  bool   `json:"timedOut"`
	Denied    bool   `json:"denied"` // 本机没允许运行脚本
	Error     string `json:"error,omitempty"`
}

// ExecState 探针运行脚本开关变化后上报。
type ExecState struct {
	AllowExec bool `json:"allowExec"`
}

// Config 由主控下发。
type Config struct {
	IntervalMs int      `json:"intervalMs"`
	Devices    []string `json:"devices,omitempty"` // 手动指定计入流量的网卡；为空则自动选择
}

type CPU struct {
	Multi        float64   `json:"multi"`  // 0~1
	Single       []float64 `json:"single"` // 每核 0~1
	Model        string    `json:"model"`
	Cores        int       `json:"cores"`
	CoresLogical int       `json:"cores_logical,omitempty"`
}

type MemInfo struct {
	Used        uint64  `json:"used"`
	Total       uint64  `json:"total"`
	UsedPercent float64 `json:"usedPercent"`
	Available   uint64  `json:"available"`
}

type Mem struct {
	Virtual MemInfo `json:"virtual"`
	Swap    MemInfo `json:"swap"`
}

type InOut struct {
	In  uint64 `json:"in"`
	Out uint64 `json:"out"`
}

type Connections struct {
	TCPTotal       int `json:"tcp_total"`
	TCPEstablished int `json:"tcp_established"`
	TCPListen      int `json:"tcp_listen"`
	UDPTotal       int `json:"udp_total"`
}

type NetDevice struct {
	Delta InOut `json:"delta"`
	Total InOut `json:"total"`
}

type DeviceSelection struct {
	Source   string `json:"source"`               // auto / manual / auto-fallback
	Selected string `json:"selected" max:"65536"` // 计入流量的网卡，逗号分隔；截短了流量会少算
}

type Net struct {
	Delta           InOut                `json:"delta"` // 字节/秒
	Total           InOut                `json:"total"` // 开机以来累计字节
	Connections     Connections          `json:"connections"`
	Devices         map[string]NetDevice `json:"devices,omitempty"`
	DeviceSelection *DeviceSelection     `json:"deviceSelection,omitempty"`
}

type Host struct {
	Hostname             string `json:"hostname,omitempty"`
	Uptime               uint64 `json:"uptime"`
	BootTime             uint64 `json:"bootTime,omitempty"`
	Procs                uint64 `json:"procs,omitempty"`
	OS                   string `json:"os,omitempty"`
	Platform             string `json:"platform"`
	PlatformFamily       string `json:"platformFamily,omitempty"`
	PlatformVersion      string `json:"platformVersion"`
	KernelVersion        string `json:"kernelVersion,omitempty"`
	KernelArch           string `json:"kernelArch,omitempty"`
	VirtualizationSystem string `json:"virtualizationSystem"`
	VirtualizationRole   string `json:"virtualizationRole"`
}

// Inodes 分区 inode 用量。
type Inodes struct {
	Total       uint64  `json:"total"`
	Used        uint64  `json:"used"`
	Free        uint64  `json:"free"`
	UsedPercent float64 `json:"used_percent"`
}

type DiskSummary struct {
	Total       uint64  `json:"total"`
	Used        uint64  `json:"used"`
	Free        uint64  `json:"free"`
	UsedPercent float64 `json:"usedPercent"`
	Source      string  `json:"source"`
}

type FullestDisk struct {
	Mount   string  `json:"mount"`
	Percent float64 `json:"percent"`
	Used    uint64  `json:"used"`
	Total   uint64  `json:"total"`
	Free    uint64  `json:"free"`
	MountID string  `json:"mountId"`
}

type DiskBasic struct {
	Used        uint64  `json:"used"`
	Total       uint64  `json:"total"`
	Free        uint64  `json:"free"`
	UsedPercent float64 `json:"usedPercent"`
	Inodes      *Inodes `json:"inodes,omitempty"`
}

type DiskItem struct {
	Device  string  `json:"device"`
	Mount   string  `json:"mount"`
	FSType  string  `json:"fstype"`
	Used    uint64  `json:"used"`
	Total   uint64  `json:"total"`
	Free    uint64  `json:"free"`
	Percent float64 `json:"percent"`
	Inodes  *Inodes `json:"inodes,omitempty"`
}

type DiskDisplay struct {
	Device    string    `json:"device"`
	Mount     string    `json:"mount"`
	FSType    string    `json:"fstype"`
	Total     uint64    `json:"total"`
	Used      uint64    `json:"used"`
	Free      uint64    `json:"free"`
	Available uint64    `json:"available"`
	Percent   float64   `json:"percent"`
	Inodes    any       `json:"inodes"`
	Idx       int       `json:"_idx"`
	IsAlert   bool      `json:"isAlert"`
	Raw       *DiskItem `json:"raw,omitempty"`
}

type DiskIODelta struct {
	Read      uint64  `json:"read_bytes_per_sec"`
	Write     uint64  `json:"write_bytes_per_sec"`
	ReadIOPS  float64 `json:"read_iops"`
	WriteIOPS float64 `json:"write_iops"`
	IOPS      float64 `json:"iops"`
	AwaitMs   float64 `json:"await_ms"`
}

type DiskIOTotal struct {
	ReadBytes   uint64 `json:"read_bytes"`
	WriteBytes  uint64 `json:"write_bytes"`
	ReadCount   uint64 `json:"read_count"`
	WriteCount  uint64 `json:"write_count"`
	ReadTimeMs  uint64 `json:"read_time_ms"`
	WriteTimeMs uint64 `json:"write_time_ms"`
}

type DiskIODevice struct {
	Delta DiskIODelta `json:"delta"`
	Total DiskIOTotal `json:"total"`
}

type DiskIO struct {
	Delta   DiskIODelta             `json:"delta"`
	Total   DiskIOTotal             `json:"total"`
	Devices map[string]DiskIODevice `json:"devices,omitempty"`
}

type LoadItem struct {
	Detail  string  `json:"detail"`
	Label   string  `json:"label"`
	Message string  `json:"message"`
	State   string  `json:"state"`
	Unit    string  `json:"unit"`
	Value   float64 `json:"value"`
}

type LoadStatus struct {
	CPU    LoadItem  `json:"cpu"`
	IO     *LoadItem `json:"io,omitempty"`
	Memory *LoadItem `json:"memory,omitempty"`
}

// SensorState 没有数据的诊断项（风扇、GPU 等）统一结构。
type SensorState struct {
	Items   []any  `json:"items"`
	Message string `json:"message"`
	State   string `json:"state"`
}

// Pressure Linux PSI（/proc/pressure）。
type Pressure struct {
	SomeAvg10  float64 `json:"some_avg10"`
	SomeAvg60  float64 `json:"some_avg60"`
	SomeAvg300 float64 `json:"some_avg300"`
	SomeTotal  uint64  `json:"some_total"`
	FullAvg10  float64 `json:"full_avg10"`
	FullAvg60  float64 `json:"full_avg60"`
	FullAvg300 float64 `json:"full_avg300"`
	FullTotal  uint64  `json:"full_total"`
	Message    string  `json:"message"`
	State      string  `json:"state"`
}

type TempSensor struct {
	SensorKey   string  `json:"sensor_key"`
	Temperature float64 `json:"temperature_c"`
}

type TempSensors struct {
	State   string       `json:"state"`
	Message string       `json:"message"`
	Items   []TempSensor `json:"items"`
}

type TCPRetrans struct {
	State          string  `json:"state"`
	Message        string  `json:"message"`
	RatePct        float64 `json:"rate_pct"`
	RetransmitSegs uint64  `json:"retransmit_segs"`
	OutSegs        uint64  `json:"out_segs"`
}

type Process struct {
	Name   string  `json:"name"`
	PID    int32   `json:"pid"`
	CPUPct float64 `json:"cpu_pct"`
	MemPct float64 `json:"mem_pct"`
}

type TopProcesses struct {
	State string    `json:"state"`
	Items []Process `json:"items"`
}

type Diagnostics struct {
	LoadStatus         *LoadStatus          `json:"load_status,omitempty"`
	TemperatureSensors *TempSensors         `json:"temperature_sensors,omitempty"`
	TCPRetrans         *TCPRetrans          `json:"tcp_retrans,omitempty"`
	TopProcesses       *TopProcesses        `json:"top_processes,omitempty"`
	FanSensors         *SensorState         `json:"fan_sensors,omitempty"`
	GPU                *SensorState         `json:"gpu,omitempty"`
	Pressure           map[string]*Pressure `json:"pressure,omitempty"`
}

// Stat 一次采样。
type Stat struct {
	CPU          CPU           `json:"cpu"`
	Load         [3]float64    `json:"load"`
	Mem          Mem           `json:"mem"`
	Net          Net           `json:"net"`
	Host         Host          `json:"host"`
	Uptime       uint64        `json:"uptime"`
	Disk         *DiskBasic    `json:"disk,omitempty"`
	Disks        []DiskItem    `json:"disks,omitempty"`
	DisksDisplay []DiskDisplay `json:"disksDisplay,omitempty"`
	DisksOther   []DiskDisplay `json:"disksOther"`
	DiskSummary  *DiskSummary  `json:"diskSummary"`
	FullestDisk  *FullestDisk  `json:"fullestDisk"`
	DiskIO       *DiskIO       `json:"diskio,omitempty"`
	Diagnostics  *Diagnostics  `json:"diagnostics,omitempty"`
	ObservedAt   int64         `json:"observedAt,omitempty"`
	Offline      bool          `json:"offline"`
	Version      string        `json:"version,omitempty"`
	Capabilities []string      `json:"capabilities,omitempty"`
}

// Upgrade 面板下发升级：探针从自己连接的面板下载 /nodelux/agent/<File>，校验 SHA256 后替换自身并重启。
type Upgrade struct {
	ReqID   string `json:"reqId"`
	Version string `json:"version"`
	File    string `json:"file"`
	SHA256  string `json:"sha256"`
}

// UpgradeResult 升级结果（成功时探针随后重启，新版本重新连上）。
type UpgradeResult struct {
	ReqID string `json:"reqId"`
	From  string `json:"from"`
	To    string `json:"to"`
	OK    bool   `json:"ok"`
	Error string `json:"error,omitempty"`
}
