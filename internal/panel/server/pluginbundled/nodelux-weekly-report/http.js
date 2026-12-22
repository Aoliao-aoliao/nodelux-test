"use strict";

// 页面用的后台接口（/api/plugins/nodelux-weekly-report/...）
function createHttpHandler({ overview, reportOf, preview }) {
  return async (req) => {
    const path = req.path || "/";
    if (req.method === "GET" && path === "/overview") return { json: { success: true, data: await overview() } };
    if (req.method === "POST" && path === "/preview") {
      const { report, text } = await preview();
      return { json: { success: true, data: { report, summary: text } } };
    }
    const m = /^\/reports\/([^/]+)$/.exec(path);
    if (req.method === "GET" && m) {
      const r = await reportOf(decodeURIComponent(m[1]));
      if (!r) return { status: 404, json: { success: false, errorCode: "NOT_FOUND", message: "没有这一期报告" } };
      return { json: { success: true, data: r } };
    }
    return { status: 404, json: { success: false, errorCode: "NOT_FOUND", message: "接口不存在" } };
  };
}

module.exports = { createHttpHandler };
