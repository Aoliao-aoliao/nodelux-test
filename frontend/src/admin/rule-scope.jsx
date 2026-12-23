// 通知规则管哪些服务器。判断和后端一致（notify_engine.go 的 inScope、takenOver），通知管理和服务器编辑页共用。
const asObject = (e) => (e && typeof e === "object" && !Array.isArray(e) ? e : {});
const uniqueStrings = (e) =>
  Array.isArray(e) ? [...new Set(e.map((n) => String(n ?? "").trim()).filter(Boolean))] : [];
const SCOPED_SYSTEM_TYPES = new Set(["server-renewal", "mtr-route-change"]);
// 只管填了这一项的服务器的规则
const RULE_NEEDS = {
  "traffic-threshold": {
    field: "traffic_limit",
    all: "设了流量上限的服务器",
    lack: "没设流量上限",
    none: "没有服务器设了流量上限，不会提醒",
  },
  "server-renewal": {
    field: "expire_time",
    all: "填了到期时间的服务器",
    lack: "没填到期时间",
    none: "没有服务器填了到期时间，不会提醒",
  },
};
function parseScope(e) {
  const n = asObject(e.scope_json);
  const s = String(n.mode || "");
  if (s === "all" || s === "groups" || s === "sids") {
    const sids =
      s === "sids"
        ? uniqueStrings([...(Array.isArray(n.sids) ? n.sids : []), ...(n.sid !== undefined ? [n.sid] : [])])
        : [];
    return {
      mode: s,
      sids,
      groupIds: s === "groups" ? uniqueStrings(n.groupIds) : [],
      excludeSids: uniqueStrings(n.excludeSids),
    };
  }
  const i = uniqueStrings([
    ...(Array.isArray(n.sids) ? n.sids : []),
    ...(n.sid !== undefined ? [n.sid] : []),
  ]);
  if (SCOPED_SYSTEM_TYPES.has(String(e.type || "")) && i.length === 0) {
    return {
      mode: "all",
      sids: [],
      groupIds: [],
      excludeSids: uniqueStrings(n.excludeSids),
    };
  }
  return {
    mode: "sids",
    sids: i,
    groupIds: [],
    excludeSids: uniqueStrings(n.excludeSids),
  };
}
// 服务器在不在规则的范围里
function inRuleScope(e, n) {
  if (!e || !n.sid) {
    return false;
  }
  const s = parseScope(e);
  if (s.excludeSids.includes(n.sid)) {
    return false;
  }
  if (s.mode === "sids") {
    return s.sids.includes(n.sid);
  }
  return (
    s.mode !== "groups" || (n.groupIds.length ? n.groupIds : ["default"]).some((a) => s.groupIds.includes(a))
  );
}
// 在范围里的服务器，这条规则会不会真的提醒：流量要设了上限，续费要填了到期时间，其他的不能是停用的
function ruleApplies(e, n) {
  const s = RULE_NEEDS[e.type];
  if (s && !(n[s.field] > 0)) {
    return false;
  }
  return !n.disabled || e.type === "server-renewal";
}
function scopePriority(e) {
  if (
    e.type === "traffic-threshold" &&
    e.source_type === "server" &&
    String(e.source_id || "").startsWith("traffic:")
  ) {
    return 0.5;
  }
  if (e.source_type === "system") {
    return 0;
  }
  const mode = parseScope(e).mode;
  switch (mode) {
    case "sids":
      return 3;
    case "groups":
      return 2;
    default:
      return 1;
  }
}
// 规则盯的是哪几件事：性能按指标、延迟按监控目标、续费按通知种类、路由按「主机|计划」（计划留空 = 全部计划）。
// 组合条件和内置的状态类规则各算各的，返回空。
function ruleTopics(e) {
  const n = asObject(e.signal_json);
  switch (e.type) {
    case "stats": {
      const s = String(n.metric ?? asObject(e.condition_json).metric ?? "")
        .trim()
        .toLowerCase();
      if (!s || s === "combo") {
        return [];
      }
      return [s === "bandwidth" ? `${s}:${n.direction || ""}` : s];
    }
    case "traffic-threshold":
      return ["traffic"];
    case "monitor": {
      const s = n.targetIds || asObject(e.scope_json).targetIds || n.targetId || [];
      return uniqueStrings(Array.isArray(s) ? s : [s]);
    }
    case "server-renewal": {
      const s = uniqueStrings(asObject(e.condition_json).events);
      return s.length ? s : ["reminder"];
    }
    case "mtr-route-change": {
      const s = String(n.targetHost ?? n.target_host ?? "")
        .trim()
        .toLowerCase();
      return s ? [`${s}|${String(n.scheduleId ?? n.schedule_id ?? "").trim()}`] : [];
    }
    default:
      return [];
  }
}
const sameTopic = (e, n) => e === n || (e.endsWith("|") && n.startsWith(e));
// 规则实际管哪些服务器。同一件事只由更具体的那条负责（指定服务器 > 分组 > 全部 > 内置），
// 盯的每件事都有别的规则负责的服务器算「由单独的规则负责」
function ruleCoverage(e, rules, servers) {
  const n = ruleTopics(e);
  const s = scopePriority(e);
  const i = n.length
    ? rules
        .filter((o) => o.type === e.type && o.id !== e.id && o.enabled !== false && scopePriority(o) > s)
        .map((rule) => ({
          rule,
          topics: ruleTopics(rule),
        }))
    : [];
  const a = servers.filter((o) => inRuleScope(e, o));
  const l = a.filter((o) => ruleApplies(e, o));
  const lacking = a.filter((o) => RULE_NEEDS[e.type] && !(o[RULE_NEEDS[e.type].field] > 0)).length;
  const sids = l
    .filter((o) => {
      const c = i.filter((u) => inRuleScope(u.rule, o)).flatMap((u) => u.topics);
      return !c.length || n.some((u) => !c.some((m) => sameTopic(m, u)));
    })
    .map((o) => o.sid);
  return {
    inRange: a.length,
    lacking,
    disabled: a.length - l.length - lacking,
    takenOver: l.length - sids.length,
    sids,
  };
}
export { RULE_NEEDS, inRuleScope, ruleApplies, ruleCoverage, ruleTopics, sameTopic, scopePriority };
