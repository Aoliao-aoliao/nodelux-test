import { useRef, useCallback, useMemo, useState, useEffect, Fragment } from "react";
import { createPortal } from "react-dom";
import { Icon as I_1 } from "../app/Icon";
import { BusinessTime } from "../app/business-time";
import { useAnchoredPanel } from "./admin-core";
const WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"];
const HOUR_OPTIONS = Array.from(
  {
    length: 24,
  },
  (r, t) => String(t).padStart(2, "0"),
);
const MINUTE_OPTIONS = Array.from(
  {
    length: 60,
  },
  (r, t) => String(t).padStart(2, "0"),
);
const MINUTE_STEP_OPTIONS = Array.from(
  {
    length: 12,
  },
  (r, t) => String(t * 5).padStart(2, "0"),
);
const DEFAULT_TZ_OFFSET_MIN = 480;
function pad2(r) {
  return String(r).padStart(2, "0");
}
function formatYmd(r, t, i) {
  return `${String(r).padStart(4, "0")}-${pad2(t + 1)}-${pad2(i)}`;
}
function todayYmd(r = Date.now(), t = DEFAULT_TZ_OFFSET_MIN) {
  const i = new Date(r + t * 60 * 1000);
  return formatYmd(i.getUTCFullYear(), i.getUTCMonth(), i.getUTCDate());
}
function parseDate(r) {
  const t = String(r ?? "")
    .trim()
    .match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!t) {
    return null;
  }
  const year = Number(t[1]);
  const month = Number(t[2]) - 1;
  const o = Number(t[3]);
  if (month < 0 || month > 11 || o < 1 || o > 31) {
    return null;
  }
  const l = new Date(Date.UTC(year, month, o));
  if (l.getUTCFullYear() !== year || l.getUTCMonth() !== month || l.getUTCDate() !== o) {
    return null;
  }
  return {
    year,
    month,
    day: o,
    normalized: formatYmd(year, month, o),
  };
}
function parseTime(r) {
  const t = String(r ?? "")
    .trim()
    .match(/^(\d{1,2}):(\d{2})$/);
  if (!t) {
    return null;
  }
  const i = Number(t[1]);
  const c = Number(t[2]);
  if (i < 0 || i > 23 || c < 0 || c > 59) {
    return null;
  }
  const hour = pad2(i);
  const minute = pad2(c);
  return {
    hour,
    minute,
    normalized: `${hour}:${minute}`,
  };
}
function monthGrid(year, month) {
  const c = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const o = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const l = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const T = new Date(Date.UTC(year, month - 1, 1));
  const N = new Date(Date.UTC(year, month + 1, 1));
  const u = [];
  for (let s = c - 1; s >= 0; s -= 1) {
    const p = l - s;
    u.push({
      ymd: formatYmd(T.getUTCFullYear(), T.getUTCMonth(), p),
      day: p,
      outside: true,
    });
  }
  for (let s = 1; s <= o; s += 1) {
    u.push({
      ymd: formatYmd(year, month, s),
      day: s,
      outside: false,
    });
  }
  let y = 1;
  while (u.length < 42) {
    u.push({
      ymd: formatYmd(N.getUTCFullYear(), N.getUTCMonth(), y),
      day: y,
      outside: true,
    });
    y += 1;
  }
  return u;
}
function DateInput({
  id,
  value,
  onChange,
  placeholder = "YYYY-MM-DD",
  disabled = false,
  clearable = true,
  ariaLabel = "选择日期",
  className = "",
  todayDate,
  timeZoneOffsetMinutes = DEFAULT_TZ_OFFSET_MIN,
}) {
  const s = useRef(null);
  const p = useRef(null);
  const M = useRef(null);
  const D = useCallback(() => {
    if (todayDate) {
      const a = parseDate(todayDate);
      if (a) {
        return a.normalized;
      }
    }
    return todayYmd(Date.now(), timeZoneOffsetMinutes);
  }, [todayDate, timeZoneOffsetMinutes]);
  const g = useMemo(() => parseDate(value), [value]);
  const [b, w] = useState(false);
  const [U, m] = useState(value);
  const [n, d] = useState(() => {
    const a = parseDate(value) ?? parseDate(D());
    return {
      year: a.year,
      month: a.month,
    };
  });
  useEffect(() => {
    m(value);
    const a = parseDate(value);
    if (a) {
      d({
        year: a.year,
        month: a.month,
      });
    }
  }, [value]);
  const f = useCallback((a) => {
    w(false);
    if (a) {
      p.current?.focus();
    }
  }, []);
  useAnchoredPanel({
    open: b,
    anchor: s,
    panelRef: M,
    focusReturnRef: p,
    onClose: f,
    align: "left",
    gap: 4,
    edge: 8,
  });
  const R = useCallback((a) => {
    d((h) => {
      const k = new Date(Date.UTC(h.year, h.month + a, 1));
      return {
        year: k.getUTCFullYear(),
        month: k.getUTCMonth(),
      };
    });
  }, []);
  const B = useMemo(() => monthGrid(n.year, n.month), [n.year, n.month]);
  const _ = D();
  return (
    <>
      <div
        ref={s}
        className={`admin-datetime-field${className ? ` ${className}` : ""}`}
        data-open={b ? "true" : undefined}
        data-disabled={disabled ? "true" : undefined}
      >
        <input
          id={id}
          type="text"
          inputMode="numeric"
          className="admin-datetime-input"
          value={U}
          placeholder={placeholder}
          aria-label={ariaLabel}
          disabled={disabled}
          autoComplete="off"
          onChange={(a) => {
            const value = a.target.value;
            m(value);
            if (!value.trim() && clearable) {
              onChange("");
              return;
            }
            const k = parseDate(value);
            if (k && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
              d({
                year: k.year,
                month: k.month,
              });
              onChange(k.normalized);
            }
          }}
          onBlur={() => {
            if (!U.trim() && clearable) {
              if (value !== "") {
                onChange("");
              }
              m("");
              return;
            }
            const a = parseDate(U);
            if (a) {
              m(a.normalized);
              d({
                year: a.year,
                month: a.month,
              });
              if (a.normalized !== value) {
                onChange(a.normalized);
              }
            } else {
              m(value);
            }
          }}
        />
        {clearable && value && !disabled ? (
          <button
            type="button"
            className="admin-datetime-clear"
            aria-label="清空日期"
            onClick={() => {
              onChange("");
              m("");
            }}
          >
            <I_1 name="clear-input" size="xs" />
          </button>
        ) : null}
        <button
          ref={p}
          type="button"
          className="admin-datetime-trigger"
          aria-label="打开日历"
          aria-expanded={b}
          disabled={disabled}
          onClick={() => {
            if (!disabled) {
              if (!b) {
                const a = g ?? parseDate(_);
                d({
                  year: a.year,
                  month: a.month,
                });
              }
              w((a) => !a);
            }
          }}
        >
          <I_1 name="calendar" size="sm" tone="muted" />
        </button>
      </div>
      {b &&
        createPortal(
          <div ref={M} role="region" aria-label="日历面板" className="admin-datepicker-popover ds-popover">
            <div className="admin-datepicker-header">
              <div className="admin-datepicker-nav">
                <button
                  type="button"
                  className="admin-datepicker-nav-action"
                  aria-label="上一年"
                  onClick={() => R(-12)}
                >
                  <I_1 name="first-page" size="xs" />
                </button>
                <button
                  type="button"
                  className="admin-datepicker-nav-action"
                  aria-label="上一月"
                  onClick={() => R(-1)}
                >
                  <I_1 name="previous" size="xs" />
                </button>
              </div>
              <span className="admin-datepicker-title">
                {n.year}
                {" 年 "}
                {n.month + 1}
                {" 月"}
              </span>
              <div className="admin-datepicker-nav">
                <button
                  type="button"
                  className="admin-datepicker-nav-action"
                  aria-label="下一月"
                  onClick={() => R(1)}
                >
                  <I_1 name="next" size="xs" />
                </button>
                <button
                  type="button"
                  className="admin-datepicker-nav-action"
                  aria-label="下一年"
                  onClick={() => R(12)}
                >
                  <I_1 name="last-page" size="xs" />
                </button>
              </div>
            </div>
            <div className="admin-datepicker-weekdays" aria-hidden="true">
              {WEEKDAY_LABELS.map((a) => (
                <span className="admin-datepicker-weekday" key={a}>
                  {a}
                </span>
              ))}
            </div>
            <div className="admin-datepicker-grid" role="grid" aria-label="日期选择">
              {B.map((a) => {
                const h = g?.normalized === a.ymd;
                const k = a.ymd === _;
                return (
                  <button
                    type="button"
                    role="gridcell"
                    aria-selected={h}
                    data-date={a.ymd}
                    data-outside={a.outside ? "true" : undefined}
                    data-today={k ? "true" : undefined}
                    data-selected={h ? "true" : undefined}
                    className="admin-datepicker-day"
                    onClick={() => {
                      onChange(a.ymd);
                      m(a.ymd);
                      f(true);
                    }}
                    key={a.ymd}
                  >
                    {a.day}
                  </button>
                );
              })}
            </div>
            <div className="admin-datepicker-footer">
              <button
                type="button"
                className="ds-button"
                data-variant="ghost"
                data-size="sm"
                onClick={() => {
                  const a = D();
                  onChange(a);
                  m(a);
                  f(true);
                }}
              >
                今天
              </button>
              {clearable ? (
                <button
                  type="button"
                  className="ds-button"
                  data-variant="ghost"
                  data-size="sm"
                  onClick={() => {
                    onChange("");
                    m("");
                    f(true);
                  }}
                >
                  清空
                </button>
              ) : null}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
export { DateInput };
function TimeInput({
  id,
  value,
  onChange,
  placeholder = "HH:mm",
  disabled = false,
  ariaLabel = "选择时间",
  className = "",
}) {
  const N = useRef(null);
  const u = useRef(null);
  const y = useRef(null);
  const s = useMemo(() => parseTime(value), [value]);
  const [p, M] = useState(false);
  const [D, g] = useState(value);
  useEffect(() => {
    g(value);
  }, [value]);
  const b = useCallback((n) => {
    M(false);
    if (n) {
      u.current?.focus();
    }
  }, []);
  useAnchoredPanel({
    open: p,
    anchor: N,
    panelRef: y,
    focusReturnRef: u,
    onClose: b,
    align: "left",
    gap: 4,
    edge: 8,
  });
  const w = s?.hour ?? "00";
  const U = s?.minute ?? "00";
  const m = useCallback(
    (n, d) => {
      const f = `${n}:${d}`;
      g(f);
      onChange(f);
    },
    [onChange],
  );
  return (
    <>
      <div
        ref={N}
        className={`admin-datetime-field${className ? ` ${className}` : ""}`}
        data-kind="time"
        data-open={p ? "true" : undefined}
        data-disabled={disabled ? "true" : undefined}
      >
        <input
          id={id}
          type="text"
          inputMode="numeric"
          className="admin-datetime-input"
          value={D}
          placeholder={placeholder}
          aria-label={ariaLabel}
          disabled={disabled}
          autoComplete="off"
          onChange={(n) => {
            const value = n.target.value;
            g(value);
            if (/^\d{2}:\d{2}$/.test(value.trim())) {
              const f = parseTime(value);
              if (f) {
                onChange(f.normalized);
              }
            }
          }}
          onBlur={() => {
            const n = parseTime(D);
            if (n) {
              g(n.normalized);
              if (n.normalized !== value) {
                onChange(n.normalized);
              }
            } else {
              g(value);
            }
          }}
        />
        <button
          ref={u}
          type="button"
          className="admin-datetime-trigger"
          aria-label="打开时间选择"
          aria-expanded={p}
          disabled={disabled}
          onClick={() => {
            if (!disabled) {
              M((n) => !n);
            }
          }}
        >
          <I_1 name="clock" size="sm" tone="muted" />
        </button>
      </div>
      {p &&
        createPortal(
          <div
            ref={y}
            role="region"
            aria-label="时间选择面板"
            className="admin-timepicker-popover ds-popover"
          >
            <div className="admin-timepicker-quick">
              <span className="admin-timepicker-quick-label">5 分步进</span>
              <div className="admin-timepicker-quick-grid">
                {MINUTE_STEP_OPTIONS.map((n) => {
                  const d = U === n && !!s;
                  return (
                    <button
                      type="button"
                      className="admin-timepicker-chip"
                      data-minute-quick={n}
                      data-selected={d ? "true" : undefined}
                      aria-pressed={d}
                      onClick={() => m(w, n)}
                      key={n}
                    >
                      :{n}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="admin-timepicker-columns">
              <div className="admin-timepicker-col">
                <div className="admin-timepicker-col-head">小时</div>
                <div className="admin-timepicker-list" role="listbox" aria-label="小时">
                  {HOUR_OPTIONS.map((n) => {
                    const d = s?.hour === n;
                    return (
                      <button
                        type="button"
                        role="option"
                        aria-selected={d}
                        data-hour={n}
                        data-selected={d ? "true" : undefined}
                        className="admin-timepicker-cell"
                        onClick={() => m(n, U)}
                        key={n}
                      >
                        {n}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="admin-timepicker-col">
                <div className="admin-timepicker-col-head">分钟</div>
                <div className="admin-timepicker-list" role="listbox" aria-label="分钟">
                  {MINUTE_OPTIONS.map((n) => {
                    const d = s?.minute === n;
                    return (
                      <button
                        type="button"
                        role="option"
                        aria-selected={d}
                        data-minute={n}
                        data-selected={d ? "true" : undefined}
                        className="admin-timepicker-cell"
                        onClick={() => m(w, n)}
                        key={n}
                      >
                        {n}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="admin-timepicker-footer">
              <button
                type="button"
                className="ds-button"
                data-variant="ghost"
                data-size="sm"
                onClick={() => {
                  const now = BusinessTime.parts(Date.now()); // 这些时间都按北京时间填
                  m(pad2(now.hour), pad2(now.minute));
                  b(true);
                }}
              >
                现在
              </button>
              <button
                type="button"
                className="ds-button"
                data-variant="primary"
                data-size="sm"
                onClick={() => b(true)}
              >
                确定
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
export { TimeInput };
