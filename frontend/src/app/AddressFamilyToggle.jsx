import "react";
const FAMILY_LABELS = {
  ipv4: "IPv4",
  ipv6: "IPv6",
};
const effectiveFamily = (r, t) => {
  if (t.network === false || t.agentSupport === false) {
    return "auto";
  }
  return r;
};
function AddressFamilyToggle({
  value,
  caps,
  disabled,
  literal = "",
  dual = false,
  onChange,
}) {
  if (caps.network === false) {
    return null;
  }
  if (literal) {
    return (
      <span
        className="diag-family-lock"
        data-tooltip="目标为 IP 地址，地址类型由地址本身决定"
      >
        {FAMILY_LABELS[literal]}
        {" 自动识别"}
      </span>
    );
  }
  const e = caps.agentSupport === false;
  const d = effectiveFamily(value, caps);
  const u = (v, children, p) => (
    <button
      type="button"
      role="radio"
      aria-checked={d === v}
      aria-disabled={e ? "true" : undefined}
      tabIndex={e ? -1 : undefined}
      disabled={!e && disabled ? true : undefined}
      data-tooltip={e ? "Agent 版本过旧，升级后可用" : p}
      onClick={(o) => {
        if (e || disabled) {
          o.preventDefault();
          return;
        }
        onChange(v);
      }}
      onKeyDown={(o) => {
        if (e && (o.key === " " || o.key === "Enter")) {
          o.preventDefault();
        }
      }}
    >
      {children}
    </button>
  );
  return (
    <div className="ds-segmented" role="radiogroup" aria-label="地址类型">
      <button
        type="button"
        role="radio"
        aria-checked={d === "auto"}
        disabled={disabled}
        data-tooltip="默认测 IPv4；节点没有 IPv4 或目标只有 IPv6 时测 IPv6"
        onClick={() => onChange("auto")}
      >
        自动
      </button>
      {u("ipv6", "IPv6", "只测 IPv6")}
      {dual && u("dual", "双栈", "同时测 IPv4 与 IPv6，结果分两块")}
    </div>
  );
}
export { AddressFamilyToggle };
export { effectiveFamily };
