import "react";
import { flagUrl as f } from "../app/flag-assets";
import { Icon as I } from "../app/Icon";
const SIZE_CLASSES = {
  xs: "xs",
  sm: "sm",
  md: "base",
};
export function CountryFlag({ code, size = "sm", className = "", title }) {
  const alt = String(code ?? "")
    .trim()
    .toUpperCase();
  const d = alt === "UK" ? "GB" : alt;
  const className_1 = `admin-country-flag${className ? ` ${className}` : ""}`;
  if (alt === "LO") {
    return (
      <span
        className={`admin-country-flag-fallback${className ? ` ${className}` : ""}`}
        data-size={size}
        data-code="LO"
        title={title}
        aria-hidden={title ? undefined : true}
      >
        <I name="home" size={SIZE_CLASSES[size]} tone="muted" />
      </span>
    );
  }
  const src = d && d !== "OT" && d !== "--" && d !== "UNKNOWN" ? f(d) : null;
  if (src) {
    return (
      <img
        src={src}
        alt={alt}
        title={title}
        className={className_1}
        data-size={size}
        data-code={alt}
        loading="lazy"
      />
    );
  }
  return (
    <span
      className={`admin-country-flag-fallback${className ? ` ${className}` : ""}`}
      data-size={size}
      data-code={alt || "OT"}
      title={title}
      aria-hidden={title ? undefined : true}
    >
      <I name="world" size={SIZE_CLASSES[size]} tone="muted" />
    </span>
  );
}
