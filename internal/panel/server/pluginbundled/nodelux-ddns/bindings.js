"use strict";

// 绑定仓储：ctx.storage 集合 bindings，键是绑定 id；按主节点 sid 存（节点被删时宿主连带删除绑定）
const crypto = require("crypto");

function createBindingsRepository(storage) {
  const col = storage.collection("bindings");

  async function list() {
    const out = [];
    let cursor;
    for (let i = 0; i < 100; i++) {
      const page = await col.list({ limit: 200, cursor });
      for (const item of page.items) out.push(item.value);
      if (!page.next) break;
      cursor = page.next;
    }
    return out.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }

  async function get(id) {
    const row = await col.get(String(id || ""));
    return row ? row.value : null;
  }

  async function save(b) {
    b.updatedAt = Date.now();
    await col.put(b.id, b, { sid: b.sid });
    return b;
  }

  return {
    list,
    get,
    async create(fields) {
      const b = { id: crypto.randomBytes(6).toString("hex"), createdAt: Date.now(), active: "primary", paused: false, attention: null,
        failures: 0, nextRetryAt: 0, changes: [], downSince: null, upSince: null, lastCheckedAt: null, lastSyncedAt: null, ...fields };
      await col.insert(b.id, b, { sid: b.sid });
      return b;
    },
    save,
    // 读改写：fn 改对象，返回改后的绑定（不存在返回 null）
    async update(id, fn) {
      const b = await get(id);
      if (!b) return null;
      fn(b);
      return save(b);
    },
    async remove(id) {
      return (await col.delete(String(id))).deleted;
    },
    async setStandby(id, sid) {
      return this.update(id, (b) => { b.standbySid = sid; if (!sid) b.active = "primary"; });
    },
    // 存的 sid 与主节点不一致的（老数据）重新存一遍，保证删节点时能连带删除
    async repairIndex() {
      for (const item of (await col.list({ limit: 200 })).items) {
        if (item.sid !== item.value.sid) await col.put(item.key, item.value, { sid: item.value.sid });
      }
    }
  };
}

module.exports = { createBindingsRepository };
