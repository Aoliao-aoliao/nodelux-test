"use strict";

// AI / MCP 工具（清单 contributes.tools）。写工具都支持 dryRun；Token 只能在页面上填。
const { DdnsError } = require("./errors");

function registerTools(ctx, service) {
  const wrap = (fn) => async (args, opts) => {
    try {
      return await fn(args || {}, !!(opts && opts.dryRun));
    } catch (err) {
      if (err instanceof DdnsError || (err && typeof err.code === "string" && err.code.startsWith("DDNS_"))) return { ok: false, code: err.code, message: err.message };
      throw err;
    }
  };
  ctx.tools.handle("ddns_bindings_list", wrap(async () => {
    const o = await service.overview();
    return { ok: true, token: o.token, counts: o.counts, total: o.total, bindings: o.bindings };
  }));
  ctx.tools.handle("ddns_binding_upsert", wrap((a, dry) => service.upsert(a, dry)));
  ctx.tools.handle("ddns_binding_remove", wrap((a, dry) => service.remove(a.id, dry)));
  ctx.tools.handle("ddns_binding_set_paused", wrap((a, dry) => service.setPaused(a.id, a.paused, dry)));
  ctx.tools.handle("ddns_binding_sync", wrap((a, dry) => service.sync(a.id, dry)));
}

module.exports = { registerTools };
