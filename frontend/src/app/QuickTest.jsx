import { Fragment, useState, useRef, useEffect } from "react";
import { Dialog, toast } from "./ui-core";
import { Icon } from "./Icon";
import {
  parseMtrResult,
  collapseTimeouts,
  hopTone,
  hopHost,
  formatMs,
  requestMtr,
  fetchMtrCapabilities,
  toText,
  stripPort,
  runMtr,
  errorCode,
  mtrErrorText,
  mtrApi,
  objectList,
} from "./mtr-core";
import "./http";
import { effectiveFamily, AddressFamilyToggle } from "./AddressFamilyToggle";
import "./traffic-libs";
import "./world-map";
function HopTable({ snapshot, masked, raw = false, empty = "暂无跳点数据" }) {
  const h = snapshot ? parseMtrResult(snapshot) : [];
  const F = raw ? h.map((c) => [c]) : collapseTimeouts(h);
  const M = Math.max(5, ...h.map((c) => c.avg || 0));
  let A = "";
  return (
    <div className="mtrm-scroll">
      <table className="mtrm-table">
        <thead>
          <tr>
            {(raw
              ? ["TTL", "Host", "Loss%", "Avg", "Best", "Worst", "Last", "Sent"]
              : [
                  "跳数",
                  "节点信息（IP / 归属地）",
                  "平均延迟（Avg）",
                  "波动区间（Best-Worst）",
                  "丢包率",
                ]
            ).map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {!h.length && (
            <tr>
              <td colSpan={raw ? 8 : 5}>{empty}</td>
            </tr>
          )}
          {F.map((c, y) => {
            const r = c[0];
            const v = hopTone(r);
            const b = c.length > 1;
            const x = !b && !v.timeout && !!r.lineTag && r.lineTag !== A;
            if (!b && !v.timeout && r.lineTag) {
              A = r.lineTag;
            }
            return (
              <tr data-tone={v.tone} key={y}>
                <td>{b ? `${r.hop}-${c.at(-1).hop}` : r.hop}</td>
                <td>
                  <span className="mtrm-host">
                    {b ? "连续无响应跳点" : hopHost(r.host, masked)}
                  </span>
                  {!raw && (
                    <>
                      <small>
                        {b
                          ? `已折叠 ${c.length} 跳`
                          : [x ? r.lineTag : "", r.asn, r.org]
                              .filter(Boolean)
                              .join(" ") || "--"}
                        <br />
                        {r.geo}
                      </small>
                      <span
                        className="mtrm-hop-state text-11"
                        data-tone={v.tone}
                      >
                        {b ? "连续超时" : v.label}
                      </span>
                    </>
                  )}
                </td>
                {raw ? (
                  <>
                    <td>{formatMs(r.loss, "%")}</td>
                    <td>{formatMs(r.avg)}</td>
                    <td>{formatMs(r.best)}</td>
                    <td>{formatMs(r.worst)}</td>
                    <td>{formatMs(r.last)}</td>
                    <td>{r.sent ?? "--"}</td>
                  </>
                ) : (
                  <>
                    <td>
                      {formatMs(r.avg)}
                      <svg
                        className="mtrm-meter"
                        viewBox="0 0 100 4"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <rect
                          width={r.avg ? Math.max(10, (r.avg / M) * 100) : 0}
                          height="4"
                        />
                      </svg>
                    </td>
                    <td>
                      {formatMs(r.best, "")}
                      {" ~ "}
                      {formatMs(r.worst, "")}
                      <small>
                        {"抖动 "}
                        {formatMs(v.spread)}
                      </small>
                    </td>
                    <td
                      className={
                        r.loss != null && r.loss >= 5 ? "mtrm-warning" : ""
                      }
                    >
                      {v.timeout ? "100% 丢包" : formatMs(r.loss, "%")}
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
const IPV4_PRESETS = [
  ["8.8.8.8", "Google DNS"],
  ["1.1.1.1", "Cloudflare DNS"],
  ["9.9.9.9", "Quad9 DNS"],
  ["114.114.114.114", "114DNS"],
  ["223.5.5.5", "AliDNS"],
].map(([l, u]) => ({
  host: l,
  label: u,
}));
const IPV6_PRESETS = [
  ["2001:4860:4860::8888", "Google DNS", "8.8.8.8"],
  ["2606:4700:4700::1111", "Cloudflare DNS", "1.1.1.1"],
  ["2620:fe::fe", "Quad9 DNS", "9.9.9.9"],
  ["2400:3200::1", "AliDNS", "223.5.5.5"],
].map(([l, u, ipv4Host]) => ({
  host: l,
  label: u,
  ipv4Host,
}));
const EMPTY_CAPS = {
  network: null,
  agentSupport: null,
};
const hostKey = (l) => {
  const set = new Set();
  return objectList(l)
    .map((o) => ({
      ...o,
      host: stripPort(o.host).toLowerCase(),
    }))
    .filter((o) => o.host && !set.has(o.host) && set.add(o.host));
};
function QuickTest({
  sid,
  initialHost,
  masked,
  open,
  active = true,
  onClose,
  onSaved,
}) {
  const [A, c] = useState(initialHost);
  const [y, r] = useState(10);
  const [v, b] = useState("auto");
  const [x, W] = useState({
    sid,
    ipv6: EMPTY_CAPS,
  });
  const caps = x.sid === sid ? x.ipv6 : EMPTY_CAPS;
  const I = effectiveFamily(v, caps);
  const [be, U] = useState([]);
  const [V, Y] = useState([]);
  const [E, Ne] = useState("");
  const [P, ye] = useState("");
  const [J, X] = useState("loading");
  const [R, Z] = useState(false);
  const [ee, Ce] = useState("");
  const [p, z] = useState(false);
  const [N, O] = useState(false);
  const [te, T] = useState("");
  const [ae, C] = useState("");
  const [we, w] = useState("");
  const [s, re] = useState(null);
  const S = useRef(null);
  const L = useRef(false);
  const _ = useRef(false);
  useEffect(() => {
    if (!active) {
      z(false);
      O(false);
      T("");
      return;
    }
    const abortController = new AbortController();
    S.current = abortController;
    if (!_.current) {
      requestMtr("/api/admin/v1/monitor/target-catalog", abortController.signal)
        .then((a) => {
          const n = hostKey(a.targets);
          const g = hostKey(a.ipv6Targets);
          if (!abortController.signal.aborted) {
            U(n.length ? n : IPV4_PRESETS);
            Y(g.length ? g : IPV6_PRESETS);
            X("ready");
            _.current = true;
          }
        })
        .catch(() => {
          if (!abortController.signal.aborted) {
            U(IPV4_PRESETS);
            Y(IPV6_PRESETS);
            X("fallback");
            _.current = true;
          }
        });
    }
    return () => {
      abortController.abort();
      S.current = null;
      L.current = false;
    };
  }, [active]);
  useEffect(() => {
    if (!open || !active) {
      return;
    }
    const abortController = new AbortController();
    fetchMtrCapabilities(sid, abortController.signal)
      .then((a) => {
        if (!abortController.signal.aborted) {
          W({
            sid,
            ipv6: a,
          });
          if (a.network === false || a.agentSupport === false) {
            b("auto");
          }
        }
      })
      .catch(() => {
        if (!abortController.signal.aborted) {
          W({
            sid,
            ipv6: EMPTY_CAPS,
          });
        }
      });
    return () => abortController.abort();
  }, [open, active, sid]);
  const j = async () => {
    const t = S.current?.signal;
    if (!t || L.current) {
      return;
    }
    const a = {
      host: stripPort(A),
      count: Math.trunc(y),
      family: I,
    };
    if (!a.host) {
      C("填写检测目标");
      w("");
      return;
    }
    if (!Number.isInteger(y) || y < 1 || y > 20) {
      C("次数需为 1–20 的整数");
      w("");
      return;
    }
    c(a.host);
    L.current = true;
    z(true);
    re(null);
    C("");
    w("");
    T("正在检测…");
    try {
      const value = await runMtr(
        sid,
        a.host,
        a.count,
        t,
        (g) => {
          if (!t.aborted) {
            T(g);
          }
        },
        a.family,
      );
      if (!t.aborted) {
        re({
          host: a.host,
          count: a.count,
          value,
        });
        T("");
      }
    } catch (error) {
      if (!t.aborted) {
        w(errorCode(error));
        C(
          mtrErrorText(error, "检测", {
            unknown: "未收到响应，检测可能已在 Agent 上开始，可稍后重新检测",
          }),
        );
        T("");
      }
    } finally {
      if (S.current?.signal === t) {
        L.current = false;
        if (!t.aborted) {
          z(false);
        }
      }
    }
  };
  const Le = async () => {
    const t = S.current?.signal;
    if (!(!t || L.current || !s)) {
      L.current = true;
      O(true);
      C("");
      w("");
      try {
        const { enrichedHops, ...rest } = s.value;
        await requestMtr(`${mtrApi(sid)}/snapshots`, t, "POST", {
          targetHost: s.host,
          host: s.host,
          count: s.count,
          trigger: "manual",
          result: rest,
        });
        if (!t.aborted) {
          toast("MTR 快照已保存", "success");
          onSaved(s.host);
        }
      } catch (error) {
        if (!t.aborted) {
          w(errorCode(error));
          C(
            mtrErrorText(error, "保存快照", {
              unknown: "未收到保存结果，快照可能已保存，可在快照列表中确认",
            }),
          );
        }
      } finally {
        if (S.current?.signal === t) {
          L.current = false;
          if (!t.aborted) {
            O(false);
          }
        }
      }
    }
  };
  const onChange = (t) => {
    if (t !== I) {
      const a = stripPort(A).toLowerCase();
      const n = V.find(
        (g) =>
          toText(g.ipv4Host) &&
          toText(t === "ipv6" ? g.ipv4Host : g.host) === a,
      );
      if (n) {
        c(toText(t === "ipv6" ? n.host : n.ipv4Host));
      }
    }
    b(t);
  };
  const ne = I === "ipv6" ? V : be;
  const oe = (t, a) => [
    ...new Map(
      ne.filter((n) => n[t]).map((n) => [toText(n[t]), toText(n[a] || n[t])]),
    ).entries(),
  ];
  const le = ne.filter(
    (t) =>
      (!E || t.provinceCode === E) &&
      (!P || t.carrierCode === P) &&
      [t.host, t.label, t.displayLabel, t.provinceName, t.carrierName]
        .join(" ")
        .toLowerCase()
        .includes(ee.toLowerCase()),
  );
  if (!open || !active) {
    return null;
  }
  const m = (() => {
    if (!s) {
      return null;
    }
    const t = parseMtrResult({
      result: s.value,
    });
    const rawHost = toText(s.value.Host ?? s.value.host).trim();
    const n = toText(s.value.family).trim().toLowerCase();
    const family =
      n === "ipv6"
        ? "ipv6"
        : n === "ipv4"
          ? "ipv4"
          : (rawHost || s.host).includes(":")
            ? "ipv6"
            : "ipv4";
    const showArrow =
      !!rawHost &&
      stripPort(rawHost).toLowerCase() !== stripPort(s.host).toLowerCase();
    const G = rawHost
      ? t.find((K) => K.host.toLowerCase() === rawHost.toLowerCase())
      : t.find((K) => K.host.toLowerCase() === s.host.toLowerCase()) ||
        (!s.value.partial && !s.value.timedOut ? t.at(-1) : undefined);
    const endLoss = G?.loss ?? null;
    const endLatency = G && endLoss !== 100 ? G.avg : null;
    return {
      hopsCount: t.length,
      rawHost,
      family,
      showArrow,
      endLatency,
      endLoss,
    };
  })();
  return (
    <Dialog title="快速检测" size="wide" onClose={onClose}>
      <div className="mtrm mtrm-quick">
        <div className="mtrm-quick-cmd">
          <div className="mtrm-target-field">
            <input
              className="mtrm-target-input"
              data-dialog-autofocus
              aria-label="检测目标"
              value={A}
              disabled={p || N}
              onChange={(t) => c(t.target.value)}
              onKeyDown={(t) => {
                if (
                  t.key === "Enter" &&
                  !t.nativeEvent.isComposing &&
                  t.keyCode !== 229
                ) {
                  t.preventDefault();
                  j();
                }
              }}
              placeholder="域名或 IP"
              autoComplete="off"
            />
            <button
              type="button"
              className="ds-button"
              data-variant="ghost"
              data-size="sm"
              aria-expanded={R}
              disabled={p || N}
              onClick={() => Z((t) => !t)}
            >
              选择目标
              <Icon name={R ? "collapse" : "expand"} />
            </button>
          </div>
          <AddressFamilyToggle
            value={I}
            caps={caps}
            disabled={p || N}
            onChange={onChange}
          />
          <label className="mtrm-count-field" data-tooltip="探测包数（1–20）">
            <input
              className="mtrm-count-input"
              type="number"
              aria-label="检测次数"
              min={1}
              max={20}
              value={y}
              disabled={p || N}
              onChange={(t) => r(Number(t.target.value))}
              onKeyDown={(t) => {
                if (t.key === "Enter") {
                  t.preventDefault();
                  j();
                }
              }}
            />
            <span>次</span>
          </label>
          <button
            type="button"
            className="ds-button mtrm-run-btn"
            data-variant="primary"
            disabled={p || N}
            onClick={() => void j()}
          >
            <Icon name="start" />
            {p ? "正在检测…" : "开始检测"}
          </button>
        </div>
        {p && te && (
          <p role="status" className="text-xs text-theme-secondary">
            {te}
          </p>
        )}
        {R && (
          <div className="mtrm-catalog">
            <div className="mtrm-catalog-filters">
              <input
                aria-label="搜索目标"
                placeholder="搜索目标"
                value={ee}
                onChange={(t) => Ce(t.target.value)}
              />
              <select
                aria-label="省份"
                value={E}
                onChange={(t) => Ne(t.target.value)}
              >
                <option value="">全部省份</option>
                {oe("provinceCode", "provinceName").map(([t, a]) => (
                  <option value={t} key={t}>
                    {a}
                  </option>
                ))}
              </select>
              <select
                aria-label="运营商"
                value={P}
                onChange={(t) => ye(t.target.value)}
              >
                <option value="">全部运营商</option>
                {oe("carrierCode", "carrierName").map(([t, a]) => (
                  <option value={t} key={t}>
                    {a}
                  </option>
                ))}
              </select>
            </div>
            {J === "fallback" && (
              <p className="mtrm-catalog-note" role="status">
                目标列表加载失败，暂用内置目标
              </p>
            )}
            <div className="mtrm-catalog-list">
              {le.map((t) => (
                <button
                  type="button"
                  className="ds-button mtrm-catalog-item"
                  disabled={p || N}
                  onClick={() => {
                    c(toText(t.host));
                    Z(false);
                  }}
                  key={toText(t.host)}
                >
                  {toText(t.displayLabel || t.label)}
                  {" · "}
                  {hopHost(t.host, masked)}
                </button>
              ))}
              {!le.length && J !== "loading" && (
                <span className="text-xs text-theme-secondary">
                  没有匹配的目标
                </span>
              )}
            </div>
          </div>
        )}
        {ae && (
          <div role="alert" className="diag-error-bar">
            <span className="diag-error-main">
              <span className="diag-error-dot" aria-hidden="true" />
              <span>{ae}</span>
            </span>
            {we === "MTR_TARGET_FAMILY_UNAVAILABLE" && (
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                disabled={p || N}
                onClick={() => {
                  onChange("auto");
                  C("");
                  w("");
                }}
              >
                改用自动
              </button>
            )}
          </div>
        )}
        {s && m && (
          <div className="mtrm-result">
            <div className="mtrm-result-head">
              <div className="mtrm-result-summary">
                <span className="diag-family-tag" data-family={m.family}>
                  {m.family === "ipv6" ? "IPv6" : "IPv4"}
                </span>
                <span className="mtrm-result-endpoint">
                  {m.showArrow ? (
                    <>
                      <span>{hopHost(s.host, masked)}</span>
                      <span className="mtrm-sep" aria-hidden="true">
                        →
                      </span>
                      <code>{hopHost(m.rawHost, masked)}</code>
                    </>
                  ) : m.rawHost ? (
                    <code>{hopHost(m.rawHost, masked)}</code>
                  ) : (
                    <span>{hopHost(s.host, masked)}</span>
                  )}
                </span>
                <span className="mtrm-sep" aria-hidden="true">
                  ·
                </span>
                <span>
                  {m.hopsCount}
                  {" 跳"}
                </span>
                <span className="mtrm-sep" aria-hidden="true">
                  ·
                </span>
                <span>
                  {"终点 "}
                  {formatMs(m.endLatency, " ms")}
                </span>
                <span className="mtrm-sep" aria-hidden="true">
                  ·
                </span>
                <span>
                  {m.endLoss == null
                    ? "-- 丢包"
                    : `${formatMs(m.endLoss, "%")} 丢包`}
                </span>
                <span className="mtrm-sep" aria-hidden="true">
                  ·
                </span>
                <span>
                  {s.count}
                  {" 次"}
                </span>
              </div>
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                disabled={p || N}
                onClick={() => void Le()}
              >
                {N ? "正在保存…" : "保存快照"}
              </button>
            </div>
            <HopTable
              snapshot={
                Array.isArray(s.value.enrichedHops)
                  ? {
                      result: s.value,
                      hops: s.value.enrichedHops,
                    }
                  : {
                      result: s.value,
                    }
              }
              masked={masked}
              raw={!Array.isArray(s.value.enrichedHops)}
              empty="暂无检测结果"
            />
          </div>
        )}
      </div>
    </Dialog>
  );
}
export { QuickTest as default };
