// Orbit 大屏的实时数据：节点状态走 /ws/stats（断了 3 秒后重连，断开期间改用普通接口拉取），网络质量每分钟拉一次。
import { fetchJSON } from "../app/http";
import { parseQuality } from "./model";

const QUALITY_INTERVAL_MS = 60 * 1000;
const QUALITY_BATCH = 100;
const RECONNECT_MS = 3000;
const CHECK_MS = 5000;
const STALE_MS = 30 * 1000; // 这么久没有新数据就算断开

const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

export function createLiveData({ initialStats, onStats, onQuality }) {
  let stats = isPlainObject(initialStats) ? initialStats : {};
  let stopped = false;
  let socket = null;
  let reconnectTimer = null;
  let qualityTimer = null;
  let qualityKeys = "";
  let qualityLoading = false;
  let listLoading = false;
  let checkTimer = null;
  let pushedAt = Date.now(); // 最近一次收到推送
  let updatedAt = Date.now(); // 最近一次拿到节点数据

  function applyStats(data) {
    if (stopped || !isPlainObject(data)) return;
    stats = data;
    updatedAt = Date.now();
    onStats(data);
    // 服务器增减了就马上补拉网络质量
    if (Object.keys(data).sort().join(",") !== qualityKeys) loadQuality();
  }

  async function loadFullList() {
    if (stopped || listLoading) return;
    listLoading = true;
    try {
      const signal = AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined;
      const res = await fetchJSON("/api/allnode_status", { cache: "no-store", signal });
      if (res && res.success === true) applyStats(res.data);
    } catch {
      // 下一条推送或重连时再拿
    } finally {
      listLoading = false;
    }
  }

  function handleMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "stats") {
      pushedAt = Date.now();
      applyStats(msg.data);
    } else if (msg.type === "server_list_change" || msg.type === "server_meta_change") loadFullList();
  }

  // 推送断了就用普通接口拉；连着却一直没有数据的，断开重连
  function check() {
    const open = socket && socket.readyState === WebSocket.OPEN;
    if (open && Date.now() - pushedAt < STALE_MS) return;
    if (open) socket.close();
    if (!document.hidden) loadFullList();
  }

  function connect() {
    if (stopped || socket) return;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(proto + "//" + location.host + "/ws/stats");
    socket = ws;
    ws.onopen = () => {
      pushedAt = Date.now();
    };
    ws.onmessage = (e) => {
      if (socket !== ws) return;
      try {
        handleMessage(JSON.parse(e.data));
      } catch {
        // 不是 JSON 的消息不管
      }
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      socket = null;
      if (!stopped) reconnectTimer = setTimeout(connect, RECONNECT_MS);
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        // 已经关了
      }
    };
  }

  async function loadQuality() {
    if (stopped || qualityLoading) return;
    const ids = Object.keys(stats);
    qualityKeys = ids.slice().sort().join(",");
    if (!ids.length) {
      onQuality({});
      return;
    }
    qualityLoading = true;
    const batches = [];
    for (let i = 0; i < ids.length; i += QUALITY_BATCH) batches.push(ids.slice(i, i + QUALITY_BATCH));
    try {
      const results = await Promise.allSettled(
        batches.map((serverIds) =>
          fetchJSON("/api/monitor/batch-network-summary", {
            method: "POST",
            cache: "no-store",
            body: JSON.stringify({ serverIds }),
          }),
        ),
      );
      if (stopped) return;
      const now = Date.now();
      const merged = {};
      let anyOk = false;
      results.forEach((r) => {
        if (r.status !== "fulfilled" || !r.value || r.value.success !== true) return;
        anyOk = true;
        Object.assign(merged, parseQuality(r.value.data, now));
      });
      onQuality(anyOk ? merged : null);
    } finally {
      qualityLoading = false;
    }
  }

  return {
    start() {
      connect();
      loadQuality();
      qualityTimer = setInterval(loadQuality, QUALITY_INTERVAL_MS);
      checkTimer = setInterval(check, CHECK_MS);
    },
    /** 超过 30 秒没有新数据时返回最后一次更新的时间，正常时返回 null */
    staleSince: () => (Date.now() - updatedAt > STALE_MS ? updatedAt : null),
    stop() {
      stopped = true;
      clearInterval(qualityTimer);
      clearInterval(checkTimer);
      clearTimeout(reconnectTimer);
      if (socket) {
        const ws = socket;
        socket = null;
        try {
          ws.close();
        } catch {
          // 已经关了
        }
      }
    },
  };
}
