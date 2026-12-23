import { useState, useRef, useEffect, Fragment, Suspense, lazy } from "react";
import { ErrorBoundary } from "./runtime";
import { RouteWorkspace } from "./RouteKit";
import { SkelFill, TabSkeleton } from "./app";
import { Dialog, toast } from "./ui-core";
import { Icon } from "./Icon";
import { StateNote, StateView } from "./State";
import {
  usePageVisible,
  useMtrBoard,
  saveMtrPref,
  requestMtr,
  mtrApi,
  mtrErrorText,
  readMtrPref,
} from "./mtr-core";
import "./http";
import "./world-map";
import "./format";
import "./traffic-libs";
const QuickTest = lazy(() => import("./QuickTest"));
function MtrMonitor({ sid, active, admin = true }) {
  return (
    <MtrBoard
      sid={sid}
      active={active}
      admin={admin}
      key={JSON.stringify([sid, admin])}
    />
  );
}
function MtrBoard({ sid, active, admin = true }) {
  const f = usePageVisible(active);
  const n = useMtrBoard(sid, f, admin);
  const { data } = n;
  const [z, P] = useState(
    () =>
      admin &&
      ["1", "true"].includes(readMtrPref("mask_ip_for_screenshot", "0")),
  );
  const masked = admin && z;
  const [$, A] = useState(false);
  const [k, m] = useState(false);
  const [snapView, setSnapView] = useState(0); // 点「查看快照」后直接打开刚测的目标
  const [L, h] = useState(false);
  const [S, p] = useState(null);
  const [s, b] = useState("");
  const N = useRef(null);
  const c = useRef(false);
  useEffect(() => {
    if (!f) {
      b("");
      h(false);
      p(null);
      return;
    }
    const abortController = new AbortController();
    N.current = abortController;
    return () => {
      abortController.abort();
      N.current = null;
      c.current = false;
    };
  }, [f, sid]);
  useEffect(() => {
    if (active) {
      if (k) {
        A(true);
      }
    } else {
      m(false);
    }
  }, [active, k]);
  const B = async () => {
    const t = N.current?.signal;
    if (!(!admin || !t || c.current)) {
      c.current = true;
      b("clear");
      try {
        const a = await requestMtr(`${mtrApi(sid)}/snapshots`, t, "DELETE", {
          trigger: "manual",
        });
        if (!t.aborted) {
          toast(`已清理手动快照 ${Number(a.deleted || 0)} 条`, "success");
          h(false);
          n.refresh();
        }
      } catch (error) {
        if (!t.aborted) {
          toast(
            mtrErrorText(error, "清理手动快照", {
              unknown: "未收到清理结果，手动快照可能已清理，请刷新后查看",
            }),
            "error",
          );
        }
      } finally {
        if (!t.aborted) {
          b("");
          c.current = false;
        }
      }
    }
  };
  const O = async (t) => {
    const a = N.current?.signal;
    if (!(!admin || !a || c.current)) {
      c.current = true;
      b("delete");
      try {
        await requestMtr(
          `${mtrApi(sid)}/snapshots/${encodeURIComponent(t)}`,
          a,
          "DELETE",
        );
        if (!a.aborted) {
          toast("已删除该 MTR 快照", "success");
          p(null);
          n.refresh();
        }
      } catch (error) {
        if (!a.aborted) {
          toast(mtrErrorText(error, "删除快照"), "error");
        }
      } finally {
        if (!a.aborted) {
          b("");
          c.current = false;
        }
      }
    }
  };
  const board = data?.board ?? null;
  const T = !!(
    board &&
    (board.targets.length > 0 || board.pendingTargets.length > 0)
  );
  return (
    <div className="mtrm">
      <header className="mtrm-card glass-card">
        <div className="mtrm-row">
          <h2>
            <Icon name="route" />
            MTR 路由监控
          </h2>
          <span className="mtrm-note">
            <StateNote
              note={n.view.note}
              subject="MTR 路由看板"
              onRetry={n.refresh}
            />
          </span>
          {admin ? (
            <div className="mtrm-actions">
              <div
                className="ds-segmented"
                data-size="sm"
                role="group"
                aria-label="快照来源"
              >
                {["schedule", "manual"].map((t) => (
                  <button
                    type="button"
                    aria-pressed={n.source === t}
                    onClick={() => n.chooseSource(t)}
                    key={t}
                  >
                    {t === "schedule" ? "定时任务" : "手动快照"}
                  </button>
                ))}
              </div>
              {n.source === "manual" && T ? (
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  data-tone="danger"
                  disabled={!!s}
                  onClick={() => h(true)}
                >
                  清理手动快照
                </button>
              ) : null}
              <button
                type="button"
                className="ds-button mtrm-quick-button"
                data-size="sm"
                onClick={() => m(true)}
              >
                <Icon name="start" />
                快速检测
              </button>
              <a
                className="ds-button"
                data-size="sm"
                href={`/admin/monitor?sid=${encodeURIComponent(sid)}#monitor-route-detection`}
              >
                <Icon name="settings" size="xs" />
                路由方案
              </a>
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                aria-pressed={masked}
                data-tooltip="用于截图时隐藏 IP"
                onClick={() => {
                  P(!masked);
                  saveMtrPref("mask_ip_for_screenshot", masked ? "0" : "1");
                }}
              >
                <Icon name={masked ? "hidden" : "visible"} />
                隐藏IP：{masked ? "开" : "关"}
              </button>
            </div>
          ) : null}
        </div>
      </header>
      {!active || n.view.view === "skeleton" || (!data && !n.error) ? (
        <SkelFill>
          <TabSkeleton tab="tool" />
        </SkelFill>
      ) : !data || !board ? (
        <section className="mtrm-card glass-card">
          <StateView
            kind="error"
            title="MTR 路由看板加载失败"
            reason={n.error}
            onRetry={n.refresh}
          />
        </section>
      ) : data.empty ? (
        <section className="mtrm-card glass-card">
          <h3>{admin ? "暂无 MTR 监控目标" : "暂无公开的路由监控记录"}</h3>
          {admin ? (
            <>
              <p>添加定时目标后可自动跟踪路径走向、延迟丢包与路由变更。</p>
              <div className="mtrm-actions">
                <button
                  type="button"
                  className="ds-button"
                  onClick={() => m(true)}
                >
                  快速检测
                </button>
                <a
                  className="ds-button"
                  href={`/admin/monitor?sid=${encodeURIComponent(sid)}#monitor-route-detection`}
                >
                  配置路由监控方案
                </a>
              </div>
            </>
          ) : null}
        </section>
      ) : T ? (
        <ErrorBoundary name="MTR 路由工作台">
          <RouteWorkspace
            board={board}
            variant="full"
            className="glass-card"
            masked={masked}
            admin={admin}
            loadingFocus={n.loading}
            onSelectTarget={(t) => n.chooseTarget(t)}
            onDeleteSnapshot={admin ? (t) => p(t) : undefined}
            deletingSnapshot={s === "delete"}
            initialMode={snapView ? "single" : undefined}
            key={snapView}
          />
        </ErrorBoundary>
      ) : (
        <section className="mtrm-card glass-card">
          <h3>
            {n.source === "manual"
              ? "暂无手动保存的 MTR 快照"
              : "暂无定时监控目标"}
          </h3>
          {admin ? (
            <div className="mtrm-actions">
              {n.source === "manual" ? (
                <button
                  type="button"
                  className="ds-button"
                  onClick={() => m(true)}
                >
                  立即快速检测
                </button>
              ) : (
                <a
                  className="ds-button"
                  href={`/admin/monitor?sid=${encodeURIComponent(sid)}#monitor-route-detection`}
                >
                  配置路由监控方案
                </a>
              )}
              <button
                type="button"
                className="ds-button"
                onClick={() =>
                  n.chooseSource(n.source === "manual" ? "schedule" : "manual")
                }
              >
                查看{n.source === "manual" ? "定时任务" : "手动快照"}
              </button>
            </div>
          ) : null}
        </section>
      )}
      {admin && (k || $) ? (
        <ErrorBoundary name="快速检测">
          <Suspense fallback={null}>
            <QuickTest
              active={active}
              open={k}
              sid={sid}
              initialHost={board?.focus?.targetHost || ""}
              masked={masked}
              onClose={() => m(false)}
              onSaved={(t) => {
                n.chooseSource("manual", t);
                setSnapView((a) => a + 1);
                m(false);
              }}
            />
          </Suspense>
        </ErrorBoundary>
      ) : null}
      {admin && L ? (
        <Dialog
          title="清理手动快照"
          busy={s === "clear"}
          onClose={() => h(false)}
          footer={
            <>
              <button
                type="button"
                className="ds-button"
                disabled={s === "clear"}
                onClick={() => h(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="ds-button"
                data-tone="danger"
                disabled={s === "clear"}
                onClick={() => void B()}
              >
                {s === "clear" ? "正在清理" : "确认清理"}
              </button>
            </>
          }
        >
          <p>将删除当前节点的全部手动快照，无法恢复</p>
        </Dialog>
      ) : null}
      {admin && S ? (
        <Dialog
          title="删除 MTR 快照"
          busy={s === "delete"}
          onClose={() => p(null)}
          footer={
            <>
              <button
                type="button"
                className="ds-button"
                disabled={s === "delete"}
                onClick={() => p(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="ds-button"
                data-tone="danger"
                disabled={s === "delete"}
                onClick={() => void O(S)}
              >
                {s === "delete" ? "正在删除" : "确认删除"}
              </button>
            </>
          }
        >
          <p>
            将删除当前选中的 MTR 快照记录，若为最新记录将自动回退到上一条状态
          </p>
        </Dialog>
      ) : null}
    </div>
  );
}
export { MtrMonitor as default };
