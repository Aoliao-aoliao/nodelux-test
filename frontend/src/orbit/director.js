// Orbit 大屏的镜头调度：有服务器掉线 / 恢复 / 异常持续 2 分钟时自动转过去看；也可以手动点选或依次查看。

const ATTENTION_DEFAULTS = Object.freeze({
  sustainMs: 120000, // 异常持续多久才值得自动转过去
  cooldownMs: 600000, // 同一台 10 分钟内只自动看一次
  expireMs: 90000, // 排队超过 90 秒就不看了
  maxQueue: 3,
});

/** 待看队列：记下哪些服务器值得自动转过去看 */
function createAttentionQueue(opts = {}) {
  const cfg = { ...ATTENTION_DEFAULTS, ...opts };
  const firstSeen = new Map();
  const reported = new Set();
  const lastShown = new Map();
  let knownIds = null;
  let offlineIds = new Set();
  let queue = [];

  function enqueue(id, reason, now) {
    const shown = lastShown.get(id);
    if (shown !== undefined && now - shown < cfg.cooldownMs) return;
    if (queue.length >= cfg.maxQueue || queue.some((q) => q.id === id)) return;
    queue.push({ id, reason, time: now });
  }
  function dropExpired(now) {
    queue = queue.filter((q) => now - q.time < cfg.expireMs);
  }

  return {
    observe(nodes, now) {
      const list = Array.isArray(nodes) ? nodes : [];
      const ids = new Set();
      const offline = new Set();
      const activeKeys = new Set();
      list.forEach((node) => {
        const known = !!knownIds && knownIds.has(node.id);
        const incidents = node.incidents || [];
        const isOffline = incidents.some((i) => i.type === "offline");
        ids.add(node.id);
        if (isOffline) offline.add(node.id);
        if (known) {
          if (isOffline && !offlineIds.has(node.id)) enqueue(node.id, "offline", now);
          else if (!isOffline && offlineIds.has(node.id)) enqueue(node.id, "recover", now);
        }
        incidents.forEach((incident) => {
          if (incident.tone === "info" || incident.type === "offline") return;
          const key = node.id + "|" + incident.type;
          activeKeys.add(key);
          if (!firstSeen.has(key)) {
            firstSeen.set(key, now);
            // 打开页面时已经存在的异常不算「新的持续异常」
            if (!known) reported.add(key);
          } else if (!reported.has(key) && now - firstSeen.get(key) >= cfg.sustainMs) {
            reported.add(key);
            enqueue(node.id, "sustained", now);
          }
        });
      });
      Array.from(firstSeen.keys()).forEach((key) => {
        if (!activeKeys.has(key)) {
          firstSeen.delete(key);
          reported.delete(key);
        }
      });
      knownIds = ids;
      offlineIds = offline;
      dropExpired(now);
    },
    take(now) {
      dropExpired(now);
      const item = queue.shift() || null;
      if (item) lastShown.set(item.id, now);
      return item;
    },
    pending(now) {
      dropExpired(now);
      return queue.length;
    },
    clear() {
      queue = [];
    },
  };
}

const FLY_MS = 2200;
const OVERVIEW_MS = 1800;
const DWELL_MS = 7000; // 自动 / 依次查看时每台停留多久
const IDLE_BEFORE_AUTO_MS = 30 * 1000; // 用户 30 秒没动才自动转
const MAX_AUTO_IN_ROW = 3;
const AUTO_REST_MS = 60 * 1000; // 连着自动看了几台后歇 1 分钟
const AUTO_REASONS = {
  offline: "刚刚掉线",
  recover: "恢复上线",
  sustained: "异常已持续 2 分钟",
};

const pad2 = (n) => String(n).padStart(2, "0");
const clockText = (d) => pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());

export function createDirector({ scene, cardView, getModel, getCountries, onChange }) {
  const attention = createAttentionQueue();
  let mode = "idle"; // idle / auto / patrol / peek
  let target = null;
  let focusCode = null;
  let patrolIds = [];
  let patrolIndex = 0;
  let timers = [];
  let lastActivity = Date.now();
  let autoInRow = 0;
  let restUntil = 0;

  const later = (fn, ms) => {
    timers.push(setTimeout(fn, ms));
  };
  const clearTimers = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };
  const countryOfNode = (id) => {
    const node = getModel().byId.get(id);
    return node && node.country.code && scene.hasCountry(node.country.code) ? node.country.code : null;
  };

  /** 按当前数据重画详情卡片；对象没了返回 false */
  function renderCard() {
    if (!target) return true;
    const now = Date.now();
    if (target.type === "node") {
      const node = getModel().byId.get(target.id);
      if (!node) return false;
      cardView.renderNode(node, getCountries().get(node.country.code) || null, target.context, now);
      return true;
    }
    const country = getCountries().get(target.code);
    if (!country) return false;
    cardView.renderCountry(country, now);
    return true;
  }

  function focus(next, dwellMs, onDone) {
    const code = next.type === "country" ? next.code : countryOfNode(next.id);
    const located = !!code;
    const sameCountry = cardView.isShown() && focusCode === code;
    clearTimers();
    scene.holdRotation(true);
    target = next;
    focusCode = code;
    scene.setFocus(code);
    if (sameCountry || !located) {
      if (!renderCard()) return reset();
      cardView.show(located);
    } else {
      cardView.hide();
      scene.flyToCountry(code, FLY_MS);
      later(() => {
        if (!renderCard()) return reset();
        cardView.show(true);
      }, FLY_MS - 300);
    }
    if (dwellMs) later(onDone, (located && !sameCountry ? FLY_MS : 0) + dwellMs);
    onChange();
  }

  function reset() {
    clearTimers();
    const wasIdle = mode === "idle" && !target;
    mode = "idle";
    target = null;
    focusCode = null;
    patrolIds = [];
    cardView.hide();
    scene.setFocus(null);
    if (!wasIdle) scene.flyToOverview(OVERVIEW_MS);
    later(() => {
      if (mode === "idle") scene.holdRotation(false);
    }, OVERVIEW_MS + 100);
    onChange();
  }

  const userIdle = (now) => !document.hidden && now - lastActivity >= IDLE_BEFORE_AUTO_MS;

  function endAuto() {
    if (autoInRow > 0) restUntil = Date.now() + AUTO_REST_MS;
    autoInRow = 0;
    reset();
  }

  function nextAuto() {
    const now = Date.now();
    if (autoInRow >= MAX_AUTO_IN_ROW || !userIdle(now)) return endAuto();
    const item = attention.take(now);
    if (!item || !getModel().byId.has(item.id)) return endAuto();
    autoInRow += 1;
    mode = "auto";
    focus({ type: "node", id: item.id, context: AUTO_REASONS[item.reason] + " · " + clockText(new Date(item.time)) }, DWELL_MS, nextAuto);
  }

  function nextPatrol() {
    while (patrolIndex < patrolIds.length && !getModel().byId.has(patrolIds[patrolIndex])) patrolIndex += 1;
    if (patrolIndex >= patrolIds.length) return reset();
    const id = patrolIds[patrolIndex];
    patrolIndex += 1;
    mode = "patrol";
    focus({ type: "node", id, context: "依次查看 " + pad2(patrolIndex) + " / " + pad2(patrolIds.length) }, DWELL_MS, nextPatrol);
  }

  return {
    /** 数据更新：qualityReady 之后才开始判断异常（避免网络质量还没到时误判） */
    observe(model, now, qualityReady) {
      if (qualityReady) attention.observe(model.nodes, now);
      if (target && !renderCard()) reset();
    },
    tick(now) {
      if (mode !== "idle" || now < restUntil || !userIdle(now)) return;
      if (attention.pending(now) > 0) nextAuto();
    },
    noteActivity() {
      lastActivity = Date.now();
    },
    showNode(id) {
      if (!getModel().byId.has(id)) return;
      autoInRow = 0;
      mode = "peek";
      focus({ type: "node", id, context: "你点选的服务器" }, 0, null);
    },
    showCountry(code) {
      if (!getCountries().has(code)) return;
      autoInRow = 0;
      mode = "peek";
      focus({ type: "country", code }, 0, null);
    },
    togglePatrol(ids) {
      if (mode === "patrol") return reset();
      autoInRow = 0;
      patrolIds = Array.isArray(ids) ? ids.slice() : [];
      patrolIndex = 0;
      if (patrolIds.length) nextPatrol();
    },
    close: reset,
    isActive: () => mode !== "idle",
    isPatrolling: () => mode === "patrol",
    focusedNodeId: () => (target && target.type === "node" ? target.id : null),
    destroy: clearTimers,
  };
}
