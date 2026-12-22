"use strict";

// 节点目录：ctx.nodes 的快照（引擎同步读取）；refresh 5 秒节流
function createNodeDirectory({ nodes }) {
  let map = new Map();
  let at = 0;
  let pending = null;

  async function load() {
    const next = new Map();
    for (let page = 1; page <= 100; page++) {
      const res = await nodes.list({ page, limit: 100 });
      for (const n of res.items || []) next.set(n.sid, n);
      if (next.size >= (res.total || 0) || !(res.items || []).length) break;
    }
    map = next;
    at = Date.now();
  }

  return {
    async refresh(opts) {
      if (!(opts && opts.force) && Date.now() - at < 5000) return;
      if (!pending) pending = load().finally(() => { pending = null; });
      await pending;
    },
    async refreshOne(sid) {
      const n = await nodes.get(sid);
      if (n) map.set(sid, n); else map.delete(sid);
    },
    get: (sid) => map.get(String(sid || "")) || null,
    name: (sid) => (map.get(String(sid || "")) || {}).name || null,
    has: (sid) => map.has(String(sid || "")),
    remove: (sid) => map.delete(String(sid || "")),
    size: () => map.size,
    list: () => Array.from(map.values())
  };
}

module.exports = { createNodeDirectory };
