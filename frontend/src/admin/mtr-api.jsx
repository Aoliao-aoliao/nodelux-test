import { apiGet, apiPut, apiPost, apiDelete } from "./admin-core";
import "../app/format";
import "../app/shared-utils";
import "react";
import "../app/http";
import "./admin-router";
const _encodeURIComponent = encodeURIComponent;
function buildQuery(t) {
  const urlSearchParams = new URLSearchParams();
  for (const [n, i] of Object.entries(t)) {
    if (!(i == null || i === "")) {
      if (Array.isArray(i)) {
        const l = i.map((d) => String(d).trim()).filter(Boolean);
        if (l.length > 0) {
          urlSearchParams.set(n, l.join(","));
        }
      } else {
        urlSearchParams.set(n, String(i));
      }
    }
  }
  const a = urlSearchParams.toString();
  if (a) {
    return `?${a}`;
  }
  return "";
}
const getMtrPlans = async (t = {}, e) => {
  const a = await apiGet(
    `/api/admin/v1/mtr/policies${buildQuery({
      search: t.search,
      enabled: t.enabled === "" ? undefined : t.enabled,
      targetHost: t.targetHost,
      limit: t.limit ?? 100,
      offset: t.offset ?? 0,
    })}`,
    {
      signal: e,
      fallbackError: "读取路由监控方案失败",
    },
  );
  return {
    items: Array.isArray(a?.items) ? a.items : [],
    total: Number(a?.total ?? 0),
    limit: Number(a?.limit ?? 100),
    offset: Number(a?.offset ?? 0),
    presets: Array.isArray(a?.presets) ? a.presets : [],
  };
};
export { getMtrPlans };
const createMtrPlan = (t, e) =>
  apiPost("/api/admin/v1/mtr/policies", t, {
    signal: e,
    fallbackError: t.dryRun ? "预览方案影响失败" : "创建路由监控方案失败",
  });
export { createMtrPlan };
const updateMtrPlan = (t, e, a) =>
  apiPut(`/api/admin/v1/mtr/policies/${_encodeURIComponent(t)}`, e, {
    signal: a,
    fallbackError: e.dryRun ? "预览方案变更失败" : "更新路由监控方案失败",
  });
export { updateMtrPlan };
const deleteMtrPlan = (t, e = {}, a) =>
  apiDelete(
    `/api/admin/v1/mtr/policies/${_encodeURIComponent(t)}${buildQuery({
      retainHistory: e.retainHistory === false ? "false" : "true",
      dryRun: e.dryRun ? "true" : undefined,
    })}`,
    {
      signal: a,
      fallbackError: e.dryRun ? "预览删除影响失败" : "删除路由监控方案失败",
    },
  );
export { deleteMtrPlan };
const updateNodePlanBinding = (t, e) =>
  apiPost("/api/admin/v1/mtr/policies/actions/bind-nodes", t, {
    signal: e,
    fallbackError: t.dryRun ? "预览绑定影响失败" : "更新节点方案绑定失败",
  });
// 预览或保存方案后要说清的：哪些节点、哪些目标没有算进来
const planNotes = (t) =>
  [t?.windowsNodeCount > 0 ? `不含 Windows ${t.windowsNodeCount} 台` : "", t?.capacityWarning?.message || ""]
    .filter(Boolean)
    .join("；");
export { planNotes };
const getMtrNodes = async (t = {}, e) => {
  const a = await apiGet(`/api/admin/v1/mtr/nodes${buildQuery(t)}`, {
    signal: e,
    fallbackError: "读取路由检测节点失败",
  });
  return {
    items: Array.isArray(a?.items) ? a.items : [],
    total: Number(a?.total ?? 0),
    page: a?.page,
    pageSize: a?.pageSize,
    asOf: a?.asOf ?? null,
    schedulerHealth: a?.schedulerHealth ?? null,
  };
};
export { getMtrNodes };
// 一页最多 100 台，按页取完
const getAllMtrNodes = async () => {
  const { items, total } = await getMtrNodes({
    page: 1,
    pageSize: 100,
  });
  for (let page = 2; items.length < total; page++) {
    const next = await getMtrNodes({
      page,
      pageSize: 100,
    });
    if (next.items.length === 0) {
      break;
    }
    items.push(...next.items);
  }
  return items;
};
export { getAllMtrNodes };
const batchManageMtrPlans = (t, e) =>
  apiPost("/api/admin/v1/mtr/schedules/batch", t, {
    signal: e,
    fallbackError: t.dryRun ? "批量预览失败" : "批量管理路由计划失败",
  });
export { batchManageMtrPlans };
function normalizeFamily(address_family) {
  const e = String(address_family || "")
    .trim()
    .toLowerCase();
  if (e === "ipv4" || e === "ipv6") {
    return e;
  }
  return "auto";
}
const loadMtrCatalog = async (t) => {
  const [e, a] = await Promise.allSettled([
    apiGet("/api/admin/v1/servers/overview", {
      signal: t,
      fallbackError: "读取服务器目录失败",
    }),
    apiGet("/api/admin/monitor/targets", {
      signal: t,
      fallbackError: "读取网络质量目标失败",
    }),
  ]);
  const n = e.status === "fulfilled" ? e.value : null;
  const i = Array.isArray(n?.servers) ? n.servers : [];
  const l = Array.isArray(n?.groups) ? n.groups : [];
  const set = new Set();
  const map = new Map();
  const nodes = i.map((r) => {
    const tags = Array.isArray(r.tags)
      ? r.tags.map((o) => String(typeof o === "string" ? o : o?.name || "").trim()).filter(Boolean)
      : [];
    for (const o of tags) {
      set.add(o);
    }
    const c = String(r.countryCode || "")
      .trim()
      .toUpperCase();
    if (/^[A-Z]{2}$/.test(c)) {
      const o = map.get(c);
      if (o) {
        o.count += 1;
      } else {
        map.set(c, {
          code: c,
          name: String(r.countryName || c),
          count: 1,
        });
      }
    }
    return {
      sid: String(r.sid),
      name: String(r.name || r.sid),
      groupIds:
        Array.isArray(r.group_ids) && r.group_ids.length
          ? r.group_ids.map(String)
          : [String(r.group_id || "default")],
      groupNames: Array.isArray(r.group_names) ? r.group_names.map(String) : [],
      tags,
      countryCode: c,
      countryName: String(r.countryName || c),
      isOnline: !!r.isOnline,
      windows: r.installProfile?.platform === "windows",
      mode: r.apiMode ? "active" : "passive",
    };
  });
  const monitorTargets = (a.status === "fulfilled" && Array.isArray(a.value) ? a.value : [])
    .filter(
      (r) =>
        String(r.test_type || "")
          .trim()
          .toLowerCase() !== "http" && !!String(r.host || "").trim(),
    )
    .map((r) => ({
      id: String(r.id),
      name: String(r.name || r.host),
      host: String(r.host || "").trim(),
      addressFamily: normalizeFamily(r.address_family),
      protocol: String(r.test_type || "tcping").toUpperCase(),
    }));
  return {
    nodes,
    groups: l.map((r) => ({
      id: String(r.id),
      name: String(r.name),
    })),
    tags: Array.from(set).sort((r, s) => r.localeCompare(s, "zh-CN")),
    countries: Array.from(map.values()).sort((r, s) => s.count - r.count),
    monitorTargets,
    nodesUnread: e.status === "rejected",
    targetsUnread: a.status === "rejected",
  };
};
export { loadMtrCatalog };
function emitDataChanged(t) {
  if (!(typeof window === "undefined")) {
    try {
      window.dispatchEvent(
        new CustomEvent("nodelux:data-changed", {
          detail: {
            tools: [t],
          },
        }),
      );
    } catch {}
  }
}
export { emitDataChanged };
export { updateNodePlanBinding };
