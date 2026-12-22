import { useRef } from "react";
import { Icon } from "./Icon";
function toNumber(n) {
  if (
    (typeof n !== "number" && typeof n !== "string") ||
    String(n).trim() === ""
  ) {
    return null;
  }
  const s = Number(n);
  if (Number.isFinite(s) && s >= 0) {
    return s;
  }
  return null;
}
const formatNumber = (n) =>
  toNumber(n)?.toLocaleString("en-US", {
    maximumFractionDigits: 2,
  }) ?? "---";
const isSupported = (n) => n?.state?.toLowerCase() === "supported";
function unavailableText(top_processes) {
  if (top_processes?.state?.toLowerCase() === "unsupported") {
    return "当前机器不支持";
  }
  if (top_processes?.state?.toLowerCase() === "unavailable") {
    return "暂未获取到数据";
  }
  return top_processes?.message?.trim() || "---";
}
function memoryOf(total, mem_pct) {
  const r = (Number(total) * Number(mem_pct)) / 100;
  if (!Number.isFinite(r) || r <= 0) {
    return "";
  }
  const c = Math.min(4, Math.floor(Math.log(r) / Math.log(1024)));
  const a = Math.max(0, c);
  return `${(r / 1024 ** a).toFixed(a === 0 ? 0 : a < 3 ? 1 : 2)}${["B", "KB", "MB", "GB", "TB"][a]}`;
}
function sensorRows(temperature_sensors) {
  return (temperature_sensors?.items ?? [])
    .flatMap((s) => {
      const r = s.sensor_key?.trim() ?? "";
      if (!r || /(?:_crit|_max)$/i.test(r)) {
        return [];
      }
      const c = r.match(/(?:^|_)core(\d+)_input$/i);
      const a = /\(gpu\)$/i.test(r) || /^gpu(?:[_\s-]|$)/i.test(r);
      const o =
        /(?:^|_)packageid\d+_input$/i.test(r) ||
        /cpu[_\s-]*package/i.test(r) ||
        /^cpu_thermal$/i.test(r) ||
        /^TC\d+[A-Z]?$/i.test(r);
      const d = r === "thermal_state";
      const displayName = a
        ? "GPU"
        : o
          ? "CPU Package"
          : c
            ? `CPU Core ${c[1]}`
            : d
              ? "热状态"
              : r
                  .replace(/^coretemp_/i, "")
                  .replace(/_input$/i, "")
                  .replace(/[_-]+/g, " ")
                  .trim() || "温度传感器";
      if (
        !(typeof s.temperature_c === "number" && s.temperature_c > 0) &&
        !(d && s.status)
      ) {
        return [];
      }
      return [
        {
          ...s,
          displayName,
          priority: a ? 20 : o ? 0 : c ? 10 : d ? 60 : 40,
          coreIndex: Number(c?.[1]) || 0,
        },
      ];
    })
    .sort(
      (s, r) =>
        s.priority - r.priority ||
        (s.priority === 10
          ? s.coreIndex - r.coreIndex
          : s.priority === 40
            ? s.displayName.localeCompare(r.displayName)
            : (r.temperature_c || 0) - (s.temperature_c || 0)),
    );
}
function DiagCard({ title, icon, extra, children }) {
  return (
    <section className="card glass-card overflow-hidden">
      <header className="sd-heading">
        <Icon name={icon} tone="accent" />
        <h3>{title}</h3>
        {extra}
      </header>
      {children}
    </section>
  );
}
function Reading({ label, value }) {
  const r = toNumber(value);
  return (
    <div className="sd-reading">
      <span className="text-theme-secondary">{label}</span>
      <strong>
        {formatNumber(value)}
        {r !== null ? "%" : ""}
      </strong>
      {r !== null && (
        <progress
          max={100}
          value={Math.min(r, 100)}
          aria-label={`${label} ${formatNumber(value)}%`}
        />
      )}
    </div>
  );
}
function ProcessDiagnostics({ stat }) {
  const s = useRef({
    diagnostics: {},
    total: null,
  });
  if (stat?.diagnostics && typeof stat.diagnostics === "object") {
    s.current = {
      diagnostics: stat.diagnostics,
      total: stat.mem?.virtual?.total,
    };
  }
  const { diagnostics, total } = s.current;
  const a = isSupported(diagnostics.gpu)
    ? (diagnostics.gpu?.items ?? []).filter(
        (t) =>
          t &&
          (t.name ||
            t.model ||
            [t.core_pct, t.memory_pct, t.power_w, t.temperature_c].some(
              (i) => toNumber(i) !== null,
            )),
      )
    : [];
  const o = isSupported(diagnostics.temperature_sensors)
    ? sensorRows(diagnostics.temperature_sensors)
    : [];
  const d = isSupported(diagnostics.fan_sensors)
    ? (diagnostics.fan_sensors?.items ?? []).filter(
        (t) => t && toNumber(t.rpm) !== null,
      )
    : [];
  const p = isSupported(diagnostics.top_processes)
    ? (diagnostics.top_processes?.items?.slice(0, 5) ?? [])
    : [];
  const _ = (t) => {
    if (Number.isFinite(Number(t))) {
      return `${Number(t).toFixed(2)}%`;
    }
    return "---%";
  };
  return (
    <div id="stat-diagnostics-panel" className="sd-panel">
      <DiagCard title="Top 5 进程" icon="processes">
        <div className="sd-table-wrap">
          <table className="sd-table text-13">
            <thead>
              <tr>
                <th>进程名</th>
                <th className="sd-pid">PID</th>
                <th>CPU</th>
                <th>内存</th>
              </tr>
            </thead>
            <tbody>
              {p.length ? (
                p.map((t, i) => (
                  <tr key={`${t.pid}-${i}`}>
                    <td>
                      <span className="sd-process-name">{t.name || "---"}</span>
                      <small className="sd-mobile-pid">
                        {"PID "}
                        {t.pid ?? "---"}
                      </small>
                    </td>
                    <td className="sd-pid">{t.pid ?? "---"}</td>
                    <td>{_(t.cpu_pct)}</td>
                    <td>
                      <span className="sd-memory">
                        {_(t.mem_pct)}
                        {memoryOf(total, t.mem_pct) && (
                          <small>{memoryOf(total, t.mem_pct)}</small>
                        )}
                      </span>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} className="text-theme-secondary">
                    {unavailableText(diagnostics.top_processes)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </DiagCard>
      {(a.length > 0 || o.length > 0 || d.length > 0) && (
        <div className="sd-hardware">
          {a.length > 0 && (
            <DiagCard
              title="GPU"
              icon="gpu"
              extra={
                <span className="text-xs text-theme-secondary">
                  {a.length === 1
                    ? a[0].name || a[0].model
                    : `${a.length} 个 GPU`}
                </span>
              }
            >
              <div className="sd-readings">
                {a.map((t, i) => (
                  <div key={i}>
                    {a.length > 1 && (
                      <strong>{t.name || t.model || "---"}</strong>
                    )}
                    {(toNumber(t.core_pct) !== null ||
                      toNumber(t.memory_pct) !== null) && (
                      <div className="sd-gpu">
                        <Reading label="核心利用率" value={t.core_pct} />
                        <Reading label="显存使用率" value={t.memory_pct} />
                      </div>
                    )}
                    {toNumber(t.power_w) !== null && (
                      <div className="sd-detail">
                        <span>功耗</span>
                        <span>
                          {formatNumber(t.power_w)}
                          {" W"}
                        </span>
                      </div>
                    )}
                    {toNumber(t.temperature_c) !== null && (
                      <div className="sd-detail">
                        <span>温度</span>
                        <span>{formatNumber(t.temperature_c)}°C</span>
                      </div>
                    )}
                    {[
                      t.core_pct,
                      t.memory_pct,
                      t.power_w,
                      t.temperature_c,
                    ].every((f) => toNumber(f) === null) && (
                      <p className="text-theme-secondary">
                        {[
                          t.vendor,
                          t.model !== (t.name || t.model) ? t.model : "",
                          t.cores ? `${t.cores} cores` : "",
                          t.bus,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </DiagCard>
          )}
          {o.length > 0 && (
            <DiagCard title="硬件温度" icon="thermometer">
              <div className="sd-readings">
                {o.map((t, i) => (
                  <div
                    className="sd-detail"
                    data-primary={i === 0}
                    key={`${t.sensor_key}-${i}`}
                  >
                    <span>{t.displayName}</span>
                    <strong>
                      {t.temperature_c !== undefined
                        ? `${formatNumber(t.temperature_c)}°C`
                        : t.status}
                    </strong>
                  </div>
                ))}
                {diagnostics.temperature_sensors?.message && (
                  <p className="text-xs text-theme-secondary">
                    {diagnostics.temperature_sensors.message}
                  </p>
                )}
              </div>
            </DiagCard>
          )}
          {d.length > 0 && (
            <DiagCard title="风扇" icon="propeller">
              <div className="sd-readings">
                {d.map((t, i) => (
                  <div
                    className="sd-detail"
                    data-primary={i === 0}
                    key={`${t.sensor_key}-${i}`}
                  >
                    <span>{t.sensor_key || "---"}</span>
                    <strong>
                      {formatNumber(t.rpm)}
                      {" RPM"}
                    </strong>
                  </div>
                ))}
              </div>
            </DiagCard>
          )}
        </div>
      )}
    </div>
  );
}
export { ProcessDiagnostics as default };
