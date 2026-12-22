// Orbit 大屏的实时数据：节点状态走 /ws/stats（断了 3 秒后重连），网络质量每分钟拉一次。
import { fetchJSON } from "../app/http";
import { parseQuality } from "./model";

const QUALITY_INTERVAL_MS = 60 * 1000;
const QUALITY_BATCH = 100;
const RECONNECT_MS = 3000;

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

  function applyStats(data) {
    if (stopped || !isPlainObject(data)) return;
    stats = data;
    onStats(data);
    // 服务器增减了就马上补拉网络质量
    if (Object.keys(data).sort().join(",") !== qualityKeys) loadQuality();
  }

  async function loadFullList() {
    if (stopped || listLoading) return;
    listLoading = true;
    try {
      const res = await fetchJSON("/api/allnode_status", { cache: "no-store" });
      if (res && res.success === true) applyStats(res.data);
    } catch {
      // 下一条推送或重连时再拿
    } finally {
      listLoading = false;
    }
  }

  function handleMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "stats") applyStats(msg.data);
    else if (msg.type === "server_list_change" || msg.type === "server_meta_change") loadFullList();
  }

  function connect() {
    if (stopped || socket) return;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(proto + "//" + location.host + "/ws/stats");
    socket = ws;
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
    },
    stop() {
      stopped = true;
      clearInterval(qualityTimer);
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
