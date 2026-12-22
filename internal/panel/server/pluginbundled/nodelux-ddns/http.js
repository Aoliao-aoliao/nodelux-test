"use strict";

// 页面用的后台接口（/api/plugins/nodelux-ddns/...）；写接口支持 ?dryRun=1 只预览
const { DdnsError } = require("./errors");

function createHttpHandler({ service, log }) {
  const ok = (data) => ({ json: { success: true, data } });
  return async (req) => {
    const path = req.path || "/";
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const dry = req.dryRun === true;
    try {
      let m;
      if (req.method === "GET" && path === "/overview") return ok(await service.overview());
      if (req.method === "GET" && path === "/nodes") return ok(service.nodes());
      if (req.method === "PUT" && path === "/token") return ok(await service.setToken(body.token));
      if (req.method === "POST" && path === "/token/test") return ok(await service.testToken());
      if (req.method === "DELETE" && path === "/token") return ok(await service.clearToken());
      if (req.method === "POST" && path === "/bindings/preview") return ok(await service.plan(body));
      if (req.method === "POST" && path === "/bindings") return ok(await service.upsert({ ...body, id: undefined }, dry));
      if ((m = /^\/bindings\/([A-Za-z0-9]+)$/.exec(path))) {
        if (req.method === "PUT") return ok(await service.upsert({ ...body, id: m[1] }, dry));
        if (req.method === "DELETE") return ok(await service.remove(m[1], dry));
      }
      if (req.method === "POST" && (m = /^\/bindings\/([A-Za-z0-9]+)\/(pause|resume|sync)$/.exec(path))) {
        if (m[2] === "sync") return ok(await service.sync(m[1], dry));
        return ok(await service.setPaused(m[1], m[2] === "pause", dry));
      }
      return { status: 404, json: { success: false, errorCode: "NOT_FOUND", message: "接口不存在" } };
    } catch (err) {
      if (err instanceof DdnsError || (err && typeof err.code === "string" && err.code.startsWith("DDNS_"))) {
        return { status: err.status || 400, json: { success: false, errorCode: err.code, message: err.message } };
      }
      log.error("DDNS 接口出错", { path, message: err && err.message });
      return { status: 500, json: { success: false, errorCode: "DDNS_INTERNAL", message: "出错了：" + (err && err.message ? err.message : String(err)) } };
    }
  };
}

module.exports = { createHttpHandler };
