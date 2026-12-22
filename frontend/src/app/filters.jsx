import { useSyncExternalStore } from "react";
import { normalizeRegion } from "./node-view";
const STORAGE_KEY = "dashboard_filter_state_v2";
const STATE_TTL = 1800 * 1000;
const DEFAULT_FILTERS = {
  groupIds: [],
  status: "ALL",
  expiry: "",
  region: "",
  tags: [],
};
let view = "card";
let filters = DEFAULT_FILTERS;
const listeners = new Set();
function notify() {
  listeners.forEach((t) => t());
}
function persist() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        view,
        group: filters.groupIds.length === 1 ? filters.groupIds[0] : "all",
        ...filters,
        timestamp: Date.now(),
      }),
    );
  } catch {}
}
function update(t) {
  filters = {
    ...filters,
    ...t,
  };
  persist();
  notify();
}
function normalizeStatus(t) {
  if (t === "ONLINE" || t === "OFFLINE") {
    return t;
  }
  return "ALL";
}
function normalizeExpiry(t) {
  const e = String(t ?? "");
  if (e === "expired" || e === "3" || e === "7" || e === "30") {
    return e;
  }
  return "";
}
function setFilterView(t) {
  if (view !== t) {
    view = t;
    persist();
  }
}
export { setFilterView };
function initFilters(t) {
  view = t;
  try {
    const a = localStorage.getItem(STORAGE_KEY);
    if (a) {
      const s = JSON.parse(a);
      if (
        Date.now() - (s.timestamp || 0) <= STATE_TTL &&
        (!s.view || s.view === view)
      ) {
        filters = {
          groupIds: Array.isArray(s.groupIds)
            ? s.groupIds.map(String)
            : s.group && s.group !== "all"
              ? [String(s.group)]
              : [],
          status: normalizeStatus(s.status),
          expiry: normalizeExpiry(s.expiry),
          region: normalizeRegion(s.region),
          tags: Array.isArray(s.tags) ? s.tags.map(String) : [],
        };
      } else if (Date.now() - (s.timestamp || 0) > STATE_TTL) {
        localStorage.removeItem(STORAGE_KEY);
      }
    }
  } catch {}
  const e = new URLSearchParams(location.search);
  const i = {};
  if (e.get("status")) {
    i.status = normalizeStatus(e.get("status"));
  }
  if (e.get("expiry")) {
    i.expiry = normalizeExpiry(e.get("expiry"));
  }
  if (e.get("region")) {
    i.region = normalizeRegion(e.get("region"));
  }
  if (e.get("group")) {
    i.groupIds = e.get("group") === "all" ? [] : [String(e.get("group"))];
  }
  if (Object.keys(i).length) {
    filters = {
      ...filters,
      ...i,
    };
    persist();
    for (const s of ["status", "expiry", "region", "group"]) {
      e.delete(s);
    }
    const a = e.toString();
    history.replaceState(
      history.state,
      "",
      location.pathname + (a ? `?${a}` : "") + location.hash,
    );
  }
}
export { initFilters };
const filterActions = {
  get: () => filters,
  toggleStatus(t) {
    update({
      status: t === "ALL" || filters.status === t ? "ALL" : t,
    });
  },
  toggleExpiry(t) {
    update({
      expiry: filters.expiry === t ? "" : t,
    });
  },
  toggleRegion(t) {
    const e = normalizeRegion(t);
    update({
      region: filters.region === e ? "" : e,
    });
  },
  setGroups(t) {
    update({
      groupIds: t.filter((e) => e && e !== "all"),
    });
  },
  toggleTag(t) {
    update({
      tags: filters.tags.includes(t)
        ? filters.tags.filter((e) => e !== t)
        : [...filters.tags, t],
    });
  },
  clearTags() {
    if (filters.tags.length) {
      update({
        tags: [],
      });
    }
  },
  reset() {
    update({
      ...DEFAULT_FILTERS,
    });
  },
};
function useFilters() {
  return useSyncExternalStore(
    (t) => {
      listeners.add(t);
      return () => listeners.delete(t);
    },
    () => filters,
  );
}
export { useFilters };
export { filterActions };
