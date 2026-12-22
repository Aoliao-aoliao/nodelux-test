package server

// 节点详情页（经典前台）里管理员才能看到的"手动诊断"标签：TCPing 与 iperf3。
// 页面逻辑在 /js/stat-manual-diagnosis-tab.js（点开标签时按需加载），这里只提供它要用的元素。

const diagTabButton = `
            <button type="button" id="manual-diagnosis-tab"
                class="nav-tab"
                data-tab="manual-diagnosis" role="tab" aria-controls="manual-diagnosis-panel"
                aria-selected="false" tabindex="-1">
                <i class="ti ti-stethoscope" aria-hidden="true"></i>
                <span>手动诊断</span>
            </button>`

const diagTabPanel = `<div id="manual-diagnosis-panel" class="tab-panel hidden" role="tabpanel" aria-labelledby="manual-diagnosis-tab">
<style>
#manual-diagnosis-root .md-input{width:100%;padding:.45rem .6rem;border-radius:.5rem;font-size:.85rem}
#manual-diagnosis-root .md-label{display:block;font-size:.75rem;margin-bottom:.25rem}
#manual-diagnosis-root .md-grid{display:grid;gap:.75rem;grid-template-columns:repeat(auto-fit,minmax(130px,1fr))}
#manual-diagnosis-root .md-stat{padding:.6rem .75rem;border-radius:.6rem}
#manual-diagnosis-root .md-stat b{display:block;font-size:1rem;margin-top:.15rem;font-variant-numeric:tabular-nums}
#manual-diagnosis-root pre{white-space:pre-wrap;word-break:break-all;font-size:.75rem;max-height:320px;overflow:auto;padding:.75rem;border-radius:.5rem}
</style>
<div id="manual-diagnosis-root" class="space-y-4">
  <div class="flex flex-wrap gap-2" role="tablist" aria-label="诊断工具">
    <button type="button" data-md-nav="tcping" class="px-3 py-1.5 text-sm rounded border border-transparent bg-theme-small text-theme-secondary"><i class="ti ti-plug-connected"></i> TCPing</button>
    <button type="button" data-md-nav="iperf3" class="px-3 py-1.5 text-sm rounded border border-transparent bg-theme-small text-theme-secondary"><i class="ti ti-gauge"></i> iperf3 带宽</button>
  </div>

  <section data-md-section="tcping" class="card glass-card p-4 space-y-4">
    <div>
      <h3 class="text-base font-medium text-theme-main">TCPing</h3>
      <p class="text-xs text-theme-secondary mt-1">由这台节点的探针连续建立 TCP 连接，测量到目标的握手延迟。</p>
    </div>
    <div class="md-grid">
      <label style="grid-column:span 2"><span class="md-label text-theme-secondary">目标（域名或 IP，可写 host:port）</span>
        <input id="nq-diag-host" class="md-input bg-theme-small text-theme-main border border-theme-light" placeholder="例如 baidu.com" autocomplete="off"></label>
      <label><span class="md-label text-theme-secondary">端口</span>
        <input id="nq-diag-port" type="number" min="1" max="65535" value="443" class="md-input bg-theme-small text-theme-main border border-theme-light"></label>
      <label><span class="md-label text-theme-secondary">次数</span>
        <input id="nq-diag-count" type="number" min="1" max="100" value="10" class="md-input bg-theme-small text-theme-main border border-theme-light"></label>
      <label><span class="md-label text-theme-secondary">超时（秒）</span>
        <input id="nq-diag-timeout" type="number" min="1" max="10" value="3" class="md-input bg-theme-small text-theme-main border border-theme-light"></label>
    </div>
    <div class="flex flex-wrap items-center gap-2" data-md-slot="tcping-actions-extra">
      <button type="button" id="nq-diag-run" class="px-4 py-1.5 text-sm font-medium rounded bg-theme-small text-theme-main border border-theme-light hover-theme-inner">开始测试</button>
      <button type="button" id="nq-diag-cancel" class="hidden px-3 py-1.5 text-sm rounded bg-theme-small text-theme-secondary border border-theme-light">取消</button>
      <span id="nq-diag-status" class="text-xs text-theme-secondary"></span>
    </div>
    <div id="nq-diag-error" class="hidden text-sm text-red-500"></div>
    <div class="md-grid">
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">成功 / 总数</span><b class="text-theme-main"><span id="nq-diag-success">--</span> / <span id="nq-diag-total">--</span></b></div>
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">成功率 %</span><b id="nq-diag-rate" class="text-theme-main">--</b></div>
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">平均 ms</span><b id="nq-diag-avg" class="text-theme-main">--</b></div>
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">最小 ms</span><b id="nq-diag-min" class="text-theme-main">--</b></div>
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">最大 ms</span><b id="nq-diag-max" class="text-theme-main">--</b></div>
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">耗时</span><b id="nq-diag-duration" class="text-theme-main">--</b></div>
    </div>
    <pre id="nq-diag-details" class="bg-theme-small text-theme-main">--</pre>
  </section>

  <section data-md-section="iperf3" class="card glass-card p-4 space-y-4">
    <div>
      <h3 class="text-base font-medium text-theme-main">iperf3 带宽测试</h3>
      <p class="text-xs text-theme-secondary mt-1">节点作为客户端连接你指定的 iperf3 服务器测带宽。节点上需要先安装 iperf3（如 <code>apt install iperf3</code>）。</p>
    </div>
    <div class="md-grid">
      <label style="grid-column:span 2"><span class="md-label text-theme-secondary">iperf3 服务器地址</span>
        <span class="flex gap-1"><input id="md-iperf3-host" class="md-input bg-theme-small text-theme-main border border-theme-light" placeholder="例如 iperf.example.com" autocomplete="off">
        <button type="button" id="md-iperf3-host-toggle" class="px-2 rounded bg-theme-small text-theme-secondary border border-theme-light" aria-label="隐藏或显示地址"><i id="md-iperf3-host-toggle-icon" class="ti ti-eye text-base"></i></button></span></label>
      <label><span class="md-label text-theme-secondary">端口</span>
        <input id="md-iperf3-port" type="number" min="1" max="65535" value="5201" class="md-input bg-theme-small text-theme-main border border-theme-light"></label>
      <label><span class="md-label text-theme-secondary">时长（秒）</span>
        <input id="md-iperf3-count" type="number" min="1" max="3600" value="10" class="md-input bg-theme-small text-theme-main border border-theme-light"></label>
      <label><span class="md-label text-theme-secondary">并行数</span>
        <input id="md-iperf3-parallel" type="number" min="1" max="10" value="1" class="md-input bg-theme-small text-theme-main border border-theme-light"></label>
      <label><span class="md-label text-theme-secondary">协议</span>
        <select id="md-iperf3-protocol" class="md-input bg-theme-small text-theme-main border border-theme-light"><option value="tcp">TCP</option><option value="udp">UDP</option></select></label>
    </div>
    <div class="flex flex-wrap items-center gap-4 text-sm text-theme-main">
      <label class="inline-flex items-center gap-2"><input type="checkbox" id="md-iperf3-reverse"> 反向（测下载）</label>
      <label id="md-iperf3-confirm-long-wrap" class="hidden inline-flex items-center gap-2"><input type="checkbox" id="md-iperf3-confirm-long"> 我确认要跑超过 60 秒的测试</label>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" id="md-iperf3-run" class="px-4 py-1.5 text-sm font-medium rounded bg-theme-small text-theme-main border border-theme-light hover-theme-inner">开始测试</button>
      <button type="button" id="md-iperf3-cancel" class="hidden px-3 py-1.5 text-sm rounded bg-theme-small text-theme-secondary border border-theme-light">取消</button>
      <span id="md-iperf3-status" class="text-xs text-theme-secondary"></span>
    </div>
    <div id="md-iperf3-error" class="hidden text-sm text-red-500"></div>
    <div class="md-grid">
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">总带宽</span><b id="md-iperf3-total" class="text-theme-main">--</b></div>
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">最小 / 平均 / 最大</span><b class="text-theme-main"><span id="md-iperf3-min">--</span> / <span id="md-iperf3-avg">--</span> / <span id="md-iperf3-max">--</span></b></div>
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">传输量</span><b id="md-iperf3-transfer" class="text-theme-main">--</b></div>
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">重传</span><b id="md-iperf3-retr" class="text-theme-main">--</b></div>
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">协议 / 区间</span><b class="text-theme-main"><span id="md-iperf3-proto-show">--</span> · <span id="md-iperf3-interval">--</span></b></div>
      <div class="md-stat bg-theme-small"><span class="text-xs text-theme-secondary">结果 / 耗时</span><b class="text-theme-main"><span id="md-iperf3-success">--</span> · <span id="md-iperf3-duration">--</span></b></div>
    </div>
    <div class="flex gap-3 text-sm">
      <button type="button" id="md-iperf3-view-chart" class="text-theme-main">图表</button>
      <button type="button" id="md-iperf3-view-raw" class="text-theme-secondary">原始数据</button>
    </div>
    <div id="md-iperf3-view-chart-panel" class="space-y-3">
      <div id="md-iperf3-chart" style="height:240px;width:100%"></div>
      <table class="w-full text-sm text-theme-main"><thead><tr class="text-xs text-theme-secondary text-left"><th class="py-1 pr-3">区间（秒）</th><th class="py-1 pr-3">带宽</th><th class="py-1 pr-3">传输量</th></tr></thead>
      <tbody id="md-iperf3-table"><tr><td class="py-2 pr-3 text-theme-secondary" colspan="3">--</td></tr></tbody></table>
    </div>
    <div id="md-iperf3-view-raw-panel" class="hidden"><pre id="md-iperf3-raw" class="bg-theme-small text-theme-main">--</pre></div>
  </section>
</div>
</div>`
