"use strict";

// Cloudflare API v4 适配层：只经 ctx.net.fetch 访问 api.cloudflare.com。
// 错误分类（CfError.kind）：auth Token 无效 / permission 没权限 / notfound 记录或域名不存在 / transient 网络与限流（可重试）/ invalid 其他拒绝
const API = "https://api.cloudflare.com/client/v4";

class CfError extends Error {
  constructor(kind, message, status) {
    super(message);
    this.kind = kind;
    this.status = status || 0;
    this.code = "DDNS_CLOUDFLARE_" + kind.toUpperCase();
  }
}

function createCloudflareClient({ getToken, fetchImpl }) {
  async function call(method, path, body) {
    const token = await getToken();
    if (!token) throw new CfError("auth", "还没有设置 Cloudflare Token");
    let res;
    try {
      res = await fetchImpl(API + path, {
        method,
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (e) {
      throw new CfError("transient", "连不上 Cloudflare：" + (e && e.message ? e.message : String(e)));
    }
    let j = null;
    try { j = JSON.parse(res.text || "null"); } catch (_) { j = null; }
    const cfMsg = j && Array.isArray(j.errors) && j.errors[0] ? j.errors[0].message : "";
    if (res.status === 401) throw new CfError("auth", "Cloudflare Token 无效或已过期", 401);
    if (res.status === 403) throw new CfError("permission", "Cloudflare Token 没有这个操作的权限" + (cfMsg ? "（" + cfMsg + "）" : ""), 403);
    if (res.status === 404) throw new CfError("notfound", "Cloudflare 上找不到" + (cfMsg ? "（" + cfMsg + "）" : ""), 404);
    if (res.status === 429 || res.status >= 500) throw new CfError("transient", "Cloudflare 暂时不可用（HTTP " + res.status + "）", res.status);
    if (!j || j.success !== true) throw new CfError("invalid", "Cloudflare 拒绝了请求" + (cfMsg ? "：" + cfMsg : "（HTTP " + res.status + "）"), res.status);
    return j;
  }

  return {
    async verify() {
      const j = await call("GET", "/user/tokens/verify");
      if (!j.result || j.result.status !== "active") throw new CfError("auth", "Cloudflare Token 不是可用状态");
      return true;
    },
    async listZones() {
      const zones = [];
      for (let page = 1; page <= 20; page++) {
        const j = await call("GET", "/zones?per_page=50&page=" + page);
        for (const z of j.result || []) zones.push({ id: z.id, name: String(z.name || "").toLowerCase() });
        const info = j.result_info || {};
        if (!info.total_pages || page >= info.total_pages) break;
      }
      return zones;
    },
    // 记录名所属的域名（最长匹配）
    async findZone(recordName) {
      const name = recordName.toLowerCase();
      let zones;
      try {
        zones = await this.listZones();
      } catch (e) {
        if (e.kind === "permission") throw new CfError("permission", "Token 缺少「区域 › 区域 › 读取」权限：去 Cloudflare 给 Token 加上，或展开「手动填写 zone ID」");
        throw e;
      }
      let hit = null;
      for (const z of zones) if ((name === z.name || name.endsWith("." + z.name)) && (!hit || z.name.length > hit.name.length)) hit = z;
      return { zone: hit, count: zones.length };
    },
    async listRecords(zoneId, name) {
      const j = await call("GET", "/zones/" + encodeURIComponent(zoneId) + "/dns_records?per_page=100&name=" + encodeURIComponent(name));
      return (j.result || []).map((r) => ({ id: r.id, type: r.type, name: r.name, content: r.content, proxied: !!r.proxied, ttl: r.ttl }));
    },
    async getRecord(zoneId, recordId) {
      const j = await call("GET", "/zones/" + encodeURIComponent(zoneId) + "/dns_records/" + encodeURIComponent(recordId));
      const r = j.result || {};
      return { id: r.id, type: r.type, name: r.name, content: r.content };
    },
    async createRecord(zoneId, rec) {
      const j = await call("POST", "/zones/" + encodeURIComponent(zoneId) + "/dns_records", { type: rec.type, name: rec.name, content: rec.content, ttl: 1, proxied: false });
      return { id: j.result.id, content: j.result.content };
    },
    // 只改内容：代理、TTL、备注保持原样
    async updateContent(zoneId, recordId, content) {
      const j = await call("PATCH", "/zones/" + encodeURIComponent(zoneId) + "/dns_records/" + encodeURIComponent(recordId), { content });
      return { id: j.result.id, content: j.result.content };
    }
  };
}

module.exports = { createCloudflareClient, CfError };
