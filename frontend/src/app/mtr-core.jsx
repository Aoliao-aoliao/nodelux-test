import { useState, useRef, useEffect } from "react";
import {
  startLoad,
  initialLoad,
  loadSucceeded,
  loadFailed,
  loadView,
} from "./load-state";
import { describeRequestError, fetchJSON, HttpError } from "./http";
import { fetchCapabilities } from "./diagnosis-task";
import "./traffic-libs";
import { isHopLocationReliable } from "./RouteKit";
const asObject = (e) => {
  if (e && typeof e === "object" && !Array.isArray(e)) {
    return e;
  }
  return {};
};
const objectList = (e) => {
  if (Array.isArray(e)) {
    return e.map(asObject);
  }
  return [];
};
export { objectList };
const toNumberOrNull = (e) => {
  if (e == null || String(e).trim() === "" || !Number.isFinite(Number(e))) {
    return null;
  }
  return Number(e);
};
const toText = (e) => {
  if (e == null) {
    return "";
  }
  return String(e);
};
function firstOf(e, ...t) {
  return t.map((r) => e[r]).find((r) => r != null);
}
function stripPort(e) {
  return toText(e)
    .trim()
    .replace(/^\[([^\]]+)\](?::\d+)?$/, "$1")
    .replace(/^([^:]+):\d+$/, "$1");
}
const formatMs = (e, t = "ms") => {
  if (toNumberOrNull(e) == null) {
    return "--";
  }
  return `${Math.round(Number(e) * 10) / 10}${t}`;
};
function hopHost(e, t) {
  const r = stripPort(e) || "--";
  if (!t || r === "*" || r === "--") {
    return r;
  }
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(r)) {
    return `${r.split(".").slice(0, 2).join(".")}.*.*`;
  }
  if (r.includes(":")) {
    return `${r.split(":").filter(Boolean).slice(0, 2).join(":")}:****:****`;
  }
  const o = (s) => {
    if (s.length <= 1) {
      return "*";
    }
    if (s.length === 2) {
      return `${s[0]}*`;
    }
    if (s.length <= 4) {
      return `${s[0]}*${s.at(-1)}`;
    }
    return `${s.slice(0, 2)}**${s.at(-1)}`;
  };
  const n = r.split(".");
  return n
    .map((s, g) => {
      if (n.length > 1 && g === n.length - 1) {
        return s;
      }
      return o(s);
    })
    .join(".");
}
function readMtrPref(e, t) {
  try {
    return localStorage.getItem(`nodelux.mtr.${e}`) ?? t;
  } catch {
    return t;
  }
}
function saveMtrPref(e, t) {
  try {
    localStorage.setItem(`nodelux.mtr.${e}`, t);
  } catch {}
}
function extractHops(e) {
  for (const t of [
    e.hops,
    asObject(e.geo).hops,
    e.hops_json,
    e.hopsJson,
    e.enrichedHops,
  ]) {
    try {
      const r = objectList(typeof t === "string" ? JSON.parse(t) : t);
      if (r.length) {
        return r;
      }
    } catch {}
  }
  return [];
}
function parseMtrResult(e) {
  const t = asObject(e.result || e.snapshot || e.data || e);
  const r = extractHops(e);
  const o = objectList(
    firstOf(t, "statistic", "Statistic", "hops", "Hops", "route", "Route") ||
      firstOf(asObject(t.data), "statistic", "Statistic", "hops", "Hops"),
  );
  let n = null;
  return (o.length ? o : r).map((raw, g) => {
    const a = r[g] || raw;
    const b = isHopLocationReliable(a);
    const avg = toNumberOrNull(firstOf(raw, "avg", "Avg", "avgMs", "avg_ms"));
    const delta = avg != null && n != null ? Math.max(0, avg - n) : null;
    n = avg;
    const m = a.isAnycast === true;
    return {
      hop: toNumberOrNull(firstOf(raw, "ttl", "TTL", "hop", "Hop")) ?? g + 1,
      host: toText(firstOf(raw, "host", "Host", "hopIp", "ip", "IP")) || "*",
      asn: toText(firstOf(a, "asn", "asnCode", "asnNumber")),
      org: toText(firstOf(a, "org", "organization", "isp")),
      geo: b
        ? toText(a.geo) ||
          [a.country || a.countryNameZh, a.province, a.city]
            .filter(Boolean)
            .join(" ") ||
          (m ? "任播" : "--")
        : m
          ? "任播"
          : [a.country || a.countryNameZh, "待确认"]
              .filter(Boolean)
              .join(" · "),
      geoStatus: a.geoStatus,
      geoPlausible: a.geoPlausible,
      geoPrecision: a.geoPrecision,
      coordKind: a.coordKind,
      family: toText(a.netFamily),
      signal: toText(a.netSignal),
      lineTag: toText(firstOf(a, "lineTag", "netLabel")),
      isAnycast: m,
      avg,
      best: toNumberOrNull(firstOf(raw, "best", "Best", "bestMs")),
      worst: toNumberOrNull(firstOf(raw, "worst", "Worst", "worstMs")),
      last: toNumberOrNull(firstOf(raw, "last", "Last", "lastMs")),
      loss: toNumberOrNull(
        firstOf(raw, "lossPercent", "LossPercent", "lossPct", "loss", "Loss"),
      ),
      sent: toNumberOrNull(firstOf(raw, "sent", "Sent")),
      delta,
      lat: b
        ? toNumberOrNull(
            firstOf(a, "latitude", "lat") ?? firstOf(raw, "latitude", "lat"),
          )
        : null,
      lng: b
        ? toNumberOrNull(
            firstOf(a, "longitude", "lng", "lon") ??
              firstOf(raw, "longitude", "lng", "lon"),
          )
        : null,
      raw,
    };
  });
}
function hopTone(e) {
  const timeout =
    (!e.host || e.host === "*") &&
    e.loss === 100 &&
    !e.avg &&
    !e.best &&
    !e.worst;
  const spread =
    e.best != null && e.worst != null ? Math.max(0, e.worst - e.best) : null;
  const tone =
    timeout || (e.loss ?? 0) >= 15 || (e.avg ?? 0) >= 100 || (spread ?? 0) >= 60
      ? "danger"
      : (e.loss ?? 0) >= 5 || (e.avg ?? 0) >= 40 || (spread ?? 0) >= 20
        ? "warn"
        : (e.loss ?? 0) > 0 || (e.avg ?? 0) >= 10 || (spread ?? 0) >= 5
          ? "caution"
          : "ok";
  const label = timeout
    ? "请求超时"
    : (e.loss ?? 0) >= 15
      ? "高丢包"
      : (e.avg ?? 0) >= 100
        ? "高延迟"
        : (spread ?? 0) >= 20
          ? "高抖动"
          : (e.loss ?? 0) > 0
            ? "轻微丢包"
            : (spread ?? 0) >= 5
              ? "轻微抖动"
              : "稳定";
  return {
    timeout,
    spread,
    tone,
    label,
  };
}
function collapseTimeouts(e) {
  const t = [];
  const r = (o) => hopTone(o).timeout && !o.asn && !o.org && o.geo === "--";
  for (const o of e) {
    const n = t.at(-1);
    if (r(o) && n && n.every(r)) {
      n.push(o);
    } else {
      t.push([o]);
    }
  }
  return t;
}
const adminServerApi = (e) => `/api/admin/v1/servers/${encodeURIComponent(e)}`;
const mtrApi = (e, t = true) => {
  if (t) {
    return `${adminServerApi(e)}/mtr`;
  }
  return `/api/servers/${encodeURIComponent(e)}/mtr`;
};
async function requestMtr(e, signal, method = "GET", o) {
  const payload = await fetchJSON(e, {
    method,
    signal,
    ...(o === undefined
      ? {}
      : {
          body: JSON.stringify(o),
        }),
  });
  if (!payload.success) {
    throw Object.assign(
      new Error(payload.message || payload.msg || "请求失败"),
      {
        kind: "failed",
        payload,
        ...(payload.errorCode
          ? {
              errorCode: payload.errorCode,
            }
          : {}),
      },
    );
  }
  return payload.data;
}
function errorCode(e) {
  if (!e || typeof e !== "object") {
    return "";
  }
  const t = e.errorCode ?? e.payload?.errorCode;
  if (typeof t === "string") {
    return t.trim();
  }
  return "";
}
const fetchMtrCapabilities = (e, t) => fetchCapabilities(e, "mtr", t);
function mtrErrorText(e, t, r = {}) {
  if (
    !(!!e && typeof e === "object" && "kind" in e) &&
    !(e instanceof TypeError)
  ) {
    if (e instanceof Error && e.message) {
      return e.message;
    }
    return `${t}失败`;
  }
  const { kind, message } = describeRequestError(e, t, {
    object: r.object,
    read: r.read,
    overrides: r.unknown
      ? {
          unknown: r.unknown,
        }
      : undefined,
  });
  const g = e.payload?.message;
  if (
    (kind === "failed" || kind === "rejected") &&
    typeof g === "string" &&
    /^[^：:\n]{1,16}失败[：:]/.test(g.trim())
  ) {
    return g.trim();
  }
  return message || `${t}失败`;
}
class NoResultError extends Error {
  constructor(t) {
    super(t);
    this.name = "NoResult";
  }
}
function sleep(e, t) {
  return new Promise((resolve, reject) => {
    const n = () => {
      clearTimeout(s);
      t.removeEventListener("abort", n);
      reject(new DOMException("已取消", "AbortError"));
    };
    const s = setTimeout(() => {
      t.removeEventListener("abort", n);
      resolve();
    }, e);
    if (t.aborted) {
      n();
    } else {
      t.addEventListener("abort", n, {
        once: true,
      });
    }
  });
}
function waitVisible(e) {
  if (e.aborted) {
    return Promise.reject(new DOMException("已取消", "AbortError"));
  }
  if (document.hidden) {
    return new Promise((resolve, reject) => {
      const o = () => {
        document.removeEventListener("visibilitychange", n);
        e.removeEventListener("abort", s);
      };
      const n = () => {
        if (!document.hidden) {
          o();
          resolve();
        }
      };
      const s = () => {
        o();
        reject(new DOMException("已取消", "AbortError"));
      };
      document.addEventListener("visibilitychange", n);
      e.addEventListener("abort", s, {
        once: true,
      });
      if (e.aborted) {
        s();
      }
    });
  }
  return Promise.resolve();
}
async function runMtr(e, host, count, o, n, addressFamily = "auto") {
  const g =
    addressFamily && addressFamily !== "auto"
      ? {
          host,
          count,
          addressFamily,
        }
      : {
          host,
          count,
        };
  const a = await requestMtr(`${mtrApi(e)}/diagnose`, o, "POST", g);
  if (a.mode !== "task") {
    if (a.result) {
      const i = asObject(a.result);
      if (Array.isArray(a.hops) && a.hops.length) {
        return {
          ...i,
          enrichedHops: a.hops,
        };
      }
      return i;
    }
    throw new Error("返回结果异常");
  }
  if (!a.taskId) {
    throw new Error("缺少任务ID");
  }
  const b = Date.now();
  const f = Number(a.expireAt);
  const h =
    b +
    (Number.isFinite(f) && f > 0
      ? Math.max(60000, f * 1000 - b + 5000)
      : 60000) +
    90000;
  n("已入队，等待 Agent 执行");
  let m = false;
  let got = null; // 已经拿到的结果，只差 IP 归属
  let geoTries = 0;
  while (true) {
    await waitVisible(o);
    let i = null;
    try {
      i = await requestMtr(
        `${adminServerApi(e)}/manual-diagnosis/tasks/${encodeURIComponent(toText(a.taskId))}`,
        o,
      );
    } catch (error) {
      if (o.aborted) {
        throw error;
      }
      if (got) {
        return got;
      }
      // 面板自己回的 404 才是记录没了；面板重启那一会儿反向代理也会回 404，接着等
      if (error instanceof HttpError && error.status === 404 && errorCode(error)) {
        throw new NoResultError("任务记录已不存在，无法获取结果，请重新检测");
      }
      if (
        describeRequestError(error, undefined, {
          read: true,
        }).kind === "auth"
      ) {
        throw new NoResultError(
          "登录已失效，任务可能仍在 Agent 上运行，请重新登录后重新检测",
        );
      }
      if (Date.now() >= h) {
        throw new NoResultError(
          "未收到结果，任务可能仍在 Agent 上运行，可稍后重新检测",
        );
      }
      n("任务状态查询失败，正在重试");
    }
    if (i) {
      const d = toText(i.status).toLowerCase();
      m = d === "expired";
      if ((d === "done" || d === "expired") && i.result) {
        const E = asObject(i.result);
        if (Array.isArray(i.hops) && i.hops.length) {
          got = {
            ...E,
            enrichedHops: i.hops,
          };
          // IP 归属是面板在后台查的，查到了下次才带上：等一下再取，等不到就先这样显示
          if (geoTries < 3 && i.hops.some((w) => w?.geoPending)) {
            geoTries += 1;
            n("检测完成，正在查询 IP 归属");
            await sleep(2000, o);
            continue;
          }
          return got;
        }
        return E;
      }
      if (d === "done") {
        throw new NoResultError("任务已结束但没有返回结果，请重新检测");
      }
      if (d === "failed") {
        throw Object.assign(
          new Error(toText(i.error) || "执行失败"),
          toText(i.errorCode)
            ? {
                errorCode: toText(i.errorCode),
              }
            : {},
        );
      }
      if (d === "canceled") {
        throw new NoResultError("任务已被终止，没有检测结果");
      }
      if (Date.now() >= h) {
        throw new NoResultError(
          m
            ? "未收到结果，任务已过期，Agent 可能仍在运行，可稍后重新检测"
            : "未收到结果，任务可能仍在 Agent 上运行，可稍后重新检测",
        );
      }
      n(`等待 Agent 执行（${Math.round((Date.now() - b) / 1000)}s）`);
    }
    await sleep(2000, o);
  }
}
function usePageVisible(e) {
  const [t, r] = useState(() => !document.hidden);
  useEffect(() => {
    const o = () => r(!document.hidden);
    document.addEventListener("visibilitychange", o);
    return () => document.removeEventListener("visibilitychange", o);
  }, []);
  return e && t;
}
// 访客看到的目标可能没有地址，只有名称（「目标 1」）。画图、搜索、导出都要用地址，拿名称顶上；
// 名称里的半角冒号会被当成 IPv6 地址，换成全角
function fillTargetHost(t) {
  if (!t || toText(t.targetHost)) {
    return t;
  }
  const name = toText(t.displayName).trim().replace(/:/g, "：") || "监控目标";
  return {
    ...t,
    displayName: name,
    targetHost: name,
  };
}
function useMtrBoard(e, t, r = true) {
  const scope = JSON.stringify([e, r]);
  const [n, s] = useState({
    source: "schedule",
    targetKey: "",
    automatic: true,
  });
  const [g, a] = useState(0);
  const [b, f] = useState(initialLoad);
  const h = useRef({
    scope,
    source: "schedule",
    targetKey: "",
  });
  const m = useRef(new Set());
  useEffect(() => {
    if (!t) {
      return;
    }
    const abortController = new AbortController();
    const abortController_signal = abortController.signal;
    let M = null;
    const x = `${scope}|${JSON.stringify(n)}`;
    const U = mtrApi(e, r);
    f((l) => startLoad(l.key?.startsWith(`${scope}|`) ? l : initialLoad(), x));
    const j = (l, A) => {
      const urlSearchParams = new URLSearchParams();
      if (r) {
        urlSearchParams.set("triggerType", l);
      }
      if (A) {
        urlSearchParams.set("targetKey", A);
      }
      const u = urlSearchParams.toString();
      return requestMtr(
        `${U}/snapshots/board${u ? `?${u}` : ""}`,
        abortController_signal,
      ).then((w) => ({
        ...w,
        targets: w.targets.map(fillTargetHost),
        pendingTargets: w.pendingTargets.map(fillTargetHost),
        focus: fillTargetHost(w.focus),
      }));
    };
    (async () => {
      let l = r ? n.source : "schedule";
      const A =
        h.current.scope === scope && h.current.source === l
          ? h.current.targetKey
          : "";
      const $ = n.targetKey || A;
      let u = await j(l, $);
      if (
        abortController_signal.aborted ||
        (r &&
          n.automatic &&
          l === "schedule" &&
          u.targets.length === 0 &&
          u.pendingTargets.length === 0 &&
          u.hasManualSnapshots &&
          ((l = "manual"),
          (u = await j("manual", "")),
          abortController_signal.aborted))
      ) {
        return;
      }
      const z =
        u.targets.length === 0 &&
        u.pendingTargets.length === 0 &&
        !u.hasManualSnapshots &&
        !u.hasScheduleTargets;
      const N = u.focus?.targetKey || u.defaultTargetKey || "";
      h.current = {
        scope,
        source: l,
        targetKey: N,
      };
      f((w) =>
        loadSucceeded(w, x, {
          board: u,
          source: l,
          empty: z,
        }),
      );
      const H = u.focus?.snapshotId || "";
      const R = `${e}|${H}`;
      if (u.backfillPending && H && !m.current.has(R)) {
        m.current.add(R);
        if (m.current.size > 120) {
          const w = m.current.values().next().value;
          if (w) {
            m.current.delete(w);
          }
        }
        M = setTimeout(() => {
          if (!abortController_signal.aborted) {
            j(l, N)
              .then((w) => {
                if (abortController_signal.aborted) {
                  return;
                }
                const F =
                  w.targets.length === 0 &&
                  w.pendingTargets.length === 0 &&
                  !w.hasManualSnapshots &&
                  !w.hasScheduleTargets;
                f((V) =>
                  loadSucceeded(V, x, {
                    board: w,
                    source: l,
                    empty: F,
                  }),
                );
              })
              .catch(() => {});
          }
        }, 2500);
      }
    })().catch((l) => {
      if (!abortController_signal.aborted) {
        f((A) =>
          loadFailed(
            A,
            x,
            mtrErrorText(l, "加载 MTR 路由看板", {
              object: "MTR 快照",
              read: true,
            }),
          ),
        );
      }
    });
    return () => {
      if (M) {
        clearTimeout(M);
      }
      abortController.abort();
    };
  }, [e, r, scope, n, g, t]);
  const i = b.key?.startsWith(`${scope}|`) ? b : initialLoad();
  const i_data = i.data;
  const E = i_data?.source ?? (r ? n.source : "schedule");
  return {
    data: i_data,
    view: loadView(i, () => false),
    error: i.error,
    loading: i.loading,
    source: E,
    refresh: () => a((y) => y + 1),
    chooseSource: (y, S = "") => {
      if (r) {
        h.current = {
          scope,
          source: y,
          targetKey: S,
        };
        s({
          source: y,
          targetKey: S,
          automatic: false,
        });
      }
    },
    chooseTarget: (y) => {
      h.current = {
        scope,
        source: E,
        targetKey: y,
      };
      s({
        source: E,
        targetKey: y,
        automatic: false,
      });
    },
  };
}
export {
  usePageVisible,
  requestMtr,
  collapseTimeouts,
  hopTone,
  mtrErrorText,
  hopHost,
  formatMs,
  parseMtrResult,
  fetchMtrCapabilities,
  runMtr,
  errorCode,
  mtrApi,
  stripPort,
  readMtrPref,
  asObject,
  saveMtrPref,
  toText,
  useMtrBoard,
};
