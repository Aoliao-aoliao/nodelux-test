import {
  resolveRequestError as c_1,
  describeRequestError as d_1,
  HttpError as H,
  fetchJSON as a,
  apiFetch as r_1,
} from "../app/http";
import {
  useConfirm,
  Drawer,
  Badge,
  Button,
  Banner,
  CopyButton,
  EmptyState,
  SettingRow,
  SegmentedControl,
  pad2,
  ReauthRequiredError,
  apiPatch,
  apiGet,
  apiDelete,
  apiPost,
  isApiSuccess,
  apiMessage,
  apiPut,
  TruncatedText,
  Card,
  SubTabs,
  ListToolbar,
  DataTable,
  FormField,
  Select,
  NumberInput,
  Input,
  FormDrawerFooter,
  SettingsCell,
  Switch,
  runWithToast,
  IconButton,
  getPasskeyReauthOptions,
  useAsyncAction,
  KeyValueGrid,
  Checkbox,
  SettingsGrid,
  SettingsSection,
  SettingsLayout,
} from "./admin-core";
import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { Icon as I_2 } from "../app/Icon";
import { StateLines as CA_1 } from "../app/State";
import "../app/format";
import "../app/shared-utils";
import { navigate, useEmerge, readInitialPageData, runTabTransition, pendingPageData } from "./admin-router";
import { logout } from "./admin";
import { toast as n_2, Dialog as D_2 } from "../app/ui-core";
import { isPasskeySupported, getPasskeyAssertion, createPasskey, useReauthDialog } from "./AdminReauthDialog";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/runtime";
const QR_VERSIONS = [
  {
    version: 1,
    dataCodewords: 16,
    ecPerBlock: 10,
    blocks: [[1, 16]],
    alignment: [],
  },
  {
    version: 2,
    dataCodewords: 28,
    ecPerBlock: 16,
    blocks: [[1, 28]],
    alignment: [6, 18],
  },
  {
    version: 3,
    dataCodewords: 44,
    ecPerBlock: 26,
    blocks: [[1, 44]],
    alignment: [6, 22],
  },
  {
    version: 4,
    dataCodewords: 64,
    ecPerBlock: 18,
    blocks: [[2, 32]],
    alignment: [6, 26],
  },
  {
    version: 5,
    dataCodewords: 86,
    ecPerBlock: 24,
    blocks: [[2, 43]],
    alignment: [6, 30],
  },
  {
    version: 6,
    dataCodewords: 108,
    ecPerBlock: 16,
    blocks: [[4, 27]],
    alignment: [6, 34],
  },
  {
    version: 7,
    dataCodewords: 124,
    ecPerBlock: 18,
    blocks: [[4, 31]],
    alignment: [6, 22, 38],
  },
  {
    version: 8,
    dataCodewords: 154,
    ecPerBlock: 22,
    blocks: [
      [2, 38],
      [2, 39],
    ],
    alignment: [6, 24, 42],
  },
  {
    version: 9,
    dataCodewords: 182,
    ecPerBlock: 22,
    blocks: [
      [3, 36],
      [2, 37],
    ],
    alignment: [6, 26, 46],
  },
  {
    version: 10,
    dataCodewords: 216,
    ecPerBlock: 26,
    blocks: [
      [4, 43],
      [1, 44],
    ],
    alignment: [6, 28, 50],
  },
  {
    version: 11,
    dataCodewords: 254,
    ecPerBlock: 30,
    blocks: [
      [1, 50],
      [4, 51],
    ],
    alignment: [6, 30, 54],
  },
  {
    version: 12,
    dataCodewords: 290,
    ecPerBlock: 22,
    blocks: [
      [6, 36],
      [2, 37],
    ],
    alignment: [6, 32, 58],
  },
  {
    version: 13,
    dataCodewords: 334,
    ecPerBlock: 22,
    blocks: [
      [8, 37],
      [1, 38],
    ],
    alignment: [6, 34, 62],
  },
  {
    version: 14,
    dataCodewords: 365,
    ecPerBlock: 24,
    blocks: [
      [4, 40],
      [5, 41],
    ],
    alignment: [6, 26, 46, 66],
  },
];
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let t = 1;
  for (let n = 0; n < 255; n += 1) {
    GF_EXP[n] = t;
    GF_LOG[t] = n;
    t <<= 1;
    if (t & 256) {
      t ^= 285;
    }
  }
  for (let n = 255; n < 512; n += 1) {
    GF_EXP[n] = GF_EXP[n - 255];
  }
}
const gfMul = (t, n) => {
  if (t === 0 || n === 0) {
    return 0;
  }
  return GF_EXP[GF_LOG[t] + GF_LOG[n]];
};
function rsGenerator(t, ecPerBlock) {
  let s = new Uint8Array([1]);
  for (let l = 0; l < ecPerBlock; l += 1) {
    const o = new Uint8Array(s.length + 1);
    const r = GF_EXP[l];
    for (let c = 0; c < s.length; c += 1) {
      o[c] = (o[c] ?? 0) ^ (s[c] ?? 0);
      o[c + 1] = (o[c + 1] ?? 0) ^ gfMul(s[c] ?? 0, r);
    }
    s = o;
  }
  const a = new Uint8Array(ecPerBlock);
  for (let l = 0; l < t.length; l += 1) {
    const o = t[l] ^ a[0];
    a.copyWithin(0, 1);
    a[ecPerBlock - 1] = 0;
    if (o !== 0) {
      for (let r = 0; r < ecPerBlock; r += 1) {
        a[r] = (a[r] ?? 0) ^ gfMul(s[r + 1] ?? 0, o);
      }
    }
  }
  return a;
}
function encodeQrData(t, n) {
  const s = [];
  const a = (y, f) => {
    for (let i = f - 1; i >= 0; i -= 1) {
      s.push((y >>> i) & 1);
    }
  };
  a(4, 4);
  a(t.length, n.version <= 9 ? 8 : 16);
  for (let y = 0; y < t.length; y += 1) {
    a(t[y], 8);
  }
  a(0, Math.min(4, n.dataCodewords * 8 - s.length));
  while (s.length % 8 !== 0) {
    s.push(0);
  }
  const l = new Uint8Array(n.dataCodewords);
  const o = s.length / 8;
  for (let y = 0; y < o; y += 1) {
    let f = 0;
    for (let i = 0; i < 8; i += 1) {
      f = (f << 1) | s[y * 8 + i];
    }
    l[y] = f;
  }
  const r = [236, 17];
  for (let y = o; y < n.dataCodewords; y += 1) {
    l[y] = r[(y - o) & 1];
  }
  const c = [];
  const u = [];
  let b = 0;
  let k = 0;
  for (const [y, f] of n.blocks) {
    k = Math.max(k, f);
    for (let i = 0; i < y; i += 1) {
      const T = l.subarray(b, b + f);
      b += f;
      c.push(T);
      u.push(rsGenerator(T, n.ecPerBlock));
    }
  }
  const p = new Uint8Array(l.length + u.length * n.ecPerBlock);
  let x = 0;
  for (let y = 0; y < k; y += 1) {
    for (const f of c) {
      if (y < f.length) {
        p[x++] = f[y];
      }
    }
  }
  for (let y = 0; y < n.ecPerBlock; y += 1) {
    for (const f of u) {
      p[x++] = f[y];
    }
  }
  return p;
}
function bchRemainder(t, n, s, a = 0) {
  let l = t;
  for (let o = 0; o < n; o += 1) {
    l = (l << 1) ^ (((l >>> (n - 1)) & 1) * s);
  }
  return ((t << n) | l) ^ a;
}
const QR_MASKS = [
  (t, n) => (t + n) % 2 === 0,
  (t, n) => n % 2 === 0,
  (t) => t % 3 === 0,
  (t, n) => (t + n) % 3 === 0,
  (t, n) => (Math.floor(n / 2) + Math.floor(t / 3)) % 2 === 0,
  (t, n) => ((t * n) % 2) + ((t * n) % 3) === 0,
  (t, n) => (((t * n) % 2) + ((t * n) % 3)) % 2 === 0,
  (t, n) => (((t + n) % 2) + ((t * n) % 3)) % 2 === 0,
];
function drawFormatBits(t, size, s) {
  const a = bchRemainder(s % 8, 10, 1335, 21522);
  const l = (o, r, c) => {
    t[r * size + o] = c ? 1 : 0;
  };
  for (let o = 0; o <= 5; o += 1) {
    l(8, o, ((a >>> o) & 1) === 1);
  }
  l(8, 7, ((a >>> 6) & 1) === 1);
  l(8, 8, ((a >>> 7) & 1) === 1);
  l(7, 8, ((a >>> 8) & 1) === 1);
  for (let o = 9; o < 15; o += 1) {
    l(14 - o, 8, ((a >>> o) & 1) === 1);
  }
  for (let o = 0; o < 8; o += 1) {
    l(size - 1 - o, 8, ((a >>> o) & 1) === 1);
  }
  for (let o = 8; o < 15; o += 1) {
    l(8, size - 15 + o, ((a >>> o) & 1) === 1);
  }
  l(8, size - 8, true);
}
function maskPenalty(t, size) {
  let s = 0;
  const a = (c) => {
    let u = c(0);
    let b = 1;
    for (let k = 1; k < size; k += 1) {
      const p = c(k);
      if (p === u) {
        b += 1;
      } else {
        if (b >= 5) {
          s += 3 + (b - 5);
        }
        u = p;
        b = 1;
      }
    }
    if (b >= 5) {
      s += 3 + (b - 5);
    }
    for (let k = 0; k <= size - 11; k += 1) {
      const p = c(k);
      const x = c(k + 1);
      const y = c(k + 2);
      const f = c(k + 3);
      const i = c(k + 4);
      const T = c(k + 5);
      const m = c(k + 6);
      const g = c(k + 7);
      const w = c(k + 8);
      const L = c(k + 9);
      const z = c(k + 10);
      if (
        (p === 1 &&
          x === 0 &&
          y === 1 &&
          f === 1 &&
          i === 1 &&
          T === 0 &&
          m === 1 &&
          g === 0 &&
          w === 0 &&
          L === 0 &&
          z === 0) ||
        (p === 0 &&
          x === 0 &&
          y === 0 &&
          f === 0 &&
          i === 1 &&
          T === 0 &&
          m === 1 &&
          g === 1 &&
          w === 1 &&
          L === 0 &&
          z === 1)
      ) {
        s += 40;
      }
    }
  };
  for (let c = 0; c < size; c += 1) {
    a((u) => t[c * size + u]);
  }
  for (let c = 0; c < size; c += 1) {
    a((u) => t[u * size + c]);
  }
  for (let c = 0; c < size - 1; c += 1) {
    const u = c * size;
    const b = u + size;
    for (let k = 0; k < size - 1; k += 1) {
      const p = t[u + k];
      if (p === t[u + k + 1] && p === t[b + k] && p === t[b + k + 1]) {
        s += 3;
      }
    }
  }
  let l = 0;
  const o = size * size;
  for (let c = 0; c < o; c += 1) {
    l += t[c];
  }
  const r = Math.floor(Math.abs((l * 100) / o - 50) / 5);
  s += r * 10;
  return s;
}
function encodeQr(t) {
  const n = new TextEncoder().encode(t);
  const s = QR_VERSIONS.find((i) => 4 + (i.version <= 9 ? 8 : 16) + n.length * 8 <= i.dataCodewords * 8);
  if (!s) {
    throw new Error("二维码内容超出承载上限");
  }
  const size = s.version * 4 + 17;
  const l = new Uint8Array(size * size);
  const o = new Uint8Array(size * size);
  const r = (i, T, m) => {
    if (i < 0 || T < 0 || i >= size || T >= size) {
      return;
    }
    const g = T * size + i;
    l[g] = 1;
    o[g] = m ? 1 : 0;
  };
  const c = (i, T) => {
    for (let m = -4; m <= 4; m += 1) {
      for (let g = -4; g <= 4; g += 1) {
        const w = Math.max(Math.abs(g), Math.abs(m));
        r(i + g, T + m, w !== 2 && w !== 4);
      }
    }
  };
  c(3, 3);
  c(size - 4, 3);
  c(3, size - 4);
  for (let i = 0; i < size; i += 1) {
    if (!l[6 * size + i]) {
      r(i, 6, i % 2 === 0);
    }
    if (!l[i * size + 6]) {
      r(6, i, i % 2 === 0);
    }
  }
  const s_alignment = s.alignment;
  for (let i = 0; i < s_alignment.length; i += 1) {
    for (let T = 0; T < s_alignment.length; T += 1) {
      if (!(
        (i === 0 && T === 0) ||
        (i === 0 && T === s_alignment.length - 1) ||
        (i === s_alignment.length - 1 && T === 0)
      )) {
        for (let m = -2; m <= 2; m += 1) {
          for (let g = -2; g <= 2; g += 1) {
            r(s_alignment[i] + g, s_alignment[T] + m, Math.max(Math.abs(g), Math.abs(m)) !== 1);
          }
        }
      }
    }
  }
  for (let i = 0; i <= 8; i += 1) {
    if (!l[8 * size + i]) {
      r(i, 8, false);
    }
    if (!l[i * size + 8]) {
      r(8, i, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    r(size - 1 - i, 8, false);
    r(8, size - 1 - i, false);
  }
  r(8, size - 8, true);
  if (s.version >= 7) {
    const i = bchRemainder(s.version, 12, 7973);
    for (let T = 0; T < 18; T += 1) {
      const m = ((i >>> T) & 1) === 1;
      const g = size - 11 + (T % 3);
      const w = Math.floor(T / 3);
      r(g, w, m);
      r(w, g, m);
    }
  }
  const b = encodeQrData(n, s);
  let k = 0;
  const p = b.length * 8;
  for (let i = size - 1; i >= 1; i -= 2) {
    if (i === 6) {
      i = 5;
    }
    for (let T = 0; T < size; T += 1) {
      const m = ((i + 1) & 2) === 0 ? size - 1 - T : T;
      for (let g = 0; g < 2; g += 1) {
        const w = i - g;
        const L = m * size + w;
        if (!l[L]) {
          o[L] = k < p && ((b[k >>> 3] >>> (7 - (k & 7))) & 1) === 1 ? 1 : 0;
          k += 1;
        }
      }
    }
  }
  let mask = 0;
  let Number_POSITIVE_INFINITY = Number.POSITIVE_INFINITY;
  let f = o;
  for (let i = 0; i < QR_MASKS.length; i += 1) {
    const T = QR_MASKS[i];
    const m = new Uint8Array(o);
    for (let w = 0; w < size; w += 1) {
      const L = w * size;
      for (let z = 0; z < size; z += 1) {
        const B = L + z;
        if (!l[B] && T(z, w)) {
          m[B] = (m[B] ?? 0) ^ 1;
        }
      }
    }
    drawFormatBits(m, size, i);
    const g = maskPenalty(m, size);
    if (g < Number_POSITIVE_INFINITY) {
      Number_POSITIVE_INFINITY = g;
      mask = i;
      f = m;
    }
  }
  return {
    size,
    modules: Array.from(f, (i) => i === 1),
    mask,
  };
}
function tryEncodeQr(t) {
  try {
    const { size, modules } = encodeQr(t);
    const a = [];
    for (let l = 0; l < size; l += 1) {
      a.push(modules.slice(l * size, (l + 1) * size));
    }
    return a;
  } catch {
    return null;
  }
}
function qrSvgPath(t, n = 4, s = 4) {
  const a = Array.isArray(t) ? t.length : t.size;
  const l = Array.isArray(t) ? (x, y) => !!t[y]?.[x] : (x, y) => !!t.modules[y * a + x];
  const o = (a + s * 2) * n;
  const r = Math.ceil((o * 3) / 4) * 4;
  const c = r * o;
  const u = 54 + c;
  const b = new Uint8Array(u);
  const k = new DataView(b.buffer);
  b[0] = 66;
  b[1] = 77;
  k.setUint32(2, u, true);
  k.setUint32(10, 54, true);
  k.setUint32(14, 40, true);
  k.setInt32(18, o, true);
  k.setInt32(22, -o, true);
  k.setUint16(26, 1, true);
  k.setUint16(28, 24, true);
  k.setUint32(34, c, true);
  for (let x = 0; x < o; x += 1) {
    const y = Math.floor(x / n) - s;
    const f = 54 + x * r;
    for (let i = 0; i < o; i += 1) {
      const T = Math.floor(i / n) - s;
      const m = y >= 0 && y < a && T >= 0 && T < a && l(T, y) ? 0 : 255;
      const g = f + i * 3;
      b[g] = m;
      b[g + 1] = m;
      b[g + 2] = m;
    }
  }
  let p = "";
  for (let x = 0; x < b.length; x += 1) {
    p += String.fromCharCode(b[x]);
  }
  return `data:image/bmp;base64,${btoa(p)}`;
}
const requireValue = (t, n) => {
  if (t == null) {
    throw new H(n, 200, null);
  }
  return t;
};
const fetchField = async (t, n, fallbackError) => {
  const l = (
    await apiGet(t, {
      fallbackError,
    })
  )?.[n];
  if (Array.isArray(l)) {
    return l;
  }
  return [];
};
async function fetchSecurityStats() {
  const t = await apiGet("/api/admin/security/stats", {
    raw: true,
  });
  return {
    totalLogins: Number(t.totalLogins) || 0,
    failedAttempts: Number(t.failedAttempts) || 0,
    lockedAccounts: Number(t.lockedAccounts) || 0,
    securityScore: typeof t.securityScore === "number" ? t.securityScore : 0,
    todayLogins: Number(t.todayLogins) || 0,
    issues: Array.isArray(t.issues) ? t.issues.map(String) : [],
    hints: Array.isArray(t.hints) ? t.hints.map(String) : [],
    timestamp: typeof t.timestamp === "string" ? t.timestamp : undefined,
  };
}
async function fetchSecurityHealth() {
  const t = await apiGet("/api/admin/security/health", {
    raw: true,
  });
  if (t.health && typeof t.health === "object") {
    return t.health;
  }
  return t;
}
async function fetchAlertRules() {
  try {
    const t = await apiGet("/api/admin/v1/notification/alert-rules?limit=200&offset=0", {
      raw: true,
    });
    const n = (Array.isArray(t?.data) ? t.data : []).find((a) => a && a.source_id === "security:builtin");
    if (!n || !n.enabled) {
      return false;
    }
    const s = (n.effectiveCondition || n.condition_json || {}).events || {};
    return !!(s.loginSuccess || s.loginFailure || s.accountLocked);
  } catch {
    return false;
  }
}
const fetchSecurityContext = () =>
  apiGet("/api/admin/v1/security/context", {
    fallbackError: "读取安全设置上下文失败",
  });
const fetchSecondFactor = () =>
  apiGet("/api/admin/v1/auth/second-factor", {
    fallbackError: "读取两步验证状态失败",
  });
async function generateTotp() {
  const t = await apiPost("/api/admin/2fa/generate", undefined, {
    raw: true,
    fallbackError: "生成动态码密钥失败",
  });
  if (!t.success || typeof t.secret !== "string") {
    throw new H(apiMessage(t, "生成动态码密钥失败"), 200, t, "POST");
  }
  return {
    secret: t.secret,
    qrCodeUrl: String(t.qrCodeUrl || t.qrCode || ""),
    backupCodes: Array.isArray(t.backupCodes) ? t.backupCodes.map(String) : [],
  };
}
const enableTotp = (t) =>
  apiPost("/api/admin/2fa/enable", t, {
    fallbackError: "开启动态码 App 失败",
  });
const disableTotp = (token) =>
  apiPost(
    "/api/admin/2fa/disable",
    {
      token,
    },
    {
      fallbackError: "关闭动态码 App 失败",
    },
  );
const fetchTotpStatus = async () => ({
  enabled: !!(
    await apiGet("/api/admin/2fa/status", {
      raw: true,
    })
  ).status?.enabled,
});
const startChannelEnable = (channel) =>
  apiPost(
    `/api/admin/v1/auth/second-factor/${channel}/actions/start-enable`,
    {},
    {
      fallbackError: "发送确认失败",
    },
  );
const confirmChannelEnable = (t, code) =>
  apiPost(
    `/api/admin/v1/auth/second-factor/${t}/actions/confirm-enable`,
    code
      ? {
          code,
        }
      : {},
    {
      fallbackError: "验证失败",
    },
  );
const disableChannel = (channel) =>
  apiPost(
    `/api/admin/v1/auth/second-factor/${channel}/actions/disable`,
    {},
    {
      fallbackError: "关闭验证方式失败",
    },
  );
const setLoginPolicy = (loginPolicy) =>
  apiPatch(
    "/api/admin/v1/auth/second-factor",
    {
      loginPolicy,
    },
    {
      fallbackError: "保存登录验证策略失败",
    },
  );
const setPreferredMethod = (preferredMethod) =>
  apiPatch(
    "/api/admin/v1/auth/second-factor/preferred-method",
    {
      preferredMethod,
    },
    {
      fallbackError: "保存首选方式失败",
    },
  );
const clearTrustedDevices = () =>
  apiDelete("/api/admin/v1/auth/second-factor/trusted-devices", {
    fallbackError: "清除已记住浏览器失败",
  });
const regenerateBackupCodes = async () => {
  const t = await apiPost(
    "/api/admin/v1/auth/second-factor/backup-codes/actions/regenerate",
    {},
    {
      fallbackError: "重新生成备用码失败",
    },
  );
  if (Array.isArray(t?.backupCodes)) {
    return t.backupCodes;
  }
  return [];
};
const fetchSessions = () => fetchField("/api/admin/v1/security/sessions", "sessions", "读取活跃会话失败");
const revokeSession = (sessionId) =>
  apiPost(
    `/api/admin/v1/security/sessions/${encodeURIComponent(sessionId)}/revoke`,
    {},
    {
      fallbackError: "撤销会话失败",
    },
  );
const fetchRevokeChoices = () =>
  fetchField("/api/admin/v1/security/revoke-all", "choices", "读取收回清单失败");
const revokeAll = (t) =>
  apiPost("/api/admin/v1/security/revoke-all", t, {
    fallbackError: "收回权限失败",
  });
async function fetchPasswordContext() {
  return apiGet("/api/admin/v1/auth/password-context").catch(() => ({
    forceChange: false,
    skipCurrentPassword: false,
    passkeyAvailable: false,
    preferPasskey: false,
  }));
}
async function changePassword(t) {
  const n = await apiPost("/admin/change-password", t, {
    raw: true,
    fallbackError: "修改密码失败",
  });
  if (!isApiSuccess(n)) {
    throw new H(apiMessage(n, "修改密码失败"), 200, n, "POST");
  }
  return apiMessage(n, "密码已修改，所有登录会话已失效，需用新密码重新登录");
}
async function fetchPanelStatus() {
  try {
    const t = await a(`/status?_=${Date.now()}`, {
      cache: "no-store",
      recoverAuth: false,
    });
    if (typeof t?.data?.authenticated === "boolean") {
      return t.data.authenticated;
    }
    return null;
  } catch {
    return null;
  }
}
const fetchAccessControl = () =>
  apiGet("/api/admin/v1/access-control", {
    fallbackError: "读取访问策略失败",
  });
const setAccessMode = (mode) =>
  apiPost(
    "/api/admin/v1/access-control/mode",
    {
      mode,
    },
    {
      fallbackError: "保存访问模式失败",
    },
  );
const setPassphrase = (passphrase) =>
  apiPost(
    "/api/admin/v1/access-control/passphrase",
    {
      passphrase,
    },
    {
      fallbackError: "保存口令失败",
    },
  );
const clearPassphrase = () =>
  apiDelete("/api/admin/v1/access-control/passphrase", {
    fallbackError: "清除口令失败",
  });
const createSiteToken = (t) =>
  apiPost("/api/admin/v1/access-control/tokens", t, {
    fallbackError: "创建站点访问令牌失败",
  });
const saveGuestVisibility = (t, n) =>
  apiPost(
    "/api/admin/personalization",
    {
      personalization:
        t === "premiumGuestVisible"
          ? {
              assetPreview: {
                premiumGuestVisible: n,
              },
            }
          : {
              [t]: {
                guestVisible: n,
              },
            },
    },
    {
      fallbackError: "保存访客可见设置失败",
    },
  );
async function fetchNodeStatus() {
  const t = await apiGet(`/api/allnode_status?_t=${Date.now()}`, {
    raw: true,
  });
  return Object.entries(t?.success && t.data ? t.data : {})
    .filter(([n]) => !!n)
    .map(([n, s]) => ({
      sid: n,
      name: s?.name ? String(s.name) : n,
    }));
}
const fetchShareTokens = (t) =>
  fetchField(
    `/api/admin/v1/stats-share-tokens?status=${encodeURIComponent(t)}&page=1&pageSize=100`,
    "items",
    "获取分享链接列表失败",
  );
const createShareToken = (t) =>
  apiPost("/api/admin/v1/stats-share-tokens", t, {
    fallbackError: "创建分享链接失败",
  });
const revokeShareToken = (t) =>
  apiPost(
    `/api/admin/v1/stats-share-tokens/${encodeURIComponent(t)}/actions/revoke`,
    {},
    {
      fallbackError: "撤销分享链接失败",
    },
  );
const fetchShareAccessLogs = (t) =>
  fetchField(
    `/api/admin/v1/stats-share-tokens/${encodeURIComponent(t)}/access-logs?page=1&pageSize=100`,
    "items",
    "获取访问日志失败",
  );
const setWebsshEnabled = (webssh_enabled) =>
  apiPost(
    "/admin/setting",
    {
      webssh_enabled,
    },
    {
      fallbackError: "保存网页终端开关失败",
    },
  );
async function fetchLoginPath() {
  const t = await apiGet("/admin/login-path", {
    fallbackError: "读取登录入口状态失败",
  });
  const n = t?.stats || {};
  const s = !!n.randomizeEnabled;
  return {
    currentPath: (s && t?.currentPath) || "/login",
    randomizeEnabled: s,
    lastChanged: n.lastChanged ?? n.lastUpdated ?? null,
  };
}
const fetchLoginPathConfig = () =>
  apiGet("/admin/login-path/config", {
    fallbackError: "读取登录入口配置失败",
  }).then((t) => ({
    allowRandomize: t?.allowRandomize === true,
  }));
const setLoginPathRandomize = (allowRandomize) =>
  apiPost(
    "/admin/login-path/config",
    {
      allowRandomize,
    },
    {
      fallbackError: "更新登录入口配置失败",
    },
  );
const setLoginPath = (newPath, reason = "manual") =>
  apiPost(
    "/admin/login-path",
    {
      newPath,
      reason,
    },
    {
      fallbackError: "设置登录入口失败",
    },
  );
async function changeLoginPath() {
  const t = await apiPost("/admin/login-path/change", undefined, {
    fallbackError: "变更登录入口失败",
  });
  if (typeof t === "string") {
    return t;
  }
  return t?.message || "登录入口已变更";
}
async function sendLoginPath() {
  const t = await apiPost("/send-login-path", undefined, {
    raw: true,
    fallbackError: "发送登录入口失败",
  });
  if (!isApiSuccess(t)) {
    throw new H(apiMessage(t, "发送登录入口失败"), 200, t, "POST");
  }
  return {
    message: apiMessage(t, "登录入口已发送"),
    partial: t.partial === true,
  };
}
async function fetchLoginPathHistory() {
  const [t, n] = await Promise.all([
    apiGet("/api/admin/audit/logs?eventType=login_path_changed&page=1&pageSize=10", {
      raw: true,
    }).catch(() => ({
      logs: [],
    })),
    apiGet("/api/admin/audit/logs?eventType=send_login_path&page=1&pageSize=10", {
      raw: true,
    }).catch(() => ({
      logs: [],
    })),
  ]);
  return [...(t.logs || []), ...(n.logs || [])]
    .sort((s, a) => Number(a.timestamp || 0) - Number(s.timestamp || 0))
    .slice(0, 10);
}
const fetchAuthSettings = () =>
  apiGet("/api/admin/security/auth-settings", {
    fallbackError: "读取登录方式失败",
  });
const setPasswordLoginDisabled = (passwordLoginDisabled, n = false) =>
  apiPost(
    "/api/admin/security/auth-settings",
    {
      passwordLoginDisabled,
      ...(n
        ? {
            force: true,
          }
        : {}),
    },
    {
      fallbackError: "更新密码登录设置失败",
    },
  );
async function fetchGithubConfig() {
  const t = await apiGet("/api/admin/github/config", {
    fallbackError: "读取 GitHub 配置失败",
  });
  return {
    configured: !!t?.configured,
    clientIdMasked: String(t?.clientIdMasked || ""),
    secretMasked: !!t?.secretMasked,
    source: String(t?.source || "db"),
    callbackUrlSuggested: String(t?.callbackUrlSuggested || ""),
    requiredScopes: Array.isArray(t?.requiredScopes) ? t.requiredScopes.map(String) : ["user:email"],
  };
}
const saveGithubConfig = (clientId, clientSecret) =>
  apiPost(
    "/api/admin/github/config",
    {
      clientId,
      clientSecret,
    },
    {
      fallbackError: "保存 GitHub 配置失败",
    },
  );
const testGithubLogin = async () =>
  requireValue(
    (
      await apiGet("/github/login", {
        fallbackError: "GitHub 配置测试失败",
      })
    )?.authUrl,
    "GitHub 配置测试失败",
  );
const fetchGithubBinding = () =>
  apiGet("/api/admin/github/binding/status", {
    fallbackError: "读取 GitHub 绑定状态失败",
  }).then((t) => ({
    bound: !!t?.bound,
    githubUsername: String(t?.githubUsername || ""),
    githubId: String(t?.githubId || ""),
  }));
const fetchGithubTrust = () =>
  apiGet("/api/admin/github/whitelist", {
    fallbackError: "读取 GitHub 2FA 信任设置失败",
  }).then((t) => !!t?.githubTrust2fa);
const setGithubTrust = (githubTrust2fa) =>
  apiPost(
    "/api/admin/github/whitelist",
    {
      githubTrust2fa,
    },
    {
      fallbackError: "保存 GitHub 2FA 信任设置失败",
    },
  );
const startGithubBind = async () =>
  requireValue(
    (
      await apiGet("/api/admin/github/bind/start", {
        fallbackError: "启动 GitHub 绑定失败",
      })
    )?.authUrl,
    "启动 GitHub 绑定失败",
  );
const unbindGithub = () =>
  apiPost("/api/admin/github/binding/unbind", undefined, {
    fallbackError: "解绑 GitHub 账户失败",
  });
async function fetchPasskeys() {
  const t = await apiGet("/api/admin/v1/auth/passkeys", {
    fallbackError: "读取通行密钥列表失败",
  });
  return {
    passkeys: Array.isArray(t?.passkeys) ? t.passkeys : [],
    max: Number(t?.max) || 10,
  };
}
const startPasskeyRegistration = async () =>
  requireValue(
    (
      await apiPost(
        "/api/admin/v1/auth/passkeys/actions/start",
        {},
        {
          fallbackError: "启动添加通行密钥失败",
        },
      )
    )?.options,
    "启动添加通行密钥失败",
  );
const finishPasskeyRegistration = (response) =>
  apiPost(
    "/api/admin/v1/auth/passkeys",
    {
      response,
    },
    {
      fallbackError: "保存通行密钥失败",
    },
  );
const renamePasskey = (t, name) =>
  apiPatch(
    `/api/admin/v1/auth/passkeys/${encodeURIComponent(t)}`,
    {
      name,
    },
    {
      fallbackError: "修改名称失败",
    },
  );
const deletePasskey = (t) =>
  apiDelete(`/api/admin/v1/auth/passkeys/${encodeURIComponent(t)}`, {
    fallbackError: "删除通行密钥失败",
  });
const fetchCaptchaSettings = () =>
  apiGet("/api/admin/security/captcha-settings", {
    fallbackError: "读取人机验证配置失败",
  });
async function saveCaptchaSettings(t) {
  const n = await apiPost("/api/admin/security/captcha-settings", t, {
    raw: true,
    fallbackError: "保存人机验证配置失败",
  });
  if (!n.success) {
    throw new H(apiMessage(n, "保存人机验证配置失败"), 200, n, "POST");
  }
  return apiMessage(n, "人机验证配置已保存");
}
async function testCaptcha(captchaToken, n) {
  const s = await apiPost(
    "/api/admin/security/captcha-test",
    {
      ...(n || {}),
      captchaToken,
    },
    {
      raw: true,
      fallbackError: "人机验证测试未通过，请重新完成验证",
    },
  );
  if (!s.success) {
    throw new H(apiMessage(s, "人机验证测试未通过，请重新完成验证"), 200, s, "POST");
  }
  return {
    enableTicket: typeof s.enableTicket === "string" && s.enableTicket.trim() ? s.enableTicket.trim() : null,
  };
}
const fetchMcp = () =>
  apiGet("/api/admin/v1/mcp", {
    fallbackError: "读取远程 MCP 配置失败",
  });
const saveMcpSettings = (t) =>
  apiPut("/api/admin/v1/mcp/settings", t, {
    fallbackError: "保存远程 MCP 设置失败",
  });
const createMcpToken = (t) =>
  apiPost("/api/admin/v1/mcp/tokens", t, {
    fallbackError: "生成 MCP Token 失败",
  });
const revokeMcpToken = (t) =>
  apiDelete(`/api/admin/v1/mcp/tokens/${encodeURIComponent(t)}`, {
    fallbackError: "撤销 Token 凭据失败",
  });
const revokeMcpGrant = (t) =>
  apiDelete(`/api/admin/v1/mcp/oauth-grants/${encodeURIComponent(t)}`, {
    fallbackError: "撤销客户端授权失败",
  });
const setMcpToolGroups = (kind, n, s) =>
  apiPut(`/api/admin/v1/mcp/credentials/${kind}/${encodeURIComponent(n)}/tool-groups`, s, {
    fallbackError: "更新授权工具权限失败",
  });
const fetchMcpRecords = (kind, n, s) =>
  fetchField(
    `/api/admin/v1/mcp/${kind}/${encodeURIComponent(n)}/records${s ? `?sid=${encodeURIComponent(s)}` : ""}`,
    "records",
    "读取调用记录失败",
  );
const fetchHttpSettings = () =>
  apiGet("/api/admin/security/http-settings", {
    fallbackError: "读取 HTTP 安全设置失败",
  });
const saveHttpSettings = (t) =>
  apiPost("/api/admin/security/http-settings", t, {
    fallbackError: "保存 HTTP 安全设置失败",
  });
function domainSplitView(t, n, s = "兼容单域名") {
  const a = !!(t.enabled ?? n.enabled);
  return {
    frontendDomain: String(n.frontendDomain || n.publicDomain || ""),
    backendDomain: String(n.backendDomain || n.adminDomain || ""),
    sourceOrigin: String(n.sourceOrigin || n.origin || "127.0.0.1:5555"),
    enabled: a,
    mode: String(t.mode || s),
    statusText: String(t.statusText || (a ? "已启用" : "未启用")),
  };
}
async function fetchDomainSplit() {
  const n =
    (
      await apiGet("/api/admin/security/domain-split", {
        raw: true,
      })
    ).data || {};
  return domainSplitView(n, n.config && typeof n.config === "object" ? n.config : n);
}
async function domainSplitAction(t, n) {
  const s = await apiPost(`/api/admin/security/domain-split/${t}`, n, {
    raw: true,
  });
  const a = s.data || {};
  const checks = (Array.isArray(a.checks) ? a.checks : []).map((c, u) => {
    const b = c || {};
    return {
      name: String(b.name || b.title || b.key || `检查项 ${u + 1}`),
      passed: !!(b.passed ?? b.success ?? b.ok),
      message: String(b.message || b.detail || ""),
    };
  });
  const o = a.config && typeof a.config === "object" ? a.config : null;
  const ok = isApiSuccess(s);
  return {
    ok,
    message: apiMessage(s, ok ? "操作成功" : "操作失败"),
    config: o ? domainSplitView(a, o, (a.enabled ?? o.enabled) ? "分离模式" : "兼容单域名") : undefined,
    checks,
    snippets:
      t === "snippets"
        ? {
            panelFrontend: String(a.panelFrontendNginx || a.panelNginxPublic || ""),
            panelBackend: String(a.panelBackendNginx || a.panelNginxAdmin || ""),
            nativeFrontend: String(a.nativeFrontendNginx || a.nativeNginxPublic || ""),
            nativeBackend: String(a.nativeBackendNginx || a.nativeNginxAdmin || ""),
            caddy: String(a.caddyfile || a.caddy || ""),
          }
        : undefined,
  };
}
async function fetchCspDomains() {
  const t = await apiGet("/api/admin/security/csp-domains", {
    fallbackError: "读取 CSP 白名单失败",
  });
  return {
    enabled: !!t?.enabled,
    domains: Array.isArray(t?.domains) ? t.domains : [],
    source: String(t?.source || "db"),
  };
}
const saveCspDomains = (enabled, domains) =>
  apiPost(
    "/api/admin/security/csp-domains",
    {
      enabled,
      domains,
    },
    {
      fallbackError: "保存 CSP 白名单失败",
    },
  );
const fetchSshEncryptionStatus = (t = []) =>
  apiGet(
    `/api/admin/security/ssh-encryption/status${t.length ? `?oldHostnames=${encodeURIComponent(t.join(","))}` : ""}`,
    {
      fallbackError: "读取 SSH 加密状态失败",
    },
  );
const previewSshRotation = (t) =>
  apiPost(
    "/api/admin/security/ssh-encryption/preview",
    {
      oldHostnames: t,
    },
    {
      fallbackError: "预览轮转影响失败",
    },
  );
const rotateSshKey = (t, backupFile) =>
  apiPost(
    "/api/admin/security/ssh-encryption/rotate",
    {
      oldHostnames: t,
      backupFile,
    },
    {
      fallbackError: "轮转密钥失败",
    },
  );
async function fetchSecurityPageData(subview) {
  const n = {
    subview,
    stats: null,
    health: null,
    secondFactor: null,
    accessControl: null,
    sessions: null,
    context: null,
    passwordContext: null,
  };
  if (subview === "change-password") {
    return {
      ...n,
      passwordContext: await fetchPasswordContext().catch(() => null),
    };
  }
  const [stats, health, secondFactor, o, r, context] = await Promise.all([
    fetchSecurityStats().catch(() => null),
    fetchSecurityHealth().catch(() => null),
    fetchSecondFactor().catch(() => null),
    fetchAccessControl().catch(() => null),
    fetchSessions().catch(() => null),
    fetchSecurityContext().catch(() => null),
  ]);
  return {
    ...n,
    stats,
    health,
    secondFactor,
    accessControl: o,
    sessions: r,
    context,
  };
}
async function runWithReauthCancel(requestReauth, n, s) {
  try {
    return {
      cancelled: false,
      value: await s(),
    };
  } catch (error) {
    if (error instanceof ReauthRequiredError) {
      if (await requestReauth(n, error.methods)) {
        return {
          cancelled: false,
          value: await s(),
        };
      }
      return {
        cancelled: true,
      };
    }
    throw error;
  }
}
const SUBVIEW_PATHS = {
  main: "/admin/security-settings",
  "access-control": "/admin/access-control",
  "stats-share-tokens": "/admin/stats-share-tokens",
  "change-password": "/admin/change-password",
};
const ACCESS_MODE_LABELS = {
  public: "公开模式",
  passphrase: "口令模式",
  private: "严格私有",
};
const ACCESS_MODE_DESCS = {
  public: "公开：所有人均可直接浏览",
  passphrase: "口令：输入站点口令后浏览",
  private: "严格私有：仅登录管理员可浏览",
};
const DRAWER_ALIASES = {
  "login-entry": "login-entry",
  "captcha-provider": "captcha",
  captcha: "captcha",
  github: "github",
  "login-method": "github",
  passkeys: "passkeys",
  "remote-mcp": "remote-mcp",
  mcp: "remote-mcp",
  "sec-card-mcp": "remote-mcp",
  "change-password": "change-password",
  "http-security": "http-security",
  "domain-split-settings": "domain-split",
  "domain-split": "domain-split",
  "csp-whitelist": "csp",
  "ssh-encryption": "ssh-encryption",
  overview: "overview",
  "security-events": "overview",
  "access-control": "access-control",
};
const SECTION_ANCHORS = {
  totp: "security-section-totp",
  "preferred-method": "security-section-totp",
  "backup-codes-section": "security-section-totp",
  sessions: "security-section-sessions",
  "security-group-remote": "security-section-remote",
  "security-group-guest": "security-group-guest",
  "revoke-all": "security-section-danger",
  notifications: "sec-card-notifications",
  "security-auth": "security-section-login",
  "security-access": "security-section-network",
};
const PATH_SUBVIEWS = {
  "/admin/access-control": "access-control",
  "/admin/stats-share-tokens": "stats-share-tokens",
  "/admin/change-password": "change-password",
};
function subviewFromPath(t, n) {
  const s = String(n || "")
    .split(/[?#]/)[0]
    .replace(/\/+$/, "");
  if (PATH_SUBVIEWS[s]) {
    return PATH_SUBVIEWS[s];
  }
  if (t && t !== "main") {
    return t;
  }
  return "main";
}
function parseDrawerHash(t) {
  const n = String(t || "").replace(/^#/, "");
  let s = n.trim();
  try {
    s = decodeURIComponent(n).trim();
  } catch {}
  if (s) {
    if (DRAWER_ALIASES[s]) {
      return {
        drawer: DRAWER_ALIASES[s],
      };
    }
    if (SECTION_ANCHORS[s]) {
      return {
        sectionId: SECTION_ANCHORS[s],
      };
    }
    return {};
  }
  return {};
}
function formatDateTime(t) {
  if (t == null || t === "") {
    return "—";
  }
  const n = typeof t === "number" ? t : /^\d+$/.test(t.trim()) ? Number(t.trim()) : Date.parse(t.trim());
  const s = typeof t === "number" || /^\d+$/.test(String(t).trim()) ? (n > 1000000000000 ? n : n * 1000) : n;
  if (!Number.isFinite(s) || s <= 0) {
    return "—";
  }
  const a = new Date(s);
  if (Number.isNaN(a.getTime())) {
    return "—";
  }
  return `${a.getFullYear()}/${pad2(a.getMonth() + 1)}/${pad2(a.getDate())} ${pad2(a.getHours())}:${pad2(a.getMinutes())}:${pad2(a.getSeconds())}`;
}
function formatDate(t) {
  if (!t || !Number.isFinite(t)) {
    return "—";
  }
  const n = new Date(t);
  if (Number.isNaN(n.getTime())) {
    return "—";
  }
  return `${pad2(n.getHours())}:${pad2(n.getMinutes())}:${pad2(n.getSeconds())}`;
}
function scoreTone(t) {
  if (t >= 85) {
    return "success";
  }
  if (t >= 65) {
    return "warning";
  }
  return "danger";
}
function issuesSummary(t, issues) {
  if (issues.length > 3) {
    return `${issues.slice(0, 3).join("；")} 等 ${issues.length} 项`;
  }
  if (issues.length > 0) {
    return issues.join("；");
  }
  if (t >= 90) {
    return "安全配置良好";
  }
  if (t >= 70) {
    return "可开启 2FA 进一步加固";
  }
  return "存在待处理风险项";
}
function passwordFormError(t, n) {
  if (t) {
    if (t.length < 6) {
      return {
        field: "newPassword",
        message: "新密码至少 6 个字符",
      };
    }
    if (t === "nodelux") {
      return {
        field: "newPassword",
        message: "不能使用默认密码 nodelux",
      };
    }
    if (t !== n) {
      return {
        field: "confirmPassword",
        message: "两次输入的密码不一致",
      };
    }
    return null;
  }
  return {
    field: "newPassword",
    message: "输入新密码",
  };
}
function isValidLoginPath(t) {
  return /^\/[a-zA-Z0-9\-_]{5,50}$/.test(t.trim());
}
function normalizeHttpsOrigin(t) {
  const n = String(t || "").trim();
  if (!n) {
    return null;
  }
  try {
    const s = new URL(n);
    if (
      s.protocol !== "https:" ||
      s.username ||
      s.password ||
      s.search ||
      s.hash ||
      (s.pathname && s.pathname !== "/")
    ) {
      return null;
    }
    return s.origin;
  } catch {
    return null;
  }
}
function describeUserAgent(userAgent) {
  const n = String(userAgent || "").trim();
  if (!n) {
    return "浏览器会话";
  }
  const s = /Edg\//i.test(n)
    ? "Edge"
    : /Chrome\//i.test(n) && !/Chromium/i.test(n)
      ? "Chrome"
      : /Firefox\//i.test(n)
        ? "Firefox"
        : /Safari\//i.test(n) && !/Chrome/i.test(n)
          ? "Safari"
          : "浏览器";
  const a = /Macintosh|Mac OS X/i.test(n)
    ? "macOS"
    : /Windows NT/i.test(n)
      ? "Windows"
      : /iPhone|iPad/i.test(n)
        ? "iOS"
        : /Android/i.test(n)
          ? "Android"
          : /Linux/i.test(n)
            ? "Linux"
            : "";
  if (a) {
    return `${s} · ${a}`;
  }
  return s;
}
const items = [
  {
    id: "active",
    label: "生效中",
  },
  {
    id: "expired",
    label: "已过期",
  },
  {
    id: "revoked",
    label: "已撤销",
  },
  {
    id: "all",
    label: "全部",
  },
];
const SHARE_DURATIONS = [
  {
    value: "3600",
    label: "1 小时",
  },
  {
    value: "86400",
    label: "1 天",
  },
  {
    value: "604800",
    label: "7 天",
  },
  {
    value: "custom",
    label: "自定义",
  },
];
const ACCESS_LOG_COLUMNS = [
  {
    key: "at",
    title: "时间",
    width: "172px",
    nowrap: true,
    cellClassName: "admin-mono admin-setting-row-desc",
    render: (t) => formatDateTime(t.accessedAt),
  },
  {
    key: "ip",
    title: "IP（脱敏）",
    width: "136px",
    cellClassName: "admin-mono break-all",
    render: (t) => t.ipMasked || "—",
  },
  {
    key: "path",
    title: "路径",
    cellClassName: "break-all",
    render: (t) => (
      <div className="flex flex-col gap-0.5 min-w-0">
        <span>{t.path || "—"}</span>
        {t.referer ? (
          <span className="admin-setting-row-desc break-all admin-show-below-md">{`来源：${t.referer}`}</span>
        ) : null}
      </div>
    ),
  },
  {
    key: "ref",
    title: "来源",
    width: "156px",
    hideBelow: "md",
    cellClassName: "admin-setting-row-desc break-all",
    render: (t) => t.referer || "—",
  },
  {
    key: "ua",
    title: "UA",
    cellClassName: "admin-setting-row-desc break-all",
    render: (t) => t.userAgent || "—",
  },
];
function SiteTokensPanel({ reloadSignal = 0, allowQueryPrefill = true }) {
  const { confirm, dialog } = useConfirm();
  const [l, o] = useState("active");
  const [r, c] = useState("");
  const [u, b] = useState([]);
  const [k, p] = useState([]);
  const [x, y] = useState(true);
  const [f, i] = useState("");
  const [T, m] = useState(true);
  const [g, w] = useState("");
  const [L, z] = useState(false);
  const [B, M] = useState("");
  const [V, J] = useState("3600");
  const [H, ee] = useState("12");
  const [W, X] = useState("3600");
  const [F, G] = useState("");
  const [ne, S] = useState(false);
  const [I, N] = useState("");
  const [q, $] = useState("");
  const [Z, O] = useState("");
  const [d, _] = useState(null);
  const [U, Y] = useState([]);
  const [oe, Ne] = useState(false);
  const [le, xe] = useState("");
  const be = useMemo(() => new Map(k.map((E) => [E.sid, E.name])), [k]);
  const ye = useCallback(
    (E) => {
      if (E === "__site__") {
        return "站点访问令牌";
      }
      return be.get(E) || E || "未命名节点";
    },
    [be],
  );
  const Ee = useCallback(async (E) => {
    m(true);
    w("");
    try {
      b(await fetchShareTokens(E));
    } catch (error) {
      const re = d_1(error, "加载分享链接列表", {
        read: true,
        method: "GET",
        object: "分享链接列表",
      });
      w(re.message || "分享链接列表读取失败");
    } finally {
      m(false);
    }
  }, []);
  useEffect(() => {
    Ee(l);
  }, [l, reloadSignal, Ee]);
  const Pe = useRef(false);
  const C = useRef(true);
  const K = useRef({
    selectedSid: "",
    expiresPreset: "3600",
    customValue: "12",
    customUnit: "3600",
    remark: "",
  });
  const de = useCallback(async () => {
    y(true);
    i("");
    try {
      const E = await fetchNodeStatus();
      if (!C.current) {
        return;
      }
      p(E);
      if (allowQueryPrefill && !Pe.current && typeof location !== "undefined") {
        const ce = new URLSearchParams(location.search || "");
        const selectedSid = String(ce.get("sid") || "").trim();
        const ke = String(ce.get("from") || "").trim();
        if (selectedSid) {
          Pe.current = true;
          z(true);
          if (E.some((_e) => _e.sid === selectedSid)) {
            M(selectedSid);
            K.current = {
              selectedSid,
              expiresPreset: "3600",
              customValue: "12",
              customUnit: "3600",
              remark: "",
            };
            $(ke ? `已预选节点，可直接生成分享链接（来源：${ke}）` : "已预选节点，可直接生成分享链接");
          } else {
            N(`节点不存在或已删除：${selectedSid}，请重新选择`);
          }
        }
      }
    } catch (error) {
      if (!C.current) {
        return;
      }
      const ce = d_1(error, "读取节点列表", {
        read: true,
        method: "GET",
        object: "节点列表",
      });
      i(ce.message || "节点列表读取失败");
    } finally {
      if (C.current) {
        y(false);
      }
    }
  }, [allowQueryPrefill]);
  useEffect(() => {
    C.current = true;
    de();
    return () => {
      C.current = false;
    };
  }, [de]);
  const We = useMemo(() => {
    const E = r.trim().toLowerCase();
    if (E) {
      return u.filter(
        (ce) =>
          ye(ce.sid).toLowerCase().includes(E) ||
          ce.sid.toLowerCase().includes(E) ||
          String(ce.remark || "")
            .toLowerCase()
            .includes(E),
      );
    }
    return u;
  }, [u, r, ye]);
  const R = useMemo(
    () =>
      k.map((E) => ({
        value: E.sid,
        label: E.name,
        description: E.sid,
      })),
    [k],
  );
  const onClick = useCallback(() => {
    N("");
    $("");
    O("");
    K.current = {
      selectedSid: B,
      expiresPreset: V,
      customValue: H,
      customUnit: W,
      remark: F,
    };
    z(true);
  }, [W, H, V, F, B]);
  const te =
    L &&
    (B !== K.current.selectedSid ||
      V !== K.current.expiresPreset ||
      H !== K.current.customValue ||
      W !== K.current.customUnit ||
      F !== K.current.remark);
  const fe = async () => {
    if (ne) {
      return;
    }
    N("");
    if (!B) {
      return N("选择要分享的节点");
    }
    const E = V === "custom" ? Math.round(Number(H) * Number(W)) : Number.parseInt(V, 10);
    if (!Number.isFinite(E) || E < 300 || E > 2592000) {
      return N("有效期范围 5 分钟至 30 天");
    }
    S(true);
    try {
      const ce = await createShareToken({
        sid: B,
        expiresInSec: E,
        remark: F.trim() || undefined,
      });
      O(ce.shareUrl);
      G("");
      $("");
      K.current = {
        selectedSid: B,
        expiresPreset: V,
        customValue: H,
        customUnit: W,
        remark: "",
      };
      if (allowQueryPrefill && typeof location !== "undefined" && typeof window !== "undefined") {
        const re = new URLSearchParams(location.search || "");
        if (re.has("sid") || re.has("from")) {
          re.delete("sid");
          re.delete("from");
          const ke = re.toString();
          const _e = `${location.pathname}${ke ? `?${ke}` : ""}${location.hash || ""}`;
          try {
            window.history.replaceState(null, "", _e);
          } catch {}
        }
      }
      n_2("已生成分享链接", "success");
      await Ee(l);
    } catch (error) {
      const re = d_1(error, "创建分享链接", {
        method: "POST",
      });
      if (re.kind === "unknown") {
        await Ee(l);
        N("未收到结果，链接可能已创建，已刷新列表");
      } else {
        N(re.message || "创建分享链接失败");
      }
    } finally {
      S(false);
    }
  };
  const pe = useCallback(
    async (E) => {
      if (
        await confirm({
          title: "撤销分享链接",
          message: `撤销「${ye(E.sid)}」的分享链接后将立即失效，无法恢复。`,
          confirmLabel: "撤销",
          tone: "danger",
        })
      ) {
        try {
          await revokeShareToken(E.id);
          n_2("已撤销分享链接", "success");
          await Ee(l);
        } catch (error) {
          const ke = await c_1(error, "撤销分享链接", {
            method: "POST",
            readBack: async () => {
              const _e = (await fetchShareTokens("all")).find((it) => it.id === E.id);
              if (_e) {
                return _e.status === "revoked";
              }
              return null;
            },
          });
          if (ke.kind === "done") {
            n_2("已撤销分享链接", "success");
          } else {
            n_2(ke.message || "撤销失败", ke.kind === "unknown" ? "warning" : "error");
          }
          await Ee(l);
        }
      }
    },
    [confirm, Ee, ye, l],
  );
  const Me = useCallback(async (E) => {
    _(E);
    Y([]);
    xe("");
    Ne(true);
    try {
      Y(await fetchShareAccessLogs(E.id));
    } catch (error) {
      const re = d_1(error, "读取访问日志", {
        read: true,
        method: "GET",
        object: "访问日志",
      });
      xe(re.message || "访问日志读取失败");
    } finally {
      Ne(false);
    }
  }, []);
  const He = useMemo(
    () => [
      {
        key: "node",
        title: "节点",
        mobilePrimary: true,
        render: (E) => {
          const ce = ye(E.sid);
          const re = E.tokenValue ? `凭据 ${E.tokenValue.slice(0, 8)}…` : "";
          const ke = formatDateTime(E.expiresAt);
          const _e = formatDateTime(E.lastAccessAt);
          const it = `${E.accessCount} 次访问 · 过期 ${ke}`;
          const tooltip = `访问 ${E.accessCount} 次 · 过期 ${ke} · 最近访问 ${_e}`;
          return (
            <div className="min-w-0">
              <TruncatedText as="div" text={ce} className="font-medium text-13" />
              {E.remark ? (
                <TruncatedText as="div" text={E.remark} className="admin-setting-row-desc" />
              ) : null}
              {re ? (
                <TruncatedText
                  as="div"
                  text={re}
                  tooltip={re}
                  className="admin-setting-row-desc admin-mono"
                />
              ) : null}
              <TruncatedText
                as="div"
                text={it}
                tooltip={tooltip}
                className="admin-setting-row-desc admin-mono admin-show-below-md"
              />
            </div>
          );
        },
      },
      {
        key: "status",
        title: "状态",
        width: "82px",
        nowrap: true,
        render: (E) => (
          <Badge tone={E.status === "active" ? "success" : E.status === "expired" ? "warning" : "danger"}>
            {E.status === "active" ? "生效中" : E.status === "expired" ? "已过期" : "已撤销"}
          </Badge>
        ),
      },
      {
        key: "count",
        title: "访问次数",
        width: "80px",
        align: "right",
        nowrap: true,
        hideBelow: "md",
        cellClassName: "admin-mono",
        render: (E) => E.accessCount,
      },
      {
        key: "exp",
        title: "过期时间",
        width: "172px",
        nowrap: true,
        hideBelow: "md",
        cellClassName: "admin-mono admin-setting-row-desc",
        render: (E) => formatDateTime(E.expiresAt),
      },
      {
        key: "last",
        title: "最近访问",
        width: "172px",
        nowrap: true,
        hideBelow: "md",
        cellClassName: "admin-mono admin-setting-row-desc",
        render: (E) => formatDateTime(E.lastAccessAt),
      },
      {
        key: "actions",
        title: "操作",
        width: "194px",
        align: "right",
        nowrap: true,
        render: (E) => {
          const ce =
            E.shareUrl ||
            (E.tokenValue
              ? E.sid === "__site__"
                ? `${location.origin}/access/token?share_token=${encodeURIComponent(E.tokenValue)}`
                : `${location.origin}/stats/${encodeURIComponent(E.sid)}?share_token=${encodeURIComponent(E.tokenValue)}`
              : "");
          return (
            <div className="inline-flex items-center justify-end flex-nowrap gap-1">
              {ce ? <CopyButton text={ce} label="复制" successMessage="分享链接已复制" /> : null}
              <Button variant="ghost" size="sm" onClick={() => void Me(E)}>
                日志
              </Button>
              {E.status === "active" ? (
                <Button size="sm" tone="danger" onClick={() => void pe(E)}>
                  撤销
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [pe, Me, ye],
  );
  return (
    <div id="security-section-share-tokens">
      <Card
        title="节点分享链接"
        subtitle="持有链接可免登录查看对应节点监控，不再使用时可随时撤销"
        icon="share"
        actions={
          <div className="admin-inline-row">
            <Button size="sm" icon="refresh" onClick={() => void Ee(l)}>
              刷新
            </Button>
            <Button variant="primary" size="sm" icon="add" onClick={onClick}>
              创建分享链接
            </Button>
          </div>
        }
      >
        <div className="admin-form-stack">
          <SubTabs
            items={items}
            value={l}
            onChange={o}
            ariaLabel="分享链接状态筛选"
            variant="line"
            size="sm"
          />
          <ListToolbar
            search={r}
            onSearchChange={c}
            searchPlaceholder="搜索节点名称或备注"
            searchAriaLabel="搜索节点名称或备注"
            actions={
              u.length > 0 ? (
                <span className="admin-setting-row-desc admin-mono">
                  {r.trim() ? `匹配 ${We.length} / ${u.length} 条` : `共 ${u.length} 条`}
                </span>
              ) : null
            }
          />
          <DataTable
            layout="fixed"
            rows={We}
            columns={He}
            rowKey={(E) => E.id}
            loading={T}
            skeletonCount={3}
            error={g}
            errorTitle={g}
            onRetry={() => void Ee(l)}
            empty={{
              kind: "empty",
              title: r.trim() ? "没有匹配的分享链接" : "当前筛选下没有分享链接",
              size: "compact",
              action: r.trim()
                ? {
                    label: "清除搜索",
                    onClick: () => c(""),
                  }
                : {
                    label: "创建分享链接",
                    onClick,
                  },
            }}
          />
        </div>
      </Card>
      <Drawer
        open={L}
        title="创建分享链接"
        description="持有链接可免登录查看对应节点监控，不再使用时可随时撤销"
        size="normal"
        busy={ne}
        dirty={te}
        onClose={() => z(false)}
        footer={({ requestClose }) => (
          <FormDrawerFooter
            cancelLabel="关闭"
            submitLabel="生成分享链接"
            submitIcon="add"
            busy={ne}
            onCancel={requestClose}
            onSubmit={() => void fe()}
          />
        )}
      >
        <div className="admin-form-stack">
          {q ? <Banner tone="info">{q}</Banner> : null}
          <FormField
            label="绑定节点"
            htmlFor="sec-share-node-select"
            required
            hint={!x && !f && k.length === 0 ? "当前暂无可用节点，请先接入节点后再创建分享链接" : undefined}
          >
            {f ? (
              <Banner
                tone="danger"
                actions={
                  <Button size="sm" icon="refresh" loading={x} onClick={() => void de()}>
                    重试
                  </Button>
                }
              >{`节点列表加载失败：${f}`}</Banner>
            ) : (
              <Select
                id="sec-share-node-select"
                value={B}
                searchable
                disabled={x || k.length === 0}
                placeholder={x ? "正在加载节点…" : k.length === 0 ? "暂无可用节点" : "选择节点"}
                searchPlaceholder="搜索节点名称或标识"
                emptyText={k.length === 0 ? "暂无可用节点" : "未找到匹配节点"}
                options={R}
                onChange={(E) => {
                  M(E);
                  N("");
                }}
              />
            )}
          </FormField>
          <FormField label="有效期" hint={V === "custom" ? "范围 5 分钟至 30 天" : undefined}>
            <div className="flex flex-col gap-2 min-w-0">
              <SegmentedControl value={V} ariaLabel="分享链接有效期" options={SHARE_DURATIONS} onChange={J} />
              {V === "custom" ? (
                <div className="admin-form-grid">
                  <NumberInput
                    min={1}
                    max={43200}
                    aria-label="自定义时长数值"
                    value={H}
                    onChange={(E) => ee(E.target.value)}
                  />
                  <Select
                    ariaLabel="自定义时长单位"
                    value={W}
                    options={[
                      {
                        value: "60",
                        label: "分钟",
                      },
                      {
                        value: "3600",
                        label: "小时",
                      },
                      {
                        value: "86400",
                        label: "天",
                      },
                    ]}
                    onChange={X}
                  />
                </div>
              ) : null}
            </div>
          </FormField>
          <FormField label="备注（可选）" htmlFor="sec-share-remark">
            <Input
              id="sec-share-remark"
              maxLength={120}
              placeholder="例如：外部排障临时查看"
              value={F}
              onChange={(E) => G(E.target.value)}
            />
          </FormField>
          {I ? (
            <p className="admin-field-error" role="alert">
              {I}
            </p>
          ) : null}
          {Z ? (
            <div className="sec-surface-box">
              <Badge tone="success">已生成分享链接</Badge>
              <div className="flex items-center gap-2 min-w-0">
                <Input readOnly mono aria-label="生成的分享链接" value={Z} />
                <CopyButton
                  text={Z}
                  label="复制链接"
                  variant="primary"
                  size="md"
                  successMessage="分享链接已复制"
                />
              </div>
              <p className="admin-setting-row-desc">关闭面板后仍可在列表中再次复制或撤销</p>
            </div>
          ) : null}
        </div>
      </Drawer>
      <Drawer
        open={!!d}
        title="分享链接访问日志"
        description={d ? ye(d.sid) : undefined}
        size="wide"
        onClose={() => _(null)}
        footer={<Button onClick={() => _(null)}>关闭</Button>}
      >
        <DataTable
          layout="fixed"
          rows={U}
          columns={ACCESS_LOG_COLUMNS}
          rowKey={(E) => E.id}
          loading={oe}
          skeletonCount={3}
          error={le}
          errorTitle={le}
          empty={{
            kind: "empty",
            title: "没有访问记录",
            size: "compact",
          }}
        />
      </Drawer>
      {dialog}
    </div>
  );
}
const ACCESS_MODE_OPTIONS = [
  {
    value: "public",
    title: "公开模式",
    desc: "所有人均可直接浏览首页",
    tag: "默认",
    tone: "success",
    icon: "world",
  },
  {
    value: "passphrase",
    title: "口令模式",
    desc: "输入站点口令后浏览",
    tag: "推荐",
    tone: "info",
    icon: "lock",
  },
  {
    value: "private",
    title: "严格私有",
    desc: "仅登录管理员可浏览",
    tag: "高安全",
    tone: "danger",
    icon: "shield-exclamation",
  },
];
const GUEST_VISIBILITY_ITEMS = [
  {
    uiKey: "nodeDetail",
    apiKey: "nodeDetail",
    icon: "server",
    title: "节点详情",
    shortTitle: "访客查看节点详情",
    desc: "关闭后未登录访客无法查看节点详情",
    switchLabel: "访客查看节点详情",
  },
  {
    uiKey: "tags",
    apiKey: "tagVisibility",
    icon: "tags",
    title: "服务器标签",
    shortTitle: "访客查看服务器标签",
    desc: "控制首页与详情是否向访客展示自定义标签",
    switchLabel: "访客查看服务器标签",
  },
  {
    uiKey: "assetAmount",
    apiKey: "assetPreview",
    icon: "coin",
    title: "资产金额",
    shortTitle: "访客查看资产金额",
    desc: "控制首页资产预览中的费用金额",
    switchLabel: "访客查看资产金额",
  },
  {
    uiKey: "purchasePremium",
    apiKey: "premiumGuestVisible",
    icon: "coin",
    title: "收机溢价",
    shortTitle: "访客查看收机溢价",
    desc: "开启资产预览并公开资产金额后，访客可看每台溢价和首页合计",
    switchLabel: "访客查看收机溢价",
  },
];
function GuestVisibilityToggles({ guestVisible, isPrivate, compact = false, asCells = false, onChange }) {
  const [o, r] = useState("");
  const c = async (uiKey, apiKey, k) => {
    r(uiKey);
    try {
      if (
        (
          await runWithToast(() => saveGuestVisibility(apiKey, k), {
            action: "保存访客可见范围",
            successMessage:
              k && uiKey === "purchasePremium"
                ? "已保存，开启资产预览并公开资产金额后生效"
                : k
                  ? "已对访客显示"
                  : "已对访客隐藏",
          })
        ).ok
      ) {
        onChange?.(uiKey, k);
      }
    } finally {
      r("");
    }
  };
  if (asCells) {
    return (
      <>
        {isPrivate ? (
          <div className="admin-sg-cell is-full p-3.5">
            <Banner tone="info" icon="info" role="status">
              当前为严格私有，以下访客可见项暂不生效
            </Banner>
          </div>
        ) : null}
        {GUEST_VISIBILITY_ITEMS.map((u) => (
          <SettingsCell
            title={compact ? u.shortTitle : u.title}
            description={compact && u.uiKey !== "purchasePremium" ? undefined : u.desc}
            disabled={isPrivate}
            control={
              <Switch
                label={u.switchLabel}
                checked={guestVisible[u.uiKey] === true}
                disabled={isPrivate || o !== ""}
                busy={o === u.uiKey}
                onChange={(b) => void c(u.uiKey, u.apiKey, b)}
              />
            }
            key={u.uiKey}
          />
        ))}
      </>
    );
  }
  return (
    <>
      {isPrivate ? (
        <Banner tone="info" icon="info" role="status">
          当前为严格私有，以下访客可见项暂不生效
        </Banner>
      ) : null}
      {GUEST_VISIBILITY_ITEMS.map((u) => (
        <SettingRow
          icon={u.icon}
          title={compact ? u.shortTitle : u.title}
          description={compact && u.uiKey !== "purchasePremium" ? undefined : u.desc}
          control={
            <Switch
              label={u.switchLabel}
              checked={guestVisible[u.uiKey] === true}
              disabled={isPrivate || o !== ""}
              busy={o === u.uiKey}
              onChange={(b) => void c(u.uiKey, u.apiKey, b)}
            />
          }
          key={u.uiKey}
        />
      ))}
    </>
  );
}
function AccessControlPanel({
  policy,
  guestVisible,
  loading = false,
  embeddedInDrawer = false,
  onPolicyUpdated,
  onGuestVisibleChange,
}) {
  const { confirm, dialog } = useConfirm();
  const [u, b] = useState(policy?.mode ?? "public");
  const [k, p] = useState(false);
  const [x, y] = useState(policy?.currentPassphrase ?? "");
  const [f, i] = useState(policy?.currentPassphrase ?? "");
  const [T, m] = useState("");
  const [g, w] = useState(false);
  const [L, z] = useState("604800");
  const [B, M] = useState("");
  const [V, J] = useState(false);
  const [H, ee] = useState("");
  const [reloadSignal, X] = useState(0);
  const F = useRef(!!policy);
  useEffect(() => {
    if (!(!policy || F.current)) {
      F.current = true;
      b(policy.mode);
      y(policy.currentPassphrase || "");
      i(policy.currentPassphrase || "");
    }
  }, [policy]);
  const G = policy?.mode ?? "public";
  const ne = policy?.currentPassphrase ?? "";
  const S = u !== G;
  const I = x !== ne || f !== ne;
  const N = async () => {
    if (!S || k) {
      return;
    }
    const O = u;
    p(true);
    try {
      await setAccessMode(O);
      onPolicyUpdated({
        mode: O,
        guestSessionTtlSec: policy?.guestSessionTtlSec ?? 86400,
        hasPassphrase: policy?.hasPassphrase ?? false,
        currentPassphrase: policy?.currentPassphrase ?? "",
      });
      n_2(`已保存：${ACCESS_MODE_LABELS[O]}`, "success");
    } catch (error) {
      const _ = await c_1(error, "保存访问模式", {
        method: "POST",
        readBack: async () => (await fetchAccessControl()).mode === O,
      });
      if (_.kind === "done") {
        const U = await fetchAccessControl().catch(() => null);
        if (U) {
          onPolicyUpdated(U);
          b(U.mode);
        }
        n_2(`已保存：${ACCESS_MODE_LABELS[O]}`, "success");
      } else {
        n_2(_.message || "保存访问模式失败", _.kind === "unknown" ? "warning" : "error");
      }
    } finally {
      p(false);
    }
  };
  const q = async () => {
    if (g) {
      return;
    }
    m("");
    const currentPassphrase = x.trim();
    const d = f.trim();
    if (!currentPassphrase) {
      return m("输入访问口令");
    }
    if (currentPassphrase.length < 4) {
      return m("口令至少 4 个字符");
    }
    if (currentPassphrase !== d) {
      return m("两次输入不一致");
    }
    w(true);
    try {
      await setPassphrase(currentPassphrase);
      y(currentPassphrase);
      i(currentPassphrase);
      onPolicyUpdated({
        mode: G,
        guestSessionTtlSec: policy?.guestSessionTtlSec ?? 86400,
        hasPassphrase: true,
        currentPassphrase,
      });
      n_2("站点口令已保存", "success");
    } catch (error) {
      const U = await c_1(error, "保存站点口令", {
        method: "POST",
        readBack: async () => (await fetchAccessControl()).currentPassphrase === currentPassphrase,
      });
      if (U.kind === "done") {
        const Y = await fetchAccessControl().catch(() => null);
        if (Y) {
          onPolicyUpdated(Y);
          y(Y.currentPassphrase || "");
          i(Y.currentPassphrase || "");
        }
        n_2("站点口令已保存", "success");
      } else {
        n_2(U.message || "保存口令失败", U.kind === "unknown" ? "warning" : "error");
      }
    } finally {
      w(false);
    }
  };
  const $ = async () => {
    if (!(
      g ||
      !(await confirm({
        title: "清除站点口令",
        message: "清除后，口令模式下未登录访客无法通过验证。",
        confirmLabel: "清除",
        tone: "danger",
      }))
    )) {
      w(true);
      try {
        if (
          (
            await runWithToast(() => clearPassphrase(), {
              action: "清除口令",
              method: "DELETE",
              successMessage: "站点口令已清除",
            })
          ).ok
        ) {
          y("");
          i("");
          onPolicyUpdated({
            mode: G,
            guestSessionTtlSec: policy?.guestSessionTtlSec ?? 86400,
            hasPassphrase: false,
            currentPassphrase: "",
          });
        }
      } finally {
        w(false);
      }
    }
  };
  const Z = async () => {
    const O = Number.parseInt(L, 10);
    if (!(V || !Number.isFinite(O))) {
      J(true);
      try {
        const d = await runWithToast(
          () =>
            createSiteToken({
              expiresInSec: O,
              remark: B.trim() || undefined,
            }),
          {
            action: "创建站点访问令牌",
            successMessage: "临时访问令牌已生成",
          },
        );
        if (d.ok) {
          ee(d.value.shareUrl);
          M("");
          X((_) => _ + 1);
        }
      } finally {
        J(false);
      }
    }
  };
  if (loading && !policy) {
    return <CA_1 count={4} />;
  }
  return (
    <div className="admin-form-stack" data-testid="access-control-panel">
      <Card
        title="站点访问模式"
        icon="world"
        actions={
          <div className="admin-inline-row">
            {S ? (
              <>
                <Badge tone="warning">有未保存更改</Badge>
                <Button variant="ghost" size="sm" disabled={k} onClick={() => b(G)}>
                  放弃修改
                </Button>
              </>
            ) : null}
            <Button
              variant="primary"
              size="sm"
              icon="save"
              disabled={!S}
              loading={k}
              onClick={() => void N()}
            >
              保存
            </Button>
          </div>
        }
      >
        <div className="sec-mode-grid" role="radiogroup" aria-label="站点访问模式">
          {ACCESS_MODE_OPTIONS.map((O) => {
            const d = u === O.value;
            return (
              <button
                type="button"
                role="radio"
                aria-checked={d}
                className="sec-mode-option"
                data-active={d ? "true" : undefined}
                onClick={() => b(O.value)}
                key={O.value}
              >
                <div className="flex items-center justify-between w-full gap-2">
                  <span className="inline-flex items-center gap-1.5 text-13 font-semibold">
                    <I_2 name={O.icon} size="base" tone={d ? "accent" : "muted"} />
                    <span>{O.title}</span>
                  </span>
                  <Badge tone={O.tone}>{O.tag}</Badge>
                </div>
                <span className="admin-setting-row-desc">{O.desc}</span>
              </button>
            );
          })}
        </div>
      </Card>
      {u === "passphrase" ? (
        <div className="admin-form-grid">
          <Card
            title="站点固定口令"
            icon="key"
            actions={
              <Badge tone={policy?.hasPassphrase ? "success" : "warning"}>
                {policy?.hasPassphrase ? "已设置" : "未设置"}
              </Badge>
            }
          >
            <div className="admin-form-stack">
              <FormField
                label="访问口令"
                htmlFor="sec-ac-passphrase"
                hint="至少 4 个字符"
                error={T || undefined}
              >
                <Input
                  id="sec-ac-passphrase"
                  mono
                  minLength={4}
                  value={x}
                  disabled={g}
                  onChange={(O) => {
                    y(O.target.value);
                    m("");
                  }}
                />
              </FormField>
              <FormField label="确认口令" htmlFor="sec-ac-passphrase-confirm">
                <Input
                  id="sec-ac-passphrase-confirm"
                  mono
                  value={f}
                  disabled={g}
                  onChange={(O) => {
                    i(O.target.value);
                    m("");
                  }}
                />
              </FormField>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {I ? (
                  <Button
                    variant="ghost"
                    disabled={g}
                    onClick={() => {
                      y(ne);
                      i(ne);
                      m("");
                    }}
                  >
                    放弃修改
                  </Button>
                ) : null}
                <Button tone="danger" disabled={g || !policy?.hasPassphrase} onClick={() => void $()}>
                  清除
                </Button>
                <Button variant="primary" loading={g} onClick={() => void q()}>
                  保存口令
                </Button>
              </div>
            </div>
          </Card>
          <Card title="临时访问令牌" icon="link">
            <div className="admin-form-stack">
              <FormField label="有效期" htmlFor="sec-ac-token-expires">
                <Select
                  id="sec-ac-token-expires"
                  value={L}
                  disabled={V}
                  options={[
                    {
                      value: "3600",
                      label: "1 小时",
                    },
                    {
                      value: "86400",
                      label: "1 天",
                    },
                    {
                      value: "604800",
                      label: "7 天",
                    },
                    {
                      value: "2592000",
                      label: "30 天",
                    },
                  ]}
                  onChange={z}
                />
              </FormField>
              <FormField label="备注（可选）" htmlFor="sec-ac-token-remark">
                <Input
                  id="sec-ac-token-remark"
                  maxLength={120}
                  placeholder="例如：临时查看"
                  value={B}
                  disabled={V}
                  onChange={(O) => M(O.target.value)}
                />
              </FormField>
              <div className="flex justify-end pt-1">
                <Button variant="primary" icon="add" loading={V} onClick={() => void Z()}>
                  创建令牌
                </Button>
              </div>
              {H ? (
                <div className="sec-surface-box">
                  <div className="flex items-center gap-2 min-w-0">
                    <Input readOnly mono aria-label="新生成令牌链接" value={H} />
                    <CopyButton text={H} variant="primary" size="md" successMessage="令牌链接已复制" />
                  </div>
                </div>
              ) : null}
            </div>
          </Card>
        </div>
      ) : null}
      {!embeddedInDrawer && guestVisible ? (
        <Card title="访客可见项" icon="users">
          <div className="admin-form-stack">
            <GuestVisibilityToggles
              guestVisible={guestVisible}
              isPrivate={G === "private"}
              onChange={onGuestVisibleChange}
            />
          </div>
        </Card>
      ) : null}
      {u === "passphrase" ? <SiteTokensPanel reloadSignal={reloadSignal} allowQueryPrefill={false} /> : null}
      {dialog}
    </div>
  );
}
function PasswordInput({ id, label, autoComplete, value, disabled, onChange }) {
  const [r, c] = useState(false);
  return (
    <div className="sec-password-wrap">
      <Input
        id={id}
        type={r ? "text" : "password"}
        autoComplete={autoComplete}
        value={value}
        disabled={disabled}
        onChange={(u) => onChange(u.target.value)}
      />
      <IconButton
        className="sec-password-eye"
        icon={r ? "hide-password" : "show-password"}
        label={r ? `隐藏${label}` : `显示${label}`}
        onClick={() => c((u) => !u)}
      />
    </div>
  );
}
function ChangePasswordForm({ initialContext = null, standalone = false, onCancel }) {
  const [a, l] = useState(initialContext);
  const [o, r] = useState(!initialContext);
  const [c, u] = useState("password");
  const [b, k] = useState("");
  const [p, x] = useState("");
  const [y, f] = useState("");
  const [i, T] = useState({});
  const [m, g] = useState(false);
  useEffect(() => {
    if (initialContext) {
      l(initialContext);
      r(false);
      return;
    }
    let H = true;
    r(true);
    fetchPasswordContext()
      .then((ee) => {
        if (H) {
          l(ee);
        }
      })
      .finally(() => {
        if (H) {
          r(false);
        }
      });
    return () => {
      H = false;
    };
  }, [initialContext]);
  useEffect(() => {
    if (!a) {
      return;
    }
    const H = a.passkeyAvailable && !a.skipCurrentPassword && isPasskeySupported();
    u(H && a.preferPasskey ? "passkey" : "password");
  }, [a]);
  const w = !!a?.skipCurrentPassword;
  const L = !!(a?.forceChange || a?.skipCurrentPassword);
  const z = !!(a?.passkeyAvailable && !w && isPasskeySupported());
  const B = z && c === "passkey";
  const M = (H) =>
    T((ee) => {
      if (ee[H]) {
        return {
          ...ee,
          [H]: undefined,
        };
      }
      return ee;
    });
  const V = (H) => {
    n_2(H, "success");
    logout("password-changed");
    window.setTimeout(() => window.location.replace("/login"), 1200);
  };
  const J = async (H) => {
    if (H) {
      H.preventDefault();
    }
    if (m) {
      return;
    }
    T({});
    if (!w && !B && !b) {
      T({
        currentPassword: "输入当前密码",
      });
      return;
    }
    const ee = passwordFormError(p, y);
    if (ee) {
      T({
        [ee.field]: ee.message,
      });
      return;
    }
    g(true);
    try {
      let passkeyResponse;
      if (B) {
        try {
          const F = await getPasskeyReauthOptions();
          passkeyResponse = await getPasskeyAssertion(F);
        } catch {
          n_2("未完成通行密钥验证，可重试或改用当前密码", "warning");
          g(false);
          return;
        }
      }
      const X = await changePassword(
        B
          ? {
              passkeyResponse,
              newPassword: p,
            }
          : {
              currentPassword: b,
              newPassword: p,
            },
      );
      V(X);
    } catch (error) {
      const X = await c_1(error, "修改密码", {
        method: "POST",
        readBack: async () => {
          const F = await fetchPanelStatus();
          if (F === null) {
            return null;
          }
          return !F;
        },
        overrides: {
          unknown: "未收到结果，密码可能已修改，先尝试新密码登录",
        },
      });
      if (X.kind === "done") {
        V("密码已修改，所有登录会话已失效，需用新密码重新登录");
        return;
      }
      n_2(X.message || "修改密码失败", X.kind === "unknown" ? "warning" : "error");
      g(false);
    }
  };
  if (o) {
    return <CA_1 count={3} />;
  }
  return (
    <form className="admin-form-stack" noValidate onSubmit={(H) => void J(H)}>
      <Banner tone="warning" role="status">
        {L
          ? "首次登录需先设置管理员密码，保存后需重新登录"
          : "修改后所有登录会话失效，网页终端断开，需用新密码重新登录"}
      </Banner>
      {z ? (
        <FormField label="身份验证" hint={B ? "保存时按设备提示验证指纹、面容或锁屏密码" : undefined}>
          <SegmentedControl
            value={c}
            ariaLabel="身份验证方式"
            options={[
              {
                value: "password",
                label: "当前密码",
                disabled: m,
              },
              {
                value: "passkey",
                label: "通行密钥",
                disabled: m,
              },
            ]}
            onChange={(H) => {
              u(H);
              M("currentPassword");
            }}
          />
        </FormField>
      ) : null}
      {!w && !B ? (
        <FormField
          label="当前密码"
          htmlFor="sec-cp-current"
          required
          error={i.currentPassword}
          hint={
            a?.passkeyAvailable && a?.preferPasskey && !isPasskeySupported()
              ? "当前连接不支持通行密钥，需输入当前密码"
              : undefined
          }
        >
          <PasswordInput
            id="sec-cp-current"
            label="当前密码"
            autoComplete="current-password"
            value={b}
            disabled={m}
            onChange={(H) => {
              k(H);
              M("currentPassword");
            }}
          />
        </FormField>
      ) : null}
      <FormField
        label="新密码"
        htmlFor="sec-cp-new"
        required
        hint="至少 6 个字符，不能使用 nodelux"
        error={i.newPassword}
      >
        <PasswordInput
          id="sec-cp-new"
          label="新密码"
          autoComplete="new-password"
          value={p}
          disabled={m}
          onChange={(H) => {
            x(H);
            M("newPassword");
          }}
        />
      </FormField>
      <FormField label="确认新密码" htmlFor="sec-cp-confirm" required error={i.confirmPassword}>
        <PasswordInput
          id="sec-cp-confirm"
          label="确认密码"
          autoComplete="new-password"
          value={y}
          disabled={m}
          onChange={(H) => {
            f(H);
            M("confirmPassword");
          }}
        />
      </FormField>
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        {onCancel && !L ? (
          <Button disabled={m} onClick={onCancel}>
            {standalone ? "返回" : "取消"}
          </Button>
        ) : null}
        <Button type="submit" variant="primary" icon="save" loading={m}>
          {B ? "验证通行密钥并保存" : "保存并重新登录"}
        </Button>
      </div>
    </form>
  );
}
const DAY_MS = 24 * 3600 * 1000;
const TERMINAL_DISABLED_TIP = "需先在安全访问开启「网页终端与命令执行」";
const MCP_SETTING_FIELDS = [
  {
    key: "idleExpiryDays",
    id: "sec-mcp-idle-days",
    label: "闲置失效（天）",
    min: 1,
    max: 365,
    fallback: 30,
  },
  {
    key: "readRatePerMinute",
    id: "sec-mcp-read-rate",
    label: "读请求 / 分",
    min: 1,
    max: 10000,
    fallback: 120,
  },
  {
    key: "terminalConcurrency",
    id: "sec-mcp-term-conc",
    label: "终端并发",
    min: 1,
    max: 100,
    fallback: 4,
  },
  {
    key: "terminalCredentialConcurrency",
    id: "sec-mcp-cred-conc",
    label: "凭据并发",
    min: 1,
    max: 100,
    fallback: 2,
  },
  {
    key: "terminalQueue",
    id: "sec-mcp-term-queue",
    label: "终端队列",
    min: 0,
    max: 10000,
    fallback: 20,
  },
  {
    key: "terminalCredentialQueue",
    id: "sec-mcp-cred-queue",
    label: "凭据队列",
    min: 0,
    max: 10000,
    fallback: 10,
  },
  {
    key: "terminalDefaultTimeoutMs",
    id: "sec-mcp-timeout",
    label: "默认超时（ms）",
    min: 1000,
    max: 3600000,
    fallback: 600000,
  },
  {
    key: "outputReadBytes",
    id: "sec-mcp-output-bytes",
    label: "单次输出上限（B）",
    min: 1024,
    max: 16777216,
    fallback: 262144,
  },
  {
    key: "artifactTtlHours",
    id: "sec-mcp-artifact-ttl",
    label: "产物保留（小时）",
    min: 1,
    max: 168,
    fallback: 24,
  },
];
function toMcpForm(t) {
  const n = {};
  for (const s of MCP_SETTING_FIELDS) {
    n[s.key] = String(t[s.key] ?? s.fallback);
  }
  return n;
}
function normalizeField(t) {
  if (t == null) {
    return null;
  }
  const n = String(t).trim();
  if (!n) {
    return null;
  }
  const s = Number(n);
  if (Number.isFinite(s)) {
    return s;
  }
  return n;
}
function mcpFormDirty(t, n) {
  if (!t || !n) {
    return false;
  }
  const s = toMcpForm(n);
  return MCP_SETTING_FIELDS.some((a) => normalizeField(t[a.key]) !== normalizeField(s[a.key]));
}
function startOfDay(t) {
  const n = new Date(t);
  n.setHours(0, 0, 0, 0);
  return n.getTime();
}
function idleExpiryText(t, idleExpiresAt, lastIp) {
  const a = Number(idleExpiresAt);
  if (idleExpiresAt == null || !Number.isFinite(a)) {
    return "";
  }
  const l = Date.now();
  const o = Math.max(0, Math.ceil((a - l) / DAY_MS));
  const r = Number(t);
  let c = "尚未使用";
  if (t != null && Number.isFinite(r) && r > 0) {
    const u = Math.max(0, Math.round((startOfDay(l) - startOfDay(r)) / DAY_MS));
    c = u === 0 ? "今天用过" : `最近使用 ${u} 天前`;
    const b = String(lastIp || "").trim();
    if (b) {
      c = `${c} · ${b}`;
    }
  }
  return `${c} · ${o} 天后失效`;
}
function formatShortTime(t) {
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) {
    return "--";
  }
  const s = new Date(n);
  return `${pad2(s.getMonth() + 1)}-${pad2(s.getDate())} ${pad2(s.getHours())}:${pad2(s.getMinutes())}`;
}
const MCP_RECORD_COLUMNS = [
  {
    key: "at",
    title: "时间",
    width: "112px",
    nowrap: true,
    cellClassName: "admin-mono admin-setting-row-desc",
    render: (t) => formatShortTime(t.at),
  },
  {
    key: "tool",
    title: "操作",
    mobilePrimary: true,
    render: (t) => (
      <div className="min-w-0">
        <div className="font-medium text-13 break-words">{t.toolTitle || t.tool || "操作"}</div>
        {t.detail ? <div className="admin-setting-row-desc admin-mono break-all">{t.detail}</div> : null}
      </div>
    ),
  },
  {
    key: "server",
    title: "服务器",
    width: "124px",
    ellipsis: true,
    cellClassName: "admin-setting-row-desc",
    render: (t) => <TruncatedText text={t.serverName || t.sid || "--"} />,
  },
  {
    key: "res",
    title: "结果",
    width: "78px",
    nowrap: true,
    render: (t) => (
      <Badge tone={t.denied ? "warning" : t.ok ? "success" : "danger"}>
        {t.denied ? "已拦截" : t.ok ? "成功" : "失败"}
      </Badge>
    ),
  },
  {
    key: "ip",
    title: "来源 IP",
    width: "124px",
    cellClassName: "admin-mono admin-setting-row-desc break-all",
    render: (t) => t.ip || "--",
  },
];
function McpCredentialRow({
  kind,
  id,
  title,
  suffix,
  meta,
  newNetwork,
  customToolGroups,
  defaultToolGroups,
  toolGroupRows,
  onRevokeRequest,
  onToolGroupsUpdated,
}) {
  const { confirm, dialog } = useConfirm();
  const [y, f] = useState(false);
  const [i, T] = useState(false);
  const [m, g] = useState(false);
  const [w, L] = useState(false);
  const [z, B] = useState("");
  const [M, V] = useState([]);
  const [J, H] = useState("");
  const [ee, W] = useState([
    {
      value: "",
      label: "全部服务器",
    },
  ]);
  const X = useRef(false);
  const F = !!customToolGroups;
  const G = customToolGroups ?? defaultToolGroups;
  const ne = useMemo(() => toolGroupRows.filter((N) => !N.locked), [toolGroupRows]);
  const S = useCallback(
    async (N) => {
      L(true);
      B("");
      try {
        const q = await fetchMcpRecords(kind, id, N || undefined);
        V(q);
        if (!X.current && !N) {
          X.current = true;
          const $ = new Set();
          const Z = [
            {
              value: "",
              label: "全部服务器",
            },
          ];
          for (const O of q) {
            if (!(!O.sid || $.has(O.sid))) {
              $.add(O.sid);
              Z.push({
                value: O.sid,
                label: O.serverName || O.sid,
              });
            }
          }
          W(Z);
        }
      } catch (error) {
        const $ = d_1(error, "读取调用记录", {
          read: true,
          method: "GET",
          object: "调用记录",
        });
        B($.message || "读取调用记录失败");
      } finally {
        L(false);
      }
    },
    [id, kind],
  );
  const I = async (N, q) => {
    T(true);
    try {
      const $ = await runWithToast(() => setMcpToolGroups(kind, id, N), {
        action: "更新工具权限",
        method: "PUT",
        successMessage: `「${title}」${q}`,
      });
      if ($.ok) {
        onToolGroupsUpdated($.value.toolGroups);
      }
    } finally {
      T(false);
    }
  };
  return (
    <div className="sec-surface-box">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="admin-setting-row-text">
          <div className="admin-setting-row-title flex-wrap">
            <span>{title}</span>
            <Badge tone="neutral">{suffix}</Badge>
            {newNetwork ? <Badge tone="warning">新网段</Badge> : null}
            {F ? <Badge tone="info">自定义权限</Badge> : null}
          </div>
          {meta ? <div className="admin-setting-row-desc">{meta}</div> : null}
        </div>
        <div className="admin-inline-row">
          <Button variant="ghost" size="sm" aria-expanded={y} onClick={() => f((N) => !N)}>
            {y ? "收起权限" : "权限"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={m}
            onClick={() => {
              const N = !m;
              g(N);
              if (N) {
                S(J);
              }
            }}
          >
            {m ? "收起记录" : "调用记录"}
          </Button>
          <Button size="sm" tone="danger" onClick={onRevokeRequest}>
            撤销
          </Button>
        </div>
      </div>
      {y ? (
        <div className="flex flex-col gap-2.5 pt-2.5 sec-divider-top">
          <SegmentedControl
            size="sm"
            ariaLabel={`${title} 权限来源`}
            value={F ? "custom" : "default"}
            options={[
              {
                value: "default",
                label: "使用默认权限",
                disabled: i,
              },
              {
                value: "custom",
                label: "自定义",
                disabled: i,
              },
            ]}
            onChange={(N) => {
              if (N === "default" && F) {
                I(
                  {
                    mode: "default",
                  },
                  "已改回默认权限",
                );
              }
              if (N === "custom" && !F) {
                I(
                  {
                    toolGroups: {
                      ...defaultToolGroups,
                    },
                  },
                  "已改为自定义权限",
                );
              }
            }}
          />
          <div className="admin-form-grid">
            {ne.map((N) => (
              <div
                className="sec-mcp-perm-item"
                data-tooltip={N.blockedByWebssh ? TERMINAL_DISABLED_TIP : N.desc}
                key={N.id}
              >
                <span className="admin-setting-row-desc">{N.title}</span>
                <Switch
                  label={`${title} ${N.title}`}
                  checked={!!G[N.id]}
                  disabled={!F || !!N.blockedByWebssh || i}
                  onChange={(q) => {
                    if (q && N.id === "node_delete") {
                      confirm({
                        title: `为「${title}」开启「删除节点」权限？`,
                        message: `开启后，「${title}」可直接删除节点，节点的监控历史随之删除且无法恢复；服务器本身和上面的 Agent 不受影响。`,
                        confirmLabel: "开启",
                        tone: "danger",
                      }).then(($) => {
                        if ($) {
                          I(
                            {
                              toolGroups: {
                                node_delete: true,
                              },
                            },
                            "已开启「删除节点」权限",
                          );
                        }
                      });
                      return;
                    }
                    I(
                      {
                        toolGroups: {
                          [N.id]: q,
                        },
                      },
                      `已${q ? "开启" : "关闭"}「${N.title}」权限`,
                    );
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {m ? (
        <div className="flex flex-col gap-2.5 pt-2.5 sec-divider-top">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="admin-setting-row-desc">最近 20 条操作记录</span>
            <Select
              size="sm"
              ariaLabel="按服务器筛选"
              value={J}
              options={ee}
              onChange={(N) => {
                H(N);
                S(N);
              }}
            />
          </div>
          <DataTable
            layout="fixed"
            rows={M}
            columns={MCP_RECORD_COLUMNS}
            rowKey={(N, q) => `${N.at}-${N.tool}-${q}`}
            loading={w}
            skeletonCount={2}
            error={z}
            errorTitle={z}
            onRetry={() => void S(J)}
            empty={{
              kind: "empty",
              title: "暂无操作记录（纯查询不记录）",
              size: "compact",
            }}
          />
        </div>
      ) : null}
      {dialog}
    </div>
  );
}
function McpDrawer({ open, onClose, requestReauth, onUpdated }) {
  const { confirm, dialog } = useConfirm();
  const [r, c] = useState(null);
  const [u, b] = useState(false);
  const [k, p] = useState("");
  const [x, y] = useState(false);
  const [f, i] = useState("");
  const [T, m] = useState(false);
  const [g, w] = useState("");
  const [L, z] = useState(null);
  const [B, M] = useState(false);
  const [V, J] = useState("");
  const [H, ee] = useState(false);
  const W = useRef(null);
  const X = useCallback(async (d = {}) => {
    b(true);
    p("");
    try {
      const _ = await fetchMcp();
      const U = W.current;
      W.current = _.settings;
      c(_);
      z((Y) => {
        if (d.syncQuota || !Y || !mcpFormDirty(Y, U)) {
          return toMcpForm(_.settings);
        }
        return Y;
      });
    } catch (error) {
      const U = d_1(error, "读取远程 MCP 配置", {
        read: true,
        method: "GET",
        object: "远程 MCP 配置",
      });
      p(U.message || "读取远程 MCP 配置失败");
    } finally {
      b(false);
    }
  }, []);
  useEffect(() => {
    if (open) {
      w("");
      X({
        syncQuota: true,
      });
    } else {
      z(null);
    }
  }, [open, X]);
  const F = async () => {
    if (!r || x) {
      return;
    }
    const d = !r.settings.enabled;
    y(true);
    try {
      const _ = await runWithToast(
        () =>
          saveMcpSettings({
            enabled: d,
          }),
        {
          action: d ? "启用远程 MCP" : "停用远程 MCP",
          method: "PUT",
          successMessage: d ? "远程 MCP 已启用" : "远程 MCP 已停用",
        },
      );
      if (_.ok) {
        W.current = _.value.settings;
        c(
          (U) =>
            U && {
              ...U,
              settings: _.value.settings,
            },
        );
        if (!d) {
          w("");
        }
        await X();
        await onUpdated?.();
      }
    } finally {
      y(false);
    }
  };
  const G = async () => {
    if (T) {
      return;
    }
    const d = f.trim();
    if (!d) {
      return n_2("请输入 Token 名称", "warning");
    }
    m(true);
    try {
      const _ = await runWithToast(
        () =>
          runWithReauthCancel(requestReauth, "生成 MCP Token 前需要再次验证身份", () =>
            createMcpToken({
              name: d,
            }),
          ),
        {
          action: "生成 MCP Token",
        },
      );
      if (_.ok && !_.value.cancelled && _.value.value) {
        w(_.value.value.token);
        i("");
        n_2("MCP Token 已生成，明文仅显示一次", "success");
        await X();
        await onUpdated?.();
      }
    } finally {
      m(false);
    }
  };
  const ne = async (d) => {
    if (
      await confirm({
        title: d.kind === "token" ? "撤销 Token？" : "撤销客户端授权？",
        message:
          d.kind === "token"
            ? `撤销后「${d.item.name || "未命名凭据"}」立即失效，使用该 Token 的外部 AI 客户端需重新配置。`
            : `撤销后「${d.item.clientName || d.item.clientId || "未知客户端"}」立即失效，需重新经浏览器授权。`,
        confirmLabel: "撤销",
        tone: "danger",
      })
    ) {
      ee(true);
      try {
        if (
          (
            await runWithToast(
              () => {
                if (d.kind === "token") {
                  return revokeMcpToken(d.item.id);
                }
                return revokeMcpGrant(d.item.id);
              },
              {
                action: "撤销远程 MCP 授权",
                method: "DELETE",
                successMessage: d.kind === "token" ? "已撤销 Token 凭据" : "已撤销客户端授权",
              },
            )
          ).ok
        ) {
          await X();
          await onUpdated?.();
        }
      } finally {
        ee(false);
      }
    }
  };
  const S = async (d, _) => {
    J(d.id);
    try {
      const U = await runWithToast(
        () =>
          saveMcpSettings({
            toolGroups: {
              [d.id]: _,
            },
          }),
        {
          action: "更新默认工具权限",
          method: "PUT",
          successMessage: `已${_ ? "开启" : "关闭"}「${d.title}」默认权限`,
        },
      );
      if (U.ok) {
        c(
          (Y) =>
            Y && {
              ...Y,
              settings: U.value.settings,
              toolGroups: Y.toolGroups.map((oe) => {
                if (oe.id === d.id) {
                  return {
                    ...oe,
                    enabled: _,
                  };
                }
                return oe;
              }),
            },
        );
      }
    } finally {
      J("");
    }
  };
  const I = async () => {
    if (!(!L || B)) {
      M(true);
      try {
        const d = {};
        for (const U of MCP_SETTING_FIELDS) {
          d[U.key] = Number(L[U.key]);
        }
        const _ = await runWithToast(() => saveMcpSettings(d), {
          action: "保存远程 MCP 配额",
          method: "PUT",
          successMessage: "远程 MCP 配额与失效设置已保存",
        });
        if (_.ok) {
          W.current = _.value.settings;
          c(
            (U) =>
              U && {
                ...U,
                settings: _.value.settings,
              },
          );
          z(toMcpForm(_.value.settings));
          await X({
            syncQuota: true,
          });
        }
      } finally {
        M(false);
      }
    }
  };
  const N = !!r?.settings?.enabled;
  const q = x || T || B || H;
  const $ = useMemo(() => mcpFormDirty(L, r?.settings), [r?.settings, L]);
  const Z = useMemo(() => (r?.toolGroups ?? []).filter((d) => !d.locked), [r?.toolGroups]);
  const O = useMemo(() => Z.filter((d) => !d.enabled).map((d) => d.title), [Z]);
  return (
    <>
      <Drawer
        open={open}
        title="远程 MCP"
        description="供外部 AI 工具通过浏览器授权或 Token 连接本面板"
        size="wide"
        busy={q}
        dirty={$}
        discardTitle="未保存更改"
        discardMessage={
          N
            ? "限额与失效设置有未保存的更改，离开将丢失。"
            : "限额与失效设置有未保存的更改（重新启用远程 MCP 后可保存），离开将丢失。"
        }
        onClose={onClose}
        footer={({ requestClose }) => (
          <Button disabled={q} onClick={requestClose}>
            关闭
          </Button>
        )}
      >
        {u && !r ? (
          <CA_1 count={4} />
        ) : k && !r ? (
          <EmptyState kind="error" title="远程 MCP 配置不可用" reason={k} onRetry={() => void X()} />
        ) : r ? (
          <div className="admin-form-stack">
            <div className="sec-surface-box flex-row flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                <Badge tone={N ? "success" : "neutral"} dot>
                  {N ? "已启用" : "未启用"}
                </Badge>
                {N ? (
                  <code className="admin-mono text-xs sec-mcp-endpoint" title={r.endpoint}>
                    {r.endpoint || "--"}
                  </code>
                ) : (
                  <span className="admin-setting-row-desc">启用后，外部 AI 才能通过浏览器登录授权连接</span>
                )}
              </div>
              <div className="admin-inline-row">
                {N && r.endpoint ? (
                  <CopyButton
                    text={r.endpoint}
                    label="复制端点"
                    variant="default"
                    successMessage="MCP 接入端点已复制"
                  />
                ) : null}
                <Button
                  size="sm"
                  variant={N ? "default" : "primary"}
                  icon={N ? "disconnect" : "connect"}
                  loading={x}
                  onClick={() => void F()}
                >
                  {x ? "处理中…" : N ? "停用 MCP" : "启用远程 MCP"}
                </Button>
              </div>
            </div>
            {N ? (
              <>
                {r.bootstrap?.userPrompt ? (
                  <div className="sec-surface-box">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="admin-setting-row-title">交给 AI 接入</div>
                        <div className="admin-setting-row-desc">
                          复制这句话发给外部 Agent，它会安装 Nodelux Skill 并引导完成浏览器授权
                        </div>
                      </div>
                      <CopyButton
                        text={r.bootstrap.userPrompt}
                        label="复制配置引导"
                        variant="primary"
                        successMessage="接入引导语已复制"
                      />
                    </div>
                    <code className="sec-mcp-prompt admin-mono">{r.bootstrap.userPrompt}</code>
                  </div>
                ) : null}
                <details className="sec-mcp-fold" data-testid="mcp-connect-guide">
                  <summary className="sec-mcp-fold-summary">
                    <span className="admin-setting-row-title">接入说明</span>
                    <span className="admin-setting-row-desc">接入步骤与文档</span>
                  </summary>
                  <div className="sec-mcp-fold-body">
                    <ol className="m-0 pl-4 flex flex-col gap-1.5 text-xs admin-setting-row-desc list-decimal">
                      <li>
                        复制上方配置引导 → 发给当前 Agent → 在浏览器登录并允许授权 → 新建任务验证真实状态
                      </li>
                      <li>
                        用户说明：
                        <a
                          href="https://docs.cccw.xyz/mcp"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-link"
                        >
                          docs.cccw.xyz/mcp
                        </a>
                      </li>
                    </ol>
                  </div>
                </details>
                <div className="flex flex-col gap-2 min-w-0">
                  <div>
                    <div className="admin-setting-row-title">已授权客户端（{r.oauthGrants.length}）</div>
                    <div className="admin-setting-row-desc">{`连续 ${r.settings.idleExpiryDays || 30} 天未使用的授权和 Token 会自动失效，可在下方配额中调整`}</div>
                  </div>
                  {r.oauthGrants.length === 0 ? (
                    <EmptyState kind="empty" title="暂无浏览器授权记录" size="compact" />
                  ) : (
                    r.oauthGrants.map((d) => (
                      <McpCredentialRow
                        kind="oauth-grants"
                        id={d.id}
                        title={d.clientName || d.clientId || "未知客户端"}
                        suffix="OAuth"
                        meta={idleExpiryText(d.lastUsedAt, d.idleExpiresAt, d.lastIp)}
                        newNetwork={d.newNetwork === true}
                        customToolGroups={d.toolGroups ?? null}
                        defaultToolGroups={r.settings.toolGroups || {}}
                        toolGroupRows={r.toolGroups || []}
                        onRevokeRequest={() =>
                          void ne({
                            kind: "grant",
                            item: d,
                          })
                        }
                        onToolGroupsUpdated={(_) =>
                          c(
                            (U) =>
                              U && {
                                ...U,
                                oauthGrants: U.oauthGrants.map((Y) => {
                                  if (Y.id === d.id) {
                                    return {
                                      ...Y,
                                      toolGroups: _,
                                    };
                                  }
                                  return Y;
                                }),
                              },
                          )
                        }
                        key={d.id}
                      />
                    ))
                  )}
                </div>
                {Z.length > 0 ? (
                  <details className="sec-mcp-fold">
                    <summary className="sec-mcp-fold-summary">
                      <span className="admin-setting-row-title">默认工具权限</span>
                      <span className="admin-setting-row-desc">
                        {O.length > 0 ? `已关闭：${O.join("、")}` : "全部开启"}
                      </span>
                    </summary>
                    <div className="sec-mcp-fold-body">
                      <div className="admin-form-grid">
                        {Z.map((d) => (
                          <div
                            className="sec-mcp-perm-item"
                            data-tooltip={d.blockedByWebssh ? TERMINAL_DISABLED_TIP : d.desc}
                            key={d.id}
                          >
                            <span className="admin-setting-row-desc">{d.title}</span>
                            <Switch
                              label={d.title}
                              checked={d.enabled}
                              disabled={!!d.blockedByWebssh}
                              busy={V === d.id}
                              onChange={(_) => {
                                if (_ && d.id === "node_delete") {
                                  confirm({
                                    title: "开启「删除节点」默认权限？",
                                    message:
                                      "开启后，跟随默认权限的远程 MCP 客户端可直接删除节点，节点监控历史随之删除且无法恢复；服务器本身不受影响。",
                                    confirmLabel: "开启",
                                    tone: "danger",
                                  }).then((U) => {
                                    if (U) {
                                      S(d, true);
                                    }
                                  });
                                  return;
                                }
                                S(d, _);
                              }}
                            />
                          </div>
                        ))}
                      </div>
                      <p className="admin-setting-row-desc m-0">
                        对跟随默认权限的客户端生效；单个客户端或 Token 可在其「权限」面板中单独覆盖。
                      </p>
                    </div>
                  </details>
                ) : null}
                <details className="sec-mcp-fold" open={r.tokens.length > 0 || !!g}>
                  <summary className="sec-mcp-fold-summary">
                    <span className="admin-setting-row-title">Token 备用连接（{r.tokens.length}）</span>
                    <span className="admin-setting-row-desc">仅在外部 AI 无法完成浏览器授权时使用</span>
                  </summary>
                  <div className="sec-mcp-fold-body">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 min-w-0">
                      <Input
                        maxLength={100}
                        placeholder="Token 名称，例如：本机备用连接"
                        aria-label="MCP Token 名称"
                        value={f}
                        disabled={T}
                        onChange={(d) => i(d.target.value)}
                        onKeyDown={(d) => {
                          if (d.key === "Enter") {
                            d.preventDefault();
                            G();
                          }
                        }}
                      />
                      <Button
                        variant="primary"
                        icon="add"
                        loading={T}
                        disabled={!f.trim()}
                        onClick={() => void G()}
                      >
                        {T ? "生成中…" : "生成 Token"}
                      </Button>
                    </div>
                    {g ? (
                      <div className="sec-surface-box" role="status">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Badge tone="warning">明文仅显示一次，离开后无法再次查看</Badge>
                          <CopyButton
                            text={g}
                            label="复制 Token"
                            variant="primary"
                            successMessage="MCP Token 已复制"
                          />
                        </div>
                        <Input
                          readOnly
                          mono
                          aria-label="新生成的 MCP Token"
                          value={g}
                          onFocus={(d) => d.currentTarget.select()}
                        />
                      </div>
                    ) : null}
                    {r.tokens.length === 0 ? (
                      <EmptyState kind="empty" title="暂无有效 Token" size="compact" />
                    ) : (
                      r.tokens.map((d) => (
                        <McpCredentialRow
                          kind="tokens"
                          id={d.id}
                          title={d.name || "未命名凭据"}
                          suffix={`····${d.token_last4 || d.tokenLast4 || "----"}`}
                          meta={idleExpiryText(d.last_used_at ?? d.lastUsedAt, d.idleExpiresAt, d.lastIp)}
                          newNetwork={d.newNetwork === true}
                          customToolGroups={d.toolGroups ?? null}
                          defaultToolGroups={r.settings.toolGroups || {}}
                          toolGroupRows={r.toolGroups || []}
                          onRevokeRequest={() =>
                            void ne({
                              kind: "token",
                              item: d,
                            })
                          }
                          onToolGroupsUpdated={(_) =>
                            c(
                              (U) =>
                                U && {
                                  ...U,
                                  tokens: U.tokens.map((Y) => {
                                    if (Y.id === d.id) {
                                      return {
                                        ...Y,
                                        toolGroups: _,
                                      };
                                    }
                                    return Y;
                                  }),
                                },
                            )
                          }
                          key={d.id}
                        />
                      ))
                    )}
                  </div>
                </details>
                {L ? (
                  <details className="sec-mcp-fold">
                    <summary className="sec-mcp-fold-summary">
                      <span className="admin-setting-row-title">限额与失效</span>
                      <span className="admin-setting-row-desc">并发、队列、超时与闲置失效天数</span>
                    </summary>
                    <div className="sec-mcp-fold-body">
                      <p className="admin-setting-row-desc m-0">
                        并发、队列与默认超时同时作用于网页终端与 MCP 助手执行的远程命令，三者共用配额。
                      </p>
                      <div className="sec-grid-3">
                        {MCP_SETTING_FIELDS.map((d) => (
                          <FormField label={d.label} htmlFor={d.id} key={d.key}>
                            <NumberInput
                              id={d.id}
                              min={d.min}
                              max={d.max}
                              value={L[d.key]}
                              onChange={(_) =>
                                z({
                                  ...L,
                                  [d.key]: _.target.value,
                                })
                              }
                            />
                          </FormField>
                        ))}
                      </div>
                      <div className="flex justify-end pt-1">
                        <Button variant="primary" size="sm" icon="save" loading={B} onClick={() => void I()}>
                          {B ? "保存中…" : "保存配额"}
                        </Button>
                      </div>
                    </div>
                  </details>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
      </Drawer>
      {dialog}
    </>
  );
}
function useDrawerData(open, n, s, a) {
  const [data, o] = useState(null);
  const [r, c] = useState(false);
  const [u, b] = useState("");
  const k = useRef(n);
  k.current = n;
  const p = useRef(a);
  p.current = a;
  const reload = useCallback(async () => {
    c(true);
    b("");
    try {
      const y = await k.current();
      o(y);
      return y;
    } catch (error) {
      const f =
        d_1(error, s, {
          read: true,
          method: "GET",
        }).message || `${s}失败`;
      b(f);
      n_2(f, "error");
      p.current?.();
      return null;
    } finally {
      c(false);
    }
  }, [s]);
  useEffect(() => {
    if (open) {
      reload();
    }
  }, [open, reload]);
  return {
    data,
    setData: o,
    loading: r,
    error: u,
    reload,
  };
}
const LOGIN_PATH_REASONS = {
  randomize: "随机化",
  generate: "生成",
  manual: "手动",
  config: "配置更新",
  config_update: "配置更新",
};
function loginPathReason({ event_data }) {
  if (event_data?.reason && typeof event_data.reason === "string") {
    return LOGIN_PATH_REASONS[event_data.reason] || event_data.reason;
  }
  if (Array.isArray(event_data?.channels) && event_data.channels.length > 0) {
    return `渠道：${event_data.channels.join(", ")}`;
  }
  return "—";
}
const LOGIN_PATH_COLUMNS = [
  {
    key: "at",
    title: "时间",
    width: "144px",
    nowrap: true,
    cellClassName: "admin-mono admin-setting-row-desc",
    render: (t) => formatDateTime(t.timestamp),
  },
  {
    key: "ev",
    title: "事件",
    width: "84px",
    nowrap: true,
    render: (t) => {
      if (t.event_type === "login_path_changed") {
        return "入口变更";
      }
      return "发送入口";
    },
  },
  {
    key: "src",
    title: "来源",
    width: "112px",
    ellipsis: true,
    cellClassName: "admin-setting-row-desc",
    render: (t) => <TruncatedText text={t.event_data?.operator || t.ip_address || "—"} />,
  },
  {
    key: "note",
    title: "备注",
    ellipsis: true,
    cellClassName: "admin-setting-row-desc",
    render: (t) => <TruncatedText text={loginPathReason(t)} />,
  },
];
function LoginEntryDrawer({ open, onClose, onUpdated }) {
  const { confirm, dialog } = useConfirm();
  const { busy, run } = useAsyncAction();
  const { data, loading, error, reload } = useDrawerData(
    open,
    async () => {
      const [status, config] = await Promise.all([fetchLoginPath(), fetchLoginPathConfig()]);
      return {
        status,
        config,
      };
    },
    "读取登录入口",
  );
  const p = data?.status ?? null;
  const x = data?.config ?? {
    allowRandomize: false,
  };
  const [y, f] = useState(false);
  const [i, T] = useState("");
  const [m, g] = useState(null);
  const w = async (M) => {
    const V = i.trim();
    if (
      await confirm({
        title:
          M === "disable" ? "关闭动态入口" : M === "randomize" ? "随机变更登录入口" : "设置自定义登录入口",
        message:
          M === "disable"
            ? "关闭后登录入口恢复为固定的 /login，当前随机地址立即失效。"
            : M === "randomize"
              ? "变更后旧地址立即失效；新地址会先发到已配置的 Telegram 私聊和邮箱，没发成功则不会变更。"
              : `登录入口将改为 ${V}，旧地址立即失效；新地址会先发到已配置的 Telegram 私聊和邮箱，没发成功则不会变更。`,
        confirmLabel: "确认",
        tone: "danger",
      })
    ) {
      await run(
        async () => {
          switch (M) {
            case "disable":
              await setLoginPathRandomize(false);
              await setLoginPath("/login", "disabled");
              n_2("登录入口已恢复为 /login", "success");
              break;
            case "randomize":
              n_2(await changeLoginPath(), "success");
              break;
            default:
              await setLoginPath(V, "manual");
              f(false);
              n_2("登录入口已更新", "success");
          }
          await reload();
          await onUpdated?.();
        },
        {
          action: "更新登录入口",
        },
      );
    }
  };
  const L = async (M) => {
    if (!M) {
      return void w("disable");
    }
    await run(
      async () => {
        await setLoginPathRandomize(true);
        await reload();
        await onUpdated?.();
      },
      {
        action: "开启动态入口",
        successMessage: "动态登录入口已开启",
      },
    );
  };
  const z =
    typeof location !== "undefined"
      ? `${location.origin}${p?.currentPath || "/login"}`
      : p?.currentPath || "/login";
  const B = !!(y && x.allowRandomize && i.trim() !== (p?.currentPath || "").trim());
  useEffect(() => {
    if (!open) {
      f(false);
    }
  }, [open]);
  return (
    <>
      <Drawer open={open} title="登录入口" size="normal" busy={busy} dirty={B} onClose={onClose}>
        {loading && !p ? (
          <CA_1 count={3} />
        ) : !p && error ? (
          <EmptyState
            kind="error"
            title="登录入口读取失败"
            reason={error}
            size="compact"
            onRetry={() => void reload()}
          />
        ) : (
          <div className="admin-form-stack">
            <SettingRow
              icon="sign-right"
              title="启用动态登录入口"
              description="隐藏默认 /login 地址与前台登录入口，改用随机或自定义路径"
              control={
                <Switch
                  label="启用动态登录入口"
                  checked={x.allowRandomize}
                  busy={busy}
                  onChange={(M) => void L(M)}
                />
              }
            />
            <div className="sec-surface-box">
              <span className="admin-setting-row-desc">当前路径</span>
              <div className="flex items-center justify-between gap-2 min-w-0 text-13">
                <span className="admin-mono">{p?.currentPath || "/login"}</span>
                <div className="admin-inline-row">
                  <CopyButton text={z} successMessage="登录链接已复制" />
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="edit"
                    disabled={!x.allowRandomize || busy}
                    onClick={() => {
                      T(p?.currentPath || "");
                      f((M) => !M);
                    }}
                  >
                    自定义
                  </Button>
                </div>
              </div>
              <span className="admin-setting-row-desc">变更时间：{formatDateTime(p?.lastChanged)}</span>
            </div>
            {y && x.allowRandomize ? (
              <FormField
                label="自定义登录路径"
                htmlFor="sec-login-custom-path"
                hint="以 / 开头，5–50 个字符，仅限字母、数字、- 与 _"
              >
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 min-w-0">
                  <Input
                    id="sec-login-custom-path"
                    mono
                    placeholder="/admin-xxxxx"
                    value={i}
                    onChange={(M) => T(M.target.value)}
                  />
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => {
                      if (!isValidLoginPath(i)) {
                        n_2("路径需以 / 开头，5–50 个字符，仅限字母数字 - 和 _", "error");
                        return;
                      }
                      w("custom");
                    }}
                  >
                    保存
                  </Button>
                </div>
              </FormField>
            ) : null}
            <div className="admin-inline-row">
              <Button
                variant="primary"
                icon="randomize"
                disabled={!x.allowRandomize || busy}
                onClick={() => void w("randomize")}
              >
                随机变更
              </Button>
              <Button
                icon="send"
                disabled={!x.allowRandomize || busy}
                onClick={() =>
                  void run(
                    async () => {
                      const M = await sendLoginPath();
                      n_2(M.message, M.partial ? "warning" : "success");
                    },
                    {
                      action: "发送登录入口",
                    },
                  )
                }
              >
                发送入口
              </Button>
              <Button
                variant="ghost"
                icon="history"
                onClick={() =>
                  void runWithToast(async () => g(await fetchLoginPathHistory()), {
                    action: "读取入口历史",
                    method: "GET",
                  })
                }
              >
                历史记录
              </Button>
            </div>
            {m ? (
              <div className="flex flex-col gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="admin-setting-row-title">最近变更历史</div>
                  <a href="/admin/audit" className="text-link text-xs">
                    查看全部审计日志
                  </a>
                </div>
                <DataTable
                  layout="fixed"
                  rows={m}
                  columns={LOGIN_PATH_COLUMNS}
                  rowKey={(M, V) => `${M.timestamp}-${V}`}
                  empty={{
                    kind: "empty",
                    title: "没有变更记录",
                    size: "mini",
                  }}
                />
              </div>
            ) : null}
          </div>
        )}
      </Drawer>
      {dialog}
    </>
  );
}
function GithubLoginDrawer({ open, onClose, requestReauth, onUpdated }) {
  const { confirm, dialog } = useConfirm();
  const { busy, run } = useAsyncAction();
  const [u, b] = useState("");
  const [k, p] = useState("");
  const [x, y] = useState(false);
  const [f, i] = useState(false);
  const { data, setData, loading, error, reload } = useDrawerData(
    open,
    async () => {
      const [auth, I, binding, q] = await Promise.all([
        fetchAuthSettings(),
        fetchGithubConfig(),
        fetchGithubBinding(),
        fetchGithubTrust().then(
          ($) => ({
            ok: true,
            value: $,
          }),
          ($) => ({
            ok: false,
            error:
              d_1($, "读取 GitHub 2FA 信任设置", {
                read: true,
                method: "GET",
              }).message || "读取失败",
          }),
        ),
      ]);
      y(false);
      b(I.configured && I.clientIdMasked.includes("*") ? "" : I.clientIdMasked);
      p("");
      return {
        auth,
        cfg: I,
        binding,
        trust2fa: q.ok ? q.value : null,
        trust2faError: q.ok ? "" : q.error,
      };
    },
    "读取 GitHub 登录配置",
  );
  const z = data?.auth ?? null;
  const B = data?.cfg ?? null;
  const M = data?.binding ?? null;
  const checked = data?.trust2fa ?? false;
  const J = data?.trust2faError ?? "";
  const H = async () => {
    i(true);
    try {
      const trust2fa = await fetchGithubTrust();
      setData(
        (I) =>
          I && {
            ...I,
            trust2fa,
            trust2faError: "",
          },
      );
    } catch (err) {
      const trust2faError =
        d_1(err, "读取 GitHub 2FA 信任设置", {
          read: true,
          method: "GET",
        }).message || "读取失败";
      setData(
        (N) =>
          N && {
            ...N,
            trust2fa: null,
            trust2faError,
          },
      );
    } finally {
      i(false);
    }
  };
  const ee = async (S) => {
    let I = false;
    if (S && !z?.githubConfigured) {
      if (
        !(await confirm({
          title: "确认禁用密码登录",
          message: "未配置 GitHub OAuth，禁用密码登录可能导致无法再次登录后台。",
          confirmLabel: "强制禁用",
          tone: "danger",
        }))
      ) {
        return;
      }
      I = true;
    }
    const action = S ? "禁用密码登录" : "启用密码登录";
    await run(
      async () => {
        try {
          await setPasswordLoginDisabled(S, I);
          y(false);
          n_2(S ? "已禁用密码登录" : "已启用密码登录", "success");
          await reload();
          await onUpdated();
        } catch (err) {
          const readBack = async () => {
            const auth = await fetchAuthSettings();
            setData(
              (d) =>
                d && {
                  ...d,
                  auth,
                },
            );
            y(false);
            onUpdated();
            return !!auth.passwordLoginDisabled === S;
          };
          const Z = await c_1(err, action, {
            method: "POST",
            readBack,
          });
          if (Z.kind === "done") {
            n_2(S ? "已禁用密码登录" : "已启用密码登录", "success");
            return;
          }
          if (Z.kind === "unknown") {
            y(true);
            if (Z.message) {
              n_2(Z.message, "warning");
            }
            return;
          }
          if (Z.message) {
            n_2(Z.message, "error");
          }
          try {
            await readBack();
          } catch {}
        }
      },
      {
        action,
        silentError: true,
      },
    );
  };
  const W = async () => {
    const S = u.trim();
    const I = k.trim();
    if (S.includes("*")) {
      return n_2("输入完整 Client ID，不要保存掩码值", "error");
    }
    if (!S || !I) {
      return n_2("填写 Client ID 和 Client Secret", "error");
    }
    await run(
      async () => {
        if (
          !(await runWithReauthCancel(requestReauth, "修改 GitHub 登录配置", () => saveGithubConfig(S, I)))
            .cancelled
        ) {
          n_2("GitHub OAuth 配置已保存", "success");
          await reload();
          await onUpdated();
        }
      },
      {
        action: "保存 GitHub 配置",
      },
    );
  };
  const X = async () => {
    await run(
      async () => {
        const S = await runWithReauthCancel(requestReauth, "绑定 GitHub 账号", () => startGithubBind());
        if (S.cancelled || !S.value) {
          return;
        }
        const I = window.open(S.value, "githubBind", "width=480,height=620");
        if (!I || I.closed) {
          n_2("授权弹窗被拦截，允许弹窗后重试", "warning");
          return;
        }
        const N = (q) => {
          const $ = q.data || {};
          if (String($.type || "").startsWith("github:bind:")) {
            window.removeEventListener("message", N);
            try {
              if (!I.closed) {
                I.close();
              }
            } catch {}
            reload();
            if ($.bound === false) {
              n_2(`绑定失败：${String($.error || $.failReason || "未知错误")}`, "error");
            } else {
              n_2(`已绑定：${String($.user || "")}`, "success");
            }
          }
        };
        window.addEventListener("message", N);
      },
      {
        action: "绑定 GitHub 账号",
        method: "GET",
      },
    );
  };
  const F = B?.source === "env";
  const G = B && B.configured && B.clientIdMasked.includes("*") ? "" : (B?.clientIdMasked ?? "");
  const ne = !!(B && !F && (u !== G || k.length > 0));
  return (
    <>
      <Drawer
        open={open}
        title="GitHub 登录与密码登录"
        size="normal"
        busy={busy}
        dirty={ne}
        onClose={onClose}
      >
        {loading && !B ? (
          <CA_1 count={4} />
        ) : !B && error ? (
          <EmptyState
            kind="error"
            title="GitHub 登录配置读取失败"
            reason={error}
            size="compact"
            onRetry={() => void reload()}
          />
        ) : (
          <div className="admin-form-stack">
            <SettingRow
              icon="key-off"
              title="禁用密码登录"
              badge={x ? <Badge tone="warning">状态待核对</Badge> : null}
              description="启用后隐藏密码表单并拒绝密码登录接口"
              control={
                <Switch
                  label="禁用密码登录"
                  checked={!!z?.passwordLoginDisabled}
                  busy={busy}
                  onChange={(S) => void ee(S)}
                />
              }
            />
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 sec-divider-top">
              <span className="admin-setting-row-title">GitHub OAuth 应用</span>
              <div className="admin-inline-row">
                <Badge tone={B?.configured ? "success" : "neutral"}>
                  {B?.configured ? "已配置" : "未配置"}
                </Badge>
                {B?.configured ? <Badge tone="neutral">{F ? "ENV" : "DB"}</Badge> : null}
              </div>
            </div>
            <FormField label="Client ID" htmlFor="sec-gh-client-id">
              <Input
                id="sec-gh-client-id"
                mono
                placeholder={B?.clientIdMasked || ""}
                value={u}
                disabled={F || busy}
                onChange={(S) => b(S.target.value)}
              />
            </FormField>
            <FormField label="Client Secret" htmlFor="sec-gh-client-secret">
              <Input
                id="sec-gh-client-secret"
                type="password"
                mono
                placeholder={B?.secretMasked ? "已配置，留空保持不变" : ""}
                value={k}
                disabled={F || busy}
                onChange={(S) => p(S.target.value)}
              />
            </FormField>
            <div className="sec-surface-box">
              <span className="admin-setting-row-desc">
                回调地址（权限范围：
                {(B?.requiredScopes || ["user:email"]).join(", ")}）
              </span>
              <div className="flex items-center justify-between gap-2 min-w-0 text-13">
                <code className="admin-mono break-all">
                  {B?.callbackUrlSuggested || "需先配置站点网址或使用域名访问"}
                </code>
                {B?.callbackUrlSuggested ? (
                  <CopyButton text={B.callbackUrlSuggested} successMessage="回调地址已复制" />
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                disabled={busy || !B?.configured}
                onClick={() =>
                  void run(
                    async () => {
                      const S = await testGithubLogin();
                      window.open(S, "_blank", "width=480,height=620");
                    },
                    {
                      action: "测试 GitHub 登录",
                      method: "GET",
                      successMessage: "已打开 GitHub 授权窗口",
                    },
                  )
                }
              >
                测试登录
              </Button>
              {F ? null : (
                <Button variant="primary" loading={busy} onClick={() => void W()}>
                  保存配置
                </Button>
              )}
            </div>
            <div className="sec-divider-top pt-2">
              <SettingRow
                icon="bind"
                title="管理员 GitHub 绑定"
                description={M?.bound ? `已绑定：${M.githubUsername || M.githubId}` : "未绑定 GitHub 账号"}
                control={
                  <div className="admin-inline-row">
                    <Button size="sm" disabled={busy || !B?.configured} onClick={() => void X()}>
                      授权绑定
                    </Button>
                    {M?.bound ? (
                      <Button
                        size="sm"
                        tone="danger"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            async () => {
                              await unbindGithub();
                              await reload();
                            },
                            {
                              action: "解绑 GitHub 账户",
                              successMessage: "已解绑 GitHub 账户",
                            },
                          )
                        }
                      >
                        解绑
                      </Button>
                    ) : null}
                  </div>
                }
              />
              <SettingRow
                icon="shield-check"
                title="信任 GitHub 的 2FA"
                badge={J ? <Badge tone="danger">读取失败</Badge> : null}
                description={J || "通过 GitHub 登录时免本面板二次验证"}
                control={
                  J ? (
                    <Button size="sm" loading={f} disabled={busy || f} onClick={() => void H()}>
                      重试
                    </Button>
                  ) : (
                    <Switch
                      label="信任 GitHub 的 2FA"
                      checked={checked}
                      busy={busy}
                      onChange={(trust2fa) =>
                        void run(
                          async () => {
                            if (
                              !(
                                await runWithReauthCancel(requestReauth, "信任 GitHub 的 2FA", () =>
                                  setGithubTrust(trust2fa),
                                )
                              ).cancelled
                            ) {
                              setData(
                                (N) =>
                                  N && {
                                    ...N,
                                    trust2fa,
                                  },
                              );
                              n_2(trust2fa ? "已信任 GitHub 的 2FA" : "已取消信任 GitHub 的 2FA", "success");
                            }
                          },
                          {
                            action: "保存 GitHub 2FA 信任",
                          },
                        )
                      }
                    />
                  )
                }
              />
            </div>
          </div>
        )}
      </Drawer>
      {dialog}
    </>
  );
}
function PasskeysDrawer({ open, onClose, requestReauth, onChanged }) {
  const { confirm, dialog } = useConfirm();
  const { busy, run } = useAsyncAction();
  const { data, setData, loading, error, reload } = useDrawerData(open, fetchPasskeys, "读取通行密钥");
  const y = data?.passkeys ?? [];
  const f = data?.max ?? 10;
  const [i, T] = useState(null);
  const [m, g] = useState("");
  const w = isPasskeySupported();
  const L = async () => {
    if (w) {
      await run(
        async () => {
          const M = await runWithReauthCancel(requestReauth, "添加通行密钥", () =>
            startPasskeyRegistration(),
          );
          if (M.cancelled || !M.value) {
            return;
          }
          let V;
          try {
            V = await createPasskey(M.value);
          } catch (err) {
            const ee = err instanceof DOMException ? err.name : "";
            switch (ee) {
              case "InvalidStateError":
                n_2("该设备已存在本面板通行密钥", "warning");
                break;
              case "SecurityError":
                n_2("需通过 HTTPS 域名访问才可添加通行密钥", "error");
                break;
              default:
                n_2("未完成添加，可重试", "info");
            }
            return;
          }
          const J = await runWithReauthCancel(requestReauth, "添加通行密钥", () =>
            finishPasskeyRegistration(V),
          );
          if (!(J.cancelled || !J.value)) {
            setData((H) => ({
              passkeys: J.value.passkeys,
              max: H?.max ?? 10,
            }));
            n_2("已添加通行密钥", "success");
            await onChanged();
          }
        },
        {
          action: "添加通行密钥",
        },
      );
    }
  };
  const z = async () => {
    const M = m.trim();
    if (!i || !M) {
      return;
    }
    const V = await run(() => renamePasskey(i.id, M), {
      action: "修改名称",
      method: "PATCH",
      successMessage: "已保存名称",
    });
    if (V.ok) {
      setData((J) => ({
        passkeys: V.value.passkeys,
        max: J?.max ?? 10,
      }));
      T(null);
    }
  };
  const B = async (M) => {
    if (
      !(await confirm({
        title: "删除通行密钥",
        message: `删除后无法再用「${M.name}」登录后台，设备端保存的条目需在设备或密码管理器中自行移除。`,
        confirmLabel: "删除",
        tone: "danger",
      }))
    ) {
      return;
    }
    const J = await run(() => deletePasskey(M.id), {
      action: "删除通行密钥",
      method: "DELETE",
      successMessage: "已删除通行密钥",
    });
    if (J.ok) {
      setData((H) => ({
        passkeys: J.value.passkeys,
        max: H?.max ?? 10,
      }));
      await onChanged();
    }
  };
  return (
    <>
      <Drawer
        open={open}
        title="通行密钥"
        size="normal"
        busy={busy}
        onClose={onClose}
        footer={
          <Button
            variant="primary"
            icon="add"
            disabled={!w || busy || !!error || !data || y.length >= f}
            onClick={() => void L()}
          >
            添加通行密钥
          </Button>
        }
      >
        <div className="admin-form-stack">
          {w ? null : <Banner tone="warning">仅在 HTTPS 域名或 localhost 下支持添加通行密钥</Banner>}
          <p className="admin-setting-row-desc m-0">通行密钥绑定当前域名与端口，更换域名后需重新添加</p>
          {loading ? (
            <CA_1 count={2} />
          ) : error && !data ? (
            <EmptyState
              kind="error"
              title="通行密钥加载失败"
              reason={error}
              action={{
                label: "重试",
                onClick: () => void reload(),
              }}
              size="compact"
            />
          ) : y.length === 0 ? (
            <EmptyState kind="empty" title="未添加通行密钥" size="compact" />
          ) : (
            <div className="flex flex-col min-w-0">
              {y.map((M) => (
                <SettingRow
                  icon="passkey"
                  title={M.name}
                  description={`添加于 ${formatDateTime(M.createdAt)} · ${M.lastUsedAt ? `最近使用 ${formatDateTime(M.lastUsedAt)}` : "尚未使用"}`}
                  control={
                    <div className="admin-inline-row">
                      <Button
                        size="sm"
                        onClick={() => {
                          T(M);
                          g(M.name);
                        }}
                      >
                        改名
                      </Button>
                      <Button size="sm" tone="danger" onClick={() => void B(M)}>
                        删除
                      </Button>
                    </div>
                  }
                  key={M.id}
                />
              ))}
            </div>
          )}
        </div>
      </Drawer>
      {i ? (
        <D_2
          title="修改通行密钥名称"
          busy={busy}
          onClose={() => T(null)}
          footer={
            <>
              <Button onClick={() => T(null)}>取消</Button>
              <Button variant="primary" disabled={busy || !m.trim()} onClick={() => void z()}>
                保存
              </Button>
            </>
          }
        >
          <FormField label="名称" htmlFor="sec-pk-rename">
            <Input id="sec-pk-rename" value={m} data-dialog-autofocus onChange={(M) => g(M.target.value)} />
          </FormField>
        </D_2>
      ) : null}
      {dialog}
    </>
  );
}
const CAP_TEST_PATH = "/api/admin/security/captcha-cap-test/";
const CAP_FIELDS = [
  {
    key: "capChallengeCount",
    id: "sec-cap-count",
    label: "挑战数量",
    min: 1,
    max: 500,
    hint: "每次颁发的挑战数",
  },
  {
    key: "capChallengeDifficulty",
    id: "sec-cap-diff",
    label: "难度系数",
    min: 1,
    max: 20,
    hint: "PoW 前导零位数",
  },
  {
    key: "capChallengeSize",
    id: "sec-cap-size",
    label: "挑战大小",
    min: 8,
    max: 256,
    hint: "挑战字节数",
  },
  {
    key: "capExpiresMs",
    id: "sec-cap-expires",
    label: "挑战过期（ms）",
    min: 30000,
    max: 3600000,
    step: 1000,
    hint: "30000–3600000，单个挑战有效时长",
  },
  {
    key: "verifyTimeoutMs",
    id: "sec-cap-timeout",
    label: "验证超时（ms）",
    min: 1000,
    max: 30000,
    step: 500,
    hint: "1000–30000，校验请求超时上限",
  },
];
function assetPath(t) {
  const _window = window;
  if (typeof _window.assetUrl === "function") {
    return _window.assetUrl(t);
  }
  return t;
}
function loadScript(t, n) {
  if (!t) {
    return Promise.reject(new Error("missing script src"));
  }
  const s = document.querySelector(`script[data-captcha-test-src="${t}"]`);
  if (s) {
    if (s.dataset.loaded === "true") {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      s.addEventListener("load", () => resolve(), {
        once: true,
      });
      s.addEventListener("error", () => reject(new Error(`script load failed: ${t}`)), {
        once: true,
      });
    });
  }
  return new Promise((resolve, reject) => {
    const scriptElement = document.createElement("script");
    scriptElement.src = t;
    scriptElement.dataset.captchaTestSrc = t;
    if (n) {
      for (const [r, c] of Object.entries(n)) {
        if (c === true) {
          scriptElement.setAttribute(r, r);
        } else if (c !== false && c != null) {
          scriptElement.setAttribute(r, String(c));
        }
      }
    }
    scriptElement.addEventListener(
      "load",
      () => {
        scriptElement.dataset.loaded = "true";
        resolve();
      },
      {
        once: true,
      },
    );
    scriptElement.addEventListener("error", () => reject(new Error(`script load failed: ${t}`)), {
      once: true,
    });
    document.head.appendChild(scriptElement);
  });
}
function CaptchaDrawer({ open, onClose, onUpdated }) {
  const [a, l] = useState(null);
  const [o, r] = useState(null);
  const [c, u] = useState("");
  const [b, k] = useState(false);
  const [p, x] = useState(false);
  const [y, f] = useState("");
  const [i, T] = useState(false);
  const [m, g] = useState(false);
  const [w, L] = useState(false);
  const [z, B] = useState(null);
  const [M, V] = useState(null);
  const [J, H] = useState({
    text: "未测试",
    tone: "neutral",
  });
  const [ee, W] = useState(0);
  const ref = useRef(null);
  const F = useRef(null);
  const G = useRef("");
  const ne = useRef(true);
  const S = useRef(0);
  useEffect(() => {
    ne.current = true;
    return () => {
      ne.current = false;
      S.current += 1;
    };
  }, []);
  const I = useCallback((R) => {
    B(null);
    V(null);
    H({
      text: R || "未测试",
      tone: R ? "danger" : "neutral",
    });
  }, []);
  const N = useCallback(
    (R) => {
      S.current += 1;
      L(false);
      I(R);
    },
    [I],
  );
  const q = useCallback(() => {
    const _window = window;
    if (F.current !== null && _window.turnstile?.remove) {
      try {
        _window.turnstile.remove(F.current);
      } catch {}
    }
    F.current = null;
    G.current = "";
    if (ref.current) {
      ref.current.innerHTML = "";
    }
  }, []);
  const $ = useCallback(async () => {
    const R = ++S.current;
    x(true);
    f("");
    L(false);
    try {
      const Q = await fetchCaptchaSettings();
      if (!ne.current || R !== S.current) {
        return;
      }
      S.current += 1;
      l(Q);
      r(Q);
      u("");
      k(!!(Q.provider === "turnstile" && (Q.envLocked?.siteKey || Q.envLocked?.secretKey)));
      B(null);
      V(null);
      g(false);
      H({
        text: "未测试",
        tone: "neutral",
      });
      q();
    } catch (error) {
      if (!ne.current || R !== S.current) {
        return;
      }
      const te =
        d_1(error, "读取人机验证配置", {
          read: true,
          method: "GET",
        }).message || "";
      f(te);
      if (te) {
        n_2(te, "error");
      }
    } finally {
      if (ne.current) {
        x(false);
      }
    }
  }, [q]);
  useEffect(() => {
    if (open) {
      $();
    } else {
      S.current += 1;
      L(false);
      q();
    }
  }, [open, $, q]);
  const Z = (R, Q) => {
    l(
      (te) =>
        te && {
          ...te,
          ...R,
        },
    );
    N();
    if (Q?.hideTest) {
      g(false);
      q();
    } else if (Q?.showTest) {
      g(true);
      W((te) => te + 1);
    }
  };
  useEffect(() => {
    if (!open || !m || !a || !ref.current) {
      return;
    }
    const X_current = ref.current;
    const _window = window;
    const Q_CAP_CUSTOM_FETCH = _window.CAP_CUSTOM_FETCH;
    let fe = null;
    let pe = false;
    q();
    (async () => {
      if (a.provider === "cap") {
        try {
          _window.CAP_CUSTOM_WASM_URL = assetPath("/vendor/cap/cap_wasm_bg.wasm");
          _window.CAP_PAKO_URL = assetPath("/vendor/cap/pako_inflate.min.js");
          const body = JSON.stringify({
            provider: "cap",
            capChallengeCount: a.capChallengeCount,
            capChallengeSize: a.capChallengeSize,
            capChallengeDifficulty: a.capChallengeDifficulty,
            capExpiresMs: a.capExpiresMs,
            capTokenTtlMs: a.capTokenTtlMs,
          });
          fe = async (ce, re = {}) => {
            const ke = String(ce || "");
            if (ke.startsWith(CAP_TEST_PATH) && ke.endsWith("challenge")) {
              const headers = new Headers(re.headers);
              headers.set("Content-Type", "application/json");
              return r_1(ke, {
                ...re,
                method: "POST",
                headers,
                body,
              });
            }
            if (ke.startsWith(CAP_TEST_PATH)) {
              return r_1(ke, re);
            }
            if (Q_CAP_CUSTOM_FETCH) {
              return Q_CAP_CUSTOM_FETCH(ce, re);
            }
            return fetch(ce, re);
          };
          _window.CAP_CUSTOM_FETCH = fe;
          if (typeof customElements === "undefined" || !customElements.get("cap-widget")) {
            await loadScript(assetPath("/vendor/cap/cap.min.js"), {
              type: "module",
            });
          }
          if (pe || !ref.current) {
            return;
          }
          const E = document.createElement("cap-widget");
          E.setAttribute("data-cap-api-endpoint", CAP_TEST_PATH);
          E.addEventListener("solve", () => {
            if (!pe) {
              H({
                text: "已完成上方验证，点击「测试验证」获取启用凭证",
                tone: "neutral",
              });
            }
          });
          ref.current.appendChild(E);
          H({
            text: "完成上方 Cap 验证后点击「测试验证」",
            tone: "neutral",
          });
        } catch {
          if (!pe) {
            H({
              text: "Cap 验证组件加载失败，请刷新页面重试",
              tone: "danger",
            });
          }
        }
        return;
      }
      if (a.provider === "turnstile") {
        const sitekey = String(a.turnstileSiteKey || "").trim();
        if (!sitekey) {
          k(true);
          H({
            text: "请先填写 Turnstile Site Key",
            tone: "danger",
          });
          return;
        }
        const E = document.createElement("div");
        E.id = "captcha-turnstile-test-widget";
        X_current.appendChild(E);
        try {
          if (!_window.turnstile || typeof _window.turnstile.render !== "function") {
            await loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", {
              async: true,
              defer: true,
            });
          }
          if (pe || !ref.current) {
            return;
          }
          if (!_window.turnstile?.render) {
            throw new Error("turnstile SDK 未就绪");
          }
          F.current = _window.turnstile.render(E, {
            sitekey,
            callback: (ce) => {
              if (!pe) {
                G.current = ce || "";
                B(null);
                V(null);
                H({
                  text: ce ? "已完成验证，点击「测试验证」获取启用凭证" : "未测试",
                  tone: "neutral",
                });
              }
            },
            "expired-callback": () => {
              if (!pe) {
                G.current = "";
                I("验证已过期，请重新完成验证");
              }
            },
            "error-callback": () => {
              if (!pe) {
                G.current = "";
                I("验证失败，请重试");
              }
            },
          });
          H({
            text: "完成 Turnstile 验证后点击「测试验证」",
            tone: "neutral",
          });
        } catch {
          if (!pe) {
            H({
              text: "Turnstile 验证组件加载失败，检查能否访问 challenges.cloudflare.com 后重试",
              tone: "danger",
            });
          }
        }
      }
    })();
    return () => {
      pe = true;
      if (fe && _window.CAP_CUSTOM_FETCH === fe) {
        _window.CAP_CUSTOM_FETCH = Q_CAP_CUSTOM_FETCH;
      }
    };
  }, [
    open,
    m,
    a?.provider,
    a?.turnstileSiteKey,
    a?.capChallengeCount,
    a?.capChallengeSize,
    a?.capChallengeDifficulty,
    a?.capExpiresMs,
    a?.capTokenTtlMs,
    ee,
    I,
    q,
  ]);
  const O = useCallback(() => {
    const X_current = ref.current;
    if (!X_current || !a) {
      return "";
    }
    if (a.provider === "cap") {
      const Q = X_current.querySelector('input[name="cap-token"]');
      if (Q?.value?.trim()) {
        return Q.value.trim();
      }
      const te = X_current.querySelector("cap-widget");
      if (te?.token) {
        return String(te.token).trim();
      }
      return "";
    }
    if (a.provider === "turnstile") {
      if (G.current.trim()) {
        return G.current.trim();
      }
      const Q = window;
      if (Q.turnstile?.getResponse) {
        return String(
          F.current !== null ? Q.turnstile.getResponse(F.current) : Q.turnstile.getResponse(),
        ).trim();
      }
    }
    return "";
  }, [a]);
  const d = useCallback(
    (R) => {
      if (!a) {
        return {};
      }
      const a_envLocked = a.envLocked;
      const te = {
        capChallengeCount: a.capChallengeCount,
        capChallengeSize: a.capChallengeSize,
        capChallengeDifficulty: a.capChallengeDifficulty,
        capExpiresMs: a.capExpiresMs,
        capTokenTtlMs: a.capTokenTtlMs,
      };
      if (!(a_envLocked?.enabled ?? a.source === "env")) {
        te.enabled = R ?? a.enabled;
      }
      if (!a_envLocked?.provider) {
        te.provider = a.provider;
      }
      if (!a_envLocked?.failurePolicy) {
        te.failurePolicy = a.failurePolicy;
      }
      if (!a_envLocked?.verifyTimeoutMs) {
        te.verifyTimeoutMs = a.verifyTimeoutMs;
      }
      if (!a_envLocked?.siteKey) {
        te.turnstileSiteKey = a.turnstileSiteKey;
      }
      if (!a_envLocked?.secretKey && c.trim()) {
        te.turnstileSecretKey = c.trim();
      }
      return te;
    },
    [a, c],
  );
  const _ = useCallback(
    async (R) => {
      if (!a) {
        return null;
      }
      const S_current = S.current;
      L(true);
      try {
        const te = await testCaptcha(R, d(true));
        if (!ne.current || S_current !== S.current) {
          return null;
        }
        B(R);
        V(te.enableTicket);
        H({
          text: "测试通过，可保存并启用人机验证",
          tone: "success",
        });
        g(false);
        q();
        return {
          token: R,
          enableTicket: te.enableTicket,
        };
      } catch (error) {
        if (!ne.current || S_current !== S.current) {
          return null;
        }
        const fe = d_1(error, "测试人机验证", {
          method: "POST",
        });
        I(fe.message || "测试失败，请重新完成验证");
        n_2(fe.message || "人机验证测试未通过", "error");
        return null;
      } finally {
        if (ne.current && S_current === S.current) {
          L(false);
        }
      }
    },
    [d, I, a, q],
  );
  const U = async () => {
    if (!a || w || i) {
      return;
    }
    if (!m) {
      g(true);
      W((Q) => Q + 1);
      n_2("请先完成测试区域中的人机验证", "info");
      return;
    }
    const R = O();
    if (!R) {
      return n_2("请先完成测试区域中的人机验证", "warning");
    }
    if (await _(R)) {
      n_2("人机验证测试通过，点击「保存配置」即可生效", "success");
    }
  };
  const Y = a?.envLocked;
  const oe = !!(Y?.enabled ?? a?.source === "env");
  const Ne = !!Y?.provider;
  const le = !!Y?.failurePolicy;
  const xe = !!Y?.siteKey;
  const be = !!Y?.secretKey;
  const ye = !!Y?.verifyTimeoutMs;
  const Ee = [
    oe && "启用开关",
    Ne && "验证服务",
    le && "兜底策略",
    xe && "Turnstile Site Key",
    be && "Turnstile Secret Key",
    ye && "验证超时",
  ].filter(Boolean);
  const Pe = a?.source === "env" && !Y;
  const C = !!(
    a &&
    o &&
    ((!Ne && a.provider !== o.provider) ||
      (a.provider === "turnstile" &&
        ((!xe && a.turnstileSiteKey.trim() !== (o.turnstileSiteKey || "").trim()) || (!be && c.trim()))))
  );
  const K = async (R = {}) => {
    if (!a || i || w) {
      return;
    }
    const S_current = S.current;
    const te = R.forceDisabled ? false : a.enabled;
    const fe = d(te);
    if (te) {
      let pe = z;
      let Me = M;
      if (!pe && !Me) {
        const He = O();
        if (He) {
          const E = await _(He);
          if (!ne.current || S_current !== S.current) {
            return;
          }
          if (E) {
            pe = E.token;
            Me = E.enableTicket;
          }
        }
      }
      if (!ne.current || S_current !== S.current) {
        return;
      }
      if (!pe && !Me) {
        if (!m) {
          g(true);
          W((He) => He + 1);
        }
        n_2("启用或修改开启状态的人机验证前，请先完成测试验证", "warning");
        return;
      }
      if (pe) {
        fe.captchaToken = pe;
      }
      if (Me) {
        fe.captchaEnableTicket = Me;
      }
    }
    T(true);
    try {
      const pe = await saveCaptchaSettings(fe);
      if (!ne.current) {
        return;
      }
      n_2(R.forceDisabled ? "配置已保存（暂未启用），现在可完成测试验证后开启" : pe, "success");
      await $();
      await onUpdated?.();
    } catch (error) {
      if (!ne.current) {
        return;
      }
      n_2(
        d_1(error, "保存人机验证配置", {
          method: "POST",
        }).message || "保存失败",
        "error",
      );
      if (fe.captchaToken || fe.captchaEnableTicket) {
        N("测试凭证已失效，请重新完成验证");
        g(true);
        W((Me) => Me + 1);
      }
    } finally {
      if (ne.current) {
        T(false);
      }
    }
  };
  const de = !!(z || M);
  const We = !!(
    a &&
    o &&
    !Pe &&
    (c.trim().length > 0 ||
      a.enabled !== o.enabled ||
      a.provider !== o.provider ||
      a.failurePolicy !== o.failurePolicy ||
      a.turnstileSiteKey !== o.turnstileSiteKey ||
      a.capChallengeCount !== o.capChallengeCount ||
      a.capChallengeSize !== o.capChallengeSize ||
      a.capChallengeDifficulty !== o.capChallengeDifficulty ||
      a.verifyTimeoutMs !== o.verifyTimeoutMs)
  );
  return (
    <Drawer
      open={open}
      title="人机验证"
      size="normal"
      busy={i || w}
      dirty={We}
      onClose={onClose}
      footer={({ requestClose }) => (
        <>
          <Button disabled={i || w} onClick={requestClose}>
            关闭
          </Button>
          {!Pe && !oe && a?.enabled && !o?.enabled && C ? (
            <Button
              disabled={i || w}
              onClick={() =>
                void K({
                  forceDisabled: true,
                })
              }
            >
              先保存参数（暂不启用）
            </Button>
          ) : null}
          <Button variant="primary" disabled={i || w || Pe || !a} onClick={() => void K()}>
            {i ? "保存中…" : "保存配置"}
          </Button>
        </>
      )}
    >
      {p ? (
        <CA_1 count={3} />
      ) : a ? (
        <div className="admin-form-stack">
          {Pe ? (
            <Banner tone="warning" icon="lock">
              当前配置由环境变量控制，修改需更新环境变量
            </Banner>
          ) : Ee.length > 0 ? (
            <div data-testid="captcha-env-lock-banner">
              <Banner tone="warning" icon="lock">
                {Ee.join("、")}
                由环境变量控制，修改需更新环境变量；测试与保存均以环境变量生效值为准。
              </Banner>
            </div>
          ) : null}
          <SettingRow
            icon="robot"
            title="启用登录人机验证"
            description={
              oe
                ? "由环境变量控制，修改需更新环境变量（AUTH_CAPTCHA_ENABLED）"
                : "开启或修改开启状态的配置，需先通过下方测试验证"
            }
            control={
              <Switch
                label="启用人机验证"
                checked={a.enabled}
                disabled={Pe || oe}
                onChange={(R) =>
                  Z(
                    {
                      enabled: R,
                    },
                    R
                      ? {
                          showTest: true,
                        }
                      : {
                          hideTest: true,
                        },
                  )
                }
              />
            }
          />
          <FormField
            label="验证服务"
            hint={
              Ne
                ? "由环境变量控制，修改需更新环境变量；Cap 为嵌入式无出站请求，Turnstile 为 Cloudflare 隐私验证"
                : "Cap（嵌入式）：无出站请求，自主可控；Turnstile：Cloudflare 隐私验证"
            }
          >
            <SegmentedControl
              ariaLabel="验证服务"
              value={a.provider === "turnstile" ? "turnstile" : "cap"}
              options={[
                {
                  value: "cap",
                  label: "Cap（嵌入式）",
                  disabled: Pe || Ne,
                },
                {
                  value: "turnstile",
                  label: "Turnstile",
                  disabled: Pe || Ne,
                },
              ]}
              onChange={(provider) => {
                if (
                  provider === "turnstile" &&
                  (!a.turnstileSiteKey.trim() || (!a.hasSecretKey && !c.trim()) || xe || be)
                ) {
                  k(true);
                }
                Z(
                  {
                    provider,
                  },
                  a.enabled
                    ? {
                        showTest: true,
                      }
                    : undefined,
                );
              }}
            />
          </FormField>
          <FormField
            label="验证服务不可用时"
            hint={
              le
                ? "由环境变量控制，修改需更新环境变量；拒绝登录会使所有登录失败，跳过验证则仅凭密码登录"
                : "验证服务未配置完整或不可用时：拒绝登录会导致所有登录失败；跳过验证则仅凭密码登录，人机验证不生效"
            }
          >
            <SegmentedControl
              ariaLabel="失败兜底策略"
              value={a.failurePolicy}
              options={[
                {
                  value: "fail-closed",
                  label: "拒绝登录",
                  disabled: Pe || le,
                },
                {
                  value: "fail-open",
                  label: "跳过验证",
                  disabled: Pe || le,
                },
              ]}
              onChange={(failurePolicy) =>
                Z({
                  failurePolicy,
                })
              }
            />
          </FormField>
          {Pe ? null : (
            <div className="sec-surface-box" data-testid="captcha-test-section">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="admin-setting-row-text">
                  <div className="admin-setting-row-title">
                    <span>验证接口测试</span>
                    <Badge tone={de ? "success" : J.tone === "danger" ? "danger" : "neutral"} dot>
                      {de ? "已通过" : J.tone === "danger" ? "未通过" : "待测试"}
                    </Badge>
                  </div>
                  <div
                    className="admin-setting-row-desc sec-captcha-test-status"
                    data-tone={J.tone}
                    role={J.tone === "danger" ? "alert" : "status"}
                  >
                    {J.text}
                  </div>
                </div>
                <div className="admin-inline-row">
                  {m ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="refresh"
                      disabled={w || i}
                      onClick={() => {
                        N();
                        W((R) => R + 1);
                      }}
                    >
                      刷新组件
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant={m ? "primary" : "default"}
                    icon="shield-check"
                    disabled={w || i}
                    onClick={() => void U()}
                  >
                    {w ? "校验中…" : m ? "测试验证" : "开始测试"}
                  </Button>
                </div>
              </div>
              {C && a.enabled ? (
                <Banner tone="warning" icon="info">
                  将按当前待保存的验证服务与参数直接测试，通过后即可保存生效。
                </Banner>
              ) : null}
              {m ? (
                <div className="sec-captcha-widget-box">
                  <div id="captcha-test-widget-host" ref={ref} className="flex items-center min-h-11" />
                </div>
              ) : null}
            </div>
          )}
          <Button variant="ghost" size="sm" icon="adjust" onClick={() => k((R) => !R)}>
            {b ? "收起高级参数" : "展开高级参数"}
          </Button>
          {b && a.provider === "cap" ? (
            <div className="admin-form-grid">
              {CAP_FIELDS.map((R) => {
                const Q = R.key === "verifyTimeoutMs" && ye;
                return (
                  <FormField
                    label={R.label}
                    htmlFor={R.id}
                    hint={Q ? "由环境变量控制，修改需更新环境变量（AUTH_CAPTCHA_VERIFY_TIMEOUT_MS）" : R.hint}
                    key={R.key}
                  >
                    <NumberInput
                      id={R.id}
                      min={R.min}
                      max={R.max}
                      step={R.step}
                      disabled={Pe || Q}
                      readOnly={Q}
                      value={a[R.key]}
                      onChange={(te) =>
                        Z({
                          [R.key]: Number(te.target.value),
                        })
                      }
                    />
                  </FormField>
                );
              })}
            </div>
          ) : null}
          {b && a.provider === "turnstile" ? (
            <div className="admin-form-stack">
              <FormField
                label="Turnstile Site Key"
                htmlFor="sec-ts-site"
                hint={
                  xe ? "由环境变量控制，修改需更新环境变量（AUTH_CAPTCHA_TURNSTILE_SITE_KEY）" : undefined
                }
              >
                <Input
                  id="sec-ts-site"
                  mono
                  disabled={Pe || xe}
                  readOnly={xe}
                  value={a.turnstileSiteKey}
                  onChange={(R) =>
                    Z({
                      turnstileSiteKey: R.target.value,
                    })
                  }
                />
              </FormField>
              <FormField
                label="Turnstile Secret Key"
                htmlFor="sec-ts-secret"
                hint={
                  be
                    ? "由环境变量控制，修改需更新环境变量（AUTH_CAPTCHA_TURNSTILE_SECRET_KEY）"
                    : a.hasSecretKey
                      ? "已设置，留空不修改"
                      : "未设置"
                }
              >
                <Input
                  id="sec-ts-secret"
                  type="password"
                  mono
                  placeholder={be ? "由环境变量提供（只读锁定）" : undefined}
                  disabled={Pe || be}
                  readOnly={be}
                  value={be ? "" : c}
                  onChange={(R) => {
                    if (!be) {
                      u(R.target.value);
                      N();
                    }
                  }}
                />
              </FormField>
            </div>
          ) : null}
        </div>
      ) : (
        <EmptyState
          kind="error"
          title="人机验证配置加载失败"
          reason={y || undefined}
          action={{
            label: "重试",
            onClick: () => void $(),
          }}
          size="compact"
        />
      )}
    </Drawer>
  );
}
const HTTP_HEADER_TOGGLES = [
  {
    key: "enableHelmet",
    title: "启用 Helmet 安全响应头",
    label: "启用 Helmet",
    envKey: "ENABLE_HELMET",
    dbKey: "security_enable_helmet",
    desc: "建议开启（生产环境）",
  },
  {
    key: "enableHSTS",
    title: "启用 HSTS（仅 HTTPS）",
    label: "启用 HSTS",
    envKey: "ENABLE_HSTS",
    dbKey: "security_enable_hsts",
    desc: "强制浏览器仅使用 HTTPS 访问，仅在反代与证书正确时谨慎开启",
  },
  {
    key: "forceHTTPS",
    title: "强制 HTTPS 重定向",
    label: "强制 HTTPS 重定向",
    envKey: "FORCE_HTTPS",
    dbKey: "security_force_https",
    desc: "仅在反向代理与证书配置正确时开启",
  },
  {
    key: "forceSecureCookies",
    title: "强制 Secure Cookie",
    label: "强制 Secure Cookie",
    envKey: "FORCE_SECURE_COOKIES",
    dbKey: "security_force_secure_cookies",
    desc: "仅 HTTPS 可用；首次安装或 HTTP 访问时保持关闭",
  },
];
function HttpSecurityDrawer({ open, onClose, onUpdated }) {
  const a = useRef(null);
  const { data, setData, loading, error, reload } = useDrawerData(
    open,
    async () => {
      const m = await fetchHttpSettings();
      a.current = m;
      return m;
    },
    "读取 HTTP 安全设置",
  );
  const { busy, run } = useAsyncAction();
  const [p, x] = useState(null);
  const y = typeof location !== "undefined" && location.protocol === "http:";
  const f = async () => {
    if (!data) {
      return;
    }
    if (
      (
        await run(
          () =>
            saveHttpSettings({
              enableHelmet: data.enableHelmet,
              enableHSTS: data.enableHSTS,
              forceHTTPS: data.forceHTTPS,
              ...(data.forceSecureCookiesSource !== "env"
                ? {
                    forceSecureCookies: data.forceSecureCookies,
                  }
                : {}),
            }),
          {
            action: "保存 HTTP 安全设置",
            successMessage: "HTTP 安全设置已保存",
          },
        )
      ).ok
    ) {
      a.current = {
        ...data,
      };
      await onUpdated?.();
    }
  };
  const i = !!(data && a.current && HTTP_HEADER_TOGGLES.some((m) => data[m.key] !== a.current[m.key]));
  const T = p?.key === "forceSecureCookies" && data?.forceSecureCookiesSource === "env";
  return (
    <>
      <Drawer
        open={open}
        title="HTTPS 与安全响应头"
        size="normal"
        busy={busy}
        dirty={i}
        onClose={onClose}
        footer={({ requestClose }) => (
          <>
            <Button disabled={busy} onClick={requestClose}>
              关闭
            </Button>
            <Button variant="primary" disabled={busy || !data} loading={busy} onClick={() => void f()}>
              保存
            </Button>
          </>
        )}
      >
        {loading ? (
          <CA_1 count={4} />
        ) : data ? (
          <div className="admin-form-stack">
            {y ? (
              <Banner tone="warning">当前为 HTTP 访问，开启强制 HTTPS 或 Secure Cookie 将导致无法登录</Banner>
            ) : null}
            <div className="flex flex-col min-w-0">
              {HTTP_HEADER_TOGGLES.map((m) => {
                const g = m.key === "forceSecureCookies" && data.forceSecureCookiesSource === "env";
                return (
                  <SettingRow
                    title={m.title}
                    description={g ? "由环境变量 FORCE_SECURE_COOKIES 控制" : m.desc}
                    control={
                      <div className="admin-inline-row">
                        <Button variant="ghost" size="sm" onClick={() => x(m)}>
                          查看键/ENV
                        </Button>
                        <Switch
                          label={m.label}
                          checked={data[m.key]}
                          disabled={g}
                          onChange={(w) =>
                            setData({
                              ...data,
                              [m.key]: w,
                            })
                          }
                        />
                      </div>
                    }
                    key={m.key}
                  />
                );
              })}
            </div>
          </div>
        ) : (
          <EmptyState
            kind="error"
            title="HTTP 安全设置加载失败"
            reason={error || undefined}
            action={{
              label: "重试",
              onClick: () => void reload(),
            }}
            size="compact"
          />
        )}
      </Drawer>
      {p ? (
        <D_2
          title="配置项说明"
          description={p.title}
          onClose={() => x(null)}
          footer={<Button onClick={() => x(null)}>关闭</Button>}
        >
          <div className="admin-form-stack">
            <div className="admin-inline-row">
              <span className="admin-setting-row-desc">当前来源</span>
              <Badge tone={T ? "warning" : "neutral"}>{T ? "环境变量" : "数据库"}</Badge>
            </div>
            <FormField label="环境变量（ENV）" htmlFor="sec-http-help-env">
              <div className="flex items-center gap-2 min-w-0">
                <Input id="sec-http-help-env" mono readOnly value={p.envKey} />
                <CopyButton text={p.envKey} successMessage="环境变量名已复制" />
              </div>
            </FormField>
            <FormField label="数据库键名（DB）" htmlFor="sec-http-help-db">
              <div className="flex items-center gap-2 min-w-0">
                <Input id="sec-http-help-db" mono readOnly value={p.dbKey} />
                <CopyButton text={p.dbKey} successMessage="数据库键名已复制" />
              </div>
            </FormField>
            <Banner tone={T ? "warning" : "info"}>
              {T
                ? "当前由环境变量控制，页面不可修改，变更需更新环境变量并重启服务。"
                : "当前由数据库保存，也可通过对应环境变量覆盖。"}
            </Banner>
          </div>
        </D_2>
      ) : null}
    </>
  );
}
const DOMAIN_SPLIT_ACTIONS = [
  {
    action: "save",
    label: "保存草稿",
    primary: true,
  },
  {
    action: "precheck",
    label: "预检",
  },
  {
    action: "enable",
    label: "预检并启用",
  },
  {
    action: "disable",
    label: "关闭分离",
  },
  {
    action: "snippets",
    label: "生成反代片段",
  },
];
function CodeBlock({ title, code }) {
  return (
    <div className="sec-surface-box">
      <div className="flex items-center justify-between gap-2">
        <span className="admin-setting-row-title">{title}</span>
        <CopyButton text={code} successMessage="片段已复制" />
      </div>
      <pre className="sec-code-block">{code || "—"}</pre>
    </div>
  );
}
function DomainSplitDrawer({ open, onClose }) {
  const s = useRef(null);
  const { data, setData, loading, error, reload } = useDrawerData(
    open,
    async () => {
      const g = await fetchDomainSplit();
      s.current = g;
      return g;
    },
    "读取域名分离配置",
  );
  const { busy, run } = useAsyncAction();
  const [k, p] = useState([]);
  const [x, y] = useState(null);
  const [f, i] = useState("panel");
  const T = async (action) => {
    if (!data) {
      return;
    }
    const w = (B) =>
      B.trim()
        .replace(/^https?:\/\//i, "")
        .replace(/\/$/, "");
    const L =
      action === "disable"
        ? {}
        : {
            frontendDomain: w(data.frontendDomain),
            backendDomain: w(data.backendDomain),
            sourceOrigin: data.sourceOrigin.trim() || "127.0.0.1:5555",
          };
    const z = await run(() => domainSplitAction(action, L), {
      action: "执行域名分离操作",
    });
    if (z.ok) {
      if (z.value.config) {
        s.current = z.value.config;
        setData(z.value.config);
      }
      if (z.value.checks?.length) {
        p(z.value.checks);
      }
      if (z.value.snippets) {
        y(z.value.snippets);
      }
      n_2(z.value.message, z.value.ok ? "success" : "warning");
    }
  };
  const m = !!(
    data &&
    s.current &&
    (data.frontendDomain !== s.current.frontendDomain ||
      data.backendDomain !== s.current.backendDomain ||
      data.sourceOrigin !== s.current.sourceOrigin)
  );
  return (
    <Drawer open={open} title="前后台域名分离" size="wide" busy={busy} dirty={m} onClose={onClose}>
      {loading ? (
        <CA_1 count={4} />
      ) : data ? (
        <div className="admin-form-stack">
          <div className="admin-inline-row">
            <Badge tone={data.enabled ? "success" : "neutral"}>{data.statusText}</Badge>
            <Badge tone="neutral">{data.mode}</Badge>
          </div>
          <div className="sec-grid-3">
            {[
              ["frontendDomain", "sec-ds-front", "前台域名", "status.example.com"],
              ["backendDomain", "sec-ds-back", "后台域名", "admin.example.com"],
              ["sourceOrigin", "sec-ds-origin", "源站地址:端口", "127.0.0.1:5555"],
            ].map(([g, w, label, placeholder]) => (
              <FormField label={label} htmlFor={w} key={g}>
                <Input
                  id={w}
                  mono
                  placeholder={placeholder}
                  value={data[g]}
                  onChange={(B) =>
                    setData({
                      ...data,
                      [g]: B.target.value,
                    })
                  }
                />
              </FormField>
            ))}
          </div>
          <div className="admin-inline-row">
            {DOMAIN_SPLIT_ACTIONS.map((g) => (
              <Button
                variant={g.primary ? "primary" : "default"}
                disabled={busy || (g.action === "disable" && !data.enabled)}
                onClick={() => void T(g.action)}
                key={g.action}
              >
                {g.label}
              </Button>
            ))}
          </div>
          {k.length > 0 ? (
            <div className="flex flex-col gap-1 min-w-0">
              <div className="admin-setting-row-title">预检结果</div>
              {k.map((g, w) => (
                <SettingRow
                  title={g.name}
                  description={g.message || undefined}
                  control={<Badge tone={g.passed ? "success" : "danger"}>{g.passed ? "通过" : "失败"}</Badge>}
                  key={`${g.name}-${w}`}
                />
              ))}
            </div>
          ) : null}
          {x ? (
            <div className="flex flex-col gap-2 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="admin-setting-row-title">反代配置片段</span>
                <SegmentedControl
                  size="sm"
                  ariaLabel="反代环境"
                  value={f}
                  options={[
                    {
                      value: "panel",
                      label: "宝塔 / 1Panel",
                    },
                    {
                      value: "nginx",
                      label: "原生 Nginx",
                    },
                    {
                      value: "caddy",
                      label: "Caddy",
                    },
                  ]}
                  onChange={i}
                />
              </div>
              {f === "caddy" ? (
                <CodeBlock title="Caddyfile" code={x.caddy} />
              ) : (
                <div className="admin-form-grid">
                  <CodeBlock title="前台片段" code={f === "panel" ? x.panelFrontend : x.nativeFrontend} />
                  <CodeBlock title="后台片段" code={f === "panel" ? x.panelBackend : x.nativeBackend} />
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : (
        <EmptyState
          kind="error"
          title="域名分离配置加载失败"
          reason={error || undefined}
          action={{
            label: "重试",
            onClick: () => void reload(),
          }}
          size="compact"
        />
      )}
    </Drawer>
  );
}
const PROXY_ENVS = [
  {
    key: "cloudflare",
    label: "Cloudflare",
    domains: ["https://static.cloudflareinsights.com"],
  },
  {
    key: "google",
    label: "Google Analytics",
    domains: ["https://www.googletagmanager.com", "https://www.google-analytics.com"],
  },
  {
    key: "sentry",
    label: "Sentry",
    domains: ["https://browser.sentry-cdn.com"],
  },
];
function CspDrawer({ open, onClose }) {
  const { data, setData, loading, error, reload } = useDrawerData(open, fetchCspDomains, "读取 CSP 白名单");
  const { busy, run } = useAsyncAction();
  const [b, k] = useState("");
  const p = async (f, domains, successMessage) => {
    if (
      (
        await run(() => saveCspDomains(f, domains), {
          action: "保存 CSP 白名单",
          successMessage,
        })
      ).ok
    ) {
      setData(
        (g) =>
          g && {
            ...g,
            enabled: f,
            domains,
          },
      );
    }
  };
  const x = async () => {
    if (!data) {
      return;
    }
    const f = normalizeHttpsOrigin(b);
    if (!f) {
      return n_2("仅支持 https://域名 格式（不含路径和参数）", "error");
    }
    if (data.domains.includes(f)) {
      return n_2("该域名已存在", "warning");
    }
    if (data.domains.length >= 20) {
      return n_2("最多支持 20 个域名", "error");
    }
    await p(data.enabled, [...data.domains, f], "已添加并保存");
    k("");
  };
  const y = data?.source === "env";
  useEffect(() => {
    if (!open) {
      k("");
    }
  }, [open]);
  return (
    <Drawer
      open={open}
      title="外部脚本白名单（CSP）"
      size="normal"
      busy={busy}
      dirty={!y && b.trim().length > 0}
      onClose={onClose}
    >
      {loading ? (
        <CA_1 count={3} />
      ) : data ? (
        <div className="admin-form-stack">
          {y ? (
            <Banner tone="warning" icon="lock">
              由环境变量控制，页面不可修改
            </Banner>
          ) : null}
          <SettingRow
            title="启用白名单"
            control={
              <Switch
                label="启用外部脚本白名单"
                checked={data.enabled}
                disabled={y}
                busy={busy}
                onChange={(f) => void p(f, data.domains, f ? "已启用白名单" : "已关闭白名单")}
              />
            }
          />
          <FormField
            label="添加域名"
            htmlFor="sec-csp-input"
            hint="仅支持 HTTPS 域名，最多 20 个，变更立即生效"
          >
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 min-w-0">
              <Input
                id="sec-csp-input"
                mono
                placeholder="https://static.cloudflareinsights.com"
                disabled={y || busy}
                value={b}
                onChange={(f) => k(f.target.value)}
                onKeyDown={(f) => {
                  if (f.key === "Enter") {
                    f.preventDefault();
                    x();
                  }
                }}
              />
              <Button variant="primary" disabled={y || busy} onClick={() => void x()}>
                添加
              </Button>
            </div>
          </FormField>
          <div className="admin-inline-row">
            {PROXY_ENVS.map((f) => (
              <Button
                size="sm"
                disabled={y || busy}
                onClick={() => {
                  const i = Array.from(new Set([...data.domains, ...f.domains]));
                  if (i.length === data.domains.length) {
                    return n_2("对应域名已全部存在", "info");
                  }
                  if (i.length > 20) {
                    return n_2("超出 20 个域名上限", "error");
                  }
                  p(data.enabled, i, "已添加预置域名");
                }}
                key={f.key}
              >
                {f.label}
              </Button>
            ))}
          </div>
          {data.domains.length === 0 ? (
            <EmptyState kind="empty" title="未添加白名单域名" size="compact" />
          ) : (
            <div className="flex flex-col min-w-0">
              {data.domains.map((f) => (
                <SettingRow
                  title={<span className="admin-mono">{f}</span>}
                  control={
                    <Button
                      variant="ghost"
                      size="sm"
                      tone="danger"
                      disabled={y || busy}
                      onClick={() =>
                        void p(
                          data.enabled,
                          data.domains.filter((i) => i !== f),
                          "已移除并保存",
                        )
                      }
                    >
                      移除
                    </Button>
                  }
                  key={f}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <EmptyState
          kind="error"
          title="CSP 白名单加载失败"
          reason={error || "未能读取白名单配置，请重试"}
          action={{
            label: "重试",
            onClick: () => void reload(),
          }}
          size="compact"
        />
      )}
    </Drawer>
  );
}
function SshEncryptionDrawer({ open, onClose }) {
  const { confirm, dialog } = useConfirm();
  const { busy, run } = useAsyncAction();
  const [r, c] = useState(null);
  const [u, b] = useState(null);
  const [k, p] = useState("");
  const [x, y] = useState("");
  const [f, i] = useState(null);
  const [T, m] = useState(false);
  const g = () =>
    Array.from(
      new Set(
        k
          .split(",")
          .map((S) => S.trim())
          .filter(Boolean),
      ),
    );
  const w = useCallback(async (S = []) => {
    m(true);
    try {
      const I = await fetchSshEncryptionStatus(S);
      c(I);
      if (!I.oldHostnamesApplied?.length) {
        const N = I.stats?.withoutUndecryptablePrivateKey || I.stats || {};
        b((N.broken || 0) + (I.stats?.dataParseError || 0));
      }
    } catch (error) {
      n_2(
        d_1(error, "读取 SSH 加密状态", {
          read: true,
          method: "GET",
        }).message || "读取失败",
        "error",
      );
    } finally {
      m(false);
    }
  }, []);
  useEffect(() => {
    if (open) {
      w();
    }
  }, [open, w]);
  const L = r?.stats?.withoutUndecryptablePrivateKey || r?.stats || {};
  const z = (L.legacy || 0) + (L.plain || 0);
  const B = (L.broken || 0) + (r?.stats?.dataParseError || 0);
  const M = r?.stats?.privateKey?.broken || 0;
  const V = r?.stats?.withSsh ?? (L.stable || 0) + z + B + M;
  const J = r?.oldHostnamesApplied || [];
  const H = J.length > 0 && u !== null ? Math.max(0, u - B) : 0;
  const ee =
    V === 0
      ? "无需管理的 SSH 密文"
      : `已稳定 ${L.stable || 0} / 待轮转 ${z} / 异常 ${B}${M > 0 ? ` / 私钥无法解密 ${M}` : ""}`;
  const W = async () => {
    const S = g();
    const I = await run(() => previewSshRotation(S), {
      action: "预览轮转影响",
    });
    if (I.ok) {
      i({
        title: "预览",
        data: I.value,
      });
      const N = Number(I.value.stats?.errors) || 0;
      n_2(N > 0 ? `预览完成，发现 ${N} 个失败项` : "预览完成", N > 0 ? "warning" : "success");
      await w(S);
    }
  };
  const X = async () => {
    if (!x.trim()) {
      return n_2("填写已存在的数据库备份文件路径后再执行轮转", "warning");
    }
    if (
      !(await confirm({
        title: "轮转 SSH 加密密钥？",
        message:
          "将把较旧加密或未加密的 SSH 密码、口令和私钥重新加密为稳定密钥。有失败项时不写入任何记录，写入失败会自动回滚。填写的备份文件仅用于确认已备份，不会被自动用于恢复，请确认备份可用。",
        confirmLabel: "轮转",
        tone: "danger",
      }))
    ) {
      return;
    }
    const I = await run(() => rotateSshKey(g(), x.trim()), {
      action: "轮转 SSH 加密密钥",
    });
    if (I.ok) {
      i({
        title: "轮转",
        data: I.value,
      });
      const N = Number(I.value.stats?.errors) || 0;
      const q = Number(I.value.stats?.changed) || 0;
      if (N > 0) {
        n_2(
          q === 0 ? `轮转未写入（含 ${N} 个失败项，请查看明细）` : `轮转完成（含 ${N} 个失败项，请查看明细）`,
          "warning",
        );
      } else {
        n_2("SSH 凭据密钥轮转完成", "success");
      }
      await w();
    }
  };
  const F = (f?.data.details || []).filter(
    (S) => S.status === "error" || S.status === "not-written" || !!S.warning,
  );
  const G = f?.data.stats?.privateKeyUndecryptable || 0;
  const ne = f?.data.stats?.notWritten || 0;
  return (
    <>
      <Drawer open={open} title="SSH 凭据加密" size="normal" busy={busy} onClose={onClose}>
        {T && !r ? (
          <CA_1 count={3} />
        ) : r ? (
          <div className="admin-form-stack">
            <div className="sec-surface-box">
              <KeyValueGrid
                items={[
                  {
                    key: "host",
                    label: "当前主机名",
                    value: r.hostname || "—",
                    mono: true,
                  },
                  {
                    key: "src",
                    label: "密钥来源",
                    value: (
                      <Badge
                        tone={
                          r.keySource === "env" || r.keySource === "db" || r.keySource === "file"
                            ? "success"
                            : "warning"
                        }
                      >
                        {r.keySource === "env"
                          ? "环境变量"
                          : r.keySource === "db"
                            ? "数据库"
                            : r.keySource === "file"
                              ? "密钥文件"
                              : "未生成"}
                      </Badge>
                    ),
                  },
                  {
                    key: "fp",
                    label: "密钥指纹",
                    value: r.keyFingerprint || "—",
                    mono: true,
                  },
                  {
                    key: "dist",
                    label: "密文分布",
                    value: ee,
                  },
                ]}
              />
            </div>
            {M > 0 ? (
              <Banner tone="warning">
                {"另有 "}
                {M}
                {" 台服务器保存的 SSH 私钥无法解密，轮转也无法恢复，需到对应服务器的编辑页重新填写私钥。"}
              </Banner>
            ) : null}
            {J.length > 0 && u !== null ? (
              <Banner tone={H > 0 ? "success" : "warning"}>
                {H > 0
                  ? `填入的主机名已恢复 ${H} 条凭据，可在备份后执行轮转。`
                  : "填入的主机名未能恢复更多凭据，检查主机名是否准确。"}
              </Banner>
            ) : null}
            {z > 0 || B > 0 ? (
              <>
                {B > 0 || J.length > 0 ? (
                  <FormField
                    label="迁移前主机名（英文逗号分隔）"
                    htmlFor="sec-ssh-old-hosts"
                    hint="填入后预览可恢复旧主机名加密的密文"
                  >
                    <Input id="sec-ssh-old-hosts" mono value={k} onChange={(S) => p(S.target.value)} />
                  </FormField>
                ) : null}
                <FormField
                  label="数据库备份文件路径"
                  htmlFor="sec-ssh-backup"
                  required
                  hint="轮转前须先手动备份数据库并填写绝对路径"
                >
                  <Input
                    id="sec-ssh-backup"
                    mono
                    placeholder="/absolute/path/to/backup.db"
                    value={x}
                    onChange={(S) => y(S.target.value)}
                  />
                </FormField>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button disabled={busy} onClick={() => void W()}>
                    预览影响
                  </Button>
                  <Button variant="primary" loading={busy} onClick={() => void X()}>
                    轮转到稳定密钥
                  </Button>
                </div>
              </>
            ) : V === 0 ? (
              <Banner tone="info">当前没有需要管理的 SSH 密文</Banner>
            ) : (
              <Banner tone="success">
                {M > 0
                  ? "其余可解密 SSH 凭据均已使用稳定密钥，无需轮转"
                  : "当前全部 SSH 凭据均已使用稳定密钥，无需轮转"}
              </Banner>
            )}
            {f ? (
              <div className="sec-surface-box">
                <div className="admin-setting-row-title">
                  {f.title}
                  {"结果：变更 "}
                  {f.data.stats?.changed || 0}
                  {" 条，无需变更"} {f.data.stats?.unchanged || 0}
                  {" 条，失败 "}
                  {f.data.stats?.errors || 0}
                  {" 条"}
                  {ne > 0 ? `，未写入 ${ne} 条` : ""}
                </div>
                {G > 0 ? (
                  <div className="admin-setting-row-desc text-theme-warning">
                    {G}
                    {" 台私钥无法解密，需到服务器编辑页重新填写"}
                  </div>
                ) : null}
                {F.length > 0 ? (
                  <div className="flex flex-col gap-1 min-w-0">
                    {F.map((S, I) => (
                      <div className="admin-setting-row-desc" key={`${S.sid || S.name || I}`}>
                        {S.name || S.sid || `#${I + 1}`}：{S.message || S.warning || S.status}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>
      {dialog}
    </>
  );
}
function RevokeAllDrawer({ open, onClose, onDone }) {
  const { busy, run } = useAsyncAction();
  const [o, r] = useState(new Set());
  const [c, u] = useState(false);
  const { data, loading } = useDrawerData(
    open,
    async () => {
      u(false);
      const i = await fetchRevokeChoices();
      r(new Set(i.filter((T) => T.checked).map((T) => T.key)));
      return i;
    },
    "读取收回清单",
    onClose,
  );
  if (!open) {
    return null;
  }
  const p = data ?? [];
  const x = o.has("sessions");
  const y = (key) => {
    r((T) => {
      const m = new Set(T);
      if (m.has(key)) {
        m.delete(key);
      } else {
        m.add(key);
      }
      if (!m.has("sessions")) {
        u(false);
      }
      return m;
    });
  };
  const f = async () => {
    if (o.size === 0) {
      return;
    }
    const i = await run(
      () =>
        revokeAll({
          items: Array.from(o),
          keepCurrent: !c,
        }),
      {
        action: "收回权限",
      },
    );
    if (!i.ok) {
      return;
    }
    const T = i.value.items.filter((m) => !m.ok).map((m) => m.label);
    if (T.length) {
      n_2(`部分未收回：${T.join("、")}，其余已失效`, "warning");
    } else {
      n_2("已收回所选权限", "success");
    }
    onClose();
    if (!i.value.kept) {
      logout("revoke-all");
      window.location.replace("/login");
      return;
    }
    await onDone();
  };
  return (
    <D_2
      title="一键收回全部权限"
      description="勾选要收回的项，确认后立即失效"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            tone="danger"
            disabled={busy || loading || o.size === 0}
            loading={busy}
            onClick={() => void f()}
          >
            收回所选
          </Button>
        </>
      }
    >
      {loading ? (
        <CA_1 count={4} />
      ) : (
        <div className="admin-form-stack">
          <div className="flex flex-col gap-2.5">
            {p.map((i) => (
              <div className="flex flex-col gap-2" key={i.key}>
                <Checkbox
                  checked={o.has(i.key)}
                  label={i.label}
                  description={i.note || undefined}
                  onChange={() => y(i.key)}
                />
                {i.key === "sessions" ? (
                  <div className="pl-5">
                    <Checkbox checked={c} disabled={!x} label="本浏览器也退出登录" onChange={u} />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          <p className="admin-setting-row-desc m-0">
            探针上报、定时任务、SSH 配置、密码、2FA 设置不变；历史操作可在{" "}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onClose();
                navigate("/admin/audit");
              }}
            >
              审计日志
            </Button>{" "}
            查看
          </p>
        </div>
      )}
    </D_2>
  );
}
const SESSION_PREVIEW_COUNT = 5;
function SessionsList({ sessions, loading, error, onRefresh }) {
  const { confirm, dialog } = useConfirm();
  const { busy, run } = useAsyncAction();
  const [u, b] = useState(false);
  const k = loading && sessions.length === 0;
  const p = useEmerge(k);
  const x = useMemo(() => {
    const w = [];
    const L = [];
    for (const z of sessions) {
      (z.current ? w : L).push(z);
    }
    return [...w, ...L];
  }, [sessions]);
  const y = x.length > SESSION_PREVIEW_COUNT;
  const f = u || !y ? x : x.slice(0, SESSION_PREVIEW_COUNT);
  const i = Math.max(0, x.length - f.length);
  const length = sessions.filter((w) => !w.current).length;
  const m = (w, L) => {
    if (L) {
      n_2(L, "success");
    }
    logout(w);
    window.location.replace("/login");
  };
  const g = async (w) => {
    const L = typeof w !== "string";
    if (
      await confirm({
        title: L
          ? w.current
            ? "退出当前会话"
            : "踢出该会话"
          : w === "others"
            ? "踢出全部其他会话"
            : "下线全部会话",
        message: L
          ? w.current
            ? "退出后当前浏览器及已打开的后台标签页均会立即返回登录页，已连接的网页终端会断开。"
            : "踢出后该设备上的登录立即失效，已连接的网页终端会断开。"
          : w === "others"
            ? "其他浏览器和设备上的登录立即失效，网页终端会断开；当前会话保持在线。"
            : "包含当前浏览器在内的所有会话均立即失效，所有标签页将跳转登录页。",
        confirmLabel: "确认",
        tone: "danger",
      })
    ) {
      await run(
        async () => {
          if (L) {
            if ((await revokeSession(w.sessionId)).currentRevoked) {
              m("session-revoked-self", "当前会话已下线");
              return;
            }
            n_2("已踢出该会话", "success");
            await onRefresh();
          } else if (w === "others") {
            if (
              !(
                await revokeAll({
                  items: ["sessions"],
                  keepCurrent: true,
                })
              ).kept
            ) {
              m("sessions-revoked");
              return;
            }
            n_2("已踢出其他全部会话", "success");
            await onRefresh();
          } else {
            await revokeAll({
              items: ["sessions"],
              keepCurrent: false,
            });
            m("sessions-revoked-all", "全部会话已下线");
          }
        },
        {
          action: "撤销会话",
        },
      );
    }
  };
  return (
    <SettingsSection
      id="security-section-sessions"
      title="活跃会话"
      action={
        <div className="admin-inline-row">
          {sessions.length > 0 ? <Badge tone="neutral">{`共 ${sessions.length} 条`}</Badge> : null}
          <Button size="sm" disabled={length === 0 || busy} onClick={() => void g("others")}>
            踢出其他会话
          </Button>
          <Button
            size="sm"
            tone="danger"
            disabled={sessions.length === 0 || busy}
            onClick={() => void g("all")}
          >
            全部下线
          </Button>
        </div>
      }
    >
      <SettingsGrid columns={1}>
        {k ? (
          [0, 1].map((w) => (
            <div className="admin-sg-cell sec-row" aria-busy="true" key={w}>
              <div className="admin-sg-cell-row">
                <div className="admin-sg-cell-main">
                  <I_2 name="device-laptop" size="base" tone="muted" />
                  <div className="admin-sg-cell-text">
                    <div className="admin-sg-cell-title">
                      <span className="ds-skel-inline w-40 h-4" aria-hidden="true" />
                    </div>
                    <div className="admin-sg-cell-desc">
                      <span className="ds-skel-inline admin-sg-skel-desc" aria-hidden="true" />
                    </div>
                  </div>
                </div>
                <div className="admin-sg-cell-right">
                  <span
                    className="ds-skel-inline admin-sg-skel-slot admin-sg-skel-slot--action"
                    data-shape="control"
                    aria-hidden="true"
                  />
                </div>
              </div>
            </div>
          ))
        ) : error && sessions.length === 0 ? (
          <div className="admin-sg-cell">
            <EmptyState kind="error" title={error} size="compact" onRetry={() => void onRefresh()} />
          </div>
        ) : sessions.length === 0 ? (
          <div className="admin-sg-cell">
            <EmptyState kind="empty" title="没有活跃会话记录" size="compact" />
          </div>
        ) : (
          <>
            {f.map((w) => (
              <div
                className="admin-sg-cell sec-row"
                data-current-session={w.current ? "true" : undefined}
                key={w.sessionId}
              >
                <div className={`admin-sg-cell-row${p ? " ds-value-emerge" : ""}`}>
                  <div className="admin-sg-cell-main">
                    <I_2
                      name={/iPhone|iPad|Android/i.test(w.userAgent) ? "device-mobile" : "device-laptop"}
                      size="base"
                      tone={w.current ? "accent" : "muted"}
                    />
                    <div className="admin-sg-cell-text">
                      <div className="admin-sg-cell-title">
                        <span>{describeUserAgent(w.userAgent)}</span>
                        {w.current ? <Badge tone="accent">当前会话</Badge> : null}
                        {w.remembered ? <Badge tone="neutral">记住登录</Badge> : null}
                      </div>
                      <div className="admin-sg-cell-desc">
                        {w.ip ? `IP ${w.ip} · ` : ""}
                        {"登录 "}
                        {formatDateTime(w.createdAt)}
                        {" · 到期"} {formatDateTime(w.expiresAt)}
                      </div>
                    </div>
                  </div>
                  <div className="admin-sg-cell-right">
                    <Button size="sm" tone="danger" disabled={busy} onClick={() => void g(w)}>
                      {w.current ? "退出当前" : "踢出"}
                    </Button>
                  </div>
                </div>
              </div>
            ))}
            {y ? (
              <div className="admin-sg-cell flex justify-center py-2.5">
                <Button
                  variant="ghost"
                  size="sm"
                  icon={u ? "collapse" : "expand"}
                  aria-expanded={u}
                  onClick={() => b((w) => !w)}
                >
                  {u
                    ? `收起会话列表（保留前 ${SESSION_PREVIEW_COUNT} 条）`
                    : `展开全部 ${x.length} 条会话（另有 ${i} 条）`}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </SettingsGrid>
      {dialog}
    </SettingsSection>
  );
}
const METHOD_LABELS = {
  "": "默认顺序",
  passkey: "通行密钥",
  telegram: "Telegram 确认",
  totp: "动态码 App",
  email: "邮件验证码",
};
const CHANNELS = [
  {
    key: "telegram",
    name: "Telegram 私聊确认",
    icon: "brand-telegram",
    switchId: "sec-sf-telegram-switch",
    switchLabel: "Telegram 私聊确认开关",
    unavailableFallback: "通知渠道未就绪",
    pausedFallback: "确认消息已暂停",
    readyDesc: "在已绑定 Telegram 私聊中点击确认或输入验证码",
  },
  {
    key: "email",
    name: "邮件验证码",
    icon: "mail",
    switchId: "sec-sf-email-switch",
    switchLabel: "邮件验证码开关",
    unavailableFallback: "通知邮箱未就绪",
    pausedFallback: "邮件验证码已暂停",
    readyDesc: "向通知邮箱发送 6 位验证码，5 分钟有效",
  },
];
function downloadBackupCodes(codes) {
  if (!codes.length) {
    return;
  }
  const n = new Blob(
    [
      codes.join(`
`),
    ],
    {
      type: "text/plain",
    },
  );
  const s = URL.createObjectURL(n);
  const aElement = document.createElement("a");
  aElement.href = s;
  aElement.download = `nodelux-backup-codes-${new Date().toISOString().split("T")[0]}.txt`;
  aElement.click();
  URL.revokeObjectURL(s);
  n_2("备用码已下载", "success");
}
function BackupCodesBox({ codes, title, subtitle, onHide, testId }) {
  return (
    <div className="sec-surface-box" data-testid={testId}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="admin-setting-row-title">{title}</div>
          {subtitle ? <div className="admin-setting-row-desc">{subtitle}</div> : null}
        </div>
        <div className="admin-inline-row">
          <Button
            size="sm"
            variant={onHide ? "default" : "ghost"}
            icon="download"
            onClick={() => downloadBackupCodes(codes)}
          >
            下载
          </Button>
          {onHide ? (
            <Button size="sm" variant="ghost" onClick={onHide}>
              隐藏
            </Button>
          ) : null}
        </div>
      </div>
      <div className="sec-backup-grid">
        {codes.map((o) => (
          <code className="sec-backup-item" key={o}>
            {o}
          </code>
        ))}
      </div>
    </div>
  );
}
function CodeInput({ id, label, value, error, numeric, onChange, onSubmit }) {
  return (
    <FormField label={label} htmlFor={id} error={error || undefined}>
      <Input
        id={id}
        inputMode={numeric ? "numeric" : undefined}
        maxLength={numeric ? 6 : undefined}
        autoComplete="one-time-code"
        placeholder="000000"
        mono
        value={value}
        data-dialog-autofocus
        onChange={(c) => onChange(c.target.value)}
        onKeyDown={(c) => {
          if (c.key === "Enter") {
            c.preventDefault();
            onSubmit();
          }
        }}
      />
    </FormField>
  );
}
function SecondFactorSection({
  state,
  loading,
  onRefresh,
  requestReauth,
  autoEnableTarget,
  onAutoEnableHandled,
}) {
  const { confirm, dialog } = useConfirm();
  const [u, b] = useState("");
  const [k, p] = useState([]);
  const [x, y] = useState(false);
  const [f, i] = useState(null);
  const [T, m] = useState("");
  const [g, w] = useState("");
  const [L, z] = useState(false);
  const [B, M] = useState(false);
  const [V, J] = useState("");
  const [H, ee] = useState("");
  const [W, X] = useState(null);
  const [F, G] = useState("");
  const [ne, S] = useState("");
  const [I, N] = useState(0);
  const q = (channel) => {
    if (channel === "telegram") {
      return "Telegram 私聊确认";
    }
    return "邮件验证码";
  };
  const $ = useCallback(async () => {
    w("");
    m("");
    i(null);
    if (await requestReauth("绑定动态码 App")) {
      y(true);
      z(true);
      try {
        i(await generateTotp());
      } catch (error) {
        const K = d_1(error, "生成动态码密钥", {
          method: "POST",
        });
        n_2(K.message || "生成动态码密钥失败", "error");
        y(false);
      } finally {
        z(false);
      }
    }
  }, [requestReauth]);
  const Z = useCallback(
    async (channel) => {
      b(channel);
      try {
        const K = await runWithReauthCancel(requestReauth, `开启${q(channel)}`, () =>
          startChannelEnable(channel),
        );
        if (K.cancelled || !K.value) {
          return;
        }
        G("");
        S("");
        X({
          channel,
          expiresAt: Date.parse(K.value.expiresAt) || Date.now() + 300 * 1000,
        });
      } catch (error) {
        const de = d_1(error, `开启${q(channel)}`, {
          method: "POST",
        });
        n_2(de.message || "发送确认失败", de.kind === "unknown" ? "warning" : "error");
      } finally {
        b("");
      }
    },
    [requestReauth],
  );
  const O = useRef(false);
  useEffect(() => {
    if (!(!autoEnableTarget || !state || O.current)) {
      O.current = true;
      onAutoEnableHandled?.();
      if (autoEnableTarget === "totp" && !state.methods.totp.enabled) {
        $();
      } else if (
        autoEnableTarget === "telegram" &&
        state.methods.telegram.available &&
        !state.methods.telegram.enabled
      ) {
        Z("telegram");
      }
    }
  }, [autoEnableTarget, state, onAutoEnableHandled, $, Z]);
  useEffect(() => {
    if (!W || W.channel !== "telegram") {
      return;
    }
    let C = true;
    const K = async () => {
      if (!(!C || document.hidden)) {
        try {
          const R = await confirmChannelEnable("telegram");
          if (!C || R.state !== "enabled") {
            return;
          }
          X(null);
          n_2("已开启 Telegram 私聊确认", "success");
          if (R.backupCodes?.length) {
            p(R.backupCodes);
          }
          await onRefresh();
        } catch (error) {
          if (!C) {
            return;
          }
          S(
            d_1(error, "确认开启", {
              method: "POST",
            }).message || "确认失败",
          );
        }
      }
    };
    const de = window.setInterval(() => void K(), 2000);
    const We = () => {
      if (!document.hidden) {
        K();
      }
    };
    document.addEventListener("visibilitychange", We);
    return () => {
      C = false;
      window.clearInterval(de);
      document.removeEventListener("visibilitychange", We);
    };
  }, [W, onRefresh]);
  useEffect(() => {
    if (!W) {
      return N(0);
    }
    const C = () => N(Math.max(0, Math.round((W.expiresAt - Date.now()) / 1000)));
    C();
    const K = window.setInterval(C, 1000);
    return () => window.clearInterval(K);
  }, [W]);
  const d = useMemo(() => {
    if (!f?.qrCodeUrl) {
      return null;
    }
    const C = tryEncodeQr(f.qrCodeUrl);
    if (C) {
      return qrSvgPath(C, 6, 4);
    }
    return null;
  }, [f?.qrCodeUrl]);
  const _ = async () => {
    if (!f || L) {
      return;
    }
    const C = T.trim();
    if (!C) {
      return w("输入 6 位动态码");
    }
    z(true);
    w("");
    try {
      await enableTotp({
        secret: f.secret,
        token: C,
        backupCodes: f.backupCodes,
      });
      y(false);
      if (f.backupCodes.length) {
        p(f.backupCodes);
      }
      n_2("动态码 App 已开启", "success");
      await onRefresh();
    } catch (error) {
      const de = await c_1(error, "开启动态码 App", {
        method: "POST",
        readBack: async () => (await fetchTotpStatus()).enabled,
      });
      if (de.kind === "done") {
        y(false);
        n_2("动态码 App 已开启", "success");
        await onRefresh();
      } else {
        w(de.message || "验证失败，检查动态码是否正确");
      }
    } finally {
      z(false);
    }
  };
  const U = async () => {
    const C = V.trim();
    if (!C) {
      return ee("输入当前 6 位动态码或备用码");
    }
    b("totp-disable");
    ee("");
    try {
      await disableTotp(C);
      M(false);
      J("");
      n_2("动态码 App 已关闭", "success");
      await onRefresh();
    } catch (error) {
      const de = await c_1(error, "关闭动态码 App", {
        method: "POST",
        readBack: async () => !(await fetchTotpStatus()).enabled,
      });
      if (de.kind === "done") {
        M(false);
        n_2("动态码 App 已关闭", "success");
        await onRefresh();
      } else {
        ee(de.message || "验证码不正确");
      }
    } finally {
      b("");
    }
  };
  const Y = async () => {
    if (!W) {
      return;
    }
    const C = F.trim();
    if (!C && W.channel !== "telegram") {
      return S("输入 6 位验证码");
    }
    b("channel-confirm");
    S("");
    try {
      const K = await confirmChannelEnable(W.channel, C || undefined);
      if (K.state === "enabled") {
        const de = q(W.channel);
        X(null);
        n_2(`已开启${de}`, "success");
        if (K.backupCodes?.length) {
          p(K.backupCodes);
        }
        await onRefresh();
      } else {
        S("未收到「是我」确认，在 Telegram 中确认或输入消息中的验证码");
      }
    } catch (error) {
      S(
        d_1(error, "确认开启", {
          method: "POST",
        }).message || "验证码不正确",
      );
    } finally {
      b("");
    }
  };
  const oe = async (C) => {
    if (
      await confirm(
        C.kind === "disable-channel"
          ? {
              title: `关闭${q(C.channel)}`,
              message: "关闭后，登录与敏感操作不再通过这种方式确认。",
              confirmLabel: "关闭",
              tone: "danger",
            }
          : C.kind === "clear-trusted"
            ? {
                title: "清除已记住的浏览器",
                message: "清除后，所有浏览器（包括当前浏览器）下次登录都需重新验证。",
                confirmLabel: "全部清除",
                tone: "primary",
              }
            : {
                title: "重新生成备用恢复码",
                message: "重新生成后，旧备用码全部立即失效且无法恢复，新备用码仅显示一次。",
                confirmLabel: "重新生成",
                tone: "primary",
              },
      )
    ) {
      b("confirm-modal");
      try {
        await runWithToast(
          async () => {
            if (C.kind === "disable-channel") {
              if (
                !(
                  await runWithReauthCancel(requestReauth, `关闭${q(C.channel)}`, () =>
                    disableChannel(C.channel),
                  )
                ).cancelled
              ) {
                n_2(`已关闭${q(C.channel)}`, "success");
              }
            } else if (C.kind === "clear-trusted") {
              await clearTrustedDevices();
              n_2("已清除已记住的浏览器", "success");
            } else {
              const de = await runWithReauthCancel(requestReauth, "重新生成备用码", () =>
                regenerateBackupCodes(),
              );
              if (!de.cancelled && de.value) {
                p(de.value);
                n_2("已生成新备用码，旧备用码已失效", "success");
              }
            }
            await onRefresh();
          },
          {
            action: "更新 2FA 设置",
          },
        );
      } finally {
        b("");
      }
    }
  };
  const Ne = async (C) => {
    if (!(!state?.anyEnabled || state.loginPolicy === C)) {
      b("policy");
      try {
        await runWithToast(
          async () => {
            if (
              !(await runWithReauthCancel(requestReauth, "修改登录时验证策略", () => setLoginPolicy(C)))
                .cancelled
            ) {
              n_2(
                C === "every" ? "已改为每次登录验证，已记住的浏览器已清除" : "已改为仅新设备验证",
                "success",
              );
              await onRefresh();
            }
          },
          {
            action: "保存登录验证策略",
          },
        );
      } finally {
        b("");
      }
    }
  };
  const le = async (C) => {
    b("preferred");
    try {
      await runWithToast(
        async () => {
          await setPreferredMethod(C || null);
          await onRefresh();
        },
        {
          action: "保存首选验证方式",
          successMessage: C ? `首选方式已设为${METHOD_LABELS[C] || C}` : "已恢复默认顺序",
        },
      );
    } finally {
      b("");
    }
  };
  const xe = useMemo(() => {
    if (!state) {
      return [];
    }
    const C = [];
    if ((state.passkeys?.count ?? 0) > 0) {
      C.push("passkey");
    }
    if (state.methods.telegram.enabled) {
      C.push("telegram");
    }
    if (state.methods.totp.enabled) {
      C.push("totp");
    }
    if (state.methods.email.enabled) {
      C.push("email");
    }
    return C;
  }, [state]);
  const be = state?.trustedDevices?.length ?? 0;
  const ye = state?.preferredMethod || "";
  const Ee = xe.includes(ye) ? ye : "";
  const Pe =
    xe.length === 0
      ? "需先开启 2FA 或添加通行密钥"
      : ye && !xe.includes(ye)
        ? `原首选「${METHOD_LABELS[ye] || ye}」未启用，当前按默认顺序`
        : "登录、修改密码与敏感操作默认先显示的方式";
  return (
    <SettingsSection
      id="security-section-totp"
      title="2FA（两步验证）"
      description="开了几种，登录时任选一种通过即可"
      action={
        state ? (
          <Badge tone={state.anyEnabled ? "success" : "warning"} dot>
            {state.anyEnabled ? "已开启" : "未开启"}
          </Badge>
        ) : null
      }
    >
      <span id="totp" aria-hidden="true" />
      {loading && !state ? (
        <SettingsGrid columns={2}>
          <SettingsCell
            title="动态码 App（TOTP）"
            description="Authenticator 等应用生成的 6 位动态码"
            loading
            loadingSlot="switch"
          />
          {CHANNELS.map((C) => (
            <SettingsCell title={C.name} descriptionLoading loading loadingSlot="switch" key={C.key} />
          ))}
          <SettingsCell title="登录时验证" descriptionLoading loading loadingSlot="segmented" />
          <SettingsCell span="full" title="首选验证方式" descriptionLoading loading loadingSlot="segmented" />
        </SettingsGrid>
      ) : state ? (
        <SettingsGrid columns={2}>
          <SettingsCell
            title="动态码 App（TOTP）"
            description="Authenticator 等应用生成的 6 位动态码"
            control={
              <Switch
                id="sec-totp-switch"
                label="动态码 App 开关"
                checked={state.methods.totp.enabled}
                busy={u === "totp-disable"}
                onChange={(C) => {
                  if (C) {
                    $();
                  } else {
                    J("");
                    ee("");
                    M(true);
                  }
                }}
              />
            }
          />
          {CHANNELS.map((C) => {
            const K = state.methods[C.key];
            return (
              <SettingsCell
                title={C.name}
                description={
                  !K.enabled && !K.available ? (
                    <>
                      <span>{K.reason || C.unavailableFallback} </span>
                      <Button variant="ghost" size="sm" onClick={() => navigate("/admin/notification")}>
                        前往配置
                      </Button>
                    </>
                  ) : K.enabled && K.deliverable === false ? (
                    <span className="text-theme-warning">{K.reason || C.pausedFallback}</span>
                  ) : (
                    C.readyDesc
                  )
                }
                control={
                  <Switch
                    id={C.switchId}
                    label={C.switchLabel}
                    checked={K.enabled}
                    disabled={!K.enabled && !K.available}
                    busy={u === C.key}
                    onChange={(de) => {
                      if (de) {
                        Z(C.key);
                      } else {
                        oe({
                          kind: "disable-channel",
                          channel: C.key,
                        });
                      }
                    }}
                  />
                }
                key={C.key}
              />
            );
          })}
          <SettingsCell
            title="登录时验证"
            description={
              state.anyEnabled
                ? state.loginPolicy === "new_device"
                  ? "同一浏览器验证后 30 天内免验证"
                  : "每次登录均需验证"
                : "需先开启任一验证方式"
            }
            control={
              <SegmentedControl
                size="sm"
                ariaLabel="登录时验证"
                value={state.anyEnabled ? state.loginPolicy : ""}
                options={[
                  {
                    value: "every",
                    label: "每次登录",
                    disabled: !state.anyEnabled || u === "policy",
                  },
                  {
                    value: "new_device",
                    label: "仅新设备",
                    disabled: !state.anyEnabled || u === "policy",
                  },
                ]}
                onChange={(C) => void Ne(C)}
              />
            }
          />
          <SettingsCell
            span="full"
            title="首选验证方式"
            description={Pe}
            disabled={xe.length === 0}
            control={
              xe.length > 0 ? (
                <SegmentedControl
                  size="sm"
                  ariaLabel="首选验证方式"
                  value={Ee}
                  options={["", ...xe].map((C) => ({
                    value: C,
                    label: METHOD_LABELS[C] || C,
                    disabled: u === "preferred",
                  }))}
                  onChange={(C) => void le(C)}
                />
              ) : (
                <Badge tone="neutral">默认顺序</Badge>
              )
            }
          />
          {state.anyEnabled && state.loginPolicy === "new_device" ? (
            <SettingsCell
              title="已记住的浏览器"
              description={be > 0 ? `${be} 个浏览器在 30 天内免验证` : "没有已记住的浏览器"}
              control={
                <Button
                  size="sm"
                  disabled={be === 0}
                  onClick={() =>
                    void oe({
                      kind: "clear-trusted",
                    })
                  }
                >
                  全部清除
                </Button>
              }
            />
          ) : null}
          {state.anyEnabled ? (
            <SettingsCell
              title="备用恢复码"
              description={`剩余 ${state.backupCodes} 个 · 无法接收验证码时一次性使用`}
              control={
                <Button
                  size="sm"
                  onClick={() =>
                    void oe({
                      kind: "regenerate-backup",
                    })
                  }
                >
                  重新生成
                </Button>
              }
            />
          ) : null}
          {k.length > 0 ? (
            <div className="admin-sg-cell is-full p-4">
              <BackupCodesBox
                codes={k}
                title="新备用恢复码（仅显示这一次，保存后关闭）"
                subtitle="每个备用码仅可使用一次，重新生成后旧备用码全部作废"
                onHide={() => p([])}
                testId="fresh-backup-codes"
              />
            </div>
          ) : null}
        </SettingsGrid>
      ) : null}
      {x ? (
        <D_2
          title="绑定动态码 App"
          busy={L}
          onClose={() => y(false)}
          footer={
            <>
              <Button disabled={L} onClick={() => y(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                icon="confirm"
                disabled={L || !f}
                loading={L}
                onClick={() => void _()}
              >
                验证并开启
              </Button>
            </>
          }
        >
          {L && !f ? (
            <CA_1 count={3} />
          ) : f ? (
            <div className="admin-form-stack">
              <div className="sec-qr-wrap">
                {d ? (
                  <img className="sec-qr-img" src={d} alt="动态码绑定二维码" width={200} height={200} />
                ) : (
                  <p className="admin-setting-row-desc">二维码不可用，直接复制下方密钥手动添加</p>
                )}
              </div>
              <div className="sec-surface-box">
                <span className="admin-setting-row-desc">手动输入密钥</span>
                <div className="flex items-center justify-between gap-2 min-w-0 text-13">
                  <span className="admin-mono break-all">{f.secret}</span>
                  <CopyButton text={f.secret} successMessage="密钥已复制" />
                </div>
              </div>
              {f.backupCodes.length > 0 ? (
                <BackupCodesBox codes={f.backupCodes} title="备用恢复码（开启后立即失效旧码）" />
              ) : null}
              <CodeInput
                id="sec-totp-verify-code"
                label="6 位动态码"
                value={T}
                error={g}
                numeric
                onChange={(C) => {
                  m(C);
                  w("");
                }}
                onSubmit={() => void _()}
              />
            </div>
          ) : null}
        </D_2>
      ) : null}
      {B ? (
        <D_2
          title="关闭动态码 App 验证"
          description="关闭后登录和敏感操作不再使用动态码确认，Telegram 与邮件验证不受影响"
          busy={u === "totp-disable"}
          onClose={() => M(false)}
          footer={
            <>
              <Button disabled={u === "totp-disable"} onClick={() => M(false)}>
                取消
              </Button>
              <Button tone="danger" loading={u === "totp-disable"} onClick={() => void U()}>
                确认关闭
              </Button>
            </>
          }
        >
          <CodeInput
            id="sec-totp-disable-code"
            label="当前 6 位动态码（或备用码）"
            value={V}
            error={H}
            onChange={(C) => {
              J(C);
              ee("");
            }}
            onSubmit={() => void U()}
          />
        </D_2>
      ) : null}
      {W ? (
        <D_2
          title={`开启${q(W.channel)}`}
          busy={u === "channel-confirm"}
          onClose={() => X(null)}
          footer={
            <>
              <Button disabled={u === "channel-confirm"} onClick={() => X(null)}>
                取消
              </Button>
              <Button variant="primary" loading={u === "channel-confirm"} onClick={() => void Y()}>
                完成开启
              </Button>
            </>
          }
        >
          <div className="admin-form-stack">
            <p className="admin-setting-row-desc">
              {W.channel === "telegram"
                ? "已向 Telegram 私聊发送确认消息，点击「是我」后自动开启，也可输入消息中的验证码"
                : "已向通知邮箱发送 6 位验证码"}
              {I > 0 ? `（剩余 ${Math.floor(I / 60)} 分 ${I % 60} 秒）` : "（已过期，关闭后重新发起）"}
            </p>
            <CodeInput
              id="sec-sf-channel-code"
              label={W.channel === "telegram" ? "消息中的 6 位验证码（可选）" : "6 位邮件验证码"}
              value={F}
              error={ne}
              numeric
              onChange={(C) => {
                G(C);
                S("");
              }}
              onSubmit={() => void Y()}
            />
          </div>
        </D_2>
      ) : null}
      {dialog}
    </SettingsSection>
  );
}
const IDLE_REFRESH_MS = 300 * 1000;
const SUBVIEW_TABS = [
  {
    id: "main",
    label: "安全设置",
  },
  {
    id: "access-control",
    label: "站点访问",
  },
  {
    id: "stats-share-tokens",
    label: "分享链接",
  },
  {
    id: "change-password",
    label: "修改密码",
  },
];
const SECURITY_ENTRIES = [
  {
    drawer: "http-security",
    icon: "lock-access",
    title: "HTTPS 与安全响应头",
    desc: "Helmet、HSTS、强制 HTTPS 与 Secure Cookie",
    actionLabel: "配置",
  },
  {
    drawer: "domain-split",
    icon: "world-check",
    title: "前后台域名分离",
    desc: "前台与后台使用不同域名访问",
    actionLabel: "配置",
  },
  {
    drawer: "csp",
    icon: "code",
    title: "外部脚本白名单（CSP）",
    desc: "控制允许页面加载的外部 HTTPS 脚本源",
    actionLabel: "配置",
  },
  {
    drawer: "ssh-encryption",
    icon: "lock",
    title: "SSH 凭据加密",
    desc: "查看密文状态并轮转至稳定密钥",
    actionLabel: "查看",
  },
];
function isPasswordContext(t) {
  return !!(
    t &&
    typeof t === "object" &&
    "forceChange" in t &&
    "skipCurrentPassword" in t &&
    !("subview" in t)
  );
}
function SecuritySettingsPage({ route }) {
  const { confirm, dialog } = useConfirm();
  const { reauth, dialog: dialog_1 } = useReauthDialog();
  const { busy, run } = useAsyncAction();
  const { busy: busy_1, run: run_1 } = useAsyncAction();
  const b = route.page === "security-settings" ? route.subview : "main";
  const k = typeof location !== "undefined" ? location.pathname : SUBVIEW_PATHS[b];
  const [p, x] = useState(() => subviewFromPath(b, k));
  useEffect(() => {
    const v = typeof location !== "undefined" ? location.pathname : SUBVIEW_PATHS[b];
    x(subviewFromPath(b, v));
  }, [b]);
  const y = useMemo(() => readInitialPageData(), []);
  const f = y && !isPasswordContext(y) ? y : null;
  const i = y && isPasswordContext(y) ? y : (f?.passwordContext ?? null);
  const [T, m] = useState(() => ({
    stats: f?.stats ?? null,
    health: f?.health ?? null,
    secondFactor: f?.secondFactor ?? null,
    accessControl: f?.accessControl ?? null,
    sessions: f?.sessions ?? [],
    sessionsError: "",
    context: f?.context ?? null,
    githubConfigured: false,
    notificationEnabled: false,
    loginPathStatus: null,
    loginPathConfig: null,
    captchaSummary: null,
    mcpOverview: null,
    mcpUnavailableReason: "",
  }));
  const [g, w] = useState(i);
  const [L, z] = useState(!f?.stats);
  const [disabled, M] = useState(false);
  const [V, J] = useState(f?.stats ? Date.now() : 0);
  const H = useRef(f?.stats ? Date.now() : 0);
  const ee = useRef(null);
  const [W, X] = useState(false);
  const [F, G] = useState(null);
  const [open, S] = useState(false);
  const [I, N] = useState({});
  const [autoEnableTarget, $] = useState(() => {
    if (typeof location === "undefined") {
      return null;
    }
    const v = new URLSearchParams(location.search || "").get("sf-enable");
    if (v === "totp" || v === "telegram") {
      return v;
    }
    return null;
  });
  const onAutoEnableHandled = useCallback(() => {
    $(null);
    if (!(typeof window === "undefined")) {
      try {
        const v = new URL(window.location.href);
        if (!v.searchParams.has("sf-enable")) {
          return;
        }
        v.searchParams.delete("sf-enable");
        window.history.replaceState(window.history.state, "", v.pathname + v.search + v.hash);
      } catch {}
    }
  }, []);
  const O = useCallback((v) => {
    m((A) => {
      if (A.context) {
        return {
          ...A,
          context: v(A.context),
        };
      }
      return A;
    });
  }, []);
  const onRefresh = useCallback(async () => {
    try {
      const v = await fetchSessions();
      m((A) => ({
        ...A,
        sessions: v,
        sessionsError: "",
      }));
    } catch (error) {
      const sessionsError_1 =
        d_1(error, "读取活跃会话", {
          read: true,
          method: "GET",
          object: "活跃会话",
        }).message || "活跃会话读取失败";
      m((j) => ({
        ...j,
        sessionsError: sessionsError_1,
      }));
    }
  }, []);
  const _ = useCallback(async () => {
    const [v, A] = await Promise.allSettled([fetchSecondFactor(), fetchSecurityStats()]);
    if (v.status === "fulfilled" || A.status === "fulfilled") {
      m((j) => ({
        ...j,
        ...(v.status === "fulfilled"
          ? {
              secondFactor: v.value,
            }
          : {}),
        ...(A.status === "fulfilled"
          ? {
              stats: A.value,
            }
          : {}),
      }));
    }
  }, []);
  const U = useCallback(async (v = false) => {
    if (ee.current) {
      return ee.current;
    }
    const A = (async () => {
      if (v) {
        M(true);
      }
      try {
        const [j, ae, Ae, tt, qe, gt, on, ln, cn, dn, un, wt] = await Promise.allSettled([
          fetchSecurityStats(),
          fetchSecurityHealth(),
          fetchSecondFactor(),
          fetchAccessControl(),
          fetchSessions(),
          fetchSecurityContext(),
          fetchGithubConfig(),
          fetchAlertRules(),
          fetchLoginPath(),
          fetchLoginPathConfig(),
          fetchCaptchaSettings(),
          fetchMcp(),
        ]);
        m((Pt) => ({
          ...Pt,
          ...(j.status === "fulfilled"
            ? {
                stats: j.value,
              }
            : {}),
          ...(ae.status === "fulfilled"
            ? {
                health: ae.value,
              }
            : {}),
          ...(Ae.status === "fulfilled"
            ? {
                secondFactor: Ae.value,
              }
            : {}),
          ...(tt.status === "fulfilled"
            ? {
                accessControl: tt.value,
              }
            : {}),
          ...(qe.status === "fulfilled"
            ? {
                sessions: qe.value,
                sessionsError: "",
              }
            : {
                sessionsError: "活跃会话读取失败",
              }),
          ...(gt.status === "fulfilled"
            ? {
                context: gt.value,
              }
            : {}),
          ...(on.status === "fulfilled"
            ? {
                githubConfigured: on.value.configured,
              }
            : {}),
          ...(ln.status === "fulfilled"
            ? {
                notificationEnabled: ln.value,
              }
            : {}),
          ...(cn.status === "fulfilled"
            ? {
                loginPathStatus: cn.value,
              }
            : {}),
          ...(dn.status === "fulfilled"
            ? {
                loginPathConfig: dn.value,
              }
            : {}),
          ...(un.status === "fulfilled"
            ? {
                captchaSummary: un.value,
              }
            : {}),
          ...(wt.status === "fulfilled"
            ? {
                mcpOverview: wt.value,
                mcpUnavailableReason: "",
              }
            : {
                mcpUnavailableReason: wt.reason instanceof Error ? wt.reason.message : "",
              }),
        }));
        if (gt.status === "fulfilled") {
          N((Pt) => ({
            ...Pt,
            ...(gt.status === "fulfilled"
              ? {
                  webssh: false,
                }
              : {}),
          }));
        }
        const hn = Date.now();
        H.current = hn;
        J(hn);
        return {
          stats: j.status === "fulfilled" ? j.value : null,
          statsOk: j.status === "fulfilled",
          statsError: j.status === "rejected" ? j.reason : null,
        };
      } finally {
        z(false);
        M(false);
        ee.current = null;
      }
    })();
    ee.current = A;
    return A;
  }, []);
  const Y = useCallback(async () => {
    await U(false);
  }, [U]);
  useEffect(() => {
    if (p === "change-password") {
      if (!g) {
        fetchPasswordContext()
          .then(w)
          .catch(() => {});
      }
      return;
    }
    let v = true;
    const A = pendingPageData();
    if (A) {
      A.then((j) => {
        if (v) {
          if (j) {
            m((ae) => ({
              ...ae,
              stats: j.stats ?? ae.stats,
              health: j.health ?? ae.health,
              secondFactor: j.secondFactor ?? ae.secondFactor,
              accessControl: j.accessControl ?? ae.accessControl,
              sessions: j.sessions ?? ae.sessions,
              context: j.context ?? ae.context,
            }));
          }
          U(false);
        }
      }).catch(() => {
        if (v) {
          U(false);
        }
      });
    } else {
      U(false);
    }
    return () => {
      v = false;
    };
  }, [p, g, U]);
  useEffect(() => {
    if (p === "change-password") {
      return;
    }
    let v = null;
    const A = () => {
      if (v !== null) {
        window.clearInterval(v);
        v = null;
      }
    };
    const j = () => {
      A();
      if (!document.hidden) {
        v = window.setInterval(() => {
          if (document.hidden) {
            A();
          } else {
            U(false);
          }
        }, IDLE_REFRESH_MS);
      }
    };
    const ae = () => {
      if (document.hidden) {
        return A();
      }
      if (Date.now() - H.current >= IDLE_REFRESH_MS) {
        U(false);
      }
      j();
    };
    j();
    document.addEventListener("visibilitychange", ae);
    return () => {
      A();
      document.removeEventListener("visibilitychange", ae);
    };
  }, [p, U]);
  useEffect(() => {
    let v = null;
    let A = null;
    let j = null;
    const ae = () => {
      if (v !== null) {
        window.clearTimeout(v);
        v = null;
      }
      if (A !== null) {
        window.cancelAnimationFrame(A);
        A = null;
      }
      if (j) {
        j.dataset.highlight = "false";
        j = null;
      }
    };
    const Ae = () => {
      if (typeof location === "undefined") {
        return;
      }
      const tt = parseDrawerHash(location.hash);
      if (tt.drawer) {
        if (p !== "main") {
          x("main");
        }
        G(tt.drawer);
      } else if (tt.sectionId) {
        G(null);
        if (p !== "main") {
          x("main");
          return;
        }
        const qe = document.getElementById(tt.sectionId);
        if (!qe) {
          return;
        }
        ae();
        qe.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
        A = window.requestAnimationFrame(() => {
          A = null;
          qe.scrollIntoView({
            behavior: "smooth",
            block: "center",
          });
        });
        qe.dataset.highlight = "true";
        j = qe;
        v = window.setTimeout(() => {
          if (j === qe) {
            qe.dataset.highlight = "false";
            j = null;
          }
          v = null;
        }, 2000);
      }
    };
    Ae();
    window.addEventListener("hashchange", Ae);
    window.addEventListener("nodelux:location-change", Ae);
    return () => {
      ae();
      window.removeEventListener("hashchange", Ae);
      window.removeEventListener("nodelux:location-change", Ae);
    };
  }, [p]);
  const oe = useCallback(() => {
    G(null);
    if (typeof location !== "undefined" && location.hash) {
      try {
        history.replaceState(null, "", location.pathname + location.search);
      } catch {}
    }
  }, []);
  const Ne = (v) => {
    if (v === p) {
      return;
    }
    const A = SUBVIEW_TABS.findIndex((Ae) => Ae.id === p);
    const ae = SUBVIEW_TABS.findIndex((Ae) => Ae.id === v) >= A ? "forward" : "backward";
    runTabTransition(ae, () => {
      x(v);
      G(null);
    });
    navigate(SUBVIEW_PATHS[v]);
  };
  const {
    stats,
    health,
    secondFactor,
    accessControl,
    sessions,
    sessionsError,
    context,
    githubConfigured,
    notificationEnabled,
    loginPathStatus,
    loginPathConfig,
    captchaSummary,
    mcpOverview,
    mcpUnavailableReason,
  } = T;
  const He = async () => {
    const v = await U(true);
    if (!v.statsOk || !v.stats) {
      const ae = d_1(v.statsError, "运行安全体检", {
        read: true,
        method: "GET",
        object: "安全状态",
      });
      n_2(ae.message || "安全体检失败：无法读取安全状态", ae.kind === "unknown" ? "warning" : "error");
      return;
    }
    const A = v.stats.securityScore ?? 0;
    const j = Array.isArray(v.stats.issues) ? v.stats.issues : [];
    if (j.length > 0) {
      const ae = j.slice(0, 5).join("；");
      const Ae = j.length > 5 ? `（共 ${j.length} 项）` : "";
      n_2(`安全体检完成，评分 ${A}/100：${ae}${Ae}`, A >= 80 ? "success" : A >= 60 ? "warning" : "error");
    } else {
      n_2(`安全体检完成，评分 ${A}/100`, A >= 80 ? "success" : "warning");
    }
  };
  const E = async (v) => {
    await run(
      async () => {
        try {
          await v.runWrite();
          v.onSettledKnown();
          n_2(v.successMessage, "success");
        } catch (error) {
          const j = await c_1(error, v.actionLabel, {
            method: "POST",
            readBack: async () => {
              const ae = await v.readBack();
              v.onSettledKnown();
              return ae;
            },
          });
          if (j.kind === "done") {
            n_2(v.successMessage, "success");
            return;
          }
          if (j.kind === "unknown") {
            v.onUnknownUnverified();
            if (j.message) {
              n_2(j.message, "warning");
            }
            return;
          }
          if (j.message) {
            n_2(j.message, "error");
          }
        }
      },
      {
        action: v.actionLabel,
        silentError: true,
      },
    );
  };
  const ce = async (websshEnabled) => {
    if (!(
      !websshEnabled &&
      !(await confirm({
        title: "关闭网页终端",
        message: "关闭后网页终端、终端文件管理及 MCP 命令执行均不可用，已打开的终端将断开。",
        confirmLabel: "确认",
        tone: "danger",
      }))
    )) {
      await E({
        actionLabel: websshEnabled ? "开启网页终端" : "关闭网页终端",
        successMessage: websshEnabled ? "网页终端已开启" : "网页终端已关闭",
        runWrite: async () => {
          await setWebsshEnabled(websshEnabled);
          O((A) => ({
            ...A,
            websshEnabled,
          }));
        },
        readBack: async () => {
          const A = await fetchSecurityContext();
          m((j) => ({
            ...j,
            context: A,
          }));
          return A.websshEnabled === websshEnabled;
        },
        onUnknownUnverified: () => {
          O((A) => ({
            ...A,
            websshEnabled,
          }));
          N((A) => ({
            ...A,
            webssh: true,
          }));
        },
        onSettledKnown: () =>
          N((A) => ({
            ...A,
            webssh: false,
          })),
      });
    }
  };
  const _e = async (v) => {
    if (!v) {
      if (
        !(await confirm({
          title: "关闭动态登录入口",
          message: "关闭后将恢复默认登录地址 /login，当前随机或自定义入口路径将失效。",
          confirmLabel: "确认恢复 /login",
          tone: "danger",
        }))
      ) {
        return;
      }
      await run_1(
        async () => {
          await setLoginPathRandomize(false);
          await setLoginPath("/login", "disabled");
          await U(false);
        },
        {
          action: "关闭动态登录入口",
          successMessage: "登录入口已恢复为 /login",
        },
      );
      return;
    }
    await run_1(
      async () => {
        await setLoginPathRandomize(true);
        await U(false);
      },
      {
        action: "开启动态登录入口",
        successMessage: "动态登录入口已开启",
      },
    );
  };
  const it = !!(
    health?.checks?.jwtSecret?.exists &&
    health?.checks?.jwtSecret?.secure &&
    (health?.checks?.jwtSecret?.length ?? 0) >= 32
  );
  const et = accessControl?.mode ?? "public";
  const Et = stats?.securityScore ?? 0;
  const checked = !!(loginPathConfig?.allowRandomize ?? loginPathStatus?.randomizeEnabled);
  const ia = loginPathStatus
    ? checked
      ? `当前入口：${loginPathStatus.currentPath}`
      : "当前使用默认地址 /login，开启后将隐藏默认路径与前台登录入口"
    : "隐藏默认 /login，改用随机或自定义入口";
  const ra = captchaSummary
    ? captchaSummary.source === "env"
      ? "由环境变量设定，页面仅可查看"
      : captchaSummary.enabled
        ? `已开启 · ${captchaSummary.provider === "turnstile" ? "Cloudflare Turnstile" : "Cap（嵌入式）"}`
        : "未开启"
    : "登录页 Cap 嵌入式或 Cloudflare Turnstile 验证";
  const oa = (mcpOverview?.oauthGrants?.length ?? 0) + (mcpOverview?.tokens?.length ?? 0);
  const la = mcpOverview
    ? mcpOverview.settings.enabled
      ? oa > 0
        ? `已启用 · ${mcpOverview.oauthGrants.length} 个授权客户端 · ${mcpOverview.tokens.length} 个有效 Token`
        : "已启用 · 暂无已授权客户端或 Token"
      : "未启用 · 开关、接入端点、授权客户端与配额"
    : mcpUnavailableReason || "开关、接入端点、授权客户端与配额";
  const an = p === "change-password" && !!(g?.forceChange || g?.skipCurrentPassword);
  const onLocalSearchNavigate = (v) => {
    if (v.domain !== "security") {
      return false;
    }
    if (v.href === "/admin/access-control") {
      Ne("access-control");
      return true;
    }
    if (v.href === "/admin/stats-share-tokens") {
      Ne("stats-share-tokens");
      return true;
    }
    const A = v.href.indexOf("#");
    const j = A >= 0 ? v.href.slice(A) : "";
    if (p !== "main") {
      Ne("main");
    }
    if (j) {
      const ae = parseDrawerHash(j);
      if (ae.drawer) {
        G(ae.drawer);
        return true;
      }
      if (ae.sectionId) {
        document.getElementById(ae.sectionId)?.scrollIntoView?.({
          behavior: "smooth",
          block: "center",
        });
        return true;
      }
    }
    return true;
  };
  const da = (v) => {
    const A = scoreTone(v);
    switch (A) {
      case "danger":
        return "danger";
      case "warning":
        return "warning";
      default:
        return "success";
    }
  };
  const Fe = L && !stats;
  const sn = useEmerge(Fe);
  const strip =
    p === "main"
      ? [
          {
            key: "score",
            label: "安全评分",
            dot: stats ? da(Et) : "neutral",
            loading: Fe,
            value: stats ? `${Et}/100` : "—",
            meta: stats ? issuesSummary(Et, stats.issues) : "点击体检刷新状态",
            actionLabel: "体检 →",
            onClick: () => void He(),
          },
          {
            key: "2fa",
            label: "双重认证 2FA",
            dot: secondFactor?.anyEnabled ? "success" : "warning",
            loading: L && !secondFactor,
            value: secondFactor?.anyEnabled ? "已开启" : "未开启",
            meta: secondFactor?.anyEnabled
              ? `剩余备用码 ${secondFactor.backupCodes} 个`
              : "开启后登录需二次确认",
            actionLabel: "配置 →",
            onClick: () =>
              document.getElementById("security-section-totp")?.scrollIntoView?.({
                behavior: "smooth",
              }),
          },
          {
            key: "sessions",
            label: "活跃会话",
            dot: "success",
            loading: L && sessions.length === 0 && !stats,
            value: `${sessions.length}`,
            meta: sessions.length > 1 ? `含其他设备 ${sessions.length - 1} 个` : "仅当前会话在线",
            actionLabel: "管理 →",
            onClick: () =>
              document.getElementById("security-section-sessions")?.scrollIntoView?.({
                behavior: "smooth",
              }),
          },
          {
            key: "logins",
            label: "今日登录",
            dot: stats && stats.lockedAccounts > 0 ? "danger" : "neutral",
            loading: Fe,
            value: stats ? `${stats.todayLogins}` : "0",
            meta: `失败 ${stats?.failedAttempts ?? 0} · 锁定 ${stats?.lockedAccounts ?? 0}`,
            actionLabel: "审计 →",
            onClick: () => navigate("/admin/audit"),
          },
        ]
      : [];
  const rn = (
    <>
      {p === "change-password" ? (
        <div className="sec-narrow-wrap">
          <Card
            title={g?.forceChange || g?.skipCurrentPassword ? "设置新管理员密码" : "修改管理员密码"}
            icon="password"
          >
            <ChangePasswordForm initialContext={g} standalone onCancel={() => Ne("main")} />
          </Card>
        </div>
      ) : null}
      {p === "access-control" ? (
        <AccessControlPanel
          policy={accessControl}
          guestVisible={context?.guestVisible ?? null}
          loading={L && !accessControl}
          onPolicyUpdated={(v) =>
            m((A) => ({
              ...A,
              accessControl: v,
            }))
          }
          onGuestVisibleChange={(v, A) =>
            O((j) => ({
              ...j,
              guestVisible: {
                ...j.guestVisible,
                [v]: A,
              },
            }))
          }
        />
      ) : null}
      {p === "stats-share-tokens" ? <SiteTokensPanel allowQueryPrefill /> : null}
      {p === "main" ? (
        <>
          <section className="flex flex-col gap-2 min-w-0" aria-label="安全概览">
            <div
              className="admin-sg-grid glass-card flex flex-col gap-2 px-4 py-2.5"
              role="status"
              aria-busy={Fe || undefined}
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5 min-h-7">
                {Fe ? (
                  <>
                    <div className="admin-inline-row">
                      <span className="ds-skel-inline w-20 h-5" data-shape="pill" aria-hidden="true" />
                      <span className="ds-skel-inline w-28 h-5" data-shape="pill" aria-hidden="true" />
                      <span className="ds-skel-inline w-24 h-5" data-shape="pill" aria-hidden="true" />
                      <span className="ds-skel-inline w-20 h-5" data-shape="pill" aria-hidden="true" />
                    </div>
                    <span className="ds-skel-inline w-24 h-3.5" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <div className={`admin-inline-row${sn ? " ds-value-emerge" : ""}`}>
                      <Badge tone={it ? "success" : "warning"} dot>
                        {"JWT "}
                        {it ? "正常" : "待检查"}
                      </Badge>
                      <Badge tone={githubConfigured ? "success" : "neutral"} dot>
                        {"GitHub OAuth "}
                        {githubConfigured ? "已配置" : "未配置"}
                      </Badge>
                      <Badge tone={notificationEnabled ? "success" : "neutral"} dot>
                        {"登录通知 "}
                        {notificationEnabled ? "已启用" : "未启用"}
                      </Badge>
                      <Badge
                        tone={et === "private" ? "danger" : et === "passphrase" ? "info" : "success"}
                        dot
                      >
                        {ACCESS_MODE_LABELS[et]}
                      </Badge>
                    </div>
                    <div className={`admin-inline-row${sn ? " ds-value-emerge" : ""}`}>
                      {stats && stats.issues.length > 0 ? (
                        <Button variant="ghost" size="sm" onClick={() => X((v) => !v)}>
                          {W ? "收起待改进项" : `查看待改进项（${stats.issues.length}）`}
                        </Button>
                      ) : null}
                      <span className="admin-setting-row-desc admin-mono">
                        {"更新于 "}
                        {formatDate(V)}
                      </span>
                    </div>
                  </>
                )}
              </div>
              {!Fe && W && stats && stats.issues.length > 0 ? (
                <ul className="flex flex-col gap-1 pt-2 border-t border-theme-light text-xs text-theme-secondary list-disc pl-4 m-0">
                  {stats.issues.map((v, A) => (
                    <li key={`${A}-${v}`}>{v}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          </section>
          <SecondFactorSection
            state={secondFactor}
            loading={L}
            onRefresh={_}
            requestReauth={reauth}
            autoEnableTarget={autoEnableTarget}
            onAutoEnableHandled={onAutoEnableHandled}
          />
          <SettingsSection id="security-section-login" title="登录后台" description="谁能进后台">
            <SettingsGrid columns={2}>
              <SettingsCell
                title="登录入口"
                loading={Fe && !loginPathStatus}
                loadingSlot="wide"
                descriptionLoading={Fe && !loginPathStatus}
                badge={
                  loginPathStatus ? (
                    <Badge tone={checked ? "success" : "neutral"} dot>
                      {checked ? "已开启" : "默认 /login"}
                    </Badge>
                  ) : null
                }
                description={ia}
                onClick={() => G("login-entry")}
                control={
                  <div className="admin-inline-row">
                    <Switch
                      label="启用动态登录入口"
                      checked={checked}
                      busy={busy_1}
                      onChange={(v) => void _e(v)}
                    />
                    <Button size="sm" onClick={() => G("login-entry")}>
                      配置
                    </Button>
                  </div>
                }
              />
              <SettingsCell
                title="人机验证（Captcha）"
                loading={Fe && !captchaSummary}
                loadingSlot="action"
                descriptionLoading={Fe && !captchaSummary}
                badge={
                  captchaSummary ? (
                    <Badge tone={captchaSummary.enabled ? "success" : "neutral"} dot>
                      {captchaSummary.enabled ? "已开启" : "未开启"}
                    </Badge>
                  ) : null
                }
                description={ra}
                onClick={() => G("captcha")}
                control={
                  <Button size="sm" onClick={() => G("captcha")}>
                    配置
                  </Button>
                }
              />
              <SettingsCell
                title="GitHub 登录与密码登录"
                loading={Fe}
                loadingSlot="action"
                descriptionLoading={Fe}
                description={
                  githubConfigured
                    ? "已配置 GitHub OAuth，可管理账号绑定与密码开关"
                    : "绑定 GitHub 登录，可关闭密码登录"
                }
                onClick={() => G("github")}
                control={
                  <Button size="sm" onClick={() => G("github")}>
                    配置
                  </Button>
                }
              />
              <SettingsCell
                title="通行密钥（Passkey）"
                loading={L && !secondFactor}
                loadingSlot="action"
                descriptionLoading={L && !secondFactor}
                description={
                  (secondFactor?.passkeys?.count ?? 0) > 0
                    ? `已添加 ${secondFactor?.passkeys?.count} 个设备密钥`
                    : "指纹、面容或设备锁屏免密登录"
                }
                onClick={() => G("passkeys")}
                control={
                  <Button size="sm" onClick={() => G("passkeys")}>
                    管理
                  </Button>
                }
              />
              <SettingsCell
                title="管理密码"
                description="修改后所有登录会话立即失效"
                onClick={() => G("change-password")}
                control={
                  <Button size="sm" onClick={() => G("change-password")}>
                    修改密码
                  </Button>
                }
              />
            </SettingsGrid>
          </SettingsSection>
          <SessionsList sessions={sessions} loading={L} error={sessionsError} onRefresh={onRefresh} />
          <SettingsSection id="security-section-remote" title="远程操作" description="谁能在服务器上执行命令">
            <SettingsGrid columns={2}>
              {context || L ? (
                <SettingsCell
                  title="网页终端与命令执行"
                  loading={!context}
                  loadingSlot="switch"
                  badge={I.webssh ? <Badge tone="warning">待核对</Badge> : null}
                  description="控制网页终端、文件管理及 MCP 远程执行"
                  control={
                    <Switch
                      label="网页终端与命令执行"
                      checked={!!context?.websshEnabled}
                      busy={busy}
                      onChange={(v) => void ce(v)}
                    />
                  }
                />
              ) : null}
              <SettingsCell
                id="sec-card-mcp"
                title="远程 MCP"
                loading={L && !mcpOverview && !mcpUnavailableReason}
                loadingSlot="action"
                descriptionLoading={L && !mcpOverview && !mcpUnavailableReason}
                badge={
                  <Badge
                    tone={
                      mcpOverview
                        ? mcpOverview.settings.enabled
                          ? "success"
                          : "neutral"
                        : mcpUnavailableReason
                          ? "warning"
                          : "neutral"
                    }
                    dot
                  >
                    {mcpOverview
                      ? mcpOverview.settings.enabled
                        ? "已启用"
                        : "未启用"
                      : mcpUnavailableReason
                        ? "未就绪"
                        : "配置"}
                  </Badge>
                }
                description={la}
                onClick={() => G("remote-mcp")}
                control={
                  <Button size="sm" onClick={() => G("remote-mcp")}>
                    管理
                  </Button>
                }
              />
            </SettingsGrid>
          </SettingsSection>
          <SettingsSection id="security-group-guest" title="访客能看到什么" description="没登录的人">
            <SettingsGrid columns={2}>
              <SettingsCell
                title="站点访问"
                description={ACCESS_MODE_DESCS[et]}
                onClick={() => G("access-control")}
                control={
                  <Button size="sm" onClick={() => G("access-control")}>
                    配置
                  </Button>
                }
              />
              <SettingsCell
                title="节点分享链接"
                description="生成免登录查看单台节点监控的临时链接，可随时撤销"
                onClick={() => Ne("stats-share-tokens")}
                control={
                  <Button size="sm" onClick={() => Ne("stats-share-tokens")}>
                    管理链接
                  </Button>
                }
              />
              {context ? (
                <GuestVisibilityToggles
                  guestVisible={context.guestVisible}
                  isPrivate={et === "private"}
                  compact
                  asCells
                  onChange={(v, A) =>
                    O((j) => ({
                      ...j,
                      guestVisible: {
                        ...j.guestVisible,
                        [v]: A,
                      },
                    }))
                  }
                />
              ) : null}
            </SettingsGrid>
          </SettingsSection>
          <SettingsSection id="security-section-network" title="网络与数据保护" description="一般不用改">
            <SettingsGrid columns={2}>
              {SECURITY_ENTRIES.map((v) => (
                <SettingsCell
                  title={v.title}
                  description={v.desc}
                  onClick={() => G(v.drawer)}
                  control={
                    <Button size="sm" onClick={() => G(v.drawer)}>
                      {v.actionLabel}
                    </Button>
                  }
                  key={v.drawer}
                />
              ))}
            </SettingsGrid>
          </SettingsSection>
          <SettingsSection id="security-section-danger" title="记录、通知与应急处置">
            <SettingsGrid columns={2}>
              <SettingsCell
                title="审计日志"
                description="登录、2FA、敏感导出与远程操作记录"
                summary="前往"
                onClick={() => navigate("/admin/audit")}
              />
              <SettingsCell
                id="sec-card-notifications"
                title="登录与安全通知"
                description="异常登录、入口变更与 2FA 通知规则"
                summary="前往"
                onClick={() => navigate("/admin/notification#tasks/builtin/security")}
              />
              <SettingsCell
                span="full"
                title="一键收回全部权限"
                description="账号异常时批量作废外部授权、令牌与会话"
                control={
                  <Button tone="danger" size="sm" onClick={() => S(true)}>
                    全部收回
                  </Button>
                }
              />
            </SettingsGrid>
          </SettingsSection>
        </>
      ) : null}
    </>
  );
  return (
    <div
      className="admin-entry-stack min-w-0 max-w-full"
      data-admin-page-view="security-settings"
      data-security-subview={p}
      data-forced-change-password={an ? "true" : undefined}
    >
      {an ? (
        rn
      ) : (
        <SettingsLayout
          activeDomain="security"
          onLocalSearchNavigate={onLocalSearchNavigate}
          actions={
            p === "change-password" ? (
              <Button size="sm" icon="back" onClick={() => Ne("main")}>
                返回安全设置
              </Button>
            ) : (
              <>
                <Button size="sm" icon="refresh" disabled={disabled} onClick={() => void U(true)}>
                  刷新状态
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  icon="shield-check"
                  disabled={disabled}
                  onClick={() => void He()}
                >
                  安全体检
                </Button>
              </>
            )
          }
          subbar={
            <SubTabs
              items={SUBVIEW_TABS}
              value={p}
              onChange={Ne}
              ariaLabel="安全访问子视图"
              variant="line"
              scopeKey="admin-security-subview"
            />
          }
          strip={strip}
        >
          {rn}
        </SettingsLayout>
      )}
      <Drawer open={F === "access-control"} title="站点访问控制" size="wide" onClose={oe}>
        <AccessControlPanel
          policy={accessControl}
          loading={!accessControl}
          embeddedInDrawer
          onPolicyUpdated={(v) =>
            m((A) => ({
              ...A,
              accessControl: v,
            }))
          }
        />
      </Drawer>
      <Drawer open={F === "change-password"} title="修改管理员密码" size="normal" onClose={oe}>
        <ChangePasswordForm initialContext={g} onCancel={oe} />
      </Drawer>
      <LoginEntryDrawer open={F === "login-entry"} onClose={oe} onUpdated={Y} />
      <GithubLoginDrawer open={F === "github"} onClose={oe} requestReauth={reauth} onUpdated={Y} />
      <PasskeysDrawer open={F === "passkeys"} onClose={oe} requestReauth={reauth} onChanged={_} />
      <CaptchaDrawer open={F === "captcha"} onClose={oe} onUpdated={Y} />
      <McpDrawer open={F === "remote-mcp"} onClose={oe} requestReauth={reauth} onUpdated={Y} />
      <HttpSecurityDrawer open={F === "http-security"} onClose={oe} onUpdated={Y} />
      <DomainSplitDrawer open={F === "domain-split"} onClose={oe} />
      <CspDrawer open={F === "csp"} onClose={oe} />
      <SshEncryptionDrawer open={F === "ssh-encryption"} onClose={oe} />
      <RevokeAllDrawer open={open} onClose={() => S(false)} onDone={Y} />
      {dialog}
      {dialog_1}
    </div>
  );
}
export function prefetch(t, n) {
  const s = subviewFromPath(undefined, t.pathname);
  return fetchSecurityPageData(s).catch(() => null);
}
export { SecuritySettingsPage as default };
