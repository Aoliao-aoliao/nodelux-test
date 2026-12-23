import { useRef, useState, useEffect, Fragment, Suspense, lazy } from "react";
import { StateLines } from "./State";
import { onPluginsChange, isPluginOn, VAULT_PLUGIN, useBootstrap } from "./app";
import { Dialog, toast } from "./ui-core";
import { Icon } from "./Icon";
import {
  describeRequestError,
  HttpError,
  fetchJSON,
  getWsTicket,
} from "./http";
import { availableWidth } from "./available-width";
import { BusinessTime } from "./business-time";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
function requestErrorText(O, T, unknown) {
  if (
    !(O && typeof O === "object" && "kind" in O) &&
    !(O instanceof TypeError)
  ) {
    if (O instanceof Error && O.message) {
      return O.message;
    }
    return `${T}失败`;
  }
  return describeRequestError(O, T, {
    overrides: {
      unknown,
    },
  }).message;
}
function SshVaultDialog({ draft, vault, onClose, onSave, onClear }) {
  const M = useRef(null);
  const [R, r] = useState(draft.authType);
  const [o, h] = useState(false);
  const [u, n] = useState("");
  const [d, _] = useState(vault.unlocked);
  const v = useRef(true);
  const c = () =>
    M.current?.querySelectorAll("[data-secret]").forEach((t) => {
      t.value = "";
    });
  useEffect(() => {
    v.current = true;
    const M_current = M.current;
    const a = () =>
      M_current?.querySelectorAll("[data-secret]").forEach((f) => {
        f.value = "";
      });
    window.addEventListener("pagehide", a);
    return () => {
      v.current = false;
      a();
      window.removeEventListener("pagehide", a);
    };
  }, []);
  async function i() {
    if (o || !M.current?.reportValidity()) {
      return;
    }
    const t = new FormData(M.current);
    const a = {
      host: String(t.get("host") || "").trim(),
      port: Number(t.get("port")) || 22,
      username: String(t.get("username") || "").trim(),
      authType: R,
    };
    const f =
      R === "password"
        ? {
            password: String(t.get("password") || ""),
          }
        : {
            privateKey: String(t.get("privateKey") || ""),
            passphrase: String(t.get("passphrase") || ""),
          };
    const p = t.get("saveVault") === "on";
    for (const g of [
      "password",
      "privateKey",
      "passphrase",
      "vaultPassword",
      "vaultConfirm",
    ]) {
      t.delete(g);
    }
    c();
    h(true);
    n("");
    try {
      await onSave(a, f, p);
      if (v.current) {
        onClose();
      }
    } catch (error) {
      if (v.current) {
        n(
          requestErrorText(
            error,
            "保存连接信息",
            "未收到保存结果，连接信息可能已保存，可重新保存或直接连接",
          ),
        );
      }
    } finally {
      f.password = f.privateKey = f.passphrase = "";
      if (v.current) {
        h(false);
        _(vault.unlocked);
      }
    }
  }
  async function s() {
    const t = M.current?.elements.namedItem("vaultPassword");
    const a = M.current?.elements.namedItem("vaultConfirm");
    let f = t?.value || "";
    let p = a?.value || "";
    if (t) {
      t.value = "";
    }
    if (a) {
      a.value = "";
    }
    if (f.length < 6) {
      p = "";
      f = "";
      n("保险箱口令至少 6 个字符");
      return;
    }
    if (!vault.exists() && f !== p) {
      p = "";
      f = "";
      n("两次输入的口令不一致");
      return;
    }
    p = "";
    h(true);
    n("");
    try {
      await vault.unlock(f);
      if (v.current) {
        _(vault.unlocked);
      }
    } catch (error) {
      if (v.current) {
        // 自己抛的错写了原因；口令不对时是浏览器解密报的错
        n(
          error?.name === "Error"
            ? error.message
            : "口令错误或本地保险箱数据已损坏",
        );
      }
    } finally {
      f = "";
      if (v.current) {
        h(false);
      }
    }
  }
  const onKeyDown = (t) => {
    if (t.key === "Enter") {
      t.preventDefault();
      s();
    }
  };
  return (
    <Dialog
      title="SSH 连接设置（一次性）"
      description="节点未配置 SSH 时，可填写临时连接信息用于终端与命令执行；信息保存在主控内存中，30 分钟后失效。"
      onClose={() => {
        c();
        onClose();
      }}
      busy={o}
    >
      <form
        ref={M}
        className="terminal-settings"
        autoComplete="off"
        onSubmit={(t) => {
          t.preventDefault();
          i();
        }}
      >
        <fieldset disabled={o}>
          <div className="terminal-settings-grid">
            <label>
              主机
              <input
                name="host"
                defaultValue={draft.host}
                placeholder="example.com"
                required
              />
            </label>
            <label>
              端口
              <input
                name="port"
                type="number"
                min="1"
                max="65535"
                defaultValue={draft.port}
                required
              />
            </label>
            <label>
              用户名
              <input
                name="username"
                defaultValue={draft.username || "root"}
                placeholder="root"
                required
              />
            </label>
          </div>
          <label>
            认证方式
            <select
              value={R}
              onChange={(t) => {
                c();
                r(t.target.value);
              }}
            >
              <option value="password">密码</option>
              <option value="privateKey">私钥</option>
            </select>
          </label>
          {R === "password" ? (
            <label>
              密码
              <input
                name="password"
                type="password"
                data-secret
                autoComplete="new-password"
              />
            </label>
          ) : (
            <>
              <label>
                私钥
                <textarea
                  name="privateKey"
                  data-secret
                  rows={5}
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                />
              </label>
              <label>
                私钥口令（可选）
                <input
                  name="passphrase"
                  data-secret
                  type="password"
                  autoComplete="new-password"
                />
              </label>
            </>
          )}
          {!vault.disabled && (
            <div className="terminal-vault">
              <p className="text-theme-secondary text-13">
                {d ? "本地保险箱：已解锁" : "本地保险箱：未解锁"}
              </p>
              {d ? (
                <label className="terminal-vault-choice">
                  <input name="saveVault" type="checkbox" />
                  保存到本地保险箱
                </label>
              ) : (
                <>
                  <label>
                    保险箱口令（至少 6 个字符）
                    <input
                      name="vaultPassword"
                      onKeyDown={onKeyDown}
                      data-secret
                      type="password"
                      autoComplete="new-password"
                    />
                  </label>
                  {!vault.exists() && (
                    <label>
                      再次输入保险箱口令
                      <input
                        name="vaultConfirm"
                        onKeyDown={onKeyDown}
                        data-secret
                        type="password"
                        autoComplete="new-password"
                      />
                    </label>
                  )}
                  <button type="button" onClick={() => void s()}>
                    解锁本地保险箱
                  </button>
                </>
              )}
            </div>
          )}
          {u && (
            <p role="alert" className="text-theme-error">
              {u}
            </p>
          )}
          <div className="terminal-actions">
            <button type="submit" className="terminal-primary">
              保存并连接
            </button>
            <button
              type="button"
              onClick={async () => {
                c();
                h(true);
                try {
                  await onClear();
                  if (v.current) {
                    onClose();
                  }
                } catch (error) {
                  if (v.current) {
                    n(
                      requestErrorText(
                        error,
                        "清除临时配置",
                        "未收到结果，临时配置可能已清除，可重新清除",
                      ),
                    );
                  }
                } finally {
                  if (v.current) {
                    h(false);
                  }
                }
              }}
            >
              清除临时配置
            </button>
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
}
const WEBSSH_API = "/api/admin/v1/ai/webssh";
const serverApi = (O) => `${WEBSSH_API}/servers/${encodeURIComponent(O)}`;
async function websshRequest(O, signal, method = "GET", V) {
  const I = await fetchJSON(O, {
    method,
    signal,
    cache: "no-store",
    ...(V === undefined
      ? {}
      : {
          body: JSON.stringify(V),
        }),
  });
  if (!I.success) {
    throw new HttpError(I.message || I.error || "请求失败", 200, I);
  }
  return I.data;
}
const fetchSshHints = (O, T) => websshRequest(`${serverApi(O)}/ssh-hints`, T);
const createSessionSsh = (O, ssh, W) =>
  websshRequest(`${serverApi(O)}/session-ssh`, W, "POST", {
    ssh,
    ttlSec: 1800,
  });
const clearSessionSsh = (O, T) =>
  websshRequest(`${serverApi(O)}/session-ssh`, T, "DELETE");
const installTmux = (O, T) =>
  websshRequest(`${serverApi(O)}/tmux/install`, T, "POST", {});
const runOneShot = (sid, T, W) =>
  websshRequest(`${WEBSSH_API}/execute`, W, "POST", {
    sid,
    command: T,
    timeoutMs: 60000,
    source: "ui-terminal-oneshot",
  });
function errorPayload(O) {
  if (O instanceof HttpError && O.payload && typeof O.payload === "object") {
    return O.payload;
  }
  return {};
}
function partialOutput(O) {
  const T = errorPayload(O);
  const T_data = T.data;
  if (
    !T_data ||
    typeof T_data !== "object" ||
    (!T_data.stdout && !T_data.stderr && T.errorCode !== "SSH_TIMEOUT")
  ) {
    return null;
  }
  return {
    stdout: T_data.stdout ?? "",
    stderr: T_data.stderr ?? "",
    exitCode: typeof T_data.exitCode === "number" ? T_data.exitCode : null,
  };
}
const SSH_READY_MARKER = "*** SSH CONNECTION ESTABLISHED ***";
const backoffDelay = (O, T = Math.random()) =>
  Math.min(30000, Math.min(30000, 1000 * 2 ** O) * (1 + T * 0.3));
const tmuxSessionName = (O) =>
  `nodelux-${O.trim()
    .replace(/[^a-zA-Z0-9_.-]/g, "-")
    .slice(0, 48)}`;
function websshUrl(O, cols, rows, V) {
  const I = new URLSearchParams({
    cols: String(cols),
    rows: String(rows),
  });
  if (V) {
    I.set("tmuxSession", tmuxSessionName(O));
  }
  return `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/api/admin/v1/ai/webssh/servers/${encodeURIComponent(O)}/ws?${I}`;
}
class SshConnection {
  constructor(T) {
    this.callbacks = T;
    this.socket = null;
    this.attempts = 0;
    this.active = true;
    this.stopped = true;
    this.disposed = false;
    this.pendingRetry = false;
    this.retryPreparing = false;
    this.url = "";
    this.shellReady = false;
    this.epoch = 0;
  }
  setNextTmuxSession(T) {
    if (!this.url) {
      return;
    }
    const W = new URL(this.url);
    if (W.searchParams.has("tmuxSession")) {
      W.searchParams.set("tmuxSession", T);
    }
    this.url = W.toString();
  }
  setNextTicket(T) {
    if (!this.url) {
      return;
    }
    const W = new URL(this.url);
    if (T) {
      W.searchParams.set("ds_ws_ticket", T);
    } else {
      W.searchParams.delete("ds_ws_ticket");
    }
    this.url = W.toString();
  }
  get running() {
    return !this.stopped && !this.disposed;
  }
  get connected() {
    return this.socket?.readyState === 1;
  }
  get ready() {
    return this.connected && this.shellReady;
  }
  setActive(T) {
    this.active = T;
    if (T) {
      if (this.pendingRetry && !this.retry) {
        this.schedule();
      }
    } else if (this.retry) {
      clearTimeout(this.retry);
      this.retry = undefined;
      this.attempts = Math.max(0, this.attempts - 1);
    }
  }
  connect(T) {
    if (!this.disposed) {
      this.disconnect();
      this.stopped = false;
      this.attempts = 0;
      this.url = T;
      this.open();
    }
  }
  heartbeatOff() {
    clearInterval(this.ping);
    clearTimeout(this.pong);
    this.ping = undefined;
    this.pong = undefined;
  }
  detach() {
    this.heartbeatOff();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      socket.close();
    }
  }
  open() {
    if (this.stopped || this.disposed) {
      return;
    }
    this.pendingRetry = false;
    this.callbacks.status("正在连接");
    this.shellReady = false;
    let T;
    try {
      T = new WebSocket(this.url);
    } catch {
      this.schedule();
      return;
    }
    this.socket = T;
    T.onopen = () => {
      if (this.socket === T) {
        this.callbacks.status("正在登录服务器");
        this.callbacks.opened();
        this.ping = setInterval(() => {
          if (this.connected) {
            this.send(
              JSON.stringify({
                type: "ping",
              }),
            );
            clearTimeout(this.pong);
            this.pong = setTimeout(() => {
              this.heartbeatOff();
              T.close(4001, "heartbeat_timeout");
            }, 10000);
          }
        }, 25000);
      }
    };
    T.onmessage = (W) => {
      if (this.socket !== T) {
        return;
      }
      const V = String(W.data || "");
      let I = null;
      try {
        const M = JSON.parse(V);
        if (M && typeof M === "object") {
          I = M;
        }
      } catch {}
      if (I?.type === "pong") {
        clearTimeout(this.pong);
        this.pong = undefined;
        return;
      }
      if (I?.type === "WEBSSH_MODE") {
        this.callbacks.control(I);
        return;
      }
      if (
        I &&
        ["SSH_CONFIG_MISSING", "TMUX_MISSING", "WEBSSH_DISABLED"].includes(I.error || I.errorCode || "")
      ) {
        this.disconnect();
        this.callbacks.control(I);
        return;
      }
      if (!this.shellReady && V.includes(SSH_READY_MARKER)) {
        this.shellReady = true;
        this.attempts = 0;
        this.pendingRetry = false;
        this.callbacks.status("已连接");
      }
      this.callbacks.text(V);
    };
    T.onerror = () => {
      if (this.socket === T) {
        this.callbacks.status("连接异常");
      }
    };
    T.onclose = (W) => {
      if (this.socket === T) {
        this.detach();
        if (!this.stopped && W.code !== 1008 && W.code !== 1000) {
          this.schedule();
        } else {
          this.stopped = true;
          this.callbacks.status("已断开");
        }
      }
    };
  }
  schedule() {
    if (
      this.stopped ||
      this.disposed ||
      ((this.pendingRetry = true),
      !this.active || this.retry || this.retryPreparing)
    ) {
      return;
    }
    if (this.attempts >= 10) {
      this.pendingRetry = false;
      this.stopped = true;
      this.callbacks.status("已重连 10 次仍未连接，可使用左上角“连接”重新连接");
      return;
    }
    const T = backoffDelay(this.attempts++);
    this.callbacks.status(
      `连接断开，${Math.round(T / 1000)} 秒后第 ${this.attempts} 次重连，终端内容保留`,
    );
    const epoch = this.epoch;
    this.retry = setTimeout(async () => {
      this.retry = undefined;
      this.retryPreparing = true;
      let V = false;
      try {
        V = this.callbacks.beforeReconnect
          ? await this.callbacks.beforeReconnect()
          : true;
      } catch {
      } finally {
        if (epoch === this.epoch) {
          this.retryPreparing = false;
        }
      }
      if (!(
        epoch !== this.epoch ||
        this.disposed ||
        this.stopped ||
        !this.active
      )) {
        if (V) {
          this.open();
        } else {
          this.schedule();
        }
      }
    }, T);
  }
  send(T) {
    if (this.connected) {
      this.socket.send(T);
    }
  }
  resize(cols, rows) {
    this.send(
      JSON.stringify({
        cols,
        rows,
      }),
    );
  }
  disconnect() {
    ++this.epoch;
    this.retryPreparing = false;
    this.stopped = true;
    this.pendingRetry = false;
    clearTimeout(this.retry);
    this.retry = undefined;
    this.detach();
    this.callbacks.status("已断开");
  }
  dispose() {
    this.disconnect();
    this.disposed = true;
  }
}
function createTerminal(O, T) {
  const term = new Terminal({
    cursorBlink: true,
    allowTransparency: true,
    fontSize: 13,
    fontFamily:
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
    scrollback: 1000,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(
    new WebLinksAddon((M, R) => {
      const r = new URL(R, location.href);
      if (r.protocol === "https:" || r.protocol === "http:") {
        window.open(r.href, "_blank", "noopener,noreferrer");
      }
    }),
  );
  term.open(O);
  const I = term.onData(T);
  return {
    term,
    fit,
    dispose() {
      I.dispose();
      setTimeout(() => term.dispose());
    },
  };
}
function terminalTheme(term, T, theme) {
  const V = getComputedStyle(T);
  const canvasElement = document.createElement("canvas");
  canvasElement.width = canvasElement.height = 1;
  const M = canvasElement.getContext("2d", {
    willReadFrequently: true,
  });
  const R = (s) => {
    if (!M || /^(#[\da-f]{3,8}|rgba?\([\d.,\s]+\))$/i.test(s)) {
      return s;
    }
    M.clearRect(0, 0, 1, 1);
    M.fillStyle = s;
    M.fillRect(0, 0, 1, 1);
    const [e, t, a, f] = M.getImageData(0, 0, 1, 1).data;
    return `rgba(${e}, ${t}, ${a}, ${f / 255})`;
  };
  const r = (s) => R(V.getPropertyValue(s).trim());
  const o =
    theme === "auto"
      ? R(V.backgroundColor)
      : r(theme === "dark" ? "--ds-bg-dark" : "--ds-surface");
  const h =
    theme === "auto"
      ? R(V.color)
      : r(theme === "dark" ? "--ds-surface" : "--ds-bg-dark");
  const u = r("--error-color");
  const n = r("--success-color");
  const d = r("--warning-color");
  const _ = r("--info-color");
  const v = r("--accent-color");
  const c = r("--chart-line-6");
  const i = {
    background: o,
    foreground: h,
    cursor: h,
    cursorAccent: o,
    selectionBackground: r("--accent-light-color"),
    black: o,
    white: h,
    red: u,
    green: n,
    yellow: d,
    blue: _,
    magenta: v,
    cyan: c,
    brightBlack: r("--secondary-text-color"),
    brightWhite: h,
    brightRed: u,
    brightGreen: n,
    brightYellow: d,
    brightBlue: _,
    brightMagenta: v,
    brightCyan: c,
  };
  canvasElement.width = canvasElement.height = 0;
  term.options.theme = i;
}
const VAULT_KEY = "nodelux_ssh_vault_v1";
const VAULT_UNLOCK_KEY = "nodelux_ssh_vault_unlock_v1";
const bytesToBase64 = (O) =>
  btoa(Array.from(O, (T) => String.fromCharCode(T)).join(""));
const base64ToBytes = (O) => Uint8Array.from(atob(O), (T) => T.charCodeAt(0));
const kdfParams = {
  hash: "SHA-256",
  iterations: 200000,
};
class SshVault {
  constructor() {
    this.key = null;
    this.pkg = null;
    this.data = null;
    this.revision = "";
    this.epoch = 0;
    this.off = false;
  }
  get disabled() {
    return this.off;
  }
  disable() {
    this.off = true;
    this.lock();
  }
  exists() {
    try {
      return !!localStorage.getItem(VAULT_KEY);
    } catch {
      return false;
    }
  }
  get unlocked() {
    return !!this.key;
  }
  async unlock(T) {
    if (this.off) {
      throw new Error("本地保险箱插件已停用");
    }
    const epoch = this.epoch;
    if (!crypto.subtle) {
      throw new Error("本地保险箱需要用 https 打开后台才能用");
    }
    const V = localStorage.getItem(VAULT_KEY) || "";
    const I = V ? JSON.parse(V) : null;
    if (I && (I.version !== 1 || !I.ciphertext || !I.salt || !I.iv)) {
      throw new Error("本地保险箱数据已损坏");
    }
    const salt = I
      ? base64ToBytes(I.salt)
      : crypto.getRandomValues(new Uint8Array(16));
    const R = I?.kdfParams || kdfParams;
    const r = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(T),
      "PBKDF2",
      false,
      ["deriveKey"],
    );
    const o = await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt,
        hash: R.hash || kdfParams.hash,
        iterations: R.iterations || kdfParams.iterations,
      },
      r,
      {
        name: "AES-GCM",
        length: 256,
      },
      false,
      ["encrypt", "decrypt"],
    );
    const h = I
      ? JSON.parse(
          new TextDecoder().decode(
            await crypto.subtle.decrypt(
              {
                name: "AES-GCM",
                iv: base64ToBytes(I.iv),
              },
              o,
              base64ToBytes(I.ciphertext),
            ),
          ),
        )
      : {
          version: 1,
          entries: {},
          updatedAt: new Date().toISOString(),
        };
    if (
      !h.entries ||
      typeof h.entries !== "object" ||
      Array.isArray(h.entries)
    ) {
      throw new Error("本地保险箱数据已损坏");
    }
    if (epoch === this.epoch) {
      this.key = o;
      this.data = h;
      this.revision = V;
      this.pkg = I || {
        version: 1,
        salt: bytesToBase64(salt),
        iv: "",
        ciphertext: "",
        kdfParams,
        entriesMeta: [],
        updatedAt: h.updatedAt,
      };
    }
  }
  async importLegacyUnlock() {
    if (this.off) {
      return;
    }
    let T = "";
    try {
      T = sessionStorage.getItem(VAULT_UNLOCK_KEY) || "";
    } catch {
      return;
    }
    if (T) {
      try {
        await this.unlock(T);
      } catch {
        this.lock();
      } finally {
        T = "";
      }
    }
  }
  read(T) {
    if (this.off || !this.key) {
      return null;
    }
    let W;
    try {
      W = localStorage.getItem(VAULT_KEY) || "";
    } catch {
      this.lock();
      return null;
    }
    if (W !== this.revision) {
      this.lock();
      return null;
    }
    const V = this.data?.entries[`sid:${T.trim()}`];
    if (V) {
      return {
        ...(V.password
          ? {
              password: V.password,
            }
          : {}),
        ...(V.privateKey
          ? {
              privateKey: V.privateKey,
              passphrase: V.passphrase || "",
            }
          : {}),
      };
    }
    return null;
  }
  async write(T, W) {
    if (this.off) {
      throw new Error("本地保险箱插件已停用");
    }
    if (!this.key || !this.pkg || !this.data) {
      throw new Error("本地保险箱尚未解锁");
    }
    const epoch = this.epoch;
    const updatedAt = new Date().toISOString();
    const password = W.password || "";
    const privateKey = (W.privateKey || "")
      .replace(
        /\r\n/g,
        `
`,
      )
      .trim();
    if (!password.trim() && !privateKey) {
      throw new Error("请先在当前表单输入密码或私钥，再保存到本地");
    }
    const r = {
      authType:
        password && privateKey
          ? "mixed"
          : privateKey
            ? "privateKey"
            : "password",
      password,
      privateKey,
      passphrase: (privateKey && W.passphrase) || "",
      sid: T.trim(),
      draftFingerprint: "",
      updatedAt,
    };
    const o = {
      ...this.data,
      version: 1,
      updatedAt,
      entries: {
        ...this.data.entries,
        [`sid:${T.trim()}`]: r,
      },
    };
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const u = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
      },
      this.key,
      new TextEncoder().encode(JSON.stringify(o)),
    );
    if (epoch !== this.epoch) {
      return;
    }
    if ((localStorage.getItem(VAULT_KEY) || "") !== this.revision) {
      this.lock();
      throw new Error("本地保险箱已更新，请重新解锁");
    }
    const n = {
      ...this.pkg,
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(u)),
      updatedAt,
      entriesMeta: Object.entries(o.entries).map(([key, v]) => ({
        key,
        authType: v.authType,
        sid: v.sid,
        draftFingerprint: v.draftFingerprint,
        updatedAt: v.updatedAt,
      })),
    };
    const d = JSON.stringify(n);
    localStorage.setItem(VAULT_KEY, d);
    this.pkg = n;
    this.data = o;
    this.revision = d;
  }
  lock() {
    ++this.epoch;
    this.key = null;
    this.data = null;
    this.pkg = null;
    this.revision = "";
  }
}
class OutputBuffer {
  constructor() {
    this.records = [];
  }
  add(T, W) {
    const V = [
      W.stdout,
      W.stderr
        ? `[stderr]
${W.stderr}`
        : "",
    ].filter(Boolean).join(`
`);
    const I = V ? V.split(/\r?\n/) : [];
    const M = (r) => {
      if (r.length > 2000) {
        return `${r.slice(0, 2000)}…`;
      }
      return r;
    };
    const R = {
      id: crypto.randomUUID(),
      command: T,
      exitCode: W.exitCode,
      time: new Date().toISOString(),
      totalLines: I.length,
      head: I.slice(0, 200).map(M),
      tail: I.slice(Math.max(200, I.length - 200)).map(M),
    };
    for (
      this.records.push(R);
      this.records.length > 50 ||
      this.records.reduce(
        (acc, record) =>
          acc +
          record.command.length +
          [...record.head, ...record.tail].reduce(
            (acc_1, item) => acc_1 + item.length,
            0,
          ),
        0,
      ) > 2000000;
    ) {
      this.records.shift();
    }
    return R;
  }
  get(T = "last") {
    if (T === "last") {
      return this.records.at(-1);
    }
    return this.records.find((W) => W.id === T);
  }
  list() {
    return [...this.records];
  }
  query(T, W, V) {
    const I = this.get(T);
    if (!I) {
      return {
        ok: false,
        content: "",
        coverage: "",
      };
    }
    const M = Math.max(1, Math.floor(W) || 1);
    const R = Math.min(I.totalLines, Math.max(M, Math.floor(V) || M));
    const r = I.totalLines - I.tail.length + 1;
    const o = [];
    let h = false;
    for (let u = M; u <= R; u++) {
      if (u <= I.head.length) {
        o.push(I.head[u - 1]);
      } else if (u >= r) {
        o.push(I.tail[u - r]);
      } else if (!h) {
        o.push("[...该行不在本地缓存（输出已截断）...]");
        h = true;
      }
    }
    return {
      ok: true,
      content: o.join(`
`),
      coverage:
        I.totalLines > I.head.length + I.tail.length
          ? `本地缓存已截断，仅保留 1-${I.head.length} 与 ${r}-${I.totalLines} 行`
          : `可用范围：1-${I.totalLines}`,
    };
  }
  clear() {
    this.records = [];
  }
}
const THEME_MODE_KEY = "nodelux:terminal:websshThemeMode:v1";
const SIDEBAR_WIDTH_KEY = "nodelux:terminal-agent:sidebarWidth:v1";
function readLocal(O) {
  try {
    return localStorage.getItem(O) || "";
  } catch {
    return "";
  }
}
function writeLocal(O, T) {
  try {
    localStorage.setItem(O, T);
  } catch {}
}
function readThemeMode() {
  const O = readLocal(THEME_MODE_KEY);
  if (O === "light" || O === "dark") {
    return O;
  }
  return "auto";
}
function normalizeSshDraft(O) {
  return {
    host: String(O.host || ""),
    port: Number(O.port) || 22,
    username: String(O.username || ""),
    authType: O.authType === "privateKey" ? "privateKey" : "password",
  };
}
function readSshDraft(O) {
  try {
    return normalizeSshDraft(
      JSON.parse(readLocal(`nodelux:terminal:sshDraft:v1:${O}`)) || {},
    );
  } catch {
    return normalizeSshDraft({});
  }
}
function saveSshDraft(O, T) {
  writeLocal(
    `nodelux:terminal:sshDraft:v1:${O}`,
    JSON.stringify(normalizeSshDraft(T)),
  );
}
function useTerminalSession(sid, active, theme) {
  const host = useRef(null);
  const I = useRef({
    active,
    theme,
  });
  I.current = {
    active,
    theme,
  };
  const controller = useRef(null);
  const [R, r] = useState(0);
  const [status, h] = useState("未连接");
  const [error, n] = useState("");
  const [mode, _] = useState("");
  const [source, c] = useState("");
  const [settings, s] = useState(false);
  const [tmuxMissing, f] = useState(false);
  const [tmuxPrompt, g] = useState(null);
  const [runStarted, S] = useState(0);
  const [busy, E] = useState(false);
  const [draft, w] = useState(() => readSshDraft(sid));
  const [A] = useState(() => {
    const j = new SshVault();
    if (!isPluginOn(VAULT_PLUGIN)) {
      j.disable();
    }
    return j;
  });
  useEffect(
    () =>
      onPluginsChange(() => {
        if (!isPluginOn(VAULT_PLUGIN)) {
          A.disable();
        }
      }),
    [A],
  );
  const [H] = useState(() => new OutputBuffer());
  function q() {
    let j = false;
    let B = false;
    let m = false;
    let b = 0;
    let y = true;
    let L = "";
    let N = 0;
    let G = 0;
    let X = "";
    let J = Promise.resolve();
    const x = (K) => {
      const Z = J.then(() => {
        if (!F()) {
          throw new DOMException("Aborted", "AbortError");
        }
        return K();
      });
      J = Z.catch(() => {});
      return Z;
    };
    let C;
    let P;
    const abortController = new AbortController();
    const F = () => !j && !abortController.signal.aborted;
    const abortController_signal = abortController.signal;
    const ee = createTerminal(host.current, (K) => se.send(K));
    const { term, fit } = ee;
    const requestFit = (K = false) => {
      clearTimeout(C);
      if (!(!F() || !I.current.active || document.hidden)) {
        C = setTimeout(() => {
          if (
            !F() ||
            !I.current.active ||
            document.hidden ||
            !host.current?.clientWidth ||
            !host.current.clientHeight
          ) {
            return;
          }
          const { cols, rows } = term;
          fit.fit();
          if (K || cols !== term.cols || rows !== term.rows) {
            se.resize(term.cols, term.rows);
          }
        }, 80);
      }
    };
    const control = (K) => {
      if (!F()) {
        return;
      }
      if (K.type === "WEBSSH_MODE") {
        _(K.mode === "tmux" ? "tmux" : "");
        f(K.tmuxAvailable === false);
        c(
          K.authSource === "server"
            ? "凭据来源：服务器编辑页保存的认证"
            : K.authSource === "session"
              ? X || "凭据来源：一次性连接信息（30 分钟内有效）"
              : "",
        );
        requestFit(true);
        return;
      }
      _("");
      c("");
      const Z = K.errorCode || K.error;
      if (Z === "WEBSSH_DISABLED") {
        h("网页终端已关闭，可在「安全与访问 → 远程操作」开启");
        s(false);
      } else if (Z === "SSH_CONFIG_MISSING") {
        h("需要 SSH 配置");
        s(true);
      } else if (Z === "TMUX_MISSING") {
        y = false;
        h("需要 tmux");
        f(true);
        g("missing");
      } else {
        n(K.message || K.error || "请求失败");
      }
    };
    const se = new SshConnection({
      status: (K) => {
        if (F()) {
          h(K);
          if (K !== "已连接") {
            _("");
            c("");
          }
        }
      },
      text: (K) => {
        if (F()) {
          term.write(K);
        }
      },
      control,
      beforeReconnect: async () => {
        try {
          if (!F() || !se.running) {
            return false;
          }
          await _e();
          se.setNextTicket(await getWsTicket());
          return F();
        } catch (err) {
          const Z = errorPayload(err);
          if (Z.errorCode === "WEBSSH_DISABLED") {
            se.disconnect();
            be(err, "连接终端");
            return false;
          }
          throw err;
        }
      },
      opened: () => {
        requestFit(true);
        clearTimeout(P);
        P = setTimeout(() => requestFit(true), 250);
        if (I.current.active && !document.hidden) {
          term.focus();
        }
      },
    });
    se.setActive(I.current.active);
    const be = (K, Z, te) => {
      if (!F()) {
        return;
      }
      const ae = errorPayload(K);
      if (
        ae.errorCode === "SSH_CONFIG_MISSING" ||
        ae.errorCode === "WEBSSH_DISABLED"
      ) {
        control(ae);
      } else {
        const he = describeRequestError(K, Z, te);
        if (he.kind === "canceled") {
          return;
        }
        const ge = K?.payload?.message;
        const xe =
          ((he.kind === "failed" || he.kind === "rejected") &&
          typeof ge === "string" &&
          /^[^：:\n]{1,16}失败[：:]/.test(ge.trim())
            ? ge.trim()
            : "") || he.message;
        n(xe);
        toast(xe, he.kind === "unknown" ? "warning" : "error");
      }
    };
    let Se = null;
    const De = A.importLegacyUnlock();
    let me = null;
    const le = () => {
      if (Se) {
        return Promise.resolve();
      }
      return (
        me ||
        ((me = (async () => {
          await De;
          if (!F()) {
            return;
          }
          let K;
          try {
            K = await fetchSshHints(sid, abortController_signal);
          } catch (err) {
            const ae = errorPayload(err);
            const he = err instanceof HttpError ? err.status : 0;
            if (
              abortController_signal.aborted ||
              he === 401 ||
              he === 403 ||
              ae.errorCode
            ) {
              throw err;
            }
            K = {
              host: "",
              port: 22,
              username: "root",
              suggestedAuth: "password",
              hasCredential: false,
            };
          }
          if (!F()) {
            return;
          }
          Se = K;
          const Z = readSshDraft(sid);
          w({
            host: Z.host || K.host,
            port: Z.host ? Z.port : K.port,
            username: Z.username || K.username || "root",
            authType: Z.host ? Z.authType : K.suggestedAuth,
          });
        })().finally(() => {
          me = null;
        })),
        me)
      );
    };
    function _e() {
      return x(async () => {
        await le();
        if (!F() || N > Date.now() || G > Date.now()) {
          return;
        }
        const K = A.read(sid);
        if (!K || (!K.password && !K.privateKey)) {
          return;
        }
        const Z = readSshDraft(sid);
        const te = {
          host: Z.host || Se?.host || "",
          port: Z.host ? Z.port : Se?.port || 22,
          username: Z.username || Se?.username || "root",
        };
        if (te.host) {
          try {
            const ae = await createSessionSsh(
              sid,
              {
                ...te,
                ...K,
              },
              abortController_signal,
            );
            if (!F()) {
              return;
            }
            G = Date.parse(ae.expiresAt) || Date.now() + 1800000;
            X = "凭据来源：本浏览器的本地 SSH 保险箱";
          } finally {
            K.password = K.privateKey = K.passphrase = "";
          }
        }
      });
    }
    async function connect() {
      if (!F() || B || se.connected) {
        return;
      }
      const K = ++b;
      B = true;
      h("正在连接");
      n("");
      try {
        const Z = getWsTicket().catch(() => "");
        await le();
        if (!F() || K !== b) {
          return;
        }
        await _e();
        if (!F() || K !== b) {
          return;
        }
        if (host.current?.clientWidth && host.current.clientHeight) {
          fit.fit();
        }
        const ae = new URL(websshUrl(sid, term.cols, term.rows, y));
        if (y && L) {
          ae.searchParams.set("tmuxSession", L);
        }
        const he = await Z;
        if (!F() || K !== b) {
          return;
        }
        if (he) {
          ae.searchParams.set("ds_ws_ticket", he);
        }
        se.connect(ae.toString());
      } catch (err) {
        if (F() && K === b) {
          h("连接异常");
          be(err, "连接终端", {
            read: true,
            overrides: {
              network: "无法连接主控，终端未连接",
            },
          });
        }
      } finally {
        if (K === b) {
          B = false;
        }
      }
    }
    const disconnect = () => {
      ++b;
      B = false;
      se.disconnect();
      clearTimeout(P);
      clearTimeout(C);
    };
    const Ee = new ResizeObserver(() => requestFit());
    Ee.observe(host.current);
    const updateTheme = () => {
      if (F() && host.current) {
        terminalTheme(term, host.current, I.current.theme);
      }
    };
    const we = new MutationObserver(updateTheme);
    we.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-glass"],
    });
    updateTheme();
    const ve = () => {
      if (document.hidden) {
        clearTimeout(C);
        clearTimeout(P);
      } else {
        requestFit(true);
        updateTheme();
      }
    };
    document.addEventListener("visibilitychange", ve);
    const dispose = () => {
      if (!j) {
        j = true;
        ++b;
        abortController.abort();
        se.dispose();
        clearTimeout(C);
        clearTimeout(P);
        Ee.disconnect();
        we.disconnect();
        document.removeEventListener("visibilitychange", ve);
        window.removeEventListener("pagehide", re);
        ee.dispose();
        H.clear();
        A.lock();
      }
    };
    const re = () => {
      dispose();
      E(false);
      S(0);
      s(false);
      g(null);
    };
    window.addEventListener("pagehide", re);
    connect();
    return {
      term,
      connect,
      disconnect,
      dispose,
      requestFit,
      updateTheme,
      prepareAuth: _e,
      running: () => B || se.running,
      active(K) {
        se.setActive(K);
        requestFit(true);
        if (K && !document.hidden) {
          term.focus();
        }
        if (K && !B && !se.running && !se.connected) {
          connect();
        }
      },
      async save(K, Z, te, ae = true) {
        if (!se.connected) {
          disconnect();
        }
        await x(async () => {
          await le();
          if (!F()) {
            return;
          }
          const he = !Z.password && !Z.privateKey;
          const ge = he ? A.read(sid) || {} : Z;
          try {
            if (te) {
              await A.write(sid, ge);
            }
            if (!F()) {
              return;
            }
            const Te = await createSessionSsh(
              sid,
              {
                host: K.host,
                port: K.port,
                username: K.username,
                ...ge,
              },
              abortController_signal,
            );
            if (!F()) {
              return;
            }
            const xe = Date.parse(Te.expiresAt) || Date.now() + 1800000;
            N = he ? 0 : xe;
            G = he ? xe : 0;
            X = he
              ? "凭据来源：本浏览器的本地 SSH 保险箱"
              : "凭据来源：终端「连接设置」中的一次性信息";
            saveSshDraft(sid, K);
            w(K);
          } finally {
            ge.password = ge.privateKey = ge.passphrase = "";
          }
        });
        if (F() && ae) {
          disconnect();
          await connect();
        }
      },
      async clear() {
        if (!se.connected) {
          disconnect();
        }
        await x(async () => {
          await clearSessionSsh(sid, abortController_signal);
          if (F()) {
            N = 0;
            G = 0;
            X = "";
            disconnect();
          }
        });
      },
      async install(K) {
        if (!F()) {
          return;
        }
        const se_ready = se.ready;
        E(true);
        if (!se_ready) {
          h("正在安装 tmux");
        }
        let te = false;
        try {
          await _e();
          const ae = await installTmux(sid, abortController_signal);
          if (F()) {
            te = true;
            y = true;
            f(false);
            toast(ae.bin ? `tmux 已安装：${ae.bin}` : "tmux 已安装", "success");
          }
        } catch (err) {
          if (F()) {
            const he = String(errorPayload(err).errorCode || "");
            const ge = {
              TMUX_SUDO_REQUIRED:
                "原因：当前 SSH 用户非 root，且 sudo -n 不可用（不是免密 sudo）。",
              TMUX_SUDO_MISSING:
                "原因：目标服务器没有 sudo，且当前 SSH 用户非 root。",
              TMUX_PKG_MANAGER_MISSING:
                "原因：未检测到 apt-get/dnf/yum/apk/opkg，无法自动安装。",
              TMUX_INSTALL_FAILED:
                "原因：安装命令已执行但 tmux 仍不可用（仓库/网络/包缺失/系统差异）。",
            };
            const { message } = describeRequestError(err, "安装 tmux", {
              overrides: {
                unknown: "未收到安装结果，tmux 可能已安装，请重新连接确认",
              },
            });
            n(
              [message, ge[he]].filter(Boolean).join(`

`),
            );
          }
        } finally {
          if (F()) {
            E(false);
            g(null);
            if (K) {
              y = te;
              disconnect();
              connect();
            } else {
              h(se_ready ? "已连接" : te ? "未连接" : "tmux 安装失败");
            }
          }
        }
      },
      fallback() {
        y = false;
        g(null);
        disconnect();
        connect();
      },
      async run(K) {
        if (!F() || m || !K.trim()) {
          return false;
        }
        m = true;
        S(Date.now());
        E(true);
        n("");
        try {
          await _e();
          if (!F()) {
            return;
          }
          const Z = await runOneShot(sid, K.trim(), abortController_signal);
          if (F()) {
            H.add(K, Z);
            writeOneShotResult(term, K, Z);
            requestFit();
            if (!se.running) {
              h("未连接");
            }
            return true;
          }
          return undefined;
        } catch (err) {
          const te = partialOutput(err);
          if (F() && te) {
            H.add(K, te);
            writeOneShotResult(term, K, te, false);
            requestFit();
          }
          be(err, "执行命令", {
            overrides: {
              unknown:
                "未收到执行结果，命令可能已在服务器上运行，请先查看终端输出，确认后再重试",
            },
          });
          return false;
        } finally {
          m = false;
          if (F()) {
            S(0);
            E(false);
            if (I.current.active && !document.hidden) {
              term.focus();
            }
          }
        }
      },
    };
  }
  useEffect(() => {
    const j = q();
    controller.current = j;
    return () => {
      j.dispose();
      controller.current = null;
    };
  }, [sid, R]);
  useEffect(() => {
    const j = (B) => {
      if (B.persisted) {
        r((m) => m + 1);
      }
    };
    window.addEventListener("pageshow", j);
    return () => window.removeEventListener("pageshow", j);
  }, []);
  useEffect(() => {
    controller.current?.active(active);
    if (!active) {
      s(false);
      g(null);
    }
  }, [active]);
  useEffect(() => {
    controller.current?.updateTheme();
  }, [theme]);
  return {
    host,
    controller,
    status,
    error,
    mode,
    source,
    settings,
    setSettings: s,
    tmuxMissing,
    tmuxPrompt,
    setTmuxPrompt: g,
    busy,
    runStarted,
    draft,
    vault: A,
    history: H,
  };
}
function writeOneShotResult(term, T, W, V = true) {
  const I = (M) =>
    M.replace(
      /\r?\n/g,
      `\r
`,
    );
  term.write(`\r
\x1B[2m${BusinessTime.format(Date.now(), { year: undefined, month: undefined, day: undefined, second: "2-digit" })} 单条命令\x1B[0m \x1B[1m$ ${I(T)}\x1B[0m\r
`);
  if (W.stdout) {
    term.write(`${I(W.stdout)}\r\n`);
  }
  if (W.stderr) {
    term.write(`${I(W.stderr)}\r\n`);
  }
  if (V) {
    if (W.exitCode === null) {
      term.write(`\x1B[2m[已结束，未取得退出码]\x1B[0m\r
`);
    } else {
      term.write(`${W.exitCode === 0 ? "\x1B[2m" : "\x1B[33m"}[已结束，退出码 ${W.exitCode}]\x1B[0m\r
`);
    }
  }
}
const SftpPanel = lazy(() => import("./SftpPanel"));
function ToolbarButton({ icon, label, onClick, pressed, desktop }) {
  return (
    <button
      type="button"
      className={`terminal-action${desktop ? " terminal-desktop-only" : ""}`}
      aria-label={label}
      data-tooltip={label}
      aria-pressed={pressed}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  );
}
function RunningTimer({ startedAt, active }) {
  const [W, V] = useState(0);
  useEffect(() => {
    let M;
    const R = () => V(Math.max(0, Math.round((Date.now() - startedAt) / 1000)));
    const r = () => {
      clearInterval(M);
      if (active && !document.hidden) {
        R();
        M = setInterval(R, 400);
      }
    };
    r();
    document.addEventListener("visibilitychange", r);
    return () => {
      clearInterval(M);
      document.removeEventListener("visibilitychange", r);
    };
  }, [startedAt, active]);
  const I = W < 60 ? `${W}s` : `${Math.floor(W / 60)}m${W % 60}s`;
  return (
    <span>
      {"运行中 · 已用时 "}
      {I}
    </span>
  );
}
const QUICK_COMMANDS = [
  "uname -a",
  "uptime",
  "df -h",
  "free -m",
  "ss -lntp | head -n 50",
  "systemctl --failed --no-pager",
];
function TerminalWorkspace({ sid, active, nodeContext }) {
  const [V, I] = useState(readThemeMode);
  const M = useTerminalSession(sid, active, V);
  const R = useRef(null);
  const r = "terminal";
  const [h, u] = useState(false);
  const n = useRef(false);
  if (h) {
    n.current = true;
  }
  const d = useRef(null);
  const configureSsh = (B) => {
    if (B.aborted) {
      return Promise.resolve(false);
    }
    d.current?.(false);
    return new Promise((resolve) => {
      const b = (L) => {
        B.removeEventListener("abort", y);
        if (d.current === b) {
          d.current = null;
        }
        resolve(L);
      };
      const y = () => b(false);
      d.current = b;
      B.addEventListener("abort", y, {
        once: true,
      });
      M.setSettings(true);
    });
  };
  useEffect(
    () => () => {
      d.current?.(false);
    },
    [],
  );
  const [v, c] = useState(() => availableWidth() > 1024);
  const [p, g] = useState(false);
  const [l, S] = useState("");
  const k = useRef(null);
  const E = useRef(Number(readLocal(SIDEBAR_WIDTH_KEY)) || 0);
  const D = useRef(0);
  const w = useRef(false);
  const A = M.controller.current?.running() || false;
  const H = (B) => {
    const R_current = R.current;
    if (R_current) {
      E.current = Math.max(
        280,
        Math.min(R_current.clientWidth * 0.8, B || R_current.clientWidth * 0.4),
      );
      R_current.style.setProperty(
        "--terminal-sidebar-width",
        `${Math.round(E.current)}px`,
      );
    }
  };
  useEffect(() => {
    const B = () => {
      const R_current = R.current;
      c(availableWidth() > 1024);
      if (!R_current || !active) {
        return;
      }
      document.body.classList.toggle(
        "ds-terminal-fit",
        availableWidth() > 1024,
      );
      if (availableWidth() <= 1024) {
        g(false);
      }
      if (availableWidth() > 1024 && !p && window.scrollY) {
        window.scrollTo(0, 0);
      }
      H(E.current);
      const y = p ? 0 : Math.max(0, R_current.getBoundingClientRect().top);
      const L = window.visualViewport?.height || window.innerHeight;
      R_current.style.setProperty(
        "--terminal-height",
        `${Math.max(360, L - y - 8)}px`,
      );
      M.controller.current?.requestFit(true);
    };
    if (!active) {
      g(false);
    }
    B();
    window.addEventListener("resize", B);
    window.visualViewport?.addEventListener("resize", B);
    document.body.classList.toggle(
      "ds-terminal-fit",
      active && availableWidth() > 1024,
    );
    document.body.classList.toggle("ds-terminal-zen", active && p);
    const m = (b) => {
      if (!(
        !active ||
        document.querySelector('[role="dialog"]') ||
        availableWidth() <= 1024
      )) {
        if (b.key === "F11") {
          b.preventDefault();
          g((y) => !y);
        } else if (b.key === "Escape" && p) {
          b.preventDefault();
          g(false);
        }
      }
    };
    document.addEventListener("keydown", m);
    return () => {
      window.removeEventListener("resize", B);
      window.visualViewport?.removeEventListener("resize", B);
      document.removeEventListener("keydown", m);
      document.body.classList.remove("ds-terminal-fit", "ds-terminal-zen");
      w.current = false;
    };
  }, [active, p]);
  useEffect(() => {
    if (p) {
      D.current = E.current;
      H(Math.max(420, E.current));
    } else if (D.current) {
      H(D.current);
      D.current = 0;
    }
  }, [p]);
  useEffect(() => {
    M.controller.current?.requestFit(true);
  }, [h, r]);
  const q = () => {
    const B = V === "auto" ? "light" : V === "light" ? "dark" : "auto";
    I(B);
    writeLocal(THEME_MODE_KEY, B);
  };
  const j = async () => {
    if (M.busy || !l.trim()) {
      return;
    }
    const B = l;
    if (await M.controller.current?.run(B)) {
      S((m) => {
        if (m === B) {
          return "";
        }
        return m;
      });
    }
  };
  return (
    <div
      ref={R}
      className="terminal-workspace card glass-card"
      data-zen={p}
      data-mobile-pane={r}
      data-narrow={!v}
    >
      <div className="terminal-topbar">
        {M.error && (
          <p className="terminal-error text-13" role="alert">
            {M.error}
          </p>
        )}
      </div>
      <div className="terminal-workbench">
        <section id="node-terminal-left" className="terminal-left">
          <header className="terminal-pane-header">
            <div className="terminal-connection text-13">
              <div
                className="terminal-conn-group"
                data-variant={
                  M.status === "已连接"
                    ? "ok"
                    : /异常|失败|不可用/.test(M.status)
                      ? "bad"
                      : M.status === "未连接" || M.status === "已断开"
                        ? "idle"
                        : "warn"
                }
              >
                <span className="terminal-conn-status" role="status">
                  {M.status}
                </span>
                {M.mode && <span className="terminal-conn-mode">{M.mode}</span>}
                <button
                  type="button"
                  className="terminal-conn-action"
                  onClick={() => {
                    if (A) {
                      return M.controller.current?.disconnect();
                    }
                    M.controller.current?.connect();
                  }}
                >
                  {A ? "断开" : "连接"}
                </button>
              </div>
              {M.tmuxMissing && (
                <button
                  type="button"
                  className="terminal-tmux-install"
                  disabled={M.busy}
                  data-tooltip="通过 SSH 自动安装；root 直接安装，非 root 需要免密 sudo（sudo -n）"
                  onClick={() => M.setTmuxPrompt("install")}
                >
                  安装 tmux
                </button>
              )}
              {M.runStarted > 0 && (
                <RunningTimer startedAt={M.runStarted} active={active} />
              )}
            </div>
            <div className="terminal-tools">
              <ToolbarButton
                icon="folder"
                label="文件管理"
                pressed={h}
                onClick={() => u((B) => !B)}
              />
              <ToolbarButton
                icon="settings"
                label="连接设置"
                onClick={() => M.setSettings(true)}
              />
              {M.source && (
                <ToolbarButton
                  icon="shield-check"
                  label={M.source}
                  onClick={() => M.setSettings(true)}
                />
              )}
              <ToolbarButton
                icon={
                  V === "auto"
                    ? "theme-system"
                    : V === "light"
                      ? "theme-light"
                      : "theme-dark"
                }
                label={`终端配色：${V === "auto" ? "自动" : V === "light" ? "浅色" : "深色"}`}
                onClick={q}
              />
              <ToolbarButton
                icon="clear"
                label="清屏"
                onClick={() => M.controller.current?.term.clear()}
              />
              <ToolbarButton
                desktop
                icon="fullscreen"
                label={p ? "退出全屏（ESC）" : "全屏（F11/ESC）"}
                pressed={p}
                onClick={() => g((B) => !B)}
              />
            </div>
          </header>
          <div className="terminal-screen-area">
            <div ref={M.host} className="terminal-xterm" hidden={h} />
            {n.current && (
              <Suspense
                fallback={
                  h ? (
                    <div className="terminal-placeholder" aria-label="文件管理">
                      <StateLines count={4} className="p-4" />
                    </div>
                  ) : null
                }
              >
                <SftpPanel
                  sid={sid}
                  active={active && h}
                  prepareSsh={async () => {
                    await M.controller.current?.prepareAuth();
                  }}
                  configureSsh={configureSsh}
                />
              </Suspense>
            )}
          </div>
          <form
            className="terminal-oneshot"
            aria-label="单条命令"
            onSubmit={(B) => {
              B.preventDefault();
              j();
            }}
          >
            <select
              aria-label="常用命令"
              value=""
              onChange={(B) => {
                S(B.target.value);
                k.current?.focus();
              }}
            >
              <option value="">常用命令</option>
              {QUICK_COMMANDS.map((children) => (
                <option key={children}>{children}</option>
              ))}
            </select>
            <input
              ref={k}
              aria-label="单条命令"
              value={l}
              maxLength={8000}
              autoComplete="off"
              placeholder="输入一条命令直接运行，结果显示在上方终端"
              onChange={(B) => S(B.target.value)}
            />
            <button
              type="submit"
              className="terminal-primary"
              disabled={M.busy || !l.trim()}
            >
              运行
            </button>
          </form>
        </section>
      </div>
      {active && M.settings && (
        <SshVaultDialog
          draft={M.draft}
          vault={M.vault}
          onClose={() => {
            d.current?.(false);
            M.setSettings(false);
          }}
          onSave={async (...B) => {
            await M.controller.current?.save(...B, !d.current);
            d.current?.(true);
          }}
          onClear={async () => {
            await M.controller.current?.clear();
          }}
        />
      )}
      {active && M.tmuxPrompt && (
        <Dialog
          title="安装 tmux"
          busy={M.busy}
          onClose={() => {
            if (M.tmuxPrompt === "missing") {
              return M.controller.current?.fallback();
            }
            return M.setTmuxPrompt(null);
          }}
          footer={
            <>
              <button
                type="button"
                className="ds-dialog-button"
                disabled={M.busy}
                onClick={() => {
                  if (M.tmuxPrompt === "missing") {
                    return M.controller.current?.fallback();
                  }
                  return M.setTmuxPrompt(null);
                }}
              >
                {M.tmuxPrompt === "missing" ? "不安装，直接连接" : "取消"}
              </button>
              <button
                type="button"
                className="ds-dialog-button"
                disabled={M.busy}
                onClick={() =>
                  void M.controller.current?.install(M.tmuxPrompt === "missing")
                }
              >
                {M.tmuxPrompt === "missing" ? "安装并重连" : "开始安装"}
              </button>
            </>
          }
        >
          <p className="whitespace-pre-line">
            {M.tmuxPrompt === "missing"
              ? `目标服务器未安装 tmux，可通过 SSH 自动安装。
root 直接安装，非 root 需要免密 sudo（sudo -n）`
              : `通过 SSH 自动安装 tmux。
root 直接安装，非 root 需要免密 sudo（sudo -n）`}
          </p>
        </Dialog>
      )}
    </div>
  );
}
function TerminalPanel(O) {
  const { viewer, stat } = useBootstrap();
  if (viewer.admin) {
    if (stat.websshEnabled) {
      return <TerminalWorkspace {...O} key={O.sid} />;
    }
    return <p role="status">网页终端已关闭，可在「安全与访问 → 远程操作」开启</p>;
  }
  return null;
}
const TerminalPanelModule = Object.freeze(
  Object.defineProperty(
    {
      __proto__: null,
      default: TerminalPanel,
    },
    Symbol.toStringTag,
    {
      value: "Module",
    },
  ),
);
export { TerminalPanelModule, errorPayload, readLocal, writeLocal };
