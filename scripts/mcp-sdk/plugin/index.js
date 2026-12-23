"use strict";
async function start(ctx) {
  ctx.tools.handle("sdkt_list", async () => [{ id: 1, name: "第一项" }, { id: 2, name: "第二项" }]);
  ctx.tools.handle("sdkt_text", async () => "一句话");
  ctx.tools.handle("sdkt_none", async () => null);
  ctx.tools.handle("sdkt_echo", async (args) => ({ got: args }));
}
async function stop() {}
module.exports = { start, stop };
