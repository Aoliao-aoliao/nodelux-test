import { useRef, useState, useEffect, Fragment } from "react";
import { useBootstrap } from "./app";
import { toast, Dialog } from "./ui-core";
import { Icon } from "./Icon";
import { errorPayload } from "./TerminalPanel";
import { apiFetch, HttpError, describeRequestError } from "./http";
import { BusinessTime } from "./business-time";
import { saveBlob } from "./save-blob";
import "./runtime";
import "./format";
import "./traffic-libs";
// 不去掉首尾的空格和回车：文件名里可以有，去掉就成了另一个文件。手填的路径和名字在填的地方去
const normalizePath = (e) =>
  `/${e}`.replace(/\/+/g, "/").replace(/\/+$/, "") || "/";
const joinPath = (e, t) =>
  normalizePath(`${normalizePath(e)}/${t.replace(/^\/+/, "")}`);
const isValidName = (e) => {
  const t = e.trim();
  return !!t && !t.includes("/") && t !== "." && t !== "..";
};
const parentPath = (path) => normalizePath(path).replace(/\/[^/]+$/, "") || "/";
const baseName = (e) => normalizePath(e).split("/").pop() || "/";
const sortEntries = (e) =>
  [...e].sort(
    (t, r) =>
      Number(r.isDirectory) - Number(t.isDirectory) ||
      t.name.localeCompare(r.name),
  );
function formatSize(size) {
  if (!Number.isFinite(size) || size < 0) {
    return "-";
  }
  if (!size) {
    return "0 B";
  }
  const t = Math.max(
    0,
    Math.min(Math.floor(Math.log(size) / Math.log(1024)), 4),
  );
  const r = size / 1024 ** t;
  return `${r < 10 ? r.toFixed(1) : Math.round(r)} ${["B", "KB", "MB", "GB", "TB"][t]}`;
}
function formatMtime(mtime) {
  if (!mtime) {
    return "-";
  }
  const t = new Date(mtime).getTime();
  return Number.isNaN(t) ? "-" : BusinessTime.dateTimeKey(t).replace("T", " ");
}
function entryIcon(e) {
  if (e.isDirectory) {
    return "folder";
  }
  const t = e.name.split(".").pop()?.toLowerCase() || "";
  if (["js", "ts", "py", "go", "rs", "sh", "bash", "zsh"].includes(t)) {
    return "file-code";
  }
  if (["jpg", "jpeg", "png", "gif", "svg", "webp"].includes(t)) {
    return "file-image";
  }
  if (["conf", "cfg", "ini", "env"].includes(t)) {
    return "file-config";
  }
  if (["zip", "tar", "gz", "bz2", "xz", "7z"].includes(t)) {
    return "package";
  }
  if (
    ["json", "yml", "yaml", "toml", "xml", "md", "txt", "log", "csv"].includes(
      t,
    )
  ) {
    return "file-text";
  }
  return "file";
}
class DirCache {
  constructor() {
    this.entries = new Map();
  }
  get(t) {
    const r = this.entries.get(t);
    if (!r || Date.now() - r.at > 15000) {
      this.entries.delete(t);
      return;
    }
    return r.items;
  }
  set(t, r) {
    this.entries.delete(t);
    this.entries.set(t, {
      at: Date.now(),
      items: r,
    });
    if (this.entries.size > 20) {
      this.entries.delete(this.entries.keys().next().value);
    }
  }
  clear() {
    this.entries.clear();
  }
}
const ROW_HEIGHT = 34;
function visibleRange(e, top, height) {
  const u = Math.ceil(Math.max(height, ROW_HEIGHT * 12) / ROW_HEIGHT) + 16;
  const start = Math.max(0, Math.min(e - u, Math.floor(top / ROW_HEIGHT) - 8));
  return {
    start,
    end: Math.min(e, start + u),
  };
}
const sftpApi = (e, t, r) =>
  `/api/admin/v1/sftp/servers/${encodeURIComponent(e)}/${t}${
    r === undefined
      ? ""
      : `?${new URLSearchParams({
          path: r,
        })}`
  }`;
const MAX_UPLOAD = 50 * 1024 * 1024;
const TOO_LARGE_TEXT = "文件过大（单个文件最大 50MB）";
async function readResult(e, t = "GET") {
  const r = await e.json().catch(() => null);
  if (!e.ok || r?.success !== true) {
    const u = e.status === 413 && !r?.message;
    const message = u
      ? "文件过大，被反向代理拦截（如 Nginx，需调大上传大小限制）"
      : r?.message || r?.error || `请求失败(${e.status})`;
    throw new HttpError(
      message,
      e.status,
      u
        ? {
            ...(r && typeof r === "object" ? r : {}),
            success: false,
            message,
          }
        : r,
      t,
    );
  }
  return r.data;
}
async function postAction(e, t, r, u, method = "POST") {
  return readResult(
    await apiFetch(sftpApi(e, t), {
      signal: r,
      method,
      cache: "no-store",
      body: JSON.stringify(u),
    }),
    method,
  );
}
const listDir = async (sid, t, signal) =>
  readResult(
    await apiFetch(sftpApi(sid, "list", t), {
      signal,
      cache: "no-store",
    }),
  );
const statPath = async (sid, path, r) =>
  readResult(
    await apiFetch(sftpApi(sid, "stat", path), {
      signal: r,
      cache: "no-store",
    }),
  );
const makeDir = (sid, t, r) =>
  postAction(sid, "mkdir", r, {
    path: t,
  });
const renamePath = (sid, oldPath, newPath, u) =>
  postAction(sid, "rename", u, {
    oldPath,
    newPath,
  });
const removePath = (sid, t, r, recursive) =>
  postAction(
    sid,
    "delete",
    r,
    {
      path: t.path,
      isDirectory: t.isDirectory,
      recursive,
    },
    "DELETE",
  );
function toBase64(e) {
  const t = new Uint8Array(e);
  let r = "";
  for (let u = 0; u < t.length; u += 32768) {
    r += String.fromCharCode(...t.subarray(u, u + 32768));
  }
  return btoa(r);
}
async function uploadFile(sid, t, r, u, overwrite) {
  u.throwIfAborted();
  if (r.size > MAX_UPLOAD) {
    throw new Error(TOO_LARGE_TEXT);
  }
  const l = await r.arrayBuffer().catch(() => {
    throw new Error("读不出这个文件（不支持上传文件夹）");
  });
  u.throwIfAborted();
  const g = joinPath(t, r.name);
  await postAction(sid, "upload", u, {
    path: g,
    content: toBase64(l),
    overwrite,
  });
  return g;
}
async function downloadFile(sid, path, r) {
  const u = await apiFetch(sftpApi(sid, "download", path), {
    signal: r,
    cache: "no-store",
  });
  if (!u.ok) {
    await readResult(u);
  }
  const l = await u.blob();
  r.throwIfAborted();
  return l;
}
const BAD_NAME_TEXT = "名称不能包含 /，也不能是 . 或 ..";
// 一步操作等了这么多秒还没有结果，就在状态栏里写明等了多久，不让人对着「正在加载」猜是不是坏了
const SLOW_SECONDS = 10;
function waitingText(text, seconds) {
  if (!seconds || !text.startsWith("正在")) {
    return text;
  }
  // 传文件、删一整个目录本来就可能很久，只写过了多久；别的几步节点都该马上回话
  return /^正在(上传|下载|删除|取消)/.test(text)
    ? `${text}，已经 ${seconds} 秒`
    : `${text}，已经等了 ${seconds} 秒还没有回应。节点卡住的话，40 秒左右会自动停下`;
}
const abortError = () => new DOMException("Aborted", "AbortError");
function actionError(e, t, r = {}) {
  if (
    !(!!e && typeof e === "object" && "kind" in e) &&
    !(e instanceof TypeError)
  ) {
    return {
      kind: "failed",
      message: e instanceof Error && e.message ? e.message : `${t}失败`,
    };
  }
  return describeRequestError(e, t, r);
}
function useSftp(e) {
  const [conflicts, setConflicts] = useState([]); // 已有同名文件，等用户决定覆盖还是跳过
  const t = useRef(e);
  t.current = e;
  const [r, u] = useState("/");
  const l = useRef("/");
  const [g, D] = useState([]);
  const [listed, setListed] = useState(false); // 列表读到过，才能说是空目录
  const [selected, S] = useState(new Set());
  const [status, setStatus] = useState("");
  const [turn, setTurn] = useState(0); // 状态栏每写一句加一：等了多久从这一句写上去算起
  const [waited, setWaited] = useState(0); // 等了多少秒，没到 SLOW_SECONDS 是 0
  const said = useRef(""); // 状态栏上最后一句，重新读列表时接着显示
  const h = (text) => {
    said.current = text;
    setStatus(text);
    setTurn((o) => o + 1);
  };
  const [loading, L] = useState(false);
  const [busy, p] = useState(false);
  const [uploading, I] = useState(false);
  const [info, A] = useState(null);
  const [Q, n] = useState(0);
  const d = useRef(false);
  const b = useRef(new DirCache());
  const v = useRef(null);
  const opening = useRef("/"); // 正在读的是哪个目录
  const x = useRef(null);
  const H = useRef(null);
  const m = (o) => d.current && !o.aborted;
  async function N(o, i) {
    if (!m(o) || (await t.current.prepareSsh(), !m(o))) {
      throw abortError();
    }
    try {
      return await i();
    } catch (error) {
      if (!m(o)) {
        throw abortError();
      }
      if (errorPayload(error).errorCode !== "SSH_CONFIG_MISSING") {
        throw error;
      }
      h("需要 SSH 配置");
      if (!(await t.current.configureSsh(o)) || !m(o)) {
        throw abortError();
      }
      return N(o, i);
    }
  }
  function lt(o) {
    const i = sortEntries(o);
    D(i);
    setListed(true);
    b.current.set(l.current, i);
  }
  function Z(o) {
    D((i) => {
      const c = sortEntries([...i.filter((s) => s.path !== o.path), o]);
      b.current.set(l.current, c);
      return c;
    });
  }
  function et(path) {
    D((i) => {
      const c = i.filter((s) => s.path !== path);
      b.current.set(l.current, c);
      return c;
    });
  }
  function G(o, i, c = {}) {
    const { kind, message } = actionError(o, i, c);
    const y = (c.prefix || "") + message;
    if (kind === "unknown") {
      H.current = `未收到${i}结果，已刷新目录，以当前列表为准`;
    }
    h(y);
    toast(y, kind === "unknown" ? "warning" : "error");
    return y;
  }
  // did 刚做完的那步操作的结果：目录没读成也要一起说，免得以为操作也失败了
  async function navigate(o, i = false, c = "", did = "") {
    if (!d.current || x.current) {
      return;
    }
    v.current?.abort();
    const abortController = new AbortController();
    v.current = abortController;
    const { signal } = abortController;
    const y = normalizePath(o);
    opening.current = y;
    S(new Set());
    L(true);
    h(i ? "正在刷新" : "正在加载");
    try {
      const E = i ? undefined : b.current.get(y);
      const F = E
        ? {
            path: y,
            items: E,
          }
        : await N(signal, () => listDir(e.sid, y, signal));
      if (!m(signal)) {
        return;
      }
      l.current = normalizePath(F.path || y);
      u(l.current);
      lt(F.items || []);
      h(
        c || did
          ? `${c || did}（${F.items.length} 项）`
          : `${F.items.length} 项${F.items.length >= 5000 ? "（太多，只显示前 5000 项）" : ""}${E ? " · 缓存" : ""}`,
      );
    } catch (error) {
      if (
        m(signal) &&
        !(error instanceof DOMException && error.name === "AbortError")
      ) {
        G(error, "加载目录", {
          object: "目录",
          read: true,
          prefix: did && `${did}。`,
        });
      }
    } finally {
      if (v.current === abortController) {
        v.current = null;
        if (d.current) {
          L(false);
        }
      }
    }
  }
  // 做成了返回 true。正在刷新列表时先停下刷新，做完再重新读：手机选完文件回到页面会自动刷新，不能因此把选好的文件丢掉
  async function z(o, i) {
    if (!d.current) {
      return false;
    }
    if (x.current) {
      toast(`上一个操作还没做完，${o.action}没有执行，请稍后再试`, "warning");
      return false;
    }
    if (v.current && opening.current !== l.current) {
      toast(`正在打开别的目录，${o.action}没有执行，请打开后再试`, "warning");
      return false;
    }
    const reload = !!v.current;
    v.current?.abort();
    v.current = null;
    L(false);
    said.current = "";
    const abortController = new AbortController();
    x.current = abortController;
    p(true);
    let done = false;
    try {
      await i(abortController.signal);
      done = true;
    } catch (error) {
      if (
        m(abortController.signal) &&
        !(error instanceof DOMException && error.name === "AbortError")
      ) {
        G(error, o.action, o);
      }
    } finally {
      if (x.current === abortController) {
        x.current = null;
        if (d.current) {
          p(false);
          I(false);
        }
        const s = H.current;
        H.current = null;
        if (s && d.current) {
          navigate(l.current, true, s);
        } else if (reload && d.current) {
          navigate(l.current, true, "", said.current);
        }
      }
    }
    return done;
  }
  async function download(o) {
    await z(
      {
        action: "下载文件",
        object: "文件",
        read: true,
      },
      async (i) => {
        h("正在下载");
        const c = await N(i, () => downloadFile(e.sid, o.path, i));
        if (!m(i)) {
          return;
        }
        saveBlob(c, o.name);
        h("已下载");
      },
    );
  }
  async function upload(o, overwrite = false) {
    if (!o.length) {
      return;
    }
    const existing = [];
    const l_current = l.current;
    await z(
      {
        action: "上传",
      },
      async (c) => {
        I(true);
        b.current.clear();
        let s = 0;
        let why = "";
        h(`正在上传（0 / ${o.length}）`);
        for (const f of o) {
          if (!m(c)) {
            break;
          }
          try {
            const y = await N(c, () => uploadFile(e.sid, l_current, f, c, overwrite));
            if (!m(c)) {
              return;
            }
            s++;
            Z({
              name: f.name,
              path: y,
              isDirectory: false,
              size: f.size,
              mode: null,
              mtime: Date.now(),
              uid: null,
              gid: null,
            });
            h(`正在上传（${s} / ${o.length}）`);
          } catch (error) {
            if (
              !m(c) ||
              (error instanceof DOMException && error.name === "AbortError")
            ) {
              throw error;
            }
            if (!overwrite && errorPayload(error).errorCode === "ALREADY_EXISTS") {
              existing.push(f);
              continue;
            }
            why = G(error, "上传", {
              prefix: `${f.name}：`,
            });
          }
        }
        if (m(c)) {
          h(why ? `上传了 ${s} / ${o.length}，${why}` : `已上传 ${s} / ${o.length}`);
          setConflicts(existing);
        }
      },
    );
  }
  function cancelUpload() {
    H.current = "已取消等待上传结果，已发送的文件可能已写入，目录已刷新";
    x.current?.abort();
    b.current.clear();
    h("正在取消");
  }
  async function mkdir(o) {
    if (!isValidName(o)) {
      toast(BAD_NAME_TEXT, "warning");
      return false;
    }
    const i = joinPath(l.current, o.trim());
    return z(
      {
        action: "创建目录",
      },
      async (c) => {
        h("正在创建目录");
        b.current.clear();
        await N(c, () => makeDir(e.sid, i, c));
        if (m(c)) {
          Z({
            name: baseName(i),
            path: i,
            isDirectory: true,
            size: 0,
            mode: null,
            mtime: Date.now(),
            uid: null,
            gid: null,
          });
          h("已创建");
        }
      },
    );
  }
  async function rename(o, i) {
    if (!i.trim() || i === o.name || i.trim() === o.name) {
      return true;
    }
    if (!isValidName(i)) {
      toast(BAD_NAME_TEXT, "warning");
      return false;
    }
    const c = joinPath(l.current, i.trim());
    return z(
      {
        action: "重命名",
      },
      async (s) => {
        h("正在重命名");
        b.current.clear();
        await N(s, () => renamePath(e.sid, o.path, c, s));
        if (m(s)) {
          et(o.path);
          Z({
            ...o,
            name: baseName(c),
            path: c,
          });
          S(new Set());
          h("已重命名");
        }
      },
    );
  }
  async function remove(o, recursive = false) {
    await z(
      {
        action: "删除",
      },
      async (i) => {
        h("正在删除");
        b.current.clear();
        let c = 0;
        let why = "";
        for (const s of o) {
          if (!m(i)) {
            break;
          }
          try {
            await N(i, () => removePath(e.sid, s, i, recursive));
            if (!m(i)) {
              return;
            }
            c++;
            et(s.path);
            S((f) => {
              const y = new Set(f);
              y.delete(s.path);
              return y;
            });
          } catch (error) {
            if (
              !m(i) ||
              (error instanceof DOMException && error.name === "AbortError")
            ) {
              throw error;
            }
            why = G(error, "删除", {
              prefix: `${s.name}：`,
            });
          }
        }
        if (m(i)) {
          h(why ? `删除了 ${c}/${o.length}，${why}` : `已删除 ${c}/${o.length}`);
        }
      },
    );
  }
  async function showInfo(o) {
    await z(
      {
        action: "读取文件信息",
        object: "文件信息",
        read: true,
      },
      async (i) => {
        h("正在读取文件信息");
        const c = await N(i, () => statPath(e.sid, o.path, i));
        if (m(i)) {
          A({
            ...o,
            ...c,
          });
          h(`${g.length} 项`);
          said.current = ""; // 没有要接着显示的结果
        }
      },
    );
  }
  const working = loading || busy;
  useEffect(() => {
    setWaited(0);
    if (!working) {
      return;
    }
    const began = Date.now();
    const timer = setInterval(() => {
      const s = Math.floor((Date.now() - began) / 5000) * 5; // 五秒变一次：读屏软件会把状态栏的每次变化都念出来
      setWaited(s >= SLOW_SECONDS ? s : 0);
    }, 1000);
    return () => clearInterval(timer);
  }, [working, turn]);
  useEffect(() => {
    d.current = e.active;
    p(false);
    I(false);
    L(false);
    A(null);
    if (e.active && !document.hidden) {
      navigate(l.current, true);
    }
    const o = () => {
      d.current = false;
      if (x.current) {
        toast("离开了文件管理，正在进行的传输已取消", "warning");
      }
      v.current?.abort();
      x.current?.abort();
      v.current = x.current = null;
      b.current.clear();
    };
    const i = () => {
      if (e.active && !document.hidden) {
        navigate(l.current, true);
      }
    };
    const c = (s) => {
      if (s.persisted) {
        n((f) => f + 1);
      }
    };
    document.addEventListener("visibilitychange", i);
    window.addEventListener("pagehide", o);
    window.addEventListener("pageshow", c);
    return () => {
      o();
      document.removeEventListener("visibilitychange", i);
      window.removeEventListener("pagehide", o);
      window.removeEventListener("pageshow", c);
    };
  }, [e.sid, e.active, Q]);
  return {
    path: r,
    items: g,
    listed,
    selected,
    setSelected: S,
    status: waitingText(status, waited),
    loading,
    busy,
    uploading,
    info,
    setInfo: A,
    conflicts,
    setConflicts,
    navigate,
    download,
    upload,
    cancelUpload,
    mkdir,
    rename,
    remove,
    showInfo,
  };
}
function ToolButton({ icon, label, text, disabled, onClick }) {
  return (
    <button
      type="button"
      className="sftp-btn"
      aria-label={label}
      data-tooltip={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} />
      {text}
    </button>
  );
}
function SftpView(e) {
  const t = useSftp(e);
  const [r, u] = useState("/");
  const [l, g] = useState(null);
  const [D, T] = useState("");
  const [deep, setDeep] = useState(false);
  const [S, M] = useState(false);
  const h = useRef(null);
  const U = useRef(null);
  const [L, P] = useState({
    top: 0,
    height: 408,
  });
  const disabled = t.busy || t.loading;
  const $ = t.items.filter((n) => t.selected.has(n.path));
  const { start, end } = visibleRange(t.items.length, L.top, L.height);
  useEffect(() => {
    u(t.path);
    if (h.current) {
      h.current.scrollTop = 0;
    }
    P((n) => ({
      ...n,
      top: 0,
    }));
  }, [t.path]);
  useEffect(() => {
    if (!e.active) {
      g(null);
      M(false);
    }
  }, [e.active]);
  useEffect(() => {
    if (!e.active || !h.current) {
      return;
    }
    const n = new ResizeObserver(() =>
      P((d) => ({
        ...d,
        height: h.current?.clientHeight || 408,
      })),
    );
    n.observe(h.current);
    return () => n.disconnect();
  }, [e.active]);
  function A(n, d) {
    t.setSelected((b) => {
      const v = d || b.has(n.path) ? new Set(b) : new Set();
      if (b.has(n.path)) {
        v.delete(n.path);
      } else {
        v.add(n.path);
      }
      return v;
    });
  }
  async function Q() {
    const n = l;
    if (n?.type === "delete") {
      g(null);
      await t.remove(n.items, deep);
      return;
    }
    // 没成功时对话框留着，填好的名字不丢
    const done =
      n?.type === "rename" ? await t.rename(n.item, D) : await t.mkdir(D);
    if (done) {
      g((cur) => (cur === n ? null : cur));
    }
  }
  return (
    <section
      className="sftp-panel text-13"
      aria-label="文件管理"
      hidden={!e.active}
    >
      <form
        className="sftp-toolbar"
        autoCapitalize="none"
        autoCorrect="off"
        onSubmit={(n) => {
          n.preventDefault();
          t.navigate(r === t.path ? r : r.trim());
        }}
      >
        <ToolButton
          icon="parent-directory"
          label="上级目录"
          disabled={disabled}
          onClick={() => void t.navigate(parentPath(t.path))}
        />
        <ToolButton
          icon="root-directory"
          label="根目录"
          disabled={disabled}
          onClick={() => void t.navigate("/")}
        />
        <ToolButton
          icon="refresh"
          label="刷新"
          disabled={disabled}
          onClick={() => void t.navigate(t.path, true)}
        />
        <input
          className="sftp-path-input"
          aria-label="目录路径"
          value={r}
          onChange={(n) => u(n.target.value)}
          disabled={t.busy}
        />
        <button
          type="submit"
          className="sftp-btn"
          aria-label="跳转"
          data-tooltip="跳转"
          disabled={disabled}
        >
          <Icon name="forward" />
        </button>
      </form>
      <div className="sftp-actions">
        <ToolButton
          icon="upload"
          label="上传文件"
          text="上传"
          disabled={disabled}
          onClick={() => U.current?.click()}
        />
        <ToolButton
          icon="create-folder"
          label="新建目录"
          text="新建目录"
          disabled={disabled}
          onClick={() => {
            T("");
            g({
              type: "mkdir",
            });
          }}
        />
        {$.length > 0 && (
          <ToolButton
            icon="delete"
            label="删除选中"
            text="删除"
            disabled={disabled}
            onClick={() => {
              setDeep(false);
              g({
                type: "delete",
                items: [...$],
              });
            }}
          />
        )}
        {$.length === 1 && (
          <>
            <ToolButton
              icon="rename"
              label="重命名选中"
              text="重命名"
              disabled={disabled}
              onClick={() => {
                T($[0].name);
                g({
                  type: "rename",
                  item: $[0],
                });
              }}
            />
            <ToolButton
              icon="info"
              label="文件信息"
              disabled={disabled}
              onClick={() => void t.showInfo($[0])}
            />
          </>
        )}
        {t.uploading && (
          <button type="button" className="sftp-btn" onClick={t.cancelUpload}>
            取消
          </button>
        )}
        <span className="sftp-status text-11" role="status">
          {t.status}
        </span>
      </div>
      <div
        ref={h}
        className="sftp-file-list"
        data-dragging={S}
        aria-busy={t.loading}
        onScroll={(n) => {
          const scrollTop = n.currentTarget.scrollTop;
          P((b) => ({
            ...b,
            top: scrollTop,
          }));
        }}
        onDragOver={(n) => {
          n.preventDefault();
          if (!t.busy) {
            M(true);
          }
        }}
        onDragLeave={(n) => {
          if (!n.currentTarget.contains(n.relatedTarget)) {
            M(false);
          }
        }}
        onDrop={(n) => {
          n.preventDefault();
          M(false);
          t.upload(Array.from(n.dataTransfer.files));
        }}
      >
        {t.listed && t.items.length === 0 && !t.loading && (
          <div className="sftp-empty">空目录</div>
        )}
        <div
          aria-hidden="true"
          style={{
            height: start * ROW_HEIGHT,
          }}
        />
        {t.items.slice(start, end).map((n) => (
          <div
            className="sftp-file-row"
            data-selected={t.selected.has(n.path)}
            onClick={(d) => {
              if (!disabled) {
                if (n.isDirectory) {
                  t.navigate(n.path);
                } else {
                  A(n, d.ctrlKey || d.metaKey);
                }
              }
            }}
            onDoubleClick={() => {
              if (!disabled && !n.isDirectory) {
                t.download(n);
              }
            }}
            key={n.path}
          >
            <input
              type="checkbox"
              aria-label={`选择 ${n.name}`}
              checked={t.selected.has(n.path)}
              disabled={disabled}
              onClick={(d) => d.stopPropagation()}
              onDoubleClick={(d) => d.stopPropagation()}
              onChange={() => A(n, true)}
            />
            <Icon name={entryIcon(n)} />
            <button
              type="button"
              className="sftp-file-name"
              data-directory={n.isDirectory}
              data-tooltip={n.path}
              disabled={disabled}
              onKeyDown={(d) => {
                if (d.key === "Enter" && !n.isDirectory) {
                  d.preventDefault();
                  t.download(n);
                }
              }}
            >
              {n.name}
            </button>
            <span className="sftp-size text-11">
              {n.isDirectory ? "-" : formatSize(n.size)}
            </span>
            <span className="sftp-mode text-11">{n.mode || "-"}</span>
            <span className="sftp-time text-11">{formatMtime(n.mtime)}</span>
            <button
              type="button"
              className="sftp-row-download"
              aria-label="下载"
              data-tooltip="下载"
              disabled={disabled || n.isDirectory}
              data-hidden={n.isDirectory}
              onClick={(d) => {
                d.stopPropagation();
                t.download(n);
              }}
              onDoubleClick={(d) => d.stopPropagation()}
            >
              <Icon name="download" />
            </button>
          </div>
        ))}
        <div
          aria-hidden="true"
          style={{
            height: (t.items.length - end) * ROW_HEIGHT,
          }}
        />
      </div>
      <input
        ref={U}
        type="file"
        aria-label="上传文件"
        hidden
        multiple
        onChange={(n) => {
          const d = Array.from(n.target.files || []);
          n.target.value = "";
          t.upload(d);
        }}
      />
      {e.active && l && (
        <Dialog
          title={
            l.type === "delete"
              ? `删除 ${l.items.length} 个项目？`
              : l.type === "mkdir"
                ? "新建目录"
                : "重命名"
          }
          onClose={() => g(null)}
        >
          <form
            className="sftp-dialog-form"
            autoCapitalize="none"
            autoCorrect="off"
            onSubmit={(n) => {
              n.preventDefault();
              Q();
            }}
          >
            {l.type === "delete" ? (
              <>
                <p className="whitespace-pre-line break-words">{`将删除：${l.items.map((n) => n.name).join("、")}
删除后无法恢复`}</p>
                {l.items.some((n) => n.isDirectory) && (
                  <label className="mt-2 flex items-start gap-2">
                    <input type="checkbox" className="mt-1" checked={deep} onChange={(n) => setDeep(n.target.checked)} />
                    <span>连同目录里的内容一起删除（不勾选只能删除空目录）</span>
                  </label>
                )}
              </>
            ) : (
              <label>
                {l.type === "mkdir" ? "目录名称:" : "新名称:"}
                <input
                  className="sftp-path-input"
                  data-dialog-autofocus
                  value={D}
                  onChange={(n) => T(n.target.value)}
                  required
                />
              </label>
            )}
            <div className="sftp-dialog-actions">
              <button
                type="button"
                className="ds-dialog-button"
                onClick={() => g(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="ds-dialog-button"
                disabled={l.type !== "delete" && (disabled || !D.trim())}
                aria-busy={(l.type !== "delete" && t.busy) || undefined}
              >
                {l.type === "delete"
                  ? "删除"
                  : l.type === "mkdir"
                    ? t.busy
                      ? "正在新建…"
                      : "新建"
                    : t.busy
                      ? "正在重命名…"
                      : "重命名"}
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {e.active && t.conflicts.length > 0 && (
        <Dialog title={`${t.conflicts.length} 个文件已存在`} onClose={() => t.setConflicts([])}>
          <div className="sftp-dialog-form">
            <p className="break-words">{`这里已经有同名文件：${t.conflicts.map((n) => n.name).join("、")}。覆盖后原来的内容无法恢复。`}</p>
            <div className="sftp-dialog-actions">
              <button type="button" className="ds-dialog-button" onClick={() => t.setConflicts([])}>
                跳过
              </button>
              <button
                type="button"
                className="ds-dialog-button"
                onClick={() => {
                  const n = t.conflicts;
                  t.setConflicts([]);
                  t.upload(n, true);
                }}
              >
                覆盖
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {e.active && t.info && (
        <Dialog title="文件信息" onClose={() => t.setInfo(null)}>
          <dl className="sftp-info text-13">
            <dt>名称</dt>
            <dd>{t.info.name}</dd>
            <dt>路径</dt>
            <dd>{t.info.path}</dd>
            <dt>大小</dt>
            <dd>{formatSize(t.info.size)}</dd>
            <dt>权限</dt>
            <dd>{t.info.mode || "-"}</dd>
            <dt>修改时间</dt>
            <dd>{formatMtime(t.info.mtime)}</dd>
            <dt>UID / GID</dt>
            <dd>
              {t.info.uid ?? "-"}
              {" / "}
              {t.info.gid ?? "-"}
            </dd>
          </dl>
        </Dialog>
      )}
    </section>
  );
}
function SftpPanel(e) {
  const { viewer } = useBootstrap();
  if (viewer.admin) {
    return <SftpView {...e} key={e.sid} />;
  }
  return null;
}
export { SftpPanel as default };
