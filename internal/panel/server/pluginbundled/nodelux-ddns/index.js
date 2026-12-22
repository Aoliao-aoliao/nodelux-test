"use strict";

// 域名解析（DDNS）插件入口（TASK-897 S4：完整跑在插件包里，只经协议 2 与 ctx）。清单见 manifest.json，业务规则见 docs/开发/DDNS.md。
// 组装：凭据（ctx.secrets）→ Cloudflare 适配层（ctx.net.fetch）→ 仓储（ctx.storage）→ 节点目录（ctx.nodes）→ 引擎（ctx.timers）→ 服务层 → 接口与工具。
// 关闭不删任何数据：绑定与 Token 保留，Cloudflare 上的记录不动；重新开启先读远端再按需写。
const { createCredentialStore } = require("./credentials");
const { createCloudflareClient } = require("./cloudflare");
const { createBindingsRepository } = require("./bindings");
const { createNodeDirectory } = require("./nodes");
const { createEngine } = require("./engine");
const { createDdnsService } = require("./service");
const { createHttpHandler } = require("./http");
const { registerTools } = require("./tools");

const NOTICE_TITLES = { ddnsAttention: "DDNS 需处理", ddnsRecovered: "DDNS 已恢复", ddnsSwitched: "DDNS 主备切换" };

let engine = null;
let unsubscribe = [];

async function start(ctx) {
    const credentials = createCredentialStore(ctx.secrets);
    const makeClient = (getToken) => createCloudflareClient({ getToken, fetchImpl: (url, init) => ctx.net.fetch(url, init) });
    const bindings = createBindingsRepository(ctx.storage);
    const directory = createNodeDirectory({ nodes: ctx.nodes, log: ctx.log });

    // 发不发、发到哪由通知规则「插件：域名解析（DDNS）」决定；这里只把事件与正文交给宿主
    async function notify(event, text) {
        await ctx.notify(event, NOTICE_TITLES[event] || "DDNS", text);
    }

    // 扫描前先刷新节点快照（引擎里的节点读取是同步的，读的是这份快照）
    const timers = {
        every(name, intervalMs, fn) {
            ctx.timers.every(name, intervalMs, async () => {
                if (name === "ddns-scan") await directory.refresh();
                await fn();
            });
        },
        clear: (name) => ctx.timers.clear(name)
    };

    engine = createEngine({
        bindings,
        client: makeClient(() => credentials.reveal("cloudflare")),
        getNode: (sid) => directory.get(sid),
        nodeName: (sid) => directory.name(sid),
        notify,
        logger: { info: ctx.log.info, warn: ctx.log.warn, error: ctx.log.error, debug: ctx.log.debug },
        timers
    });

    const service = createDdnsService({
        bindings,
        credentials,
        makeClient,
        engine,
        getNode: (sid) => directory.get(sid),
        getServer: async (sid) => {
            const node = directory.get(sid) || (await ctx.nodes.get(String(sid || "")).catch(() => null));
            return node ? { sid: node.sid, name: node.name } : null;
        },
        listNodes: () => directory.list()
    });

    // 管理操作与工具用的也是快照：请求前先刷新一次（5 秒节流），没有活动绑定时快照不会因扫描更新
    const refreshThen = (fn) => async (...args) => { await directory.refresh({ force: directory.size() === 0 }); return fn(...args); };
    const httpHandler = createHttpHandler({ service, log: ctx.log });
    ctx.http.handle(refreshThen(httpHandler));
    registerTools({ ...ctx, tools: { handle: (name, fn) => ctx.tools.handle(name, refreshThen(fn)) } }, service);

    // 节点增删改：快照只动那一台；有绑定用到它才让引擎重看一遍。备用节点被删时清掉引用（主节点被删的绑定由宿主按 sid 级联删除）
    unsubscribe = [
        ctx.nodes.onRemoved(async (data) => {
            const sid = data && data.sid ? String(data.sid) : null;
            if (!sid) { await directory.refresh({ force: true }); await engine.refresh(); return; }
            directory.remove(sid);
            if (!engine.references(sid)) return;
            for (const binding of await bindings.list()) if (binding.standbySid === sid) await bindings.setStandby(binding.id, null);
            await engine.refresh();
        }),
        ctx.nodes.onUpdated(async (data) => {
            const sid = data && data.sid ? String(data.sid) : null;
            if (!sid) { await directory.refresh({ force: true }); await engine.refresh(); return; }
            await directory.refreshOne(sid);
            if (engine.references(sid)) await engine.refresh();
        })
    ];

    await directory.refresh({ force: true });
    // 插件没在运行时被删掉的备用节点：启动时按快照清理悬空引用
    if (directory.size() > 0) {
        for (const binding of await bindings.list()) if (binding.standbySid && !directory.has(binding.standbySid)) await bindings.setStandby(binding.id, null);
    }
    await bindings.repairIndex();
    await engine.start();
    ctx.log.info("DDNS 已启动", { bindings: (await bindings.list()).length });
}

async function stop() {
    for (const off of unsubscribe) { try { off(); } catch (_) { /* 已解除 */ } }
    unsubscribe = [];
    if (engine) await engine.stop();
    engine = null;
}

module.exports = { start, stop };
