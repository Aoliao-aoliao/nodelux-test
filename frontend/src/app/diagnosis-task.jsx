import { fetchJSON, describeRequestError, HttpError } from "./http";
const FINAL_STATES = new Set(["done", "failed", "expired", "canceled"]);
const QUEUED_TEXT = "已入队，等待 Agent 执行";
const POLL_RETRY_TEXT = "任务状态查询失败，正在重试";
function unwrap(i) {
  if (!i.success || i.data == null) {
    throw Object.assign(new Error(i.message || i.msg || "返回结果异常"), {
      kind: "failed",
    });
  }
  return i.data;
}
const EMPTY_CAPABILITIES = {
  network: null,
  agentSupport: null,
};
export { EMPTY_CAPABILITIES };
async function fetchCapabilities(i, l, signal) {
  const t = unwrap(
    await fetchJSON(
      `/api/admin/v1/servers/${encodeURIComponent(i)}/${l}/capabilities`,
      {
        cache: "no-store",
        signal,
      },
    ),
  );
  const c = t.ipv6 && typeof t.ipv6 === "object" ? t.ipv6 : {};
  const n = (m) => {
    if (typeof m === "boolean") {
      return m;
    }
    return null;
  };
  return {
    network: n(c.network),
    agentSupport: n(c.agentSupport),
  };
}
export { fetchCapabilities };
function pollDeadline(i, l, expireAt, t = Date.now()) {
  const c = Number.isFinite(expireAt) ? expireAt * 1000 - t + 5000 : 0;
  if (i === "iperf3") {
    return Math.min(3900000, Math.max(15000, l * 1000 + 30000, c));
  }
  return Math.min(3900000, Math.max(60000, c));
}
function taskError(i, l, overrides) {
  const t = describeRequestError(i, l, {
    overrides,
  });
  const c = i?.payload?.message;
  const message =
    (t.kind === "failed" || t.kind === "rejected") &&
    typeof c === "string" &&
    /^[^：:\n]{1,16}失败[：:]/.test(c.trim())
      ? c.trim()
      : "";
  if (message) {
    return {
      ...t,
      message,
    };
  }
  return t;
}
const isTimeout = (signal) =>
  signal.aborted && signal.reason?.name === "TimeoutError";
// 面板自己回的报错都带 errorCode。反向代理、防护页给的 404，面板重启那一会儿的 404，都没有，不能当成「不存在」
const saidByPanel = (error) => typeof error?.payload?.errorCode === "string";
function createDiagnosisTask(i, l) {
  const f = `/api/admin/v1/servers/${encodeURIComponent(i)}`;
  let t = {
    busy: false,
    canceling: false,
    taskId: "",
    status: "未开始",
    error: "",
    errorCode: "",
    result: null,
  };
  const set = new Set();
  let n = true;
  let m = false;
  let u = 0;
  let v = 0;
  let k = false;
  let w;
  let g;
  const set_1 = new Set();
  const set_2 = new Set();
  const o = (e) => {
    if (n) {
      t = {
        ...t,
        ...e,
      };
      set.forEach((a) => a());
    }
  };
  const y = () => {
    clearTimeout(w);
    w = undefined;
    g?.abort();
    g = undefined;
  };
  async function C(e, a, r, d) {
    set_1.add(r);
    const s = setTimeout(
      () => r.abort(new DOMException("timeout", "TimeoutError")),
      d,
    );
    set_2.add(s);
    try {
      const b = await fetchJSON(f + e, {
        method: a === undefined ? "GET" : "POST",
        ...(a === undefined
          ? {}
          : {
              body: JSON.stringify(a),
            }),
        cache: "no-store",
        signal: r.signal,
      });
      return unwrap(b);
    } finally {
      clearTimeout(s);
      set_2.delete(s);
      set_1.delete(r);
    }
  }
  function E(e) {
    const a = e.status?.toLowerCase();
    if (a === "canceled") {
      o({
        busy: false,
        taskId: "",
        status: "已终止，Agent 上的测试可能仍运行到结束",
        error: "",
      });
    } else if (a === "expired") {
      o({
        busy: false,
        taskId: "",
        status: "已过期",
        error: "Agent 未在有效期内返回结果，请重新测试",
      });
    } else if (a === "failed") {
      o({
        busy: false,
        taskId: "",
        status: "失败",
        error: e.error || "执行失败",
        errorCode: e.errorCode || "",
      });
    } else if (e.result == null && e.error) {
      o({
        busy: false,
        taskId: "",
        status: "失败",
        error: e.error,
        errorCode: e.errorCode || "",
      });
    } else if (e.result != null) {
      o({
        busy: false,
        taskId: "",
        status: "完成",
        error: "",
        errorCode: "",
        result: e.result,
        durationMs: e.durationMs,
      });
    } else {
      o({
        busy: false,
        taskId: "",
        status: "未取得结果",
        error: "任务已结束但没有返回结果，请重新测试",
      });
    }
  }
  async function h(e = false) {
    if (!n || !m || !t.taskId || g || t.canceling || (!e && k)) {
      return;
    }
    if (!e && Date.now() >= v) {
      k = true;
      o({
        busy: false,
        status: "未收到结果",
        error: "任务可能仍在 Agent 上运行，可终止任务，或稍后重新测试",
      });
      return;
    }
    const a = u;
    const abortController = new AbortController();
    g = abortController;
    let d = true;
    try {
      const s = await C(
        `/manual-diagnosis/tasks/${encodeURIComponent(t.taskId)}`,
        undefined,
        abortController,
        Math.max(5000, Math.min(15000, v - Date.now())),
      );
      if (!n || abortController.signal.aborted || a !== u) {
        return;
      }
      if (FINAL_STATES.has(s.status?.toLowerCase() || "")) {
        E(s);
      } else if (t.status === POLL_RETRY_TEXT) {
        o({
          status: QUEUED_TEXT,
        });
      }
    } catch (error) {
      if (
        n &&
        a === u &&
        (!abortController.signal.aborted || isTimeout(abortController.signal))
      ) {
        const { kind } = describeRequestError(error, undefined, {
          object: "任务状态",
          read: true,
        });
        if (
          error instanceof HttpError &&
          error.status === 404 &&
          saidByPanel(error)
        ) {
          d = false;
          o({
            busy: false,
            taskId: "",
            status: "未取得结果",
            error: "任务记录已不存在，无法获取结果，请重新测试",
          });
        } else if (kind === "auth") {
          d = false;
          k = true;
          o({
            busy: false,
            status: "无法获取任务状态",
            error: "登录已失效，任务可能仍在 Agent 上运行，请重新登录后查看",
          });
        } else {
          o({
            status: POLL_RETRY_TEXT,
          });
        }
      }
    } finally {
      if (g === abortController) {
        g = undefined;
      }
      if (
        d &&
        n &&
        m &&
        t.taskId &&
        a === u &&
        !t.canceling &&
        (!abortController.signal.aborted || isTimeout(abortController.signal))
      ) {
        w = setTimeout(() => {
          w = undefined;
          h();
        }, 2000);
      }
    }
  }
  return {
    getState: () => t,
    subscribe(e) {
      set.add(e);
      return () => {
        set.delete(e);
      };
    },
    setActive(e) {
      m = e;
      y();
      if (m) {
        h(true); // 切走期间没在查：先查一次，别直接按超时算
      }
    },
    async start(e) {
      if (!n || t.busy) {
        return;
      }
      const a = ++u;
      const r = Number(e.time ?? e.count) || 10;
      k = false;
      o({
        busy: true,
        canceling: false,
        taskId: "",
        status: "正在测试…",
        error: "",
        errorCode: "",
        result: null,
        durationMs: undefined,
      });
      const abortController = new AbortController();
      try {
        const s = await C(
          `/${l}/diagnose`,
          e,
          abortController,
          l === "iperf3" ? Math.min(3900000, r * 1000 + 45000) : 180000,
        );
        if (!n || a !== u) {
          return;
        }
        if (s.mode === "task") {
          if (!s.taskId) {
            throw Object.assign(new Error("缺少任务ID"), {
              kind: "failed",
            });
          }
          v = Date.now() + pollDeadline(l, r, s.expireAt);
          o({
            taskId: s.taskId,
            status: QUEUED_TEXT,
          });
          h();
        } else {
          E(s);
        }
      } catch (error) {
        if (n && a === u) {
          const { kind, message } = taskError(error, "发起测试", {
            unknown: "未收到响应，测试可能已在 Agent 上开始，请稍后重新测试",
          });
          const T = error?.payload?.errorCode;
          if (kind !== "canceled") {
            o({
              busy: false,
              taskId: "",
              status: kind === "unknown" ? "未收到结果" : "失败",
              error: message,
              errorCode: typeof T === "string" ? T : "",
            });
          }
        }
      }
    },
    async cancel() {
      if (!n || !t.taskId || t.canceling) {
        return;
      }
      const t_taskId = t.taskId;
      const a = u;
      o({
        canceling: true,
      });
      y();
      try {
        const r = await C(
          `/manual-diagnosis/tasks/${encodeURIComponent(t_taskId)}/cancel`,
          {},
          new AbortController(),
          15000,
        );
        if (!n || a !== u) {
          return;
        }
        if (r.status?.toLowerCase() === "canceled") {
          E(r);
        } else if (!FINAL_STATES.has(r.status?.toLowerCase() || "")) {
          o({
            error: "终止未生效，任务仍在运行",
          });
        }
      } catch (error) {
        if (n && a === u) {
          const { kind, message } = taskError(error, "终止任务", {
            unknown: "未收到终止结果，任务可能已终止，正在确认任务状态",
          });
          if (kind !== "canceled") {
            o({
              error: message,
            });
          }
        }
      } finally {
        if (n && a === u) {
          o({
            canceling: false,
          });
          h(true);
        }
      }
    },
    clearError() {
      if (!t.busy) {
        o({
          error: "",
          errorCode: "",
        });
      }
    },
    dispose() {
      n = false;
      u++;
      y();
      set_1.forEach((e) => e.abort());
      set_1.clear();
      set_2.forEach((e) => clearTimeout(e));
      set_2.clear();
      set.clear();
    },
  };
}
export { createDiagnosisTask };
