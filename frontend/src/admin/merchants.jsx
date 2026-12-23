import {
  apiGet,
  apiPost,
  apiPut,
  Button,
  Banner,
  useQuery,
  readErrorMessage,
  useDraft,
  useAsyncAction,
  EmptyState,
  Checkbox,
  Badge,
  Switch,
  FormDrawerFooter,
  Drawer,
  FormField,
  Input,
  useConfirm,
  usePageResource,
  useListTable,
  PageHeader,
  Card,
  ListToolbar,
  DataTable,
  Pagination,
  runWithToast,
} from "./admin-core";
import { Fragment, useEffect, useState, useRef, useCallback, useMemo } from "react";
import { describeRequestError as d_2 } from "../app/http";
import { Dialog as D_2, toast as n } from "../app/ui-core";
import { Icon as I_2 } from "../app/Icon";
import "../app/format";
import "../app/shared-utils";
import { invalidatePageData, invalidateResources } from "./admin-router";
import { StateLines as CA } from "../app/State";
import "../app/traffic-libs";
import "../app/runtime";
import "../app/shared-libs";
const TAG_CANDIDATES = {
  purchase: {
    id: "purchase",
    name: "购买同款",
    icon: "shopping-cart",
    hasLink: true,
  },
  merchant_name: {
    id: "merchant_name",
    name: "商家名称",
    icon: "building-store",
    hasLink: false,
  },
};
function validateUrl(a, n) {
  const r = a.trim();
  if (!r) {
    return {
      ok: true,
      value: "",
    };
  }
  try {
    const s = new URL(r);
    if ((s.protocol !== "http:" && s.protocol !== "https:") || s.username || s.password) {
      return {
        ok: false,
        error: `${n}仅支持不含用户名和密码的 http/https URL`,
      };
    }
    return {
      ok: true,
      value: s.toString(),
    };
  } catch {
    return {
      ok: false,
      error: `${n}仅支持不含用户名和密码的 http/https URL`,
    };
  }
}
function normalizeMerchant(a) {
  if (!a || typeof a !== "object") {
    return null;
  }
  const n = Number(a.id);
  if (!Number.isSafeInteger(n) || n <= 0) {
    return null;
  }
  return {
    id: n,
    name: String(a.name ?? ""),
    adminUrl: String(a.adminUrl ?? a.admin_url ?? ""),
    affUrl: String(a.affUrl ?? a.aff_url ?? ""),
    serverCount: Math.max(0, Number(a.serverCount ?? a.server_count ?? 0) || 0),
  };
}
function normalizeIcon(icon, n) {
  return (
    String(icon ?? n ?? "tag")
      .trim()
      .toLowerCase()
      .replace(/^ti\s*-/, "")
      .replace(/_/g, "-") ||
    n ||
    "tag"
  );
}
function candidateConfig(a, n) {
  const r = TAG_CANDIDATES[a];
  if (!n || typeof n !== "object") {
    return {
      ...r,
      enabled: false,
    };
  }
  const s = n.hasLink ?? n.has_link;
  const hasLink = typeof s === "boolean" ? s : String(n.href ?? "").trim().length > 0 || r.hasLink;
  return {
    id: a,
    name: String(n.name ?? n.label ?? r.name) || r.name,
    icon: normalizeIcon(n.icon, r.icon),
    hasLink,
    enabled: !!(n.enabled ?? n.selected ?? false),
  };
}
function normalizeAffTagSettings(a) {
  const n = a && typeof a === "object" ? a : {};
  const injectOnFirstBind = !!(
    n.injectOnFirstBind ??
    n.autoAddPurchaseTag ??
    n.auto_add_purchase_tag ??
    n.defaultAddPurchaseTag ??
    true
  );
  const n_candidates = n.candidates;
  const f = {};
  if (n_candidates && typeof n_candidates === "object" && !Array.isArray(n_candidates)) {
    const l = n_candidates;
    for (const o of ["purchase", "merchant_name"]) {
      if (l[o] && typeof l[o] === "object") {
        f[o] = l[o];
      }
    }
  } else if (Array.isArray(n_candidates)) {
    for (const l of n_candidates) {
      if (!l || typeof l !== "object") {
        continue;
      }
      const o = l;
      const g = String(o.id ?? o.key ?? o.type ?? "").trim();
      if (g === "purchase" || g === "merchant_name") {
        f[g] = o;
      }
    }
  }
  return {
    injectOnFirstBind,
    candidates: {
      purchase: candidateConfig("purchase", f.purchase),
      merchant_name: candidateConfig("merchant_name", f.merchant_name),
    },
  };
}
function normalizeMerchantsResponse(a) {
  return {
    merchants: (Array.isArray(a?.merchants) ? a.merchants : [])
      .map(normalizeMerchant)
      .filter((r) => r !== null),
    affTagSettings: a?.affTagSettings ? normalizeAffTagSettings(a.affTagSettings) : null,
  };
}
function backfillSummary(a) {
  const n = a && typeof a === "object" ? a : {};
  const updated = Number(n.updated ?? n.added ?? n.injected ?? 0) || 0;
  const skipped = Number(n.skipped ?? 0) || 0;
  const errors = (Array.isArray(n.errors) ? n.errors : [])
    .filter((d) => !!(d && typeof d === "object"))
    .map((d) => ({
      sid: String(d.sid ?? ""),
      message: String(d.message ?? "补全失败"),
    }));
  const failed = Number(n.failed ?? errors.length) || 0;
  const summaryText =
    updated || failed
      ? `补全完成：更新 ${updated}，跳过 ${skipped}${failed ? `，失败 ${failed}` : ""}`
      : "没有要补的：上面的标签都没开，或者节点已经有了、还没绑定商家";
  return {
    updated,
    skipped,
    failed,
    errors,
    summaryText,
  };
}
async function fetchMerchants(a) {
  const n = await apiGet("/api/admin/v1/merchants", {
    signal: a,
  });
  return normalizeMerchantsResponse(n);
}
async function addMerchant(a) {
  await apiPost("/admin/merchants/add", {
    name: a.name.trim(),
    admin_url: a.adminUrl.trim(),
    aff_url: a.affUrl.trim(),
  });
}
async function editMerchant(a, n) {
  await apiPost(`/admin/merchants/${encodeURIComponent(String(a))}/edit`, {
    name: n.name.trim(),
    admin_url: n.adminUrl.trim(),
    aff_url: n.affUrl.trim(),
  });
}
async function deleteMerchant(a) {
  await apiPost(`/admin/merchants/${encodeURIComponent(String(a))}/del`);
}
async function fetchAffTagSettings(a) {
  const n = await apiGet("/api/admin/v1/merchants/aff-tag-settings", {
    signal: a,
  });
  return normalizeAffTagSettings(n);
}
async function saveAffTagSettings(draft) {
  const n = await apiPut("/api/admin/v1/merchants/aff-tag-settings", {
    injectOnFirstBind: draft.injectOnFirstBind,
    candidates: {
      purchase: {
        enabled: draft.purchaseEnabled,
      },
      merchant_name: {
        enabled: draft.merchantNameEnabled,
      },
    },
  });
  return normalizeAffTagSettings(n);
}
async function startBackfill() {
  return apiPost("/api/admin/v1/merchants/actions/backfill-purchase-tags", {});
}
function BackfillBanner({
  backfillState,
  onStartBackfill,
  onOpenBackfillProgress,
  onDismissBackfillResult,
  className,
}) {
  if (backfillState.phase === "idle" || backfillState.dialogOpen) {
    return null;
  }
  if (backfillState.phase === "running") {
    return (
      <Banner
        tone="info"
        className={className}
        actions={
          <Button size="sm" onClick={onOpenBackfillProgress}>
            查看进度
          </Button>
        }
      >
        正在后台补全存量购买同款标签…
      </Banner>
    );
  }
  if (backfillState.phase === "done") {
    return (
      <Banner
        tone={backfillState.result.failed > 0 ? "warning" : "success"}
        className={className}
        actions={
          <>
            {backfillState.result.errors.length > 0 ? (
              <Button size="sm" variant="ghost" onClick={onOpenBackfillProgress}>
                查看明细
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" aria-label="关闭补全结果摘要" onClick={onDismissBackfillResult}>
              关闭
            </Button>
          </>
        }
      >
        {backfillState.result.summaryText}
      </Banner>
    );
  }
  return (
    <Banner
      tone="danger"
      className={className}
      actions={
        <>
          <Button size="sm" onClick={onStartBackfill}>
            重试
          </Button>
          <Button size="sm" variant="ghost" aria-label="关闭补全失败提示" onClick={onDismissBackfillResult}>
            关闭
          </Button>
        </>
      }
    >{`补全失败：${backfillState.message}`}</Banner>
  );
}
const DEFAULT_TAG_DRAFT = {
  purchaseEnabled: true,
  merchantNameEnabled: false,
  injectOnFirstBind: true,
};
function toTagDraft(a) {
  return {
    purchaseEnabled: a.candidates.purchase.enabled,
    merchantNameEnabled: a.candidates.merchant_name.enabled,
    injectOnFirstBind: a.injectOnFirstBind,
  };
}
function safeTagIcon(icon) {
  if (icon === "shopping-cart" || icon === "building-store" || icon === "tag") {
    return icon;
  }
  return "tag";
}
function AffTagDrawer({
  open,
  backfillState,
  onStartBackfill,
  onOpenBackfillProgress,
  onDismissBackfillResult,
  onSettingsSaved,
  onClose,
}) {
  const g = useQuery((y) => fetchAffTagSettings(y), [open], {
    enabled: open,
  });
  const d = g.data ?? null;
  const x = !!d;
  const reason = g.error ? readErrorMessage(g.error, "AFF Tag 设置") : "";
  const h = useDraft(DEFAULT_TAG_DRAFT, {
    active: open && x,
  });
  const b = useAsyncAction();
  useEffect(() => {
    if (d) {
      h.reset(toTagDraft(d));
    }
  }, [d, h.reset]);
  const loading = backfillState.phase === "running";
  const k = async () => {
    if (!x) {
      return;
    }
    const y = await b.run(() => saveAffTagSettings(h.draft), {
      action: "保存 AFF Tag 设置",
      method: "PUT",
      successMessage: "AFF Tag 设置已保存",
    });
    if (y.ok) {
      h.reset(toTagDraft(y.value));
      onSettingsSaved?.(y.value);
    }
  };
  const S = [
    {
      id: "purchase",
      field: "purchaseEnabled",
    },
    {
      id: "merchant_name",
      field: "merchantNameEnabled",
    },
  ];
  return (
    <Drawer
      open={open}
      title="AFF Tag 设置"
      size="normal"
      busy={b.busy}
      dirty={h.isDirty}
      discardTitle="放弃未保存的设置？"
      discardMessage="未保存的 AFF Tag 设置将会丢失。"
      onClose={onClose}
      footer={
        <FormDrawerFooter
          onCancel={onClose}
          onSubmit={() => void k()}
          submitLabel="保存设置"
          busy={b.busy}
          submitDisabled={!x}
          left={
            <Button icon="tags" loading={loading} disabled={!x || b.busy} onClick={onStartBackfill}>
              {loading ? "后台补全中…" : "给已有节点补上标签"}
            </Button>
          }
        />
      }
    >
      {!x && reason ? (
        <EmptyState
          kind="error"
          title="AFF Tag 设置加载失败"
          reason={reason}
          onRetry={() => void g.reload()}
          size="compact"
        />
      ) : !x || !d ? (
        <div className="mch-aff-loading py-2" aria-busy="true">
          <CA count={3} />
        </div>
      ) : (
        <div className="admin-form-stack">
          <BackfillBanner
            backfillState={backfillState}
            onStartBackfill={onStartBackfill}
            onOpenBackfillProgress={onOpenBackfillProgress}
            onDismissBackfillResult={onDismissBackfillResult}
          />
          <div className="surface-tile flex flex-col gap-2.5 p-3.5 border border-theme-light">
            <div className="text-xs font-medium text-theme-secondary">候选标签</div>
            <div className="flex flex-col gap-2">
              {S.map(({ id, field }) => {
                const F = d.candidates[id];
                return (
                  <div
                    className="flex items-center gap-2.5 cursor-pointer"
                    data-aff-tag-candidate={id}
                    key={id}
                  >
                    <Checkbox
                      id={`mch-aff-candidate-${id}`}
                      checked={h.draft[field]}
                      disabled={b.busy}
                      onChange={(U) => h.setField(field, U)}
                      label={
                        <span className="inline-flex items-center flex-wrap gap-1.5 text-13 text-theme-main">
                          <I_2 name={safeTagIcon(F.icon)} size="sm" tone="muted" />
                          <span>{F.name}</span>
                          {F.hasLink ? <Badge tone="accent">带链接</Badge> : null}
                        </span>
                      }
                    />
                  </div>
                );
              })}
            </div>
          </div>
          <div className="surface-tile flex flex-col gap-2.5 p-3.5 border border-theme-light">
            <div className="flex items-center justify-between gap-3">
              <label className="text-13 font-medium text-theme-main" htmlFor="mch-aff-auto-add">
                默认添加购买同款
              </label>
              <Switch
                id="mch-aff-auto-add"
                checked={h.draft.injectOnFirstBind}
                disabled={b.busy}
                label="默认添加购买同款"
                onChange={(y) => h.setField("injectOnFirstBind", y)}
              />
            </div>
            <p className="m-0 text-xs text-theme-secondary leading-normal">
              仅在节点首次绑定可用 AFF 时注入；手动删除后不自动恢复
            </p>
          </div>
        </div>
      )}
    </Drawer>
  );
}
const EMPTY_MERCHANT_FORM = {
  name: "",
  adminUrl: "",
  affUrl: "",
};
const isEqual = (a, n) =>
  a.name.trim() === n.name.trim() &&
  a.adminUrl.trim() === n.adminUrl.trim() &&
  a.affUrl.trim() === n.affUrl.trim();
function MerchantDrawer({ open, merchant, saving, onSave, onClose }) {
  const l = useDraft(EMPTY_MERCHANT_FORM, {
    active: open,
    isEqual,
  });
  const [o, g] = useState({});
  useEffect(() => {
    if (open) {
      l.reset({
        name: merchant?.name ?? "",
        adminUrl: merchant?.adminUrl ?? "",
        affUrl: merchant?.affUrl ?? "",
      });
      g({});
    }
  }, [open, merchant, l.reset]);
  const d = (m, h) => {
    l.setField(m, h);
    if (o[m]) {
      g((b) => ({
        ...b,
        [m]: undefined,
      }));
    }
  };
  const x = async (m) => {
    m.preventDefault();
    if (saving) {
      return;
    }
    const h = l.draft.name.trim();
    const b = validateUrl(l.draft.adminUrl, "后台地址");
    const c = validateUrl(l.draft.affUrl, "推广地址");
    const k = {};
    if (h) {
      if (h.length > 50) {
        k.name = "商家名称不能超过 50 个字符";
      }
    } else {
      k.name = "输入商家名称";
    }
    if (!b.ok) {
      k.adminUrl = b.error;
    }
    if (!c.ok) {
      k.affUrl = c.error;
    }
    g(k);
    if (!(Object.keys(k).length > 0 || !b.ok || !c.ok)) {
      await onSave(
        {
          name: h,
          adminUrl: b.value,
          affUrl: c.value,
        },
        merchant,
      );
    }
  };
  return (
    <Drawer
      open={open}
      title={merchant ? "编辑商家" : "新增商家"}
      size="normal"
      busy={saving}
      dirty={l.isDirty}
      discardMessage="未保存的商家信息将会丢失。"
      onClose={onClose}
      footer={<FormDrawerFooter onCancel={onClose} formId="mch-editor-form" busy={saving} />}
    >
      <form id="mch-editor-form" className="admin-form-stack" onSubmit={(m) => void x(m)}>
        <FormField label="商家名称" htmlFor="mch-name-input" required error={o.name}>
          <Input
            id="mch-name-input"
            data-dialog-autofocus
            maxLength={50}
            placeholder="输入商家名称"
            value={l.draft.name}
            disabled={saving}
            onChange={(m) => d("name", m.target.value)}
          />
        </FormField>
        <FormField label="管理后台" htmlFor="mch-admin-url-input" error={o.adminUrl}>
          <Input
            id="mch-admin-url-input"
            type="url"
            placeholder="https://example.com/admin"
            value={l.draft.adminUrl}
            disabled={saving}
            onChange={(m) => d("adminUrl", m.target.value)}
          />
        </FormField>
        <FormField
          label="推广地址"
          htmlFor="mch-aff-url-input"
          hint="地址可留空，仅支持不含用户名和密码的 http/https URL"
          error={o.affUrl}
        >
          <Input
            id="mch-aff-url-input"
            type="url"
            placeholder="https://example.com/ref?id=123"
            value={l.draft.affUrl}
            disabled={saving}
            onChange={(m) => d("affUrl", m.target.value)}
          />
        </FormField>
      </form>
    </Drawer>
  );
}
const initialData = [];
function externalLink(href) {
  if (href) {
    return (
      <a
        className="ds-button"
        data-variant="ghost"
        data-size="sm"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        data-tooltip={href}
      >
        <I_2 name="external-link" size="xs" />
        <span>打开链接</span>
      </a>
    );
  }
  return <span className="text-xs text-theme-tertiary">未设置</span>;
}
function MerchantsPage(a) {
  const { confirm, dialog } = useConfirm();
  const l = useAsyncAction();
  const searchInputRef = useRef(null);
  const [open, d] = useState(false);
  const [merchant, m] = useState(null);
  const [h, b] = useState(false);
  const [c, k] = useState({
    phase: "idle",
  });
  const S = useRef(true);
  const y = useRef(false);
  const v = useRef(false);
  useEffect(() => {
    S.current = true;
    return () => {
      S.current = false;
    };
  }, []);
  const normalize = useCallback((t) => {
    if (Array.isArray(t?.merchants)) {
      return normalizeMerchantsResponse(t).merchants;
    }
    return null;
  }, []);
  const { data, loaded, refreshing, loadError, reload } = usePageResource({
    fetcher: async () => (await fetchMerchants()).merchants,
    normalize,
    initialData,
    pathname: "/admin/merchants",
    objectLabel: "商家列表",
    actionLabel: "读取商家列表",
    reloadOnAiTools: (t) => t.some((i) => i.includes("merchant")),
  });
  const u = useListTable({
    items: data,
    storageKey: "merchants",
    defaultPageSize: 20,
    defaultSortKey: "name",
    defaultSortDir: "asc",
    matchSearch: (t, i) => `${t.name} ${t.adminUrl} ${t.affUrl}`.toLowerCase().includes(i),
    compare: (t, i, A, z) => {
      const X = t.name.localeCompare(i.name, "zh-CN");
      if (z === "asc") {
        return X || t.id - i.id;
      }
      return -X || t.id - i.id;
    },
  });
  const I = useCallback(async () => {
    if (!y.current) {
      y.current = true;
      v.current = true;
      k({
        phase: "running",
        dialogOpen: true,
      });
      try {
        const t = await startBackfill();
        const result = backfillSummary(t);
        if (!S.current) {
          n(result.summaryText, result.failed > 0 ? "warning" : "success");
          return;
        }
        const A = v.current;
        k({
          phase: "done",
          dialogOpen: A,
          result,
        });
        if (!A) {
          n(result.summaryText, result.failed > 0 ? "warning" : "success");
        }
      } catch (error) {
        const message =
          d_2(error, "补全购买同款标签", {
            method: "POST",
          }).message || "补全失败";
        if (!S.current) {
          n(message, "error");
          return;
        }
        const z = v.current;
        k({
          phase: "error",
          dialogOpen: z,
          message,
        });
        if (!z) {
          n(message, "error");
        }
      } finally {
        y.current = false;
      }
    }
  }, []);
  const E = useCallback(() => {
    v.current = false;
    k((t) => {
      if (t.phase === "idle") {
        return t;
      }
      return {
        ...t,
        dialogOpen: false,
      };
    });
  }, []);
  const onOpenBackfillProgress = useCallback(() => {
    v.current = true;
    k((t) => {
      if (t.phase === "idle") {
        return t;
      }
      return {
        ...t,
        dialogOpen: true,
      };
    });
  }, []);
  const onDismissBackfillResult = useCallback(() => {
    v.current = false;
    k((t) => {
      if (t.phase === "running") {
        return t;
      }
      return {
        phase: "idle",
      };
    });
  }, []);
  const onClick = useCallback(() => {
    m(null);
    d(true);
  }, []);
  const O = useCallback((t) => {
    m(t);
    d(true);
  }, []);
  const onSave = useCallback(
    async (t, i) => {
      if (
        (
          await l.run(
            async () => {
              if (i) {
                await editMerchant(i.id, t);
              } else {
                await addMerchant(t);
              }
              invalidatePageData("/admin/merchants");
              invalidateResources("servers:add-context");
            },
            {
              action: "保存商家",
              successMessage: "已保存",
            },
          )
        ).ok
      ) {
        d(false);
        m(null);
        await reload({
          silent: true,
        });
      }
    },
    [reload, l.run],
  );
  const V = useCallback(
    async (t) => {
      await confirm({
        title: `删除「${t.name}」？`,
        message: "删除商家后，关联服务器将自动解绑；此操作无法恢复。",
        confirmLabel: "确认删除",
        tone: "danger",
        run: async () => {
          const i = await runWithToast(
            async () => {
              await deleteMerchant(t.id);
              invalidatePageData("/admin/merchants");
              invalidateResources("servers:add-context");
            },
            {
              action: "删除商家",
              successMessage: "已删除",
            },
          );
          if (i.ok) {
            reload({
              silent: true,
            });
          }
          return i.ok;
        },
      });
    },
    [confirm, reload],
  );
  const columns = useMemo(
    () => [
      {
        key: "name",
        title: "商家",
        sortable: true,
        sortButtonClassName: "mch-sort-th",
        sortAriaLabel: `按商家名称排序，当前${u.sortDir === "asc" ? "升序" : "降序"}`,
        mobilePrimary: true,
        render: (t) => (
          <span className="block min-w-0 truncate font-medium text-theme-main" data-tooltip={t.name}>
            {t.name}
          </span>
        ),
      },
      {
        key: "count",
        title: "关联节点",
        width: "100px",
        nowrap: true,
        render: (t) => <span className="tabular-nums text-theme-secondary">{`${t.serverCount} 台`}</span>,
      },
      {
        key: "adminUrl",
        title: "管理后台",
        width: "136px",
        nowrap: true,
        render: (t) => externalLink(t.adminUrl),
      },
      {
        key: "affUrl",
        title: "推广地址",
        width: "136px",
        nowrap: true,
        render: (t) => externalLink(t.affUrl),
      },
      {
        key: "actions",
        title: "操作",
        align: "right",
        width: "164px",
        nowrap: true,
        render: (t) => (
          <div className="inline-flex items-center justify-end flex-nowrap gap-1.5">
            <Button variant="ghost" size="sm" icon="edit" onClick={() => O(t)}>
              编辑
            </Button>
            <Button variant="ghost" size="sm" tone="danger" icon="delete" onClick={() => void V(t)}>
              删除
            </Button>
          </div>
        ),
      },
    ],
    [V, O, u.sortDir],
  );
  const empty = useMemo(() => {
    if (data.length === 0) {
      return {
        kind: "empty",
        title: "暂无商家",
        action: {
          label: "新增商家",
          onClick,
        },
      };
    }
    return {
      kind: "empty",
      title: "没有匹配的商家",
      action: {
        label: "清除筛选",
        onClick: () => {
          u.setSearch("");
          searchInputRef.current?.focus();
        },
      },
    };
  }, [data.length, onClick, u]);
  return (
    <div className="admin-entry-stack mch-page" data-admin-page-view="merchants">
      <PageHeader
        title="商家管理"
        badge={loaded ? <Badge>{`共 ${data.length} 个商家`}</Badge> : null}
        actions={
          <>
            <Button icon="refresh" loading={refreshing} onClick={() => void reload()}>
              刷新
            </Button>
            <Button icon="tags" onClick={() => b(true)}>
              AFF Tag 设置
            </Button>
            <Button variant="primary" icon="add" onClick={onClick}>
              新增商家
            </Button>
          </>
        }
      />
      {(
        <Card padded={false}>
          <div className="admin-card-toolbar">
            <ListToolbar
              search={u.search}
              onSearchChange={u.setSearch}
              searchPlaceholder="搜索商家或地址"
              searchAriaLabel="搜索商家"
              searchInputRef={searchInputRef}
              filters={
                <span className="mch-mobile-sort">
                  <Button
                    size="sm"
                    icon={u.sortDir === "asc" ? "sort-asc" : "sort-desc"}
                    aria-label="切换名称排序"
                    onClick={() => u.toggleSort("name")}
                  >
                    {u.sortDir === "asc" ? "名称升序" : "名称降序"}
                  </Button>
                </span>
              }
            />
          </div>
          {h ? null : (
            <BackfillBanner
              className="mch-page-backfill-bar"
              backfillState={c}
              onStartBackfill={() => void I()}
              onOpenBackfillProgress={onOpenBackfillProgress}
              onDismissBackfillResult={onDismissBackfillResult}
            />
          )}
          {loaded && loadError ? (
            <Banner
              tone="warning"
              className="mch-refresh-error"
              actions={
                <Button size="sm" icon="retry" disabled={refreshing} onClick={() => void reload()}>
                  重试
                </Button>
              }
            >{`刷新失败，当前显示上次结果：${loadError}`}</Banner>
          ) : null}
          <DataTable
            layout="fixed"
            rows={u.pageRows}
            columns={columns}
            rowKey={(t) => String(t.id)}
            rowClassName="mch-row cursor-pointer"
            sortKey={u.sortKey}
            sortDir={u.sortDir}
            onSort={u.toggleSort}
            loading={!loaded && refreshing}
            error={loaded ? "" : loadError}
            errorTitle="商家列表加载失败"
            onRetry={() => void reload()}
            empty={empty}
            rowProps={(t) => ({
              "data-merchant-id": t.id,
              tabIndex: 0,
              onClick: (i) => {
                if (!i.target?.closest("button, a, input, select, textarea, label")) {
                  O(t);
                }
              },
              onKeyDown: (i) => {
                if (i.target === i.currentTarget && (i.key === "Enter" || i.key === " ")) {
                  i.preventDefault();
                  O(t);
                }
              },
            })}
          />
          {loaded && u.totalItems > 0 ? (
            <Pagination
              totalItems={u.totalItems}
              currentPage={u.page}
              pageSize={u.pageSize}
              ariaLabel="商家分页"
              onPageChange={u.setPage}
              onPageSizeChange={u.setPageSize}
            />
          ) : null}
        </Card>
      )}
      <MerchantDrawer
        open={open}
        merchant={merchant}
        saving={l.busy}
        onSave={onSave}
        onClose={() => {
          d(false);
          m(null);
        }}
      />
      <AffTagDrawer
        open={h}
        backfillState={c}
        onStartBackfill={() => void I()}
        onOpenBackfillProgress={onOpenBackfillProgress}
        onDismissBackfillResult={onDismissBackfillResult}
        onClose={() => b(false)}
      />
      {c.phase !== "idle" && c.dialogOpen ? (
        <D_2
          title={c.phase === "running" ? "补全购买同款标签" : c.phase === "done" ? "补全完成" : "补全失败"}
          onClose={E}
          footer={
            <div className="admin-dialog-actions">
              {c.phase === "running" ? (
                <Button onClick={E}>后台继续</Button>
              ) : c.phase === "error" ? (
                <>
                  <Button onClick={() => void I()}>重试</Button>
                  <Button variant="primary" onClick={E}>
                    知道了
                  </Button>
                </>
              ) : (
                <Button variant="primary" onClick={E}>
                  知道了
                </Button>
              )}
            </div>
          }
        >
          {c.phase === "running" ? (
            <div className="flex flex-col gap-3">
              <p className="admin-confirm-text">正在为已绑定 AFF 的节点补全购买同款标签…</p>
              <div className="mch-backfill-progress-track" aria-hidden="true">
                <div className="mch-backfill-progress-bar" />
              </div>
              <div className="inline-flex items-center gap-1.5 text-xs text-theme-secondary">
                <I_2 name="loading" size="xs" spin />
                <span>处理中…可点击「后台继续」收起窗口并继续其他操作</span>
              </div>
            </div>
          ) : c.phase === "done" ? (
            <div className="flex flex-col gap-3">
              <p className="admin-confirm-text">{c.result.summaryText}</p>
              <div className="flex items-center flex-wrap gap-2">
                <Badge tone="success">{`更新 ${c.result.updated}`}</Badge>
                <Badge tone="neutral">{`跳过 ${c.result.skipped}`}</Badge>
                <Badge tone={c.result.failed > 0 ? "danger" : "neutral"}>{`失败 ${c.result.failed}`}</Badge>
              </div>
              {c.result.errors.length > 0 ? (
                <ul className="m-0 pl-5 text-xs text-theme-error leading-relaxed">
                  {c.result.errors.map((t, i) => (
                    <li key={`${t.sid || "err"}-${i}`}>{t.sid ? `${t.sid}：${t.message}` : t.message}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : (
            <p className="admin-confirm-text">{c.message}</p>
          )}
        </D_2>
      ) : null}
      {dialog}
    </div>
  );
}
export function prefetch() {
  return fetchMerchants().catch(() => null);
}
export { MerchantsPage as default };
