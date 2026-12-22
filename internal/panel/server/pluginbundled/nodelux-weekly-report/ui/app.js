"use strict";
// 运行周报页面：发送设置概览、预览一份、最近 12 期报告。
(function () {
  var app = document.getElementById("app");
  var STATUS = {
    generating: ["生成中", "info"], sending: ["发送中", "info"], submitted: ["已发送", "success"], held: ["免打扰暂存", "warning"],
    "not-sent": ["没有发出", "warning"], failed: ["发送失败", "error"]
  };
  var REASONS = {
    "no-channel": "通知规则「插件：运行周报」没有开着的渠道", "rule-disabled": "通知规则「插件：运行周报」没有开启", "rule-missing": "没有找到通知规则「插件：运行周报」",
    "event-disabled": "通知规则里没有勾选这个事件", "internal-error": "通知没能提交，请看系统日志", skipped: "通知规则没有发送"
  };

  function el(tag, attrs) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (attrs[k] == null || attrs[k] === false) continue;
      if (k === "onclick") e.addEventListener("click", attrs[k]);
      else if (k === "text") e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(e, x); }); return; }
    e.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
  }
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  // 北京时间
  function bj(ms, withTime) {
    var d = new Date(ms + 8 * 3600 * 1000);
    var s = d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
    return withTime ? s + " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) : s;
  }
  function badge(st) { var s = STATUS[st] || [st, "info"]; return el("span", { class: "ds-badge ds-badge--" + s[1] }, s[0]); }
  function bytes(n, base) {
    if (n == null) return "-";
    base = base === 1000 ? 1000 : 1024;
    var u = ["B", "KB", "MB", "GB", "TB", "PB"], i = 0, v = Number(n);
    while (v >= base && i < u.length - 1) { v /= base; i++; }
    return (i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)) + " " + u[i];
  }
  function dur(sec) {
    sec = Math.round(sec || 0);
    if (sec < 60) return sec + " 秒";
    if (sec < 3600) return Math.round(sec / 60) + " 分钟";
    var h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return h + " 小时" + (m ? " " + m + " 分钟" : "");
  }
  function fail(r) { return (r && r.json && r.json.message) || "请求失败"; }
  function table(cols, rows, empty) {
    if (!rows.length) return el("p", { class: "ds-muted ds-small wr-flush" }, empty);
    return el("div", { class: "ds-table-wrap" }, el("table", { class: "ds-table wr-table" },
      el("thead", null, el("tr", null, cols.map(function (c) { return el("th", { class: c[2] || null }, c[0]); }))),
      el("tbody", null, rows.map(function (r) {
        return el("tr", null, cols.map(function (c) { return el("td", { "data-label": c[0], class: c[2] || null }, c[1](r)); }));
      }))));
  }

  // 一份报告的明细
  function detail(r) {
    return el("div", { class: "wr-detail" },
      el("pre", { class: "wr-summary ds-small" }, r.summary || ""),
      r.report ? [
        el("div", { class: "ds-label" }, "流量达到 " + r.report.traffic.threshold + "%（" + r.report.traffic.overTotal + " 台）"),
        table([["机器", function (x) { return el("span", { class: "wr-name", title: x.name }, x.name); }],
          ["已用 / 套餐", function (x) { return bytes(x.usedBytes, x.unitBase) + " / " + bytes(x.limitBytes, x.unitBase); }, "wr-num"],
          ["比例", function (x) { return x.percent + "%"; }, "wr-num"]], r.report.traffic.items, "没有"),
        el("div", { class: "ds-label" }, "掉线（" + r.report.uptime.outageNodes + " 台" + (r.report.uptime.availability == null ? "" : "，整体在线率 " + r.report.uptime.availability + "%") + "）"),
        table([["机器", function (x) { return el("span", { class: "wr-name", title: x.name }, x.name); }],
          ["掉线次数", function (x) { return x.outages; }, "wr-num"],
          ["离线时长", function (x) { return dur(x.offlineSeconds) + (x.ongoing ? "（仍离线）" : ""); }, "wr-num"]], r.report.uptime.items, "没有"),
        el("div", { class: "ds-label" }, r.report.expiry.days + " 天内到期（" + r.report.expiry.total + " 台）"),
        table([["机器", function (x) { return el("span", { class: "wr-name", title: x.name }, x.name); }],
          ["到期日", function (x) { return bj(x.expireAt); }, "wr-num"],
          ["", function (x) { return x.expired ? el("span", { class: "ds-badge ds-badge--error" }, "已过期") : x.days <= 0 ? "今天" : x.days + " 天后"; }, "wr-num"]], r.report.expiry.items, "没有")
      ] : null);
  }

  var previewBox = el("div");
  function doPreview(btn) {
    btn.disabled = true;
    previewBox.replaceChildren(el("p", { class: "ds-muted ds-small wr-flush" }, "正在生成…"));
    NodeluxPlugin.api("POST", "/preview").then(function (r) {
      btn.disabled = false;
      if (r.status !== 200) { previewBox.replaceChildren(el("div", { class: "ds-alert ds-alert--error" }, fail(r))); return; }
      previewBox.replaceChildren(el("div", { class: "ds-card" },
        el("div", { class: "ds-row wr-head" }, el("h3", { class: "ds-card__title wr-flush" }, "预览（截至现在，不保存、不发送）"),
          el("button", { class: "ds-btn ds-btn--ghost ds-btn--sm", onclick: function () { previewBox.replaceChildren(); } }, "收起")),
        detail({ summary: r.json.data.summary, report: r.json.data.report })));
    }, function (e) { btn.disabled = false; previewBox.replaceChildren(el("div", { class: "ds-alert ds-alert--error" }, e.message)); });
  }

  function showReport(key, row, holder) {
    if (holder.firstChild) { holder.replaceChildren(); return; }
    holder.replaceChildren(el("p", { class: "ds-muted ds-small" }, "加载中…"));
    NodeluxPlugin.api("GET", "/reports/" + encodeURIComponent(key)).then(function (r) {
      if (r.status !== 200) { holder.replaceChildren(el("div", { class: "ds-alert ds-alert--error" }, fail(r))); return; }
      holder.replaceChildren(detail(r.json.data));
    }, function (e) { holder.replaceChildren(el("div", { class: "ds-alert ds-alert--error" }, e.message)); });
  }

  function render(d) {
    var s = d.settings;
    var when = (s.frequency === "每天" ? "每天 " : "每" + s.weekday + " ") + pad(s.hour) + ":00（北京时间）";
    var pbtn = el("button", { class: "ds-btn ds-btn--primary", onclick: function () { doPreview(pbtn); } }, "预览一份");
    var list = el("div", { class: "ds-stack" });
    if (!d.reports.length) list.append(el("p", { class: "ds-muted ds-small wr-flush" }, "还没有发过报告。到了发送时刻会自动生成（首次安装或改设置后，从下一个发送时刻开始）。"));
    d.reports.forEach(function (r) {
      var holder = el("div");
      list.append(el("div", { class: "ds-card" },
        el("div", { class: "ds-row wr-head" },
          el("div", null, el("div", { class: "ds-label" }, bj(r.window.from) + " ~ " + bj(r.window.to)),
            el("div", { class: "ds-help" }, r.generatedAt ? "生成于 " + bj(r.generatedAt, true) : "", r.reason ? " · " + (REASONS[r.reason] || r.reason) : "")),
          el("div", { class: "ds-row" }, badge(r.status),
            el("button", { class: "ds-btn ds-btn--ghost ds-btn--sm", disabled: r.status === "generating" ? true : null, onclick: function () { showReport(r.key, r, holder); } }, "查看"))),
        holder));
    });
    app.replaceChildren(
      el("div", { class: "ds-card" },
        el("div", { class: "ds-row wr-head" },
          el("div", null, el("h2", { class: "ds-card__title" }, s.frequency === "每天" ? "运行日报" : "运行周报"),
            el("p", { class: "ds-card__desc wr-flush" }, "发送时间：" + when + " · 下一次：" + bj(d.nextAt, true))),
          pbtn),
        el("div", { class: "ds-grid-kv ds-small" },
          el("span", { class: "ds-muted" }, "流量提醒线"), el("span", null, "套餐的 " + s.trafficAlertPercent + "%"),
          el("span", { class: "ds-muted" }, "到期提醒"), el("span", null, s.expiryDays + " 天内到期或已过期")),
        el("p", { class: "ds-help" }, "频率、时刻和提醒线在「插件 → 已安装 → 运行周报 → 设置」修改；发不发、发到哪个渠道由通知规则「插件：运行周报」决定。")),
      previewBox,
      el("div", { class: "ds-label" }, "最近 12 期"),
      list);
    app.hidden = false;
  }

  function load() {
    NodeluxPlugin.api("GET", "/overview").then(function (r) {
      if (r.status !== 200) { app.replaceChildren(el("div", { class: "ds-alert ds-alert--error" }, fail(r))); app.hidden = false; return; }
      render(r.json.data);
    }, function (e) { app.replaceChildren(el("div", { class: "ds-alert ds-alert--error" }, e.message)); app.hidden = false; });
  }
  NodeluxPlugin.ready().then(load, load);
})();
