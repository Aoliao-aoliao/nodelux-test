import { apiFetch } from "./http";
const DATA_CHANGED_EVENT = "nodelux:data-changed";
export { DATA_CHANGED_EVENT };
const REGION_REFRESHED_EVENT = "nodelux:region-refreshed";
export { REGION_REFRESHED_EVENT };
function matchesTools(aiRefresh, tools) {
  return String(aiRefresh || "")
    .split(/\s+/)
    .filter(Boolean)
    .some((s) => tools.some((t) => t.startsWith(s)));
}
async function refreshAfterTools(r, o = document) {
  const tools = Array.from(new Set(r.filter(Boolean)));
  if (!tools.length) {
    return;
  }
  const s = Array.from(o.querySelectorAll("[data-ai-refresh][id]")).filter(
    (t) => matchesTools(t.dataset.aiRefresh, tools),
  );
  if (s.length) {
    try {
      const t = await apiFetch(location.pathname + location.search, {
        headers: {
          Accept: "text/html",
        },
        recoverAuth: false,
      });
      const i = t.ok
        ? new DOMParser().parseFromString(await t.text(), "text/html")
        : null;
      for (const n of s) {
        const a = i?.getElementById(n.id);
        if (a) {
          if (n.tagName === "SCRIPT") {
            n.textContent = a.textContent;
          } else {
            n.innerHTML = a.innerHTML;
          }
          n.dispatchEvent(
            new CustomEvent(REGION_REFRESHED_EVENT, {
              bubbles: true,
              detail: {
                tools,
              },
            }),
          );
        }
      }
    } catch {}
  }
  window.dispatchEvent(
    new CustomEvent(DATA_CHANGED_EVENT, {
      detail: {
        tools,
      },
    }),
  );
}
export { refreshAfterTools };
