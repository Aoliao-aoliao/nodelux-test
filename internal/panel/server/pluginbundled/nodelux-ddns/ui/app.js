"use strict";
// 域名解析（DDNS）页面：Token 状态卡 + 绑定列表与行内操作。
(function () {
  var app = document.getElementById("app");
  var ST = {
    ok: ["正常", "success"], standby: ["备用中", "info"], syncing: ["同步中", "info"], waiting: ["等待节点上报", "warning"],
    failing: ["写入失败，重试中", "warning"], attention: ["需处理", "error"], paused: ["已暂停", "info"]
  };
  var state = { data: null, nodes: [], filter: "" };

  function el(tag, attrs) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), v);
      else if (k === "value") e.value = v;
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(e, x); }); return; }
    e.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
  }
  function ago(ms) {
    if (!ms) return "";
    var s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return "刚刚";
    if (s < 3600) return Math.round(s / 60) + " 分钟前";
    if (s < 86400) return Math.round(s / 3600) + " 小时前";
    return Math.round(s / 86400) + " 天前";
  }
  function msg(r) { return (r && r.json && r.json.message) || "操作失败"; }
  function call(method, path, body, query) {
    return NodeluxPlugin.api(method, path, { body: body, query: query || null }).then(function (r) {
      if (r.status >= 200 && r.status < 300 && r.json && r.json.success) return r.json.data;
      var e = new Error(msg(r)); e.code = r.json && r.json.errorCode; throw e;
    });
  }
  function toastErr(e) { NodeluxPlugin.toast(e.message || String(e), "error"); }

  // ---------- 弹窗 ----------
  function modal(title, subtitle, body, buttons) {
    var box = el("div", { class: "ds-modal" });
    var close = function () { box.remove(); };
    var foot = el("div", { class: "ds-modal__foot" });
    buttons.forEach(function (b) {
      var btn = el("button", { class: "ds-btn " + (b.cls || "") }, b.text);
      btn.addEventListener("click", function () {
        if (!b.run) return close();
        btn.disabled = true;
        Promise.resolve(b.run()).then(function (keep) { btn.disabled = false; if (keep !== false) close(); }, function (e) { btn.disabled = false; toastErr(e); });
      });
      foot.append(btn);
    });
    box.append(el("div", { class: "ds-modal__panel" },
      el("div", { class: "ds-modal__head" }, el("div", null, el("h3", { class: "ds-modal__title" }, title), subtitle ? el("p", { class: "ds-modal__subtitle" }, subtitle) : null)),
      el("div", { class: "ds-modal__body" }, body), foot));
    box.addEventListener("mousedown", function (e) { if (e.target === box) close(); });
    document.body.append(box);
    return close;
  }
  function field(label, input, help) {
    return el("label", { class: "ds-field" }, el("span", { class: "ds-label" }, label), input, help ? el("span", { class: "ds-help" }, help) : null);
  }
  function nodeSelect(value, allowNone, exclude) {
    var s = el("select", { class: "ds-select" });
    if (allowNone) s.append(el("option", { value: "" }, "不设置"));
    state.nodes.forEach(function (n) {
      if (exclude && n.sid === exclude) return;
      var addr = [n.ipv4, n.ipv6].filter(Boolean).join(" / ");
      s.append(el("option", { value: n.sid, selected: n.sid === value ? true : null }, n.name + (n.online ? "" : "（离线）") + (addr ? " · " + addr : "")));
    });
    if (value != null) s.value = value || "";
    return s;
  }

  // 选了顶不上的备用节点（没有同类型公网地址、已停用）时，在下拉框下面写明
  function standbyHint(standby, type) {
    var box = el("span", { class: "ds-help ddns-warn" });
    var show = function () {
      var n = state.nodes.filter(function (x) { return x.sid === standby.value; })[0];
      var text = (n && n.standbyWarning && n.standbyWarning[type()]) || "";
      box.textContent = text;
      box.hidden = !text;
    };
    standby.addEventListener("change", show);
    show();
    return { box: box, show: show };
  }

  // ---------- Token ----------
  function tokenDialog() {
    var inp = el("input", { class: "ds-input ds-mono", type: "password", placeholder: "粘贴 Cloudflare API Token", autocomplete: "off" });
    modal(state.data.token.configured ? "更换 Cloudflare Token" : "设置 Cloudflare Token", "验证通过后加密保存在主控，页面与接口只显示末 4 位",
      el("div", { class: "ds-stack" },
        field("API Token", inp, "Cloudflare「我的个人资料 → API 令牌 → 创建令牌」，用「编辑区域 DNS」模板，再补上「区域 · 区域 · 读取」权限"),
        el("div", { class: "ds-alert ds-alert--info" }, "因 Token 或权限暂停的记录，保存后会自动恢复。")),
      [{ text: "取消", cls: "ds-btn--ghost" }, { text: "验证并保存", cls: "ds-btn--primary", run: function () {
        return call("PUT", "/token", { token: inp.value }).then(function (d) {
          NodeluxPlugin.toast("已保存" + (d.zones != null ? "，能管理 " + d.zones + " 个域名" : "") + (d.resumed ? "，已恢复 " + d.resumed + " 条记录" : ""), "success");
          load();
        });
      } }]);
    setTimeout(function () { inp.focus(); }, 0);
  }
  function tokenCard(d) {
    var t = d.token;
    var test = el("button", { class: "ds-btn ds-btn--sm", onclick: function () {
      test.disabled = true;
      call("POST", "/token/test").then(function (r) { test.disabled = false; NodeluxPlugin.toast(r.message, r.ok ? "success" : "error"); }, function (e) { test.disabled = false; toastErr(e); });
    } }, "测试");
    var clear = el("button", { class: "ds-btn ds-btn--sm ds-btn--danger", disabled: d.total > 0 ? true : null, title: d.total > 0 ? "还有绑定在用：先解绑全部记录" : null, onclick: function () {
      NodeluxPlugin.confirm({ title: "清除 Cloudflare Token", content: "清除后不能再同步，Cloudflare 上的记录不受影响。确定？", danger: true, confirmText: "清除" }).then(function (yes) {
        if (yes) call("DELETE", "/token").then(function () { NodeluxPlugin.toast("已清除", "success"); load(); }, toastErr);
      });
    } }, "清除 Token");
    return el("div", { class: "ds-card" },
      el("div", { class: "ds-toolbar" },
        el("div", null, el("h3", { class: "ds-card__title" }, "Cloudflare API Token"),
          el("p", { class: "ds-card__desc", style: "margin:0" }, t.configured ? "已设置 · 末 4 位 " + t.last4 + " · 加密保存在主控，页面与接口不显示明文" : "还没有设置：域名要托管在 Cloudflare，先创建 API Token")),
        el("div", { class: "ds-row" }, t.configured ? test : null, el("button", { class: "ds-btn ds-btn--sm " + (t.configured ? "" : "ds-btn--primary"), onclick: tokenDialog }, t.configured ? "更换" : "设置 Token"), t.configured ? clear : null)));
  }

  // ---------- 新增绑定 ----------
  function addDialog() {
    var sid = nodeSelect(state.nodes[0] ? state.nodes[0].sid : "", false);
    var standby = nodeSelect("", true);
    var name = el("input", { class: "ds-input ds-mono", placeholder: "home.example.com" });
    var type = el("select", { class: "ds-select" }, el("option", { value: "A" }, "A（跟随 IPv4）"), el("option", { value: "AAAA" }, "AAAA（跟随 IPv6）"));
    var create = el("input", { type: "checkbox", class: "ds-checkbox" });
    var zone = el("input", { class: "ds-input ds-mono", placeholder: "32 位十六进制" });
    var zoneBox = el("div", { hidden: true }, field("zone ID（32 位十六进制）", zone, "Cloudflare 域名「概述」页右侧的「区域 ID」"));
    var zoneToggle = el("button", { class: "ds-btn ds-btn--ghost ds-btn--sm", type: "button", onclick: function () { zoneBox.hidden = !zoneBox.hidden; } }, "手动填写 zone ID（Token 没有区域读取权限时）");
    var pv = el("div", { class: "ds-help" }, "填好后点「预览」核对。");
    var hint = standbyHint(standby, function () { return type.value; });
    type.addEventListener("change", hint.show);
    var input = function () { return { sid: sid.value, standbySid: standby.value || null, recordName: name.value.trim(), recordType: type.value, zoneId: zone.value.trim() || undefined, create: create.checked }; };
    var last = null;
    var preview = function () {
      pv.replaceChildren(el("span", { class: "ds-muted" }, "正在向 Cloudflare 查询…"));
      return call("POST", "/bindings/preview", input()).then(function (p) {
        last = p;
        if (!p.exists) create.checked = create.checked || false;
        pv.replaceChildren(el("div", { class: "ds-grid-kv ds-small" },
          el("span", { class: "ds-muted" }, "域名"), el("span", { class: "ds-mono" }, p.zoneName || p.zoneId),
          el("span", { class: "ds-muted" }, "Cloudflare 现值"), el("span", { class: "ds-mono" }, p.exists ? p.current + (p.proxied ? "（已代理）" : "") : "没有这条记录"),
          el("span", { class: "ds-muted" }, "节点地址"), el("span", { class: "ds-mono" }, p.address || "暂时没有可用地址"),
          el("span", { class: "ds-muted" }, "绑定后"), el("span", null, !p.exists ? (create.checked ? "新建记录并写入 " + (p.address || "-") : "需要勾选「新建这条记录」") : p.willWrite ? "改写为 " + p.willWrite : "内容已一致"),
          p.standbyWarning ? [el("span", { class: "ds-muted" }, "备用节点"), el("span", { class: "ddns-warn" }, p.standbyWarning)] : null));
        return p;
      }, function (e) { last = null; pv.replaceChildren(el("div", { class: "ds-alert ds-alert--error" }, e.message)); throw e; });
    };
    create.addEventListener("change", function () { if (last) preview().catch(function () {}); });
    modal("新增绑定", "记录内容跟随节点的公网地址自动更新；只改内容，不改代理、TTL 和备注",
      el("div", { class: "ds-stack" },
        field("节点", sid, "记录跟随的主节点，只写入合法公网地址"),
        field("备用节点（可选）", [standby, hint.box], "主节点不可用满 3 分钟切到备用，恢复稳定 10 分钟切回；A 记录要求备用有公网 IPv4，AAAA 要求有 IPv6"),
        field("记录名", name, "完整域名，自动匹配所属域名"),
        field("记录类型", type),
        el("label", { class: "ds-row" }, create, el("span", null, "新建这条记录（Cloudflare 没有时；不代理、TTL 自动）")),
        zoneToggle, zoneBox,
        el("div", { class: "ds-label" }, "绑定预览"), pv),
      [{ text: "取消", cls: "ds-btn--ghost" }, { text: "预览", run: function () { return preview().then(function () { return false; }, function () { return false; }); } },
        { text: "绑定", cls: "ds-btn--primary", run: function () {
          return call("POST", "/bindings", input()).then(function (r) { NodeluxPlugin.toast(r.message, r.binding.standbyWarning ? "warning" : "success"); load(); });
        } }]);
  }

  // ---------- 行内操作 ----------
  function editDialog(b) {
    var sid = nodeSelect(b.sid, false);
    var standby = nodeSelect(b.standbySid || "", true);
    var swap = el("button", { class: "ds-btn ds-btn--ghost ds-btn--sm", type: "button", disabled: b.standbySid ? null : true, onclick: function () {
      var a = sid.value; sid.value = standby.value; standby.value = a;
      hint.show();
    } }, "主备对调");
    var hint = standbyHint(standby, function () { return b.recordType; });
    modal("修改节点", b.recordName + "（" + b.recordType + "）",
      el("div", { class: "ds-stack" }, field("节点", sid), field("备用节点（可选）", [standby, hint.box]), swap),
      [{ text: "取消", cls: "ds-btn--ghost" }, { text: "保存", cls: "ds-btn--primary", run: function () {
        return call("PUT", "/bindings/" + b.id, { sid: sid.value, standbySid: standby.value || null }).then(function (r) { NodeluxPlugin.toast(r.message, r.binding.standbyWarning ? "warning" : "success"); load(); });
      } }]);
  }
  function resumeDialog(b) {
    call("POST", "/bindings/" + b.id + "/resume", {}, { dryRun: 1 }).then(function (p) {
      modal("恢复自动更新", b.recordName + "（" + b.recordType + "）",
        el("div", { class: "ds-stack" },
          b.reason ? el("div", { class: "ds-alert ds-alert--warning" }, "暂停原因：" + b.reason) : null,
          el("div", { class: "ds-grid-kv ds-small" },
            el("span", { class: "ds-muted" }, "Cloudflare 现值"), el("span", { class: "ds-mono" }, p.remote),
            el("span", { class: "ds-muted" }, "将写入"), el("span", { class: "ds-mono" }, p.willWrite || "不用改")),
          p.willWrite ? el("p", { class: "ds-help" }, "确认后会覆盖 Cloudflare 上的外部改动。") : null),
        [{ text: "取消", cls: "ds-btn--ghost" }, { text: "恢复", cls: "ds-btn--primary", run: function () {
          return call("POST", "/bindings/" + b.id + "/resume", {}).then(function (r) { NodeluxPlugin.toast(r.message, r.ok ? "success" : "error"); load(); });
        } }]);
    }, toastErr);
  }
  function menu(b) {
    var list = el("div", { class: "ds-menu__list", hidden: true });
    var wrap = el("div", { class: "ds-menu" }, el("button", { class: "ds-btn ds-btn--ghost ds-btn--sm", "aria-label": "更多", onclick: function (e) {
      e.stopPropagation();
      document.querySelectorAll(".ds-menu__list").forEach(function (x) { if (x !== list) x.hidden = true; });
      list.hidden = !list.hidden;
    } }, "⋮"), list);
    if (!b.paused && b.status !== "paused" && b.status !== "attention") list.append(el("button", { class: "ds-menu__item", onclick: function () {
      list.hidden = true;
      call("POST", "/bindings/" + b.id + "/pause", {}).then(function (r) { NodeluxPlugin.toast(r.message, "success"); load(); }, toastErr);
    } }, "暂停自动更新"));
    list.append(el("button", { class: "ds-menu__item ds-menu__item--danger", onclick: function () {
      list.hidden = true;
      NodeluxPlugin.confirm({ title: "解绑 " + b.recordName, content: "解绑后不再自动更新这条记录，Cloudflare 上的 DNS 记录保留。确定？", danger: true, confirmText: "解绑" }).then(function (yes) {
        if (yes) call("DELETE", "/bindings/" + b.id).then(function (r) { NodeluxPlugin.toast(r.message, "success"); load(); }, toastErr);
      });
    } }, "解绑（Cloudflare 记录保留）"));
    return wrap;
  }
  function row(b) {
    var s = ST[b.status] || [b.status, "info"];
    var sync = el("button", { class: "ds-btn ds-btn--sm", onclick: function () {
      sync.disabled = true;
      call("POST", "/bindings/" + b.id + "/sync", {}).then(function (r) { NodeluxPlugin.toast(r.message, r.ok ? "success" : "error"); load(); }, function (e) { sync.disabled = false; toastErr(e); });
    } }, "立即同步");
    var stopped = b.status === "paused" || b.status === "attention";
    return el("tr", null,
      el("td", { "data-label": "记录" }, el("div", { class: "ds-stack-tight" }, el("span", { class: "ddns-name ds-mono", title: b.recordName }, b.recordName), el("span", { class: "ds-badge" }, b.recordType))),
      el("td", { "data-label": "节点" }, el("div", { class: "ds-stack-tight" },
        el("span", null, b.nodeName, b.activeNode === "primary" && b.standbySid ? el("span", { class: "ds-muted ds-small" }, "（生效）") : null),
        b.standbySid ? el("span", { class: "ds-muted ds-small" }, "备用：" + b.standbyName + (b.activeNode === "standby" ? "（生效）" : "")) : null,
        b.standbyWarning ? el("span", { class: "ds-help ddns-warn" }, b.standbyWarning) : null)),
      el("td", { "data-label": "已确认内容 / 节点地址" }, el("div", { class: "ds-stack-tight" },
        el("span", { class: "ds-mono" }, b.confirmed || "-"),
        b.nodeAddress && b.nodeAddress !== b.confirmed ? el("span", { class: "ds-mono ds-muted ds-small" }, "→ " + b.nodeAddress) : null,
        b.lastCheckedAt ? el("span", { class: "ds-muted ds-small" }, ago(b.lastCheckedAt) + "查询") : null)),
      el("td", { "data-label": "状态" }, el("div", { class: "ds-stack-tight" },
        el("span", { class: "ds-badge ds-badge--" + s[1] }, s[0]),
        b.reason ? el("span", { class: "ds-help" }, b.reason) : null)),
      el("td", { "data-label": "", class: "ddns-actions" }, el("div", { class: "ds-row" },
        stopped ? el("button", { class: "ds-btn ds-btn--sm ds-btn--primary", onclick: function () { resumeDialog(b); } }, "恢复") : sync,
        el("button", { class: "ds-btn ds-btn--sm ds-btn--ghost", onclick: function () { editDialog(b); } }, "修改节点"),
        menu(b))));
  }

  function render() {
    var d = state.data;
    if (state.filter && !d.counts[state.filter]) state.filter = ""; // 这个状态已经没有记录了
    var filter = el("select", { class: "ds-select", style: "width:auto", onchange: function () { state.filter = filter.value; render(); } },
      el("option", { value: "" }, "全部状态（" + d.total + "）"),
      Object.keys(ST).map(function (k) { return d.counts[k] ? el("option", { value: k, selected: state.filter === k ? true : null }, ST[k][0] + "（" + d.counts[k] + "）") : null; }));
    var rows = d.bindings.filter(function (b) { return !state.filter || b.status === state.filter; });
    app.replaceChildren(
      tokenCard(d),
      el("div", { class: "ds-toolbar" },
        el("div", { class: "ds-row" }, el("h3", { class: "ds-card__title", style: "margin:0" }, "记录"), filter),
        el("button", { class: "ds-btn ds-btn--primary", disabled: d.token.configured ? null : true, title: d.token.configured ? null : "先设置 Cloudflare Token", onclick: addDialog }, "新增绑定")),
      rows.length ? el("div", { class: "ds-table-wrap" }, el("table", { class: "ds-table ddns-table" },
        el("thead", null, el("tr", null, ["记录", "节点", "已确认内容 / 节点地址", "状态", ""].map(function (h) { return el("th", null, h); }))),
        el("tbody", null, rows.map(row))))
        : el("div", { class: "ds-card ds-muted ds-small" }, d.total ? "没有这个状态的记录" : "还没有绑定。节点接入并在线后，点右上角「新增绑定」把子域名绑定到节点。"),
      el("p", { class: "ds-help" }, "面板每 60 秒扫描一次节点地址；需处理、恢复和主备切换会经通知规则「插件：域名解析（DDNS）」发送。"));
    app.hidden = false;
  }

  function load() {
    return Promise.all([call("GET", "/overview"), call("GET", "/nodes")]).then(function (x) {
      state.data = x[0]; state.nodes = x[1]; render();
    }, function (e) { app.replaceChildren(el("div", { class: "ds-alert ds-alert--error" }, e.message)); app.hidden = false; });
  }
  document.addEventListener("click", function () { document.querySelectorAll(".ds-menu__list").forEach(function (x) { x.hidden = true; }); });
  NodeluxPlugin.ready().then(load, load);
  setInterval(function () { if (!document.querySelector(".ds-modal")) load(); }, 30000);
})();
