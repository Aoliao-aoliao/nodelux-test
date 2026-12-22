"use strict";
// Nodelux 插件运行器：每个插件一个 Node 进程。面板经 fd 3（面板→插件）/ fd 4（插件→面板）按行交换 JSON 报文，
// 报文格式（插件协议 2）：{ t: "req"|"res"|"cancel"|"evt", id, gen, method, params, result, error, name, data }。
// 插件代码只经 ctx 与系统交互：不能 require 有副作用的内置模块（fs、http、child_process…），不能用全局 fetch，
// 只能引用自己包里的文件。真正的隔离靠面板启动时加的 --permission（Node 权限模型），这里的拦截是为了给出看得懂的提示。stdout / stderr 由面板收进日志（来源 plugin:<id>）。

const fs = require("fs");
const path = require("path");
const Module = require("module");
const net = require("net");
const readline = require("readline");

const boot = JSON.parse(process.env.NLX_PLUGIN || "{}");
delete process.env.NLX_PLUGIN;
const { id, dir, main, gen } = boot;
const limits = Object.assign({ timeoutMs: 15000, maxInflight: 64, maxMessageBytes: 1024 * 1024, maxEventQueue: 256 }, boot.limits || {});

// ---------- 错误 ----------

class PluginError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = "PluginError";
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}
function toWire(error) {
  const code = error && typeof error.code === "string" && error.code ? error.code : "PLUGIN_INTERNAL_ERROR";
  const message = error && typeof error.message === "string" ? error.message : String(error);
  const w = { code, message };
  if (error && error.details !== undefined) w.details = error.details;
  return w;
}
function fromWire(w) {
  return new PluginError((w && w.code) || "PLUGIN_INTERNAL_ERROR", (w && w.message) || "插件调用失败", w && w.details);
}

// ---------- 通道 ----------

const out = fs.createWriteStream(null, { fd: 4 });
function sendLine(text) {
  out.write(text + "\n");
}

const handlers = new Map();
const pending = new Map();
const incoming = new Map();
const eventListeners = new Set();
let nextId = 1;
let closed = false;

function encode(msg) {
  const text = JSON.stringify(msg);
  if (text === undefined) throw new PluginError("PLUGIN_MESSAGE_INVALID", "报文不能序列化");
  if (Buffer.byteLength(text, "utf8") > limits.maxMessageBytes) {
    throw new PluginError("PLUGIN_MESSAGE_TOO_LARGE", `报文超过 ${Math.floor(limits.maxMessageBytes / 1024)} KiB，请分页`);
  }
  return text;
}
function post(msg) {
  if (closed) return false;
  let text;
  try {
    text = encode(msg);
  } catch (error) {
    if (msg.t === "res") {
      sendLine(JSON.stringify({ t: "res", id: msg.id, gen, error: toWire(error) }));
      return true;
    }
    throw error;
  }
  sendLine(text);
  return true;
}
function postQuietly(msg) {
  try {
    return post(msg);
  } catch (_) {
    return false;
  }
}

function request(method, params, options = {}) {
  if (closed) return Promise.reject(new PluginError("PLUGIN_CHANNEL_CLOSED", "通道已关闭"));
  if (pending.size >= limits.maxInflight) {
    return Promise.reject(new PluginError("PLUGIN_BACKPRESSURE", `在途请求已达上限 ${limits.maxInflight}`));
  }
  const rid = nextId++;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : limits.timeoutMs;
  return new Promise((resolve, reject) => {
    const entry = { resolve, reject, timer: null, canceled: false };
    entry.timer = setTimeout(() => {
      entry.canceled = true;
      postQuietly({ t: "cancel", id: rid, gen });
      reject(new PluginError("PLUGIN_TIMEOUT", `${method} 超过 ${timeoutMs}ms 未响应`));
    }, timeoutMs);
    if (entry.timer.unref) entry.timer.unref();
    if (options.signal) {
      if (options.signal.aborted) {
        clearTimeout(entry.timer);
        return reject(new PluginError("PLUGIN_CANCELED", `${method} 已取消`));
      }
      options.signal.addEventListener(
        "abort",
        () => {
          if (entry.canceled || !pending.has(rid)) return;
          entry.canceled = true;
          clearTimeout(entry.timer);
          postQuietly({ t: "cancel", id: rid, gen });
          reject(new PluginError("PLUGIN_CANCELED", `${method} 已取消`));
        },
        { once: true }
      );
    }
    pending.set(rid, entry);
    try {
      post({ t: "req", id: rid, gen, method: String(method), params: params === undefined ? {} : params });
    } catch (error) {
      clearTimeout(entry.timer);
      pending.delete(rid);
      reject(error);
    }
  });
}

function handle(method, fn) {
  if (typeof fn !== "function") throw new TypeError("处理函数必须是函数");
  handlers.set(String(method), fn);
  return () => handlers.delete(String(method));
}

async function runIncoming(msg) {
  const rid = msg.id;
  if (incoming.size >= limits.maxInflight) {
    postQuietly({ t: "res", id: rid, gen, error: toWire(new PluginError("PLUGIN_BACKPRESSURE", `处理中的请求已达上限 ${limits.maxInflight}`)) });
    return;
  }
  const fn = handlers.get(msg.method);
  if (!fn) {
    postQuietly({ t: "res", id: rid, gen, error: toWire(new PluginError("PLUGIN_METHOD_UNKNOWN", `插件没有提供 ${msg.method}`)) });
    return;
  }
  const controller = new AbortController();
  incoming.set(rid, controller);
  try {
    const result = await fn(msg.params === undefined ? {} : msg.params, { signal: controller.signal, method: msg.method });
    if (closed) return;
    if (controller.signal.aborted) {
      postQuietly({ t: "res", id: rid, gen, error: toWire(new PluginError("PLUGIN_CANCELED", "已取消")) });
      return;
    }
    postQuietly({ t: "res", id: rid, gen, result: result === undefined ? null : result });
  } catch (error) {
    if (closed) return;
    postQuietly({ t: "res", id: rid, gen, error: controller.signal.aborted ? toWire(new PluginError("PLUGIN_CANCELED", "已取消")) : toWire(error) });
  } finally {
    incoming.delete(rid);
  }
}

function receive(text) {
  if (closed) return;
  let msg = null;
  try {
    msg = JSON.parse(text);
  } catch (_) {
    return;
  }
  if (!msg || typeof msg !== "object" || msg.gen !== gen) return;
  switch (msg.t) {
    case "req":
      if (Number.isInteger(msg.id) && typeof msg.method === "string") void runIncoming(msg);
      return;
    case "res": {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (entry.canceled) return;
      if (msg.error) entry.reject(fromWire(msg.error));
      else entry.resolve(msg.result);
      return;
    }
    case "cancel": {
      const c = incoming.get(msg.id);
      if (c) c.abort();
      return;
    }
    case "evt":
      for (const fn of eventListeners) {
        try {
          fn({ name: msg.name, data: msg.data });
        } catch (_) {
          /* 单个监听出错不影响其他 */
        }
      }
      return;
    default:
  }
}

// ---------- ctx ----------

function createContext() {
  const timerHandlers = new Map();
  const running = new Set();
  const toolHandlers = new Map();
  const listeners = new Map();
  let httpHandler = null;
  const invoke = (method, params, options) => request(method, params || {}, options);
  const logAt = (level) => (message, meta) => {
    invoke("log", { level, message: String(message), meta: meta === undefined ? undefined : meta }).catch(() => {});
  };
  const log = { debug: logAt("debug"), info: logAt("info"), warn: logAt("warn"), error: logAt("error") };
  const errText = (e) => (e && e.message ? e.message : String(e));

  function dispatch(name, data) {
    const set = listeners.get(name);
    if (!set) return;
    for (const fn of set) {
      Promise.resolve()
        .then(() => fn(data))
        .catch((e) => log.error(`事件「${name}」处理失败`, { message: errText(e) }));
    }
  }
  eventListeners.add(async (event) => {
    if (!event) return;
    if (event.name === "timer") {
      const name = event.data && event.data.name;
      const h = timerHandlers.get(name);
      if (!h || running.has(name)) return;
      running.add(name);
      try {
        await h();
      } catch (e) {
        log.error(`定时处理「${name}」失败`, { message: errText(e) });
      } finally {
        running.delete(name);
      }
      return;
    }
    dispatch(event.name, event.data);
  });
  handle("plugin.tool.run", async (params, { signal }) => {
    const name = params && params.name;
    const fn = toolHandlers.get(name);
    if (!fn) throw new PluginError("PLUGIN_TOOL_UNHANDLED", `插件没有登记工具 ${name} 的处理函数`);
    const result = await fn(params.args || {}, { dryRun: params.dryRun === true, signal });
    return result === undefined ? null : result;
  });
  handle("plugin.http.request", async (params, { signal }) => {
    if (!httpHandler) throw new PluginError("PLUGIN_HTTP_UNHANDLED", "插件没有登记后台接口处理函数");
    const res = await httpHandler(params, { signal });
    if (!res || typeof res !== "object") return { status: 204, json: null };
    return { status: Number.isInteger(res.status) ? res.status : 200, json: res.json === undefined ? null : res.json };
  });
  function on(name, fn) {
    if (typeof fn !== "function") throw new TypeError("监听函数必须是函数");
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(fn);
    return () => {
      const set = listeners.get(name);
      if (set) set.delete(fn);
    };
  }
  const collection = (name) =>
    Object.freeze({
      get: (key) => invoke("storage.get", { collection: name, key }),
      insert: (key, value, o) => invoke("storage.insert", { collection: name, key, value, sid: o && o.sid }),
      put: (key, value, o) => invoke("storage.put", { collection: name, key, value, sid: o && o.sid }),
      update: (key, value, o) => invoke("storage.update", { collection: name, key, value, expectedVersion: o && o.expectedVersion, sid: o && o.sid }),
      delete: (key, o) => invoke("storage.delete", { collection: name, key, expectedVersion: o && o.expectedVersion }),
      list: (o) => invoke("storage.list", Object.assign({ collection: name }, o || {})),
      count: (o) => invoke("storage.count", Object.assign({ collection: name }, o || {}))
    });
  return Object.freeze({
    id,
    log,
    settings: Object.freeze({
      get: () => invoke("settings.get"),
      getWithRevision: () => invoke("settings.getWithRevision"),
      set: (value, o) => invoke("settings.set", { value, expectedRevision: o && o.expectedRevision }),
      onChange: (fn) => on("settings.changed", (d) => fn(d && d.settings))
    }),
    timers: Object.freeze({
      every(name, intervalMs, handler) {
        if (typeof handler !== "function") return Promise.reject(new TypeError("handler 必须是函数"));
        timerHandlers.set(String(name), handler);
        return invoke("timers.every", { name: String(name), intervalMs });
      },
      clear(name) {
        timerHandlers.delete(String(name));
        return invoke("timers.clear", { name: String(name) });
      }
    }),
    storage: Object.freeze({ collection }),
    secrets: Object.freeze({
      set: (name, value) => invoke("secrets.set", { name, value }),
      get: (name) => invoke("secrets.get", { name }),
      status: (name) => invoke("secrets.status", { name }),
      delete: (name) => invoke("secrets.delete", { name })
    }),
    nodes: Object.freeze({
      list: (o) => invoke("nodes.list", o || {}),
      get: (sid) => invoke("nodes.get", { sid }),
      onRemoved: (fn) => on("nodes.removed", fn),
      onUpdated: (fn) => on("nodes.updated", fn)
    }),
    metrics: Object.freeze({
      traffic: (o) => invoke("metrics.traffic", o || {}),
      uptime: (o) => invoke("metrics.uptime", o || {})
    }),
    notify: (eventKey, title, text) => invoke("notify.send", { event: eventKey, title, text }),
    tools: Object.freeze({
      handle(name, fn) {
        if (typeof fn !== "function") throw new TypeError("工具处理函数必须是函数");
        toolHandlers.set(String(name), fn);
        return () => toolHandlers.delete(String(name));
      }
    }),
    http: Object.freeze({
      handle(fn) {
        if (typeof fn !== "function") throw new TypeError("接口处理函数必须是函数");
        httpHandler = fn;
        return () => {
          if (httpHandler === fn) httpHandler = null;
        };
      }
    }),
    net: Object.freeze({
      fetch: (url, init) => {
        const { signal, ...rest } = init || {};
        return invoke("net.fetch", { url, init: rest }, { timeoutMs: 35000, signal });
      }
    }),
    host: Object.freeze({ capabilities: () => invoke("host.capabilities") }),
    call: (method, params, options) => invoke(`call.${method}`, params, options),
    handle: (method, fn) => handle(String(method), fn),
    on
  });
}

// ---------- 模块限制 ----------

const ALLOWED = new Set([
  "assert", "assert/strict", "async_hooks", "buffer", "console", "crypto", "diagnostics_channel", "events", "os", "path",
  "path/posix", "path/win32", "perf_hooks", "process", "punycode", "querystring", "stream", "stream/promises", "stream/web",
  "string_decoder", "timers", "timers/promises", "url", "util", "util/types", "zlib"
]);
const NET_SHIM = Object.freeze({ isIP: net.isIP, isIPv4: net.isIPv4, isIPv6: net.isIPv6, BlockList: net.BlockList, SocketAddress: net.SocketAddress });

function denied(what, hint) {
  const e = new Error(`插件不能使用 ${what}${hint ? `：${hint}` : ""}`);
  e.code = "PLUGIN_CAPABILITY_DENIED";
  return e;
}
function hintFor(name) {
  if (name === "fs" || name === "fs/promises") return "数据用 ctx.storage，秘密用 ctx.secrets";
  if (["http", "https", "http2", "tls", "dgram", "dns", "dns/promises"].includes(name)) return "出站请求用 ctx.net.fetch（清单里申请 net:outbound:<域名>）";
  if (name === "child_process" || name === "cluster") return "插件不能起子进程";
  if (["worker_threads", "vm", "module", "v8", "inspector", "repl", "wasi"].includes(name)) return "插件不能自己起 Worker、改模块加载或用调试接口";
  return "有副作用的能力只经 ctx 提供";
}
function inside(target, root) {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}
function real(f) {
  try {
    return fs.realpathSync(f);
  } catch (_) {
    return path.resolve(f);
  }
}

function installGate(root) {
  const load = Module._load;
  const resolve = Module._resolveFilename;
  const fromPlugin = (parent) => !!(parent && typeof parent.filename === "string" && inside(real(parent.filename), root));
  Module._load = function gatedLoad(req, parent, isMain) {
    const name = String(req || "").startsWith("node:") ? String(req).slice(5) : String(req || "");
    const gated = fromPlugin(parent);
    if (Module.isBuiltin(req) || Module.builtinModules.includes(name)) {
      if (!gated) return load.apply(this, arguments);
      if (name === "net") return NET_SHIM;
      if (ALLOWED.has(name)) return load.apply(this, arguments);
      throw denied(`内置模块 ${name}`, hintFor(name));
    }
    if (gated) {
      const resolved = resolve.call(this, req, parent, isMain);
      if (!inside(real(resolved), root)) throw denied(`包目录以外的文件 ${req}`, "插件只能引用自己包里的文件");
    }
    return load.apply(this, arguments);
  };
  for (const key of ["fetch", "WebSocket", "XMLHttpRequest", "EventSource"]) {
    if (!(key in globalThis)) continue;
    try {
      Object.defineProperty(globalThis, key, {
        configurable: true,
        writable: false,
        enumerable: false,
        value: () => {
          throw denied(`全局 ${key}`, hintFor("http"));
        }
      });
    } catch (_) {
      /* 忽略 */
    }
  }
  // kill 一类要在这里堵：权限模型不管给别的进程发信号
  for (const key of ["binding", "_linkedBinding", "dlopen", "kill", "_kill", "_debugProcess", "_debugEnd"]) {
    try {
      Object.defineProperty(process, key, {
        configurable: false,
        writable: false,
        value: () => {
          throw denied(`process.${key}`);
        }
      });
    } catch (_) {
      /* 忽略 */
    }
  }
  try {
    process.env = Object.freeze(Object.assign({}, process.env));
  } catch (_) {
    /* 忽略 */
  }
}

// ---------- 生命周期 ----------

let impl = null;
let ctx = null;
function loadImpl() {
  if (impl) return impl;
  if (!main) {
    impl = { start: async () => {}, stop: async () => {} };
    return impl;
  }
  let mod;
  try {
    installGate(real(path.resolve(dir)));
    mod = require(path.join(dir, main));
  } catch (error) {
    throw new PluginError("PLUGIN_PACKAGE_INVALID", `加载入口 ${main} 失败：${error && error.message ? error.message : String(error)}`);
  }
  if (!mod || typeof mod.start !== "function" || typeof mod.stop !== "function") {
    throw new PluginError("PLUGIN_PACKAGE_INVALID", `入口 ${main} 必须导出 start(ctx) 与 stop(ctx, { reason })`);
  }
  impl = mod;
  return impl;
}
function context() {
  if (!ctx) ctx = createContext();
  return ctx;
}

handle("plugin.inspect", () => ({ hasMigrate: typeof loadImpl().migrate === "function" }));
handle("plugin.start", async () => {
  await loadImpl().start(context());
  reportMemory();
  return null;
});
handle("plugin.stop", async (params) => {
  if (!impl) return null;
  await impl.stop(context(), { reason: params && params.reason ? String(params.reason) : "disabled" });
  return null;
});
handle("plugin.migrate", async (params) => {
  const m = loadImpl();
  if (typeof m.migrate !== "function") throw new PluginError("PLUGIN_DATA_MIGRATION_REQUIRED", "包没有提供 migrate");
  await m.migrate(context(), { from: params.from, to: params.to });
  return null;
});

function reportMemory() {
  const u = process.memoryUsage();
  try {
    sendLine(JSON.stringify({ t: "__mem__", heapUsed: u.heapUsed, external: u.external + (u.arrayBuffers || 0), rss: u.rss }));
  } catch (_) {
    /* 通道已关 */
  }
}
setInterval(reportMemory, 2000);

// systemd 停服务时会同时通知插件进程：不理它，等面板发 plugin.stop 收完尾再关通道
process.on("SIGTERM", () => {});
process.on("unhandledRejection", (reason) => {
  const msg = reason && reason.message ? reason.message : String(reason);
  try {
    sendLine(JSON.stringify({ t: "__fatal__", kind: "exit", message: `未处理的 Promise 拒绝：${msg}`.slice(0, 500) }));
  } catch (_) {
    /* 通道已关 */
  }
  setTimeout(() => process.exit(70), 50);
});
process.on("uncaughtException", (error) => {
  const msg = error && error.message ? error.message : String(error);
  try {
    sendLine(JSON.stringify({ t: "__fatal__", kind: "exit", message: `未捕获的异常：${msg}`.slice(0, 500) }));
  } catch (_) {
    /* 通道已关 */
  }
  setTimeout(() => process.exit(70), 50);
});

const input = fs.createReadStream(null, { fd: 3 });
const rl = readline.createInterface({ input, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (line) receive(line);
});
rl.on("close", () => {
  closed = true;
  process.exit(0);
});
sendLine(JSON.stringify({ t: "__ready__" }));
