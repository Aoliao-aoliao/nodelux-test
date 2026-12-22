import {
  getWsTicketFn,
  runtimeFetchJSON,
  getStatsChannel,
  runtimeWsUrl,
} from "./runtime";
const HEARTBEAT_MS = 30000;
const STALE_MS = 30000;
const FIRST_HTTP_DELAY = 1200;
const TICK_MS = 1000;
const HTTP_GAP_MS = 5000;
const RECONNECTING_DELAY = 8000;
const MAX_FAILS = 3;
const SLOW_RETRY_MS = 300000;
const HIDDEN_PAUSE_MS = 30000;
const RESTART_RETRY_MS = 30000;
const CLOSE_RESTART = 1008;
const WS_OPEN = 1;
const withQuery = (n, r) => n + (n.includes("?") ? "&" : "?") + r;
function inflate(n) {
  const r = new Blob([n])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  return new Response(r).text();
}
function createStatsSocket(opts) {
  let socket = null;
  let connectedAt = 0;
  let lastFrameAt = 0;
  let lastHttpAt = 0;
  let everConnected = false;
  let failedConnects = 0;
  let nextHeartbeatAt = 0;
  let pushInterval = 5000;
  let backoffStep = 0;
  let live = false;
  let stopped = true;
  let httpAbort = null;
  let httpTimer;
  let nextHttpAt = 0;
  let paused = false;
  let offlineFrames = false;
  let reconnectTimer;
  let reconnectingTimer;
  let firstHttpTimer;
  let hiddenTimer;
  let tickTimer;
  let decodeQueue = Promise.resolve();
  let pendingDecodes = 0;
  const setLive = (t) => {
    if (live !== t) {
      live = t;
      opts.onLive?.(t);
    }
  };
  const setPushInterval = (pushIntervalMs) => {
    const e = Number(pushIntervalMs);
    if (Number.isFinite(e) && e >= 1000 && e <= STALE_MS) {
      pushInterval = e;
    }
  };
  const wsFresh = () =>
    !!socket &&
    socket.readyState === WS_OPEN &&
    lastFrameAt > 0 &&
    Date.now() - lastFrameAt < Math.max(STALE_MS, pushInterval * 3);
  const httpFresh = () =>
    lastHttpAt > 0 &&
    Date.now() - lastHttpAt < Math.max(STALE_MS, pushInterval * 3);
  const clearReconnecting = () => {
    clearTimeout(reconnectingTimer);
    reconnectingTimer = undefined;
  };
  const markReconnecting = () => {
    if (!(httpFresh() || reconnectingTimer || stopped || paused)) {
      reconnectingTimer = setTimeout(() => {
        reconnectingTimer = undefined;
        if (!(stopped || paused || wsFresh() || httpFresh())) {
          opts.onState?.("reconnecting");
        }
      }, RECONNECTING_DELAY);
    }
  };
  const pollHttp = async () => {
    if (httpAbort || stopped) {
      return;
    }
    const abortController = new AbortController();
    httpAbort = abortController;
    let e = false;
    const a = setTimeout(() => {
      e = true;
      abortController.abort();
    }, 8000);
    httpTimer = a;
    try {
      const o = await (opts.fetchJSON ?? runtimeFetchJSON)(opts.fallbackUrl, {
        cache: "no-store",
        signal: abortController.signal,
      });
      if (
        !stopped &&
        !abortController.signal.aborted &&
        httpAbort === abortController &&
        o &&
        o.data &&
        typeof o.data === "object"
      ) {
        lastHttpAt = Date.now();
        clearReconnecting();
        setPushInterval(o.pushIntervalMs);
        opts.onFrame(o, "http");
        opts.onState?.("fallback-http");
      }
    } catch {
      if (!stopped && (!abortController.signal.aborted || e)) {
        lastHttpAt = 0;
        clearReconnecting();
        opts.onState?.("offline");
      }
    } finally {
      clearTimeout(a);
      if (httpAbort === abortController) {
        httpAbort = null;
        httpTimer = undefined;
      }
    }
  };
  const scheduleReconnect = (t) => {
    clearTimeout(reconnectTimer);
    if (stopped || paused) {
      return;
    }
    let e;
    if (!everConnected && failedConnects >= MAX_FAILS && httpFresh()) {
      e = SLOW_RETRY_MS;
    } else {
      const a = Math.min(30000, 1000 * 2 ** backoffStep++);
      e = t
        ? RESTART_RETRY_MS * (1 + Math.random())
        : a / 2 + (Math.random() * a) / 2;
    }
    reconnectTimer = setTimeout(connect, e);
  };
  const handleText = (t, e) => {
    if (socket !== t) {
      return;
    }
    let a;
    try {
      a = JSON.parse(e);
    } catch {
      return;
    }
    handleFrame(t, a, true);
  };
  const handleFrame = (t, e, a) => {
    if (socket === t) {
      if (e.type && e.type !== "stats") {
        opts.onEvent?.(e);
        return;
      }
      if (!(
        e.type !== "stats" ||
        !e.data ||
        typeof e.data !== "object" ||
        Array.isArray(e.data)
      )) {
        if (opts.cancelFallbackOnStats && httpAbort) {
          const o = httpAbort;
          httpAbort = null;
          clearTimeout(httpTimer);
          httpTimer = undefined;
          o.abort();
        }
        if (!a) {
          offlineFrames = true;
          clearReconnecting();
          opts.onFrame(e, "ws");
          opts.onState?.("offline");
          setLive(false);
          return;
        }
        offlineFrames = false;
        everConnected = true;
        failedConnects = 0;
        lastFrameAt = Date.now();
        backoffStep = 0;
        clearReconnecting();
        setPushInterval(e.pushIntervalMs);
        opts.onFrame(e, "ws");
        opts.onState?.("live");
        setLive(true);
      }
    }
  };
  let connectSeq = 0;
  function connect() {
    if (stopped || paused) {
      return;
    }
    const t =
      typeof DecompressionStream === "function"
        ? withQuery(opts.wsPath, "enc=deflate")
        : opts.wsPath;
    const e = opts.guest ? null : getWsTicketFn();
    if (!e) {
      return openSocket(t);
    }
    const a = ++connectSeq;
    e()
      .catch(() => "")
      .then((o) => {
        if (!(a !== connectSeq || stopped || paused || socket)) {
          openSocket(
            o ? withQuery(t, `ds_ws_ticket=${encodeURIComponent(o)}`) : t,
          );
        }
      });
  }
  function openSocket(t) {
    const e = opts.channel ?? getStatsChannel();
    if (e) {
      return attachChannel(e(t));
    }
    const a = new WebSocket((opts.wsUrl ?? runtimeWsUrl)(t));
    a.binaryType = "arraybuffer";
    socket = a;
    connectedAt = Date.now();
    lastFrameAt = 0;
    nextHeartbeatAt = connectedAt + HEARTBEAT_MS;
    a.onmessage = (o) => {
      if (socket !== a) {
        return;
      }
      const o_data = o.data;
      if (typeof o_data === "string" && pendingDecodes === 0) {
        return handleText(a, o_data);
      }
      pendingDecodes++;
      decodeQueue = decodeQueue.then(async () => {
        try {
          handleText(
            a,
            typeof o_data === "string" ? o_data : await inflate(o_data),
          );
        } catch {
        } finally {
          pendingDecodes--;
        }
      });
    };
    a.onerror = () => a.close();
    a.onclose = (o) => {
      if (socket === a) {
        if (!everConnected) {
          failedConnects++;
        }
        socket = null;
        setLive(false);
        opts.onClose?.(o?.code);
        markReconnecting();
        scheduleReconnect(o?.code === CLOSE_RESTART);
      }
    };
  }
  function attachChannel(t) {
    socket = t;
    offlineFrames = false;
    connectedAt = Date.now();
    lastFrameAt = 0;
    nextHeartbeatAt = connectedAt + HEARTBEAT_MS;
    t.onframe = (e, a) => handleFrame(t, e, a);
    t.onerror = () => t.close();
    t.onclose = (e) => {
      if (socket === t) {
        if (!everConnected) {
          failedConnects++;
        }
        socket = null;
        setLive(false);
        opts.onClose?.(e?.code);
        markReconnecting();
        scheduleReconnect(e?.code === CLOSE_RESTART);
      }
    };
  }
  function tick() {
    if (stopped || (offlineFrames && socket)) {
      return;
    }
    const t = socket;
    if (t) {
      const timestamp = Date.now();
      if (
        lastFrameAt
          ? timestamp - lastFrameAt >= Math.max(STALE_MS, pushInterval * 3)
          : timestamp - connectedAt >= STALE_MS
      ) {
        t.close();
      } else if (t.readyState === WS_OPEN && timestamp >= nextHeartbeatAt) {
        nextHeartbeatAt = timestamp + HEARTBEAT_MS;
        try {
          t.send(
            JSON.stringify({
              type: "heartbeat",
              timestamp,
            }),
          );
        } catch {
          t.close();
        }
      }
    }
    if (!wsFresh() && Date.now() >= nextHttpAt && !document.hidden) {
      nextHttpAt = Date.now() + Math.max(HTTP_GAP_MS, pushInterval);
      pollHttp();
    }
  }
  function begin() {
    backoffStep = 0;
    clearReconnecting();
    opts.onState?.("connecting");
    connect();
    firstHttpTimer = setTimeout(() => {
      if (!lastFrameAt) {
        pollHttp();
      }
    }, FIRST_HTTP_DELAY);
    nextHttpAt = Date.now() + FIRST_HTTP_DELAY + HTTP_GAP_MS;
    tickTimer = setInterval(tick, TICK_MS);
  }
  function teardown() {
    connectSeq++;
    lastHttpAt = 0;
    clearReconnecting();
    clearTimeout(reconnectTimer);
    clearTimeout(firstHttpTimer);
    clearInterval(tickTimer);
    clearTimeout(httpTimer);
    httpTimer = undefined;
    const t = httpAbort;
    httpAbort = null;
    t?.abort();
    const e = socket;
    socket = null;
    if (e) {
      e.onmessage = null;
      e.onclose = null;
      e.onerror = null;
      if ("onframe" in e) {
        e.onframe = null;
      }
      e.close();
    }
    setLive(false);
  }
  const pause = () => {
    if (!(stopped || paused)) {
      paused = true;
      teardown();
    }
  };
  const resume = () => {
    clearTimeout(hiddenTimer);
    if (!(stopped || !paused)) {
      paused = false;
      begin();
    }
  };
  const onVisibility = () => {
    clearTimeout(hiddenTimer);
    if (document.hidden) {
      if (opts.hiddenPauseMs === 0) {
        pause();
      } else {
        hiddenTimer = setTimeout(pause, opts.hiddenPauseMs ?? HIDDEN_PAUSE_MS);
      }
    } else {
      resume();
    }
  };
  const onPageHide = (t) => {
    if (t.persisted) {
      pause();
    }
  };
  const onPageShow = (t) => {
    if (t.persisted && !document.hidden) {
      resume();
    }
  };
  return {
    start() {
      if (stopped) {
        stopped = false;
        paused = false;
        begin();
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("pagehide", onPageHide);
        window.addEventListener("pageshow", onPageShow);
        if (document.hidden) {
          onVisibility();
        }
      }
    },
    stop() {
      stopped = true;
      paused = false;
      clearTimeout(hiddenTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      teardown();
    },
  };
}
export { HIDDEN_PAUSE_MS, createStatsSocket };
