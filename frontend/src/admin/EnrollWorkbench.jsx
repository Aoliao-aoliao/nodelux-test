import { useState, useRef, useEffect, useMemo, useCallback, Fragment } from "react";
import { HttpError as H, describeRequestError as d_2, resolveRequestError as c_1 } from "../app/http";
import { copyText as c_2 } from "../app/clipboard";
import { toast as n } from "../app/ui-core";
import {
  SegmentedControl,
  Badge,
  Button,
  Banner,
  Input,
  IconButton,
  Checkbox,
  Drawer,
  FormField,
  ChoiceGroup,
  NumberInput,
  Select,
  Switch,
  FormDrawerFooter,
  Textarea,
  ConfirmDialog,
  Card,
  approveDiscoveredNode,
  resetAgentDownloadMode,
  revokeEnrollment,
  getEnrollment,
  getEnrollmentNodes,
  getAutodiscoveryConfig,
  saveAutodiscoveryConfig,
  createEnrollment,
} from "./admin-core";
import { addLeaveGuard, navigate } from "./admin-router";
import "./admin";
const DEFAULT_LINUX_SCRIPT_URL =
  "https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/internal/agentinstall/install.sh";
const DEFAULT_WINDOWS_SCRIPT_URL =
  "https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/internal/agentinstall/install.ps1";
function trimTrailingSlash(n) {
  return String(n ?? "")
    .trim()
    .replace(/\/+$/, "");
}
function normalizeInstallScriptUrl(n) {
  const i = String(n ?? "").trim();
  if (!i || !/^https?:\/\//i.test(i)) {
    return DEFAULT_LINUX_SCRIPT_URL;
  }
  return i;
}
function normalizeHttpUrl(n) {
  const i = String(n ?? "").trim();
  if (!i || !/^https?:\/\//i.test(i)) {
    return "";
  }
  return i.replace(/\/+$/, "");
}
function isLocalUrl(n) {
  const i = normalizeHttpUrl(n);
  if (!i) {
    return false;
  }
  try {
    const l = new URL(i).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return (
      l === "localhost" || l.endsWith(".localhost") || /^127\./.test(l) || l === "::1" || l === "0.0.0.0"
    );
  } catch {
    return false;
  }
}
function publicPanelUrl(n) {
  const i = normalizeHttpUrl(n);
  if (!i || isLocalUrl(i)) {
    return "";
  }
  return i;
}
function windowsScriptUrl(n) {
  const i = normalizeInstallScriptUrl(n);
  if (/install-nodelux-agent\.sh$/i.test(i)) {
    return i.replace(/install-nodelux-agent\.sh$/i, "install-nodelux-agent.ps1");
  }
  return DEFAULT_WINDOWS_SCRIPT_URL;
}
function normalizeMode(mode) {
  if (
    String(mode ?? "")
      .trim()
      .toLowerCase() === "active"
  ) {
    return "active";
  }
  return "passive";
}
function normalizePort(port, i = 9999) {
  const a = Number(port);
  if (Number.isFinite(a)) {
    return Math.min(65535, Math.max(1, Math.trunc(a)));
  }
  return i;
}
function shellQuote(n) {
  return `'${String(n ?? "").replace(/'/g, "'\\''")}'`;
}
function powershellQuote(n) {
  return `'${String(n ?? "").replace(/'/g, "''")}'`;
}
// 安装脚本从服务器要连的面板地址下载：打开后台用的地址（比如内网 IP）服务器不一定访问得到
function installScriptFrom(panelUrl, installScriptUrl) {
  const i = normalizeHttpUrl(panelUrl);
  return i ? `${i}/nodelux/install-nodelux-agent.sh` : installScriptUrl;
}
// 地址里只有平常的字符时不加引号，命令短一点
function shellUrl(n) {
  return /^[\w:/.%~-]+$/.test(n) ? n : shellQuote(n);
}
// 放进 -Command "…" 里的地址：这几个字符在双引号里有别的意思
function powershellUrl(n) {
  return powershellQuote(String(n).replace(/["$`]/g, encodeURIComponent));
}
function linuxInstallCommand(n) {
  const i = String(n.registrationKey || "").trim();
  const a = normalizeMode(n.mode);
  const l = normalizePort(n.port);
  const s = normalizeInstallScriptUrl(installScriptFrom(n.panelUrl, n.installScriptUrl));
  const b = trimTrailingSlash(n.panelUrl);
  const C = n.allowExec === true ? "env NODELUX_ALLOW_EXEC=1 bash" : "bash";
  const S = `curl -fsSL ${shellUrl(s)} | ${C} -s -- ${shellQuote(i)} ${shellQuote(b)}`;
  if (a === "active") {
    if (l === 9999) {
      return `${S} 'active-report'`;
    }
    return `${S} 'active-report' '${l}'`;
  }
  if (l !== 9999) {
    return `${S} 'passive' '${l}'`;
  }
  return S;
}
function panelDownloadInstallCommand(n) {
  const i = String(n.registrationKey || "").trim();
  const a = trimTrailingSlash(n.proxyUrl);
  const l = `${a}/api/agent/download/script/install-nodelux-agent.sh`;
  const s =
    n.allowExec === true
      ? "env NODELUX_DOWNLOAD_VIA_PANEL=1 NODELUX_ALLOW_EXEC=1 bash"
      : "env NODELUX_DOWNLOAD_VIA_PANEL=1 bash";
  return `curl -fsSL --max-redirs 0 -H ${shellQuote(`X-Nodelux-Enroll: ${i}`)} ${shellQuote(l)} | ${s} -s -- ${shellQuote(i)} ${shellQuote(a)} 'active-report'`;
}
function windowsInstallCommand(n) {
  const i = normalizeMode(n.mode) === "active" ? "active-report" : "passive";
  const a = normalizePort(n.port);
  const l = windowsScriptUrl(installScriptFrom(n.panelUrl, n.installScriptUrl));
  const s = [
    "Install-NodeluxAgent",
    `-RegistrationKey ${powershellQuote(String(n.registrationKey || "").trim())}`,
    `-ServerUrl ${powershellUrl(trimTrailingSlash(n.panelUrl))}`,
    `-Mode ${powershellQuote(i)}`,
  ];
  if (a !== 9999) {
    s.push(`-Port ${a}`);
  }
  return `powershell -NoProfile -ExecutionPolicy Bypass -Command "irm ${powershellUrl(l)} | iex; ${s.join(" ")}"`;
}
function linuxUninstallCommand(n) {
  const i = shellUrl(normalizeInstallScriptUrl(n));
  const a = `curl -fsSL ${i} | bash -s -- uninstall`;
  const l = `curl -fsSL ${i} | sudo bash -s -- uninstall`;
  // 已经是 root、没装 sudo、或是 macOS（默认装在当前用户下）时不加 sudo
  return `if [ "$(uname -s)" = "Darwin" ] || [ "$(id -u)" = 0 ] || ! command -v sudo >/dev/null; then ${a}; else ${l}; fi`;
}
function windowsUninstallCommand(n) {
  const i = windowsScriptUrl(n);
  return `powershell -NoProfile -ExecutionPolicy Bypass -Command "irm ${powershellUrl(i)} | iex; Uninstall-NodeluxAgent"`;
}
function parseProxyUrl(n) {
  const i = String(n || "").trim();
  if (!i) {
    return {
      empty: true,
      valid: false,
      value: "",
      http: false,
    };
  }
  try {
    const a = new URL(i);
    if (
      (a.protocol === "http:" || a.protocol === "https:") &&
      !!a.hostname &&
      !a.username &&
      !a.password &&
      !a.search &&
      !a.hash
    ) {
      return {
        empty: false,
        valid: true,
        value: i.replace(/\/+$/, ""),
        http: a.protocol === "http:",
      };
    }
    return {
      empty: false,
      valid: false,
      value: "",
      http: false,
    };
  } catch {
    return {
      empty: false,
      valid: false,
      value: "",
      http: false,
    };
  }
}
function reverseProxySnippets(n, i) {
  let a;
  let l;
  try {
    a = new URL(n);
    l = new URL(i);
  } catch {
    return {
      nginx: "",
      caddy: "",
    };
  }
  const s = l.port || (l.protocol === "https:" ? "443" : "80");
  const b = l.hostname.includes(":") ? `[${l.hostname}]` : l.hostname;
  const C = l.protocol === "https:";
  const nginx = [
    "server {",
    `    listen ${b}:${s}${C ? " ssl" : ""};`,
    ...(C
      ? ["    ssl_certificate     /path/to/fullchain.pem;", "    ssl_certificate_key /path/to/privkey.pem;"]
      : []),
    "    location / {",
    `        proxy_pass ${a.origin};`,
    ...(a.protocol === "https:" ? ["        proxy_ssl_server_name on;"] : []),
    "        proxy_http_version 1.1;",
    `        proxy_set_header Host ${a.host};`,
    "        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;",
    "        proxy_set_header Upgrade $http_upgrade;",
    '        proxy_set_header Connection "upgrade";',
    "        proxy_read_timeout 300s;",
    "        client_max_body_size 2m;",
    "    }",
    "}",
  ].join(`
`);
  const caddy = [
    `${l.protocol}//${b}:${s} {`,
    `    bind ${l.hostname}`,
    `    reverse_proxy ${a.origin} {`,
    `        header_up Host ${a.host}`,
    "    }",
    "}",
  ].join(`
`);
  return {
    nginx,
    caddy,
  };
}
function validatePolicy(n) {
  if (!n.defaultGroup.trim() || typeof n.requireApproval !== "boolean") {
    return {
      valid: false,
      message: "选择默认分组与审批要求",
    };
  }
  if (n.defaultCommunicationMode !== "active" && n.defaultCommunicationMode !== "passive") {
    return {
      valid: false,
      message: "通讯方式无效",
    };
  }
  const defaultAgentPort = Number(n.defaultAgentPort);
  if (!Number.isInteger(defaultAgentPort) || defaultAgentPort < 1 || defaultAgentPort > 65535) {
    return {
      valid: false,
      message: "API 端口需为 1 到 65535 之间的整数",
    };
  }
  const enrollmentValidityMinutes = n.enrollmentPermanent ? null : Number(n.enrollmentValidityMinutes);
  if (
    enrollmentValidityMinutes !== null &&
    (!Number.isSafeInteger(enrollmentValidityMinutes) || enrollmentValidityMinutes < 1)
  ) {
    return {
      valid: false,
      message: "授权有效期需为正整数分钟，或选择永久",
    };
  }
  const l = n.reportServerUrl.trim();
  const s = l ? normalizeHttpUrl(l) : "";
  if (l && !s) {
    return {
      valid: false,
      message: "上报地址需为完整的 http:// 或 https:// 地址",
    };
  }
  return {
    valid: true,
    payload: {
      defaultCommunicationMode: n.defaultCommunicationMode,
      defaultAgentPort,
      enrollmentValidityMinutes,
      reportServerUrl: s,
      defaultGroup: n.defaultGroup.trim(),
      requireApproval: n.requireApproval,
    },
  };
}
function mergeChangedFields(n, i, a) {
  const l = Object.keys(a).filter((s) => i[s] !== n[s]);
  return {
    ...a,
    ...Object.fromEntries(l.map((s) => [s, i[s]])),
  };
}
const PENDING_POLL_MS = 3000;
const STALE_REFRESH_MS = 1800 * 1000;
const SILENT_RELOAD_DELAY_MS = 1800;
function downloadModeInfo(n) {
  const error = typeof n.agent_download_mode_error === "string" ? n.agent_download_mode_error.trim() : "";
  const a = typeof n.agent_download_mode === "string" ? n.agent_download_mode.trim().toLowerCase() : "";
  const mode = a === "smart" || a === "github" || a === "panel" ? a : null;
  const s =
    typeof n.panelDownloadEnabled === "boolean"
      ? n.panelDownloadEnabled
      : mode === "github"
        ? false
        : mode === "smart" || mode === "panel"
          ? true
          : null;
  return {
    hasInfo: !!error || s !== null || mode !== null,
    mode,
    enabled: error ? null : s,
    error,
  };
}
function EnrollWorkbench({
  variant = "card",
  title = "安装被控 Agent",
  groups = [],
  defaultReportServer = "",
  installScriptUrl = "",
  initialMode = "active",
  initialAgentPort = 9999,
  initialValidityMinutes = 30,
  initialGroupId = "default",
  initialRequireApproval = true,
  initialReportServerUrl = "",
  initialActiveGrantId = "",
  initialPlatform = "linux",
  panelDownloadEnabled = true,
  downloadModeChecking = false,
  downloadModeError = "",
  verifyDownloadMode = false,
  autoSaveSettings = false,
  onRetryDownloadMode,
  autoIssue = false,
  showSettings = true,
  showSpecialNetwork = true,
  showJoinStatus = true,
  elementIds,
  commandOutputClassName,
  commandRowClassName,
  onSwitchToManual,
  onSettingsSaved,
  onGrantChanged,
  onSmartDownloadEnabled,
  onNodeConnected,
  saveSettingsRef,
}) {
  const O = {
    commandOutput: elementIds?.commandOutput ?? "admin-enroll-command-output",
    allowExec: elementIds?.allowExec ?? "admin-enroll-allow-exec",
    snProxyUrl: elementIds?.snProxyUrl ?? "admin-sn-proxy-url",
    snCommandOutput: elementIds?.snCommandOutput ?? "admin-sn-command-output",
    validityInput: elementIds?.validityInput ?? "admin-enroll-validity",
    permanentCheckbox: elementIds?.permanentCheckbox ?? "admin-enroll-permanent",
    reportUrlInput: elementIds?.reportUrlInput ?? "admin-enroll-report-url",
  };
  const [R, Yn] = useState(initialPlatform);
  const [L, Kr] = useState("install");
  const [ge, Vr] = useState(false);
  const [K, Zn] = useState(initialMode);
  const [X, er] = useState(initialAgentPort);
  const [F, nr] = useState(initialValidityMinutes);
  const [le, rr] = useState(initialGroupId);
  const [ye, tr] = useState(initialRequireApproval);
  const [J, ir] = useState(initialReportServerUrl);
  const [h, Ve] = useState(null);
  const [wn, je] = useState("");
  const [jr, Wr] = useState("");
  const [we, We] = useState(initialActiveGrantId);
  const [ae, Q] = useState("");
  const [or, z] = useState("");
  const [He, Xe] = useState(false);
  const [Xr, bn] = useState(false);
  const [Le, Cn] = useState(false);
  const lr = useRef(false);
  lr.current = Le;
  const [Je, ar] = useState(false);
  const [sr, Sn] = useState("");
  const [d, I] = useState({
    defaultCommunicationMode: initialMode,
    defaultAgentPort: String(initialAgentPort),
    enrollmentValidityMinutes: String(initialValidityMinutes ?? 30),
    enrollmentPermanent: initialValidityMinutes === null,
    reportServerUrl: initialReportServerUrl,
    defaultGroup: initialGroupId,
    requireApproval: initialRequireApproval,
  });
  const [Jr, Nn] = useState(false);
  const [xn, se] = useState(panelDownloadEnabled);
  const [An, ce] = useState(downloadModeChecking);
  const [Qe, Y] = useState(downloadModeError);
  const [Ye, cr] = useState(false);
  const [kn, ur] = useState(false);
  const [Un, Qr] = useState("");
  const [Te, Yr] = useState("nginx");
  const [$n, dr] = useState(false);
  const [f, ue] = useState({
    view: "idle",
    node: null,
    count: 0,
    pollFailed: false,
  });
  const [mr, fr] = useState(false);
  const c = useRef(true);
  const En = useRef(null);
  const pr = useRef(null);
  const vr = useRef(null);
  const hr = useRef(null);
  const G = useRef(null);
  const Ze = useRef(0);
  const regAt = useRef({
    sid: "",
    at: 0,
  });
  const Z = useRef("");
  const gr = useRef(0);
  const Me = useRef(null);
  const Pn = useRef(new Set());
  const en = useRef("idle");
  en.current = f.view;
  const be = useRef(0);
  const V = useRef(xn);
  V.current = xn;
  const q = useRef(An);
  q.current = An;
  const B = useRef(Qe);
  B.current = Qe;
  const de = useRef(d);
  de.current = d;
  const Oe = useRef("");
  const nn = useRef(d);
  const yr = useRef("");
  const E = useRef(null);
  const rn = useRef(0);
  const _n = useRef(false);
  useEffect(() => Yn(initialPlatform), [initialPlatform]);
  useEffect(() => Zn(initialMode), [initialMode]);
  useEffect(() => er(initialAgentPort), [initialAgentPort]);
  useEffect(() => nr(initialValidityMinutes), [initialValidityMinutes]);
  useEffect(() => rr(initialGroupId), [initialGroupId]);
  useEffect(() => tr(initialRequireApproval), [initialRequireApproval]);
  useEffect(() => ir(initialReportServerUrl), [initialReportServerUrl]);
  useEffect(() => We(initialActiveGrantId), [initialActiveGrantId]);
  useEffect(() => {
    const e = {
      defaultCommunicationMode: initialMode,
      defaultAgentPort: String(initialAgentPort),
      enrollmentValidityMinutes: String(initialValidityMinutes ?? 30),
      enrollmentPermanent: initialValidityMinutes === null,
      reportServerUrl: initialReportServerUrl,
      defaultGroup: initialGroupId,
      requireApproval: initialRequireApproval,
    };
    const t = validatePolicy(e);
    const o = t.valid ? JSON.stringify(t.payload) : "";
    if (o) {
      Oe.current = o;
    }
    const nn_current = nn.current;
    nn.current = e;
    if (o && o === yr.current) {
      const p = validatePolicy(de.current);
      if ((p.valid ? JSON.stringify(p.payload) : null) !== o) {
        return;
      }
    }
    if (!lr.current) {
      I(e);
      return;
    }
    I((p) => mergeChangedFields(nn_current, p, e));
  }, [
    initialMode,
    initialAgentPort,
    initialValidityMinutes,
    initialReportServerUrl,
    initialGroupId,
    initialRequireApproval,
  ]);
  useEffect(() => {
    V.current = panelDownloadEnabled;
    se(panelDownloadEnabled);
  }, [panelDownloadEnabled]);
  useEffect(() => {
    q.current = downloadModeChecking;
    ce(downloadModeChecking);
  }, [downloadModeChecking]);
  useEffect(() => {
    B.current = downloadModeError;
    Y(downloadModeError);
  }, [downloadModeError]);
  const me = useMemo(() => {
    const e = normalizeHttpUrl(J);
    if (e) {
      return e;
    }
    const t = normalizeHttpUrl(h?.panelUrl);
    return (
      t ||
      publicPanelUrl(defaultReportServer) ||
      publicPanelUrl(typeof location !== "undefined" ? location.origin : "")
    );
  }, [J, h?.panelUrl, defaultReportServer]);
  const wr = useMemo(
    () =>
      JSON.stringify({
        commMode: K,
        groupId: le,
        port: X,
        validityMinutes: F,
        requireApproval: ye,
        reportServerUrl: J.trim(),
      }),
    [K, le, X, F, ye, J],
  );
  useEffect(() => {
    z("");
  }, [wr]);
  const fe = !!(h?.token && wn === wr);
  const ee = useCallback(() => {
    if (G.current !== null) {
      window.clearTimeout(G.current);
      G.current = null;
    }
  }, []);
  const tn = useCallback(() => {
    ee();
    Ze.current += 1;
    Z.current = "";
    Me.current = null;
    ue({
      view: "idle",
      node: null,
      count: 0,
      pollFailed: false,
    });
  }, [ee]);
  const pe = useCallback(async () => {
    G.current = null;
    const Z_current = Z.current;
    if (!Z_current || (typeof document !== "undefined" && document.hidden)) {
      return;
    }
    const Ze_current = Ze.current;
    let o = null;
    let pollFailed = false;
    try {
      o = await getEnrollmentNodes(Z_current);
    } catch {
      pollFailed = true;
    }
    if (!c.current || Ze_current !== Ze.current) {
      return;
    }
    const p = Date.now() - gr.current >= STALE_REFRESH_MS;
    if (o) {
      const k = Array.isArray(o.nodes) ? o.nodes : [];
      if (!Me.current) {
        Me.current = new Set(k.map((U) => U.sid));
      }
      const ve = Me.current;
      const _ = k.filter((U) => U && !ve.has(U.sid));
      const y = _.filter((U) => U.state === "online");
      if (y.length > 0) {
        const node = {
          sid: y[0].sid,
          name: y[0].name,
        };
        ue({
          view: "connected",
          node,
          count: y.length,
          pollFailed: false,
        });
        onNodeConnected?.(node);
        return;
      }
      const N = _.find((U) => U.state === "pending") || _[0];
      if (N) {
        if (regAt.current.sid !== N.sid) {
          regAt.current = {
            sid: N.sid,
            at: Date.now(),
          };
        }
        ue({
          view: N.state === "pending" || N.state === "disabled" ? N.state : "registered",
          node: {
            sid: N.sid,
            name: N.name,
          },
          count: 1,
          pollFailed: false,
          // 正常装完几秒就连上，过一会儿还没连上才说怎么查
          hint: Date.now() - regAt.current.at > 15000 ? N.hint || "" : "",
        });
        if (!p && !(typeof document !== "undefined" && document.hidden)) {
          G.current = window.setTimeout(() => void pe(), PENDING_POLL_MS);
        }
        return;
      }
      if (o.grant?.usable === false) {
        ue({
          view: "invalid",
          node: null,
          count: 0,
          pollFailed: false,
        });
        return;
      }
    }
    if (p) {
      ue({
        view: "timeout",
        node: null,
        count: 0,
        pollFailed: false,
      });
      return;
    }
    ue({
      view: "waiting",
      node: null,
      count: 0,
      pollFailed,
    });
    if (!(typeof document !== "undefined" && document.hidden)) {
      G.current = window.setTimeout(() => void pe(), PENDING_POLL_MS);
    }
  }, [onNodeConnected]);
  const on = useCallback(
    (e) => {
      if (!showJoinStatus || !e || (Z.current === e && en.current === "waiting")) {
        return;
      }
      ee();
      Ze.current += 1;
      Z.current = e;
      gr.current = Date.now();
      const t = Pn.current.has(e);
      Me.current = t ? new Set() : null;
      Pn.current.delete(e);
      ue({
        view: "waiting",
        node: null,
        count: 0,
        pollFailed: false,
      });
      if (!(typeof document !== "undefined" && document.hidden)) {
        G.current = window.setTimeout(() => void pe(), t ? PENDING_POLL_MS : 0);
      }
    },
    [showJoinStatus, pe, ee],
  );
  useEffect(() => {
    c.current = true;
    const e = () => {
      if (document.hidden) {
        ee();
      } else if (
        Z.current &&
        ["waiting", "pending", "registered", "disabled"].includes(en.current) &&
        G.current === null
      ) {
        G.current = window.setTimeout(() => void pe(), 0);
      }
    };
    document.addEventListener("visibilitychange", e);
    return () => {
      c.current = false;
      ee();
      document.removeEventListener("visibilitychange", e);
    };
  }, [pe, ee]);
  const ln = useCallback((e, t = {}) => {
    const o = downloadModeInfo(e);
    if (t.onlyIfPresent && !o.hasInfo) {
      return false;
    }
    if (o.error) {
      V.current = null;
      q.current = false;
      B.current = o.error;
      se(null);
      ce(false);
      Y(o.error);
      return false;
    }
    if (t.requireSmart && (o.mode !== "smart" || o.enabled !== true)) {
      const m = "未确认下载源已切换为智能模式，请重试";
      V.current = null;
      q.current = false;
      B.current = m;
      se(null);
      ce(false);
      Y(m);
      return false;
    }
    if (o.enabled === null) {
      const m = "未能确认面板下载源状态";
      V.current = null;
      q.current = false;
      B.current = m;
      se(null);
      ce(false);
      Y(m);
      return false;
    }
    V.current = o.enabled;
    q.current = false;
    B.current = "";
    se(o.enabled);
    ce(false);
    Y("");
    return o.enabled;
  }, []);
  const Ce = useCallback(
    async (e = {}) => {
      const t = ++be.current;
      q.current = true;
      B.current = "";
      ce(true);
      Y("");
      try {
        const o = await getAutodiscoveryConfig();
        if (!c.current || t !== be.current) {
          return false;
        }
        return ln(o, {
          requireSmart: e.requireSmart,
        });
      } catch (error) {
        if (!c.current || t !== be.current) {
          return false;
        }
        const p =
          d_2(error, "读取接入设置", {
            read: true,
            method: "GET",
          }).message || "读取接入设置失败";
        V.current = null;
        q.current = false;
        B.current = p;
        se(null);
        ce(false);
        Y(p);
        return false;
      }
    },
    [ln],
  );
  const M = useCallback(
    async (e = {}) => {
      const t = e.draftOverride ?? de.current;
      const o = validatePolicy(t);
      if (!o.valid) {
        if (!e.silent) {
          n(o.message, "warning");
        }
        return false;
      }
      const m = JSON.stringify(o.payload);
      if (e.silent && m === Oe.current) {
        return true;
      }
      if (E.current !== null) {
        window.clearTimeout(E.current);
        E.current = null;
      }
      const p = ++be.current;
      const k = ++rn.current;
      const q_current = q.current;
      _n.current = true;
      ar(true);
      Sn("正在保存…");
      try {
        const _ = await saveAutodiscoveryConfig(o.payload);
        if (!c.current || k !== rn.current) {
          return true;
        }
        const y = o.payload;
        Zn(y.defaultCommunicationMode);
        er(y.defaultAgentPort);
        nr(y.enrollmentValidityMinutes);
        ir(y.reportServerUrl);
        rr(y.defaultGroup);
        tr(y.requireApproval);
        Ve(null);
        je("");
        if (p === be.current) {
          if (downloadModeInfo(_).hasInfo) {
            ln(_, {
              onlyIfPresent: true,
            });
          } else if (q_current && verifyDownloadMode) {
            Ce();
          }
        }
        const N =
          typeof _.currentEnrollmentGrantId === "string" ? _.currentEnrollmentGrantId.trim() : undefined;
        const currentEnrollmentGrantId = N !== undefined ? N : we;
        if (N !== undefined && N !== we) {
          We(N);
        }
        Oe.current = m;
        yr.current = m;
        nn.current = t;
        onSettingsSaved?.({
          ...y,
          currentEnrollmentGrantId,
        });
        const j = validatePolicy(de.current);
        if (!j.valid || JSON.stringify(j.payload) !== m) {
          if (autoSaveSettings && j.valid && E.current === null) {
            E.current = window.setTimeout(() => {
              E.current = null;
              M({
                silent: true,
              });
            }, SILENT_RELOAD_DELAY_MS);
          }
        } else {
          Sn(e.silent ? "已自动保存" : "已保存");
        }
        if (!e.silent) {
          n("接入设置已保存", "success");
        }
        return true;
      } catch (error) {
        if (!c.current || k !== rn.current) {
          return false;
        }
        if (p === be.current && q_current && verifyDownloadMode) {
          Ce();
        }
        const y = d_2(error, "保存接入设置", {
          method: "POST",
        });
        Sn(y.message || "保存失败");
        if ((!e.silent || e.notifyError) && y.message) {
          n(y.message, y.kind === "unknown" ? "warning" : "error");
        }
        return false;
      } finally {
        if (k === rn.current) {
          _n.current = false;
          if (c.current) {
            ar(false);
          }
        }
      }
    },
    [we, ln, autoSaveSettings, onSettingsSaved, Ce, verifyDownloadMode],
  );
  const ne = useMemo(() => validatePolicy(d), [d]);
  const an = useMemo(() => {
    if (ne.valid) {
      return JSON.stringify(ne.payload);
    }
    return null;
  }, [ne]);
  useEffect(() => {
    if (autoSaveSettings && !(!an || an === Oe.current)) {
      if (E.current !== null) {
        window.clearTimeout(E.current);
      }
      E.current = window.setTimeout(() => {
        E.current = null;
        M({
          silent: true,
        });
      }, SILENT_RELOAD_DELAY_MS);
      return () => {
        if (E.current !== null) {
          window.clearTimeout(E.current);
          E.current = null;
        }
      };
    }
  }, [autoSaveSettings, an, M]);
  useEffect(() => {
    if (saveSettingsRef) {
      saveSettingsRef.current = () => {
        if (_n.current) {
          return Promise.resolve(false);
        }
        return M({
          silent: false,
        });
      };
      return () => {
        saveSettingsRef.current = null;
      };
    }
  }, [saveSettingsRef, M]);
  const Ie = useCallback(
    async (e = {}) => {
      if (
        autoSaveSettings &&
        !(await M({
          silent: true,
        }))
      ) {
        throw new Error("设置未保存，未生成安装命令");
      }
      const t = autoSaveSettings ? validatePolicy(de.current) : null;
      const o = e.overrideMode ?? (t?.valid ? t.payload.defaultCommunicationMode : K);
      const m = t?.valid ? t.payload.defaultAgentPort : X;
      const validityMinutes = t?.valid ? t.payload.enrollmentValidityMinutes : F;
      const groupId = t?.valid ? t.payload.defaultGroup : le;
      const ve = t?.valid ? t.payload.requireApproval : ye;
      const _ = t?.valid ? t.payload.reportServerUrl : J.trim();
      const y = JSON.stringify({
        commMode: o,
        groupId,
        port: m,
        validityMinutes,
        requireApproval: ve,
        reportServerUrl: _,
      });
      if (!e.forceNew && h?.token && wn === y) {
        const j = Number(h.expiresAt);
        if (
          (h.expiresAt === null ||
            h.permanent === true ||
            !Number.isFinite(j) ||
            j * 1000 > Date.now() + 30000) &&
          h.id
        ) {
          try {
            if ((await getEnrollment(h.id))?.usable === true) {
              return h;
            }
          } catch (error) {
            if (!(error instanceof H && error.status === 404)) {
              throw error;
            }
          }
          if (c.current) {
            Ve(null);
            je("");
          }
        }
      }
      z("");
      const N = await createEnrollment({
        communicationMode: o,
        agentPort: m,
        groupId: groupId || "default",
        requireApproval: ve,
        ...(_
          ? {
              reportServerUrl: _,
            }
          : {}),
        validityMinutes: validityMinutes ?? 0, // 0 = 永久；不填会按 30 分钟算
        replace: e.forceNew === true, // 点的是「重新生成」：以前的命令作废
      });
      if (!c.current) {
        return N;
      }
      const U = N.groupName || groups.find((j) => j.id === groupId)?.name || "默认分组";
      Ve(N);
      je(y);
      Wr(U);
      if (N.id) {
        We(N.id);
        Pn.current.add(N.id);
        onGrantChanged?.(N.id);
      }
      if (Z.current && Z.current !== N.id) {
        tn();
      }
      return N;
    },
    [X, autoSaveSettings, K, h, wn, le, groups, onGrantChanged, M, J, ye, tn, F],
  );
  const br = useRef(false);
  useEffect(() => {
    if (!(!autoIssue || br.current || h)) {
      br.current = true;
      Q("issue");
      Ie()
        .then((e) => {
          if (c.current && e.id) {
            on(e.id);
          }
        })
        .catch((e) => {
          const m =
            d_2(e, "生成安装命令", {
              method: "POST",
            }).message || "生成安装命令失败";
          if (c.current) {
            z(m);
          }
          n(m, "error");
        })
        .finally(() => {
          if (c.current) {
            Q("");
          }
        });
    }
  }, [autoIssue, h, Ie, on]);
  const Ln = useCallback(
    (e) => {
      const panelUrl = e.panelUrl || me;
      const mode = e.communicationMode || K;
      const port = e.agentPort || X;
      if (R === "windows") {
        return windowsInstallCommand({
          registrationKey: e.token,
          panelUrl,
          mode,
          port,
          installScriptUrl,
        });
      }
      return linuxInstallCommand({
        registrationKey: e.token,
        panelUrl,
        mode,
        port,
        installScriptUrl,
        allowExec: ge,
      });
    },
    [X, ge, K, me, installScriptUrl, R],
  );
  const uninstallScriptUrl = installScriptFrom(me, installScriptUrl);
  const Cr = useMemo(() => {
    if (L === "uninstall") {
      if (R === "windows") {
        return windowsUninstallCommand(uninstallScriptUrl);
      }
      return linuxUninstallCommand(uninstallScriptUrl);
    }
    if (!fe || !h) {
      return "复制时按当前设置生成安装授权";
    }
    return Ln(h);
  }, [Ln, L, h, fe, uninstallScriptUrl, R]);
  const Sr = async () => {
    if (!ae) {
      Q("copy");
      try {
        if (L === "uninstall") {
          const p =
            R === "windows" ? windowsUninstallCommand(uninstallScriptUrl) : linuxUninstallCommand(uninstallScriptUrl);
          const k = await c_2(p, En.current);
          n(k ? "卸载命令已复制" : "复制失败，请从命令框手动复制", k ? "success" : "error");
          if (k) {
            Xe(true);
            window.setTimeout(() => c.current && Xe(false), 1500);
          }
          return;
        }
        const e = await Ie();
        const panelUrl = normalizeHttpUrl(e.panelUrl) || me;
        if (!panelUrl) {
          const p = "还不能确定服务器该连接的面板地址，请在「接入设置」里填写服务器能访问的面板地址";
          if (c.current) {
            z(p);
          }
          n(p, "error");
          return;
        }
        if (e.id) {
          on(e.id);
        }
        const o = Ln({
          ...e,
          panelUrl,
        });
        if (!(await c_2(o, En.current || pr.current))) {
          n("复制失败，请从命令框手动复制", "error");
          return;
        }
        n(e.permanent ? "永久安装授权已复制" : "安装命令已复制", "success");
        Xe(true);
        window.setTimeout(() => c.current && Xe(false), 1500);
      } catch (error) {
        const o = d_2(error, "生成安装授权", {
          method: "POST",
        });
        if (o.message) {
          if (c.current) {
            z(o.message);
          }
          n(o.message, o.kind === "unknown" ? "warning" : "error");
        }
      } finally {
        if (c.current) {
          Q("");
        }
      }
    }
  };
  const Nr = async () => {
    if (!ae) {
      Q("issue");
      try {
        await Ie({
          forceNew: true,
        });
        n("已生成新的安装授权", "success");
      } catch (error) {
        const o = d_2(error, "生成安装授权", {
          method: "POST",
        });
        if (o.message) {
          if (c.current) {
            z(o.message);
          }
          n(o.message, o.kind === "unknown" ? "warning" : "error");
        }
      } finally {
        if (c.current) {
          Q("");
        }
      }
    }
  };
  const Zr = async () => {
    if (!we || ae) {
      return;
    }
    const e = we;
    const t = () => {
      bn(false);
      if (Z.current === e) {
        tn();
      }
      We("");
      Ve(null);
      je("");
      onGrantChanged?.("");
      n("已撤销安装授权", "success");
    };
    Q("revoke");
    try {
      await revokeEnrollment(e);
      if (!c.current) {
        return;
      }
      t();
    } catch (error) {
      const m = await c_1(error, "撤销安装授权", {
        method: "DELETE",
        readBack: async () => {
          try {
            return (await getEnrollment(e))?.usable === false;
          } catch (err) {
            // 面板自己说没有了才算撤销了；面板重启那一会儿反向代理也会回 404
            if (err instanceof H && err.status === 404 && err.payload?.errorCode) {
              return true;
            }
            throw err;
          }
        },
      });
      if (!c.current) {
        return;
      }
      if (m.kind === "done") {
        t();
      } else if (m.message) {
        n(m.message, m.kind === "unknown" ? "warning" : "error");
      }
    } finally {
      if (c.current) {
        Q("");
      }
    }
  };
  const et = async () => {
    const e = f.node?.sid;
    if (!(!e || mr)) {
      fr(true);
      try {
        await approveDiscoveredNode(e);
        n("已批准节点接入", "success");
        ee();
        G.current = window.setTimeout(() => void pe(), 0);
      } catch (error) {
        const o = d_2(error, "批准节点接入", {
          method: "POST",
        });
        if (o.message) {
          n(o.message, "error");
        }
      } finally {
        if (c.current) {
          fr(false);
        }
      }
    }
  };
  const Tn = () => {
    if (!autoSaveSettings) {
      const e = {
        defaultCommunicationMode: K,
        defaultAgentPort: String(X),
        enrollmentValidityMinutes: String(F ?? 30),
        enrollmentPermanent: F === null,
        reportServerUrl: J,
        defaultGroup: le,
        requireApproval: ye,
      };
      nn.current = e;
      I(e);
    }
    Cn(true);
  };
  const xr =
    d.defaultCommunicationMode !== K ||
    d.defaultAgentPort !== String(X) ||
    d.enrollmentPermanent !== (F === null) ||
    (!d.enrollmentPermanent && d.enrollmentValidityMinutes !== String(F ?? 30)) ||
    d.reportServerUrl.trim() !== J.trim() ||
    d.defaultGroup !== le ||
    d.requireApproval !== ye;
  const Mn = autoSaveSettings && xr && ne.valid && an !== Oe.current;
  const dirty = Le && xr && (!autoSaveSettings || !ne.valid);
  useEffect(() => {
    if (!Mn) {
      return;
    }
    const e = (o) => {
      o.preventDefault();
      o.returnValue = "";
    };
    window.addEventListener("beforeunload", e);
    const t = addLeaveGuard(async () => {
      const o = await M({
        silent: true,
        notifyError: true,
      });
      if (Le) {
        return o;
      }
      return true;
    });
    return () => {
      window.removeEventListener("beforeunload", e);
      t();
    };
  }, [Mn, M, Le]);
  const Ar = () => {
    if (!Je) {
      if (Mn) {
        M({
          silent: true,
          notifyError: true,
        });
      }
      Cn(false);
    }
  };
  const rt = async () => {
    if (Je) {
      return;
    }
    if (
      (await M({
        silent: false,
      })) &&
      !autoSaveSettings
    ) {
      Cn(false);
    }
  };
  const A = useMemo(() => parseProxyUrl(Un), [Un]);
  const sn = useMemo(() => {
    if (A.valid) {
      if (me) {
        return reverseProxySnippets(me, A.value);
      }
      return {
        nginx: "尚未确定可用的面板地址，请在「接入设置」中填写服务器可访问的面板地址",
        caddy: "尚未确定可用的面板地址，请在「接入设置」中填写服务器可访问的面板地址",
      };
    }
    return {
      nginx: "填写反代地址后生成配置",
      caddy: "填写反代地址后生成配置",
    };
  }, [me, A]);
  const Se = An || Ye;
  const Ne = Se ? null : xn;
  const xe = !Se && !!Qe;
  const On = (autoSaveSettings ? d.defaultCommunicationMode : K) === "passive";
  const value = useMemo(() => {
    if (A.valid && h && fe) {
      return panelDownloadInstallCommand({
        registrationKey: h.token,
        proxyUrl: A.value,
        allowExec: ge,
      });
    }
    if (Se) {
      return "正在核对面板下载源状态…";
    }
    if (Ne === null) {
      if (xe) {
        return "未能确认面板下载源状态，请重试后复制";
      }
      return "正在核对面板下载源状态…";
    }
    if (Ne === false) {
      return "当前安装源设为只用 GitHub，改回智能模式后可复制";
    }
    if (A.valid) {
      return "复制时按当前设置生成安装授权";
    }
    return "填写反代地址后生成命令";
  }, [ge, Se, Ne, h, fe, xe, A]);
  const kr = !Se && !xe && Ne === true && !On && A.valid && !$n;
  const it = () => {
    Nn(true);
    if (verifyDownloadMode) {
      Ce();
    }
  };
  const ot = () => {
    if (onRetryDownloadMode) {
      onRetryDownloadMode();
    } else {
      Ce();
    }
  };
  const lt = async () => {
    if (!Ye) {
      cr(true);
      try {
        await resetAgentDownloadMode();
        if (!c.current) {
          return;
        }
        if (verifyDownloadMode) {
          if (
            await Ce({
              requireSmart: true,
            })
          ) {
            onSmartDownloadEnabled?.();
            n("已切换为智能下载模式", "success");
          }
        } else {
          V.current = true;
          B.current = "";
          se(true);
          Y("");
          onSmartDownloadEnabled?.();
          n("已切换为智能下载模式", "success");
        }
      } catch (error) {
        const t = d_2(error, "切换下载源", {
          method: "POST",
        });
        if (t.message) {
          n(t.message, "error");
        }
      } finally {
        if (c.current) {
          cr(false);
        }
      }
    }
  };
  const at = async () => {
    if (!kn) {
      ur(true);
      try {
        const draftOverride = {
          ...de.current,
          defaultCommunicationMode: "active",
        };
        I(draftOverride);
        de.current = draftOverride;
        if (
          (await M({
            silent: true,
            draftOverride,
          })) &&
          c.current
        ) {
          n("已改为主动模式", "success");
        }
      } finally {
        if (c.current) {
          ur(false);
        }
      }
    }
  };
  const st = async () => {
    if (!(!kr || !A.valid)) {
      dr(true);
      try {
        const e = await Ie({
          overrideMode: "active",
        });
        if (!c.current || q.current || B.current || V.current !== true) {
          return;
        }
        const t = panelDownloadInstallCommand({
          registrationKey: e.token,
          proxyUrl: A.value,
          allowExec: ge,
        });
        const o = await c_2(t, hr.current);
        n(o ? "特殊网络安装命令已复制" : "复制失败，请手动复制", o ? "success" : "error");
        if (o && e.id) {
          on(e.id);
        }
      } catch (error) {
        const o = d_2(error, "生成特殊网络安装命令", {
          method: "POST",
        });
        if (o.message) {
          n(o.message, o.kind === "unknown" ? "warning" : "error");
        }
      } finally {
        if (c.current) {
          dr(false);
        }
      }
    }
  };
  const disabled = !!ae;
  const ct = R === "linux" && L === "install";
  const cn = autoSaveSettings
    ? d.enrollmentPermanent
      ? null
      : Number.isFinite(Number(d.enrollmentValidityMinutes)) && Number(d.enrollmentValidityMinutes) > 0
        ? Number(d.enrollmentValidityMinutes)
        : F
    : F;
  const children = cn === null ? "永久有效" : `${cn} 分钟有效`;
  const In =
    L === "uninstall"
      ? R === "windows"
        ? "在目标 Windows 节点的 PowerShell 中执行"
        : "Linux 与 macOS 共用同一卸载入口"
      : `${cn === null ? "永久安装授权在撤销前可多台复用，每台独立签发通讯密钥" : `安装授权生成后 ${cn} 分钟内可多台复用，每台独立签发通讯密钥`}${R === "windows" ? "。Windows 默认按当前用户安装，无需管理员权限，重启后需登录才会自动上线" : ""}`;
  const Ur = commandRowClassName ? `admin-enroll-cmd-row ${commandRowClassName}` : "admin-enroll-cmd-row";
  const dt = commandOutputClassName
    ? `admin-enroll-cmd-input ${commandOutputClassName}`
    : "admin-enroll-cmd-input";
  const $r = (
    <div className="admin-enroll">
      <div className="admin-enroll-bar">
        <SegmentedControl
          value={R}
          role="group"
          ariaLabel="目标系统"
          options={[
            {
              value: "linux",
              label: "Linux / macOS",
            },
            {
              value: "windows",
              label: "Windows",
            },
          ]}
          onChange={Yn}
        />
        <div className="admin-enroll-badges" aria-label="当前接入设置">
          <Badge tone="success" dot>
            {On ? "被动模式" : "主动模式"}
          </Badge>
          <Badge tone="neutral">{children}</Badge>
          {showSettings && variant === "drawer" ? (
            <Button size="sm" icon="settings" onClick={Tn}>
              接入设置
            </Button>
          ) : null}
        </div>
      </div>
      <div className="admin-enroll-shell">
        <SegmentedControl
          size="sm"
          role="tablist"
          ariaLabel="命令类型"
          value={L}
          options={[
            {
              value: "install",
              label: "安装命令",
            },
            {
              value: "uninstall",
              label: "卸载命令",
            },
          ]}
          onChange={Kr}
        />
        {variant === "drawer" ? (
          <div className="admin-form-stack">
            {L === "uninstall" || (h && fe) ? (
              <pre className="admin-enroll-pre">
                <code ref={pr}>{Cr}</code>
              </pre>
            ) : null}
            <div className="admin-enroll-bar">
              <span className="admin-enroll-hint">
                {L === "install" && (!h || !fe)
                    ? ae === "issue"
                      ? "正在生成安装命令…"
                      : `复制时按当前设置生成安装授权。${In}`
                    : In}
              </span>
              <div className="admin-inline-row">
                {L === "install" && h && fe ? (
                  <Button size="sm" icon="refresh" disabled={disabled} onClick={() => void Nr()}>
                    重新签发
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="primary"
                  icon={He ? "success" : "copy"}
                  disabled={disabled}
                  onClick={() => void Sr()}
                >
                  {He ? "已复制" : L === "uninstall" ? "复制卸载命令" : "复制安装命令"}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className={Ur}>
            <Input
              id={O.commandOutput}
              ref={En}
              readOnly
              mono
              value={Cr}
              aria-label="当前命令"
              className={dt}
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              variant="primary"
              icon={He ? "success" : "copy"}
              disabled={disabled}
              onClick={() => void Sr()}
            >
              {He ? "已复制" : "复制"}
            </Button>
            <IconButton
              icon="rotate-key"
              label="重新生成安装授权"
              variant="default"
              size="md"
              spin={ae === "issue"}
              disabled={disabled}
              onClick={() => void Nr()}
            />
            {we ? (
              <Button tone="danger" icon="lock-off" disabled={disabled} onClick={() => bn(true)}>
                撤销安装授权
              </Button>
            ) : null}
          </div>
        )}
        {L === "install" && or ? (
          <Banner
            tone="danger"
            role="alert"
            actions={
              showSettings ? (
                <Button size="sm" onClick={Tn}>
                  打开接入设置
                </Button>
              ) : null
            }
          >
            {or}
          </Banner>
        ) : null}
        {variant !== "drawer" ? <p className="admin-enroll-hint">{In}</p> : null}
        {ct ? (
          <div className="admin-enroll-extras">
            <Checkbox
              id={O.allowExec}
              checked={ge}
              label="允许面板在这台机器上运行脚本"
              description="打开后，面板可以在这台机器上运行定时脚本和命令；以后能在服务器编辑页关掉，要再打开得在节点上运行命令，或存好 SSH 认证后由面板打开"
              onChange={Vr}
            />
            {showSpecialNetwork && variant !== "drawer" ? (
              <Button variant="ghost" size="sm" icon="network" onClick={it}>
                特殊网络安装
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {showJoinStatus ? (
        <div className="admin-enroll-join" data-join-view={f.view} role="status">
          <div className="admin-enroll-join-head">
            <Badge
              tone={
                f.view === "connected"
                  ? "success"
                  : f.view === "pending" || f.view === "waiting" || (f.view === "registered" && !f.hint)
                    ? "accent"
                    : f.view === "idle"
                      ? "neutral"
                      : "warning"
              }
              dot
            >
              {f.view === "connected"
                ? `已连接：${f.node?.name || "新节点"}${f.count > 1 ? ` 等 ${f.count} 台` : ""} · 在线`
                : f.view === "waiting"
                  ? "等待服务器连接…"
                  : f.view === "pending"
                    ? `已发现新设备：${f.node?.name || "待审核节点"}`
                    : f.view === "registered"
                      ? `已注册，等待连接：${f.node?.name || "新节点"}`
                      : f.view === "disabled"
                        ? `节点已停用：${f.node?.name || "这台服务器"}`
                        : f.view === "invalid"
                          ? "安装授权已失效"
                          : f.view === "timeout"
                            ? "已停止检测"
                            : "准备就绪"}
            </Badge>
            <div className="admin-enroll-join-actions">
              {f.view === "connected" && f.node?.sid ? (
                <>
                  <Button
                    size="sm"
                    onClick={() => navigate(`/admin/servers/${encodeURIComponent(f.node.sid)}`)}
                  >
                    查看服务器
                  </Button>
                  <Button size="sm" variant="ghost" onClick={tn}>
                    继续添加下一台
                  </Button>
                </>
              ) : null}
              {f.view === "pending" && f.node?.sid ? (
                <Button size="sm" variant="primary" loading={mr} onClick={() => void et()}>
                  批准接入
                </Button>
              ) : null}
            </div>
          </div>
          <p className="admin-enroll-hint">
            {f.view === "connected"
              ? "已添加到服务器列表，可继续添加下一台或查看详情。"
              : f.view === "waiting"
                ? f.pollFailed
                  ? "连接状态读取异常，正在自动重试…"
                  : "通常在执行后 1 分钟内连上"
                : f.view === "pending"
                  ? `批准后加入「${jr || groups.find((e) => e.id === le)?.name || "默认分组"}」并开始监控`
                  : f.view === "registered"
                    ? f.hint
                      ? `还没连上面板。${f.hint}`
                      : "探针已经装好，正在连接面板，通常几秒内连上"
                    : f.view === "disabled"
                      ? "这台服务器之前就在列表里，现在是停用状态：到服务器列表里启用后就会连上"
                      : f.view === "invalid"
                        ? "安装授权已过期或已撤销，重新生成即可继续使用。"
                        : f.view === "timeout"
                          ? "30 分钟内未检测到节点连接；再次复制可恢复检测。"
                          : R === "windows"
                            ? "复制命令后在 PowerShell 中执行，连接成功前显示等待状态。"
                            : "复制命令后在服务器上以 root 执行，连接成功前显示等待状态。"}
          </p>
        </div>
      ) : null}
      {onSwitchToManual ? (
        <div className="admin-enroll-manual-row">
          <span className="admin-enroll-hint">不方便在服务器直接运行命令？</span>
          <Button variant="ghost" size="sm" icon="terminal" onClick={onSwitchToManual}>
            通过 SSH 由面板代装
          </Button>
        </div>
      ) : null}
      {showSettings ? (
        <Drawer
          open={Le}
          title="接入设置"
          size="wide"
          busy={Je}
          dirty={dirty}
          discardMessage="未保存的接入设置修改将会丢失。"
          onClose={Ar}
          footer={
            <FormDrawerFooter
              onCancel={Ar}
              cancelLabel="关闭"
              onSubmit={() => void rt()}
              busy={Je}
              submitDisabled={!ne.valid}
              left={
                ne.valid ? (
                  sr ? (
                    <span className="admin-enroll-hint" aria-live="polite">
                      {sr}
                    </span>
                  ) : null
                ) : (
                  <span className="admin-field-error">{ne.message}</span>
                )
              }
            />
          }
        >
          <div className="admin-form-stack">
            <FormField label="通讯方式">
              <ChoiceGroup
                variant="cards"
                name="admin-enroll-mode"
                ariaLabel="默认通讯方式"
                value={d.defaultCommunicationMode}
                options={[
                  {
                    value: "active",
                    label: "主动模式（推荐）",
                    description: "节点主动上报，无需放行入站端口，适合 NAT 或防火墙后",
                  },
                  {
                    value: "passive",
                    label: "被动模式",
                    description:
                      "面板连接节点 API 端口（默认 9999）获取监控数据并下发任务，需放行该端口；探针 0.3.8 起数据加密",
                  },
                ]}
                onChange={(defaultCommunicationMode) =>
                  I((t) => ({
                    ...t,
                    defaultCommunicationMode,
                  }))
                }
              />
            </FormField>
            <FormField label="授权有效期" htmlFor={O.validityInput} hint="同一安装授权在有效期内可多台复用">
              <div className="admin-inline-row">
                <NumberInput
                  id={O.validityInput}
                  short
                  min={1}
                  step={1}
                  value={d.enrollmentValidityMinutes}
                  disabled={d.enrollmentPermanent}
                  onChange={(e) =>
                    I((t) => ({
                      ...t,
                      enrollmentValidityMinutes: e.target.value,
                    }))
                  }
                />
                <span className="admin-field-unit">分钟</span>
                <Checkbox
                  id={O.permanentCheckbox}
                  checked={d.enrollmentPermanent}
                  label="永久"
                  onChange={(enrollmentPermanent) =>
                    I((t) => ({
                      ...t,
                      enrollmentPermanent,
                    }))
                  }
                />
              </div>
            </FormField>
            {d.defaultCommunicationMode === "passive" ? (
              <FormField
                label="API 端口"
                htmlFor="admin-enroll-port"
                hint="被动模式下面板连接的 Agent 端口，默认 9999"
              >
                <NumberInput
                  id="admin-enroll-port"
                  short
                  min={1}
                  max={65535}
                  value={d.defaultAgentPort}
                  onChange={(e) =>
                    I((t) => ({
                      ...t,
                      defaultAgentPort: e.target.value,
                    }))
                  }
                />
              </FormField>
            ) : null}
            <FormField
              label="上报地址"
              htmlFor={O.reportUrlInput}
              hint="服务器连面板用的地址，安装脚本也从这里下载。留空时用「主动模式节点」里的默认上报地址，那里也没填就用打开后台的地址。只对新装的节点生效，已接入的要到服务器列表批量修改"
            >
              <Input
                id={O.reportUrlInput}
                type="url"
                placeholder="https://monitor.example.com"
                value={d.reportServerUrl}
                onChange={(e) =>
                  I((t) => ({
                    ...t,
                    reportServerUrl: e.target.value,
                  }))
                }
              />
            </FormField>
            {groups.length > 0 ? (
              <FormField label="默认分组" htmlFor="admin-enroll-group">
                <Select
                  id="admin-enroll-group"
                  value={d.defaultGroup}
                  options={[
                    ...(!groups.some((e) => e.id === d.defaultGroup) && d.defaultGroup
                      ? [
                          {
                            value: d.defaultGroup,
                            label: "默认分组",
                          },
                        ]
                      : []),
                    ...groups.map((e) => ({
                      value: e.id,
                      label: e.name,
                    })),
                  ]}
                  onChange={(defaultGroup) =>
                    I((t) => ({
                      ...t,
                      defaultGroup,
                    }))
                  }
                />
              </FormField>
            ) : null}
            <FormField label="接入审核" layout="inline">
              <div className="admin-inline-row">
                <Switch
                  checked={d.requireApproval}
                  label="需要审核"
                  onChange={(e) =>
                    I((t) => ({
                      ...t,
                      requireApproval: e,
                    }))
                  }
                />
                <span className="admin-field-unit">{d.requireApproval ? "需要审核" : "自动通过"}</span>
              </div>
            </FormField>
          </div>
        </Drawer>
      ) : null}
      {showSpecialNetwork ? (
        <Drawer
          open={Jr}
          title="特殊网络安装"
          description="适用于无法直连面板与外网的 Linux 节点，经内网反代完成下载与上报"
          size="wide"
          onClose={() => Nn(false)}
          footer={<FormDrawerFooter onCancel={() => Nn(false)} cancelLabel="关闭" />}
        >
          <div className="admin-form-stack">
            {Se || Ne === null ? (
              <Banner
                tone={xe ? "danger" : "warning"}
                actions={
                  xe ? (
                    <Button size="sm" icon="refresh" onClick={ot}>
                      重试
                    </Button>
                  ) : null
                }
              >
                {xe
                  ? `未能确认面板下载源状态（${Qe}），确认前暂不可复制安装命令`
                  : "正在核对面板 Agent 下载源设置，确认前暂不可复制安装命令"}
              </Banner>
            ) : Ne === false ? (
              <Banner
                tone="warning"
                actions={
                  <Button size="sm" variant="primary" loading={Ye} onClick={() => void lt()}>
                    {Ye ? "正在切换…" : "改回智能"}
                  </Button>
                }
              >
                当前 Agent 安装源设为只用 GitHub，需改回智能模式才能经面板下载
              </Banner>
            ) : null}
            {On ? (
              <Banner
                tone="warning"
                actions={
                  <Button size="sm" variant="primary" loading={kn} onClick={() => void at()}>
                    {kn ? "正在切换…" : "改为主动模式"}
                  </Button>
                }
              >
                特殊网络安装仅支持主动模式
              </Banner>
            ) : null}
            <FormField
              label="1. 填写反代地址"
              htmlFor={O.snProxyUrl}
              hint={
                A.valid && A.http
                  ? "地址为 http 时，安装授权与通讯密钥在内网中明文传输"
                  : "能上网的那台机器在内网里的地址和端口，要安装的机器用它访问面板"
              }
              error={
                !A.empty && !A.valid
                  ? "地址需以 http:// 或 https:// 开头，且不带账号、查询参数或锚点"
                  : undefined
              }
            >
              <Input
                id={O.snProxyUrl}
                type="url"
                placeholder="http://10.0.0.2:8080"
                autoComplete="off"
                value={Un}
                onChange={(e) => Qr(e.target.value)}
              />
            </FormField>
            <FormField label="2. 在能上网的机器上反代面板" hint="反代需长期保留，放行内网端口">
              <div className="admin-form-stack">
                <div className="admin-enroll-bar">
                  <SegmentedControl
                    size="sm"
                    role="tablist"
                    ariaLabel="反代软件"
                    value={Te}
                    options={[
                      {
                        value: "nginx",
                        label: "Nginx",
                      },
                      {
                        value: "caddy",
                        label: "Caddy",
                      },
                    ]}
                    onChange={Yr}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="copy"
                    disabled={!A.valid || !me}
                    onClick={() => {
                      const e = Te === "caddy" ? sn.caddy : sn.nginx;
                      c_2(e, vr.current).then((t) =>
                        n(t ? "反代配置已复制" : "复制失败，请手动复制", t ? "success" : "error"),
                      );
                    }}
                  >
                    复制
                  </Button>
                </div>
                <Textarea
                  ref={vr}
                  readOnly
                  mono
                  wrap="off"
                  rows={Te === "nginx" ? 12 : 6}
                  aria-label={Te === "nginx" ? "Nginx 反代配置" : "Caddy 反代配置"}
                  value={Te === "caddy" ? sn.caddy : sn.nginx}
                />
              </div>
            </FormField>
            <FormField
              label="3. 在要安装的机器上以 root 执行"
              htmlFor={O.snCommandOutput}
              hint="装好后可在节点编辑页补充公网地址以显示地区与国旗"
            >
              <div className={Ur}>
                <Input
                  id={O.snCommandOutput}
                  ref={hr}
                  readOnly
                  mono
                  aria-label="特殊网络安装命令"
                  className="admin-enroll-cmd-input"
                  value={value}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button variant="primary" icon="copy" disabled={!kr} loading={$n} onClick={() => void st()}>
                  {$n ? "正在生成…" : "复制"}
                </Button>
              </div>
            </FormField>
          </div>
        </Drawer>
      ) : null}
      <ConfirmDialog
        open={Xr}
        title="撤销当前安装授权？"
        message="撤销后，已复制的安装命令将立即失效；已接入的节点不受影响。"
        confirmLabel="撤销"
        confirmVariant="primary"
        tone="danger"
        busy={ae === "revoke"}
        onConfirm={() => void Zr()}
        onCancel={() => bn(false)}
      />
    </div>
  );
  if (variant === "drawer") {
    return $r;
  }
  return (
    <Card
      title={title}
      icon="radar"
      actions={
        showSettings ? (
          <Button size="sm" icon="settings" onClick={Tn}>
            接入设置
          </Button>
        ) : undefined
      }
    >
      {$r}
    </Card>
  );
}
export {
  installScriptFrom,
  EnrollWorkbench,
  normalizeInstallScriptUrl,
  publicPanelUrl,
  windowsInstallCommand,
  linuxInstallCommand,
  windowsUninstallCommand,
  linuxUninstallCommand,
  normalizeHttpUrl,
};
