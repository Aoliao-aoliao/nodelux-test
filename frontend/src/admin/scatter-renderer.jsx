import { createElement } from "react";
import { ChartTooltip as a } from "../app/chart-base";
import { tooltip as t_1 } from "../app/ui-core";
import { resourceChartOption } from "./analytics";
import { init as i_1, modifyAlpha as m_1 } from "../lib/echarts-shim";
import "../app/http";
import "./admin-core";
import "./admin-router";
import "../app/format";
import "../app/traffic-libs";
import "../app/shared-utils";
import "../app/shared-libs";
import "./admin";
import "../app/runtime";
function tooltipNode(e, c = false) {
  const rows = [
    {
      name: "CPU",
      value: `${e.cpu}%`,
      token: e.cpu >= 85 ? "--error-color" : "--progress-cpu-color",
    },
    {
      name: "内存",
      value: `${e.mem}%`,
      token: e.mem >= 90 ? "--error-color" : "--chart-load-memory",
    },
  ];
  if (e.disk !== null) {
    rows.push({
      name: "磁盘最高分区",
      value: `${e.disk}%`,
      token: e.disk >= 90 ? "--error-color" : "--warning-color",
    });
  }
  const s = createElement(a, {
    title: e.name,
    rows,
  });
  if (c) {
    return createElement(
      "div",
      {
        className: "ana-scatter-tip",
      },
      s,
      createElement(
        "a",
        {
          className: "text-link ana-scatter-tip-link",
          href: `/stats/${encodeURIComponent(e.id)}`,
        },
        "查看节点",
      ),
    );
  }
  return s;
}
function isTouchInput(e, c) {
  if (c === "touch") {
    return true;
  }
  if (e) {
    if (("pointerType" in e && e.pointerType === "touch") || "touches" in e || "changedTouches" in e) {
      return true;
    }
    return !!e.sourceCapabilities?.firesTouchEvents;
  }
  return false;
}
export function mountScatter(e, c) {
  const r = i_1(e, null, {
    renderer: "svg",
  });
  let s = c;
  let p = false;
  let g = "";
  let u = null;
  let i = "";
  const v = matchMedia("(prefers-reduced-motion: reduce)");
  const P = () => {
    const t = getComputedStyle(document.documentElement);
    return {
      color: (o) => t.getPropertyValue(o).trim(),
      alpha: (o, n) => m_1(o, n) || o,
      dark: document.documentElement.classList.contains("dark"),
      width: e.clientWidth,
      mobile: window.innerWidth <= 600,
      reducedMotion: v.matches,
    };
  };
  const m = () => {
    if (p || !e.clientWidth || !e.clientHeight) {
      return;
    }
    const t = resourceChartOption(s, P());
    r.setOption(t, {
      notMerge: true,
      lazyUpdate: true,
    });
  };
  const h = (t) => {
    u = t;
    i = t.pointerType;
  };
  const y = () => {
    i = "touch";
  };
  const b = (t) => {
    u = t;
    i = t.pointerType;
    if (t.pointerType !== "touch") {
      t_1.move(e, t);
    }
  };
  const w = () => {
    if (i !== "touch") {
      u = null;
      t_1.close(e);
    }
  };
  e.addEventListener("pointerdown", h, {
    passive: true,
  });
  e.addEventListener("touchstart", y, {
    passive: true,
  });
  e.addEventListener("pointermove", b);
  e.addEventListener("pointerleave", w);
  const E = (t, o, n) => {
    t_1.show(
      e,
      o,
      {
        variant: "node",
        node: tooltipNode(t, n),
      },
      {
        followCursor: !n,
        pinned: n,
        interactive: n,
        inAnchor: true,
        placement: "top",
      },
    );
  };
  r.on("mouseover", (t) => {
    const t_dataIndex = t.dataIndex;
    if (typeof t_dataIndex !== "number") {
      return;
    }
    const n = s[t_dataIndex];
    if (!n) {
      return;
    }
    const l = t.event?.event ?? u;
    E(n, l, isTouchInput(l, i));
  });
  r.on("mouseout", () => {
    if (i !== "touch") {
      t_1.close(e);
    }
  });
  r.on("globalout", () => {
    if (i !== "touch") {
      t_1.close(e);
    }
  });
  r.on("click", (t) => {
    const t_dataIndex = t.dataIndex;
    if (typeof t_dataIndex !== "number") {
      return;
    }
    const n = s[t_dataIndex];
    if (!n) {
      return;
    }
    const l = t.event?.event ?? u;
    if (isTouchInput(l, i)) {
      E(n, l, true);
      return;
    }
    window.location.assign(`/stats/${encodeURIComponent(n.id)}`);
  });
  const L = new ResizeObserver(() => {
    if (!p) {
      r.resize();
      m();
    }
  });
  L.observe(e);
  const d = () => {
    const t = [
      document.documentElement.className,
      document.documentElement.getAttribute("style"),
      document.documentElement.dataset.glass,
    ].join("|");
    if (g !== t) {
      g = t;
      t_1.close(e);
      m();
    }
  };
  const k = new MutationObserver(d);
  k.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-glass"],
  });
  window.addEventListener("themechange", d);
  v.addEventListener("change", m);
  d();
  return {
    update(t) {
      s = t;
      m();
    },
    dispose() {
      p = true;
      L.disconnect();
      k.disconnect();
      window.removeEventListener("themechange", d);
      v.removeEventListener("change", m);
      e.removeEventListener("pointerdown", h);
      e.removeEventListener("touchstart", y);
      e.removeEventListener("pointermove", b);
      e.removeEventListener("pointerleave", w);
      t_1.close(e);
      r.dispose();
    },
  };
}
