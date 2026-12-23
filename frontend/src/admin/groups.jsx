import {
  apiGet,
  apiPost,
  unwrapApi,
  FormField,
  Input,
  FormDrawerFooter,
  Drawer,
  useConfirm,
  usePageResource,
  useListTable,
  PageHeader,
  Button,
  Badge,
  Card,
  ListToolbar,
  Banner,
  DataTable,
  Pagination,
  MoreMenu,
  runWithToast,
} from "./admin-core";
import { useState, useEffect, useRef, useCallback, useMemo, Fragment } from "react";
import { Icon as I_2 } from "../app/Icon";
import "../app/http";
import "../app/format";
import "../app/shared-utils";
import { useDragCleanup, edgeAutoScroll, startRowDrag } from "./touch-drag-sort";
import { invalidatePageData, invalidateResources } from "./admin-router";
import "./admin";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/runtime";
function normalizeGroup(t) {
  if (!t || typeof t !== "object") {
    return null;
  }
  const id = String(t.id ?? "").trim();
  if (!id) {
    return null;
  }
  const isDefault =
    t.isDefault === true || t.is_default === true || Number(t.is_default) === 1 || id === "default";
  return {
    id,
    name: String(t.name ?? ""),
    top: Number(t.top ?? 0) || 0,
    isDefault,
    serverCount: Math.max(0, Number(t.serverCount ?? t.server_count ?? 0) || 0),
  };
}
function defaultFirst(t) {
  return [...t].sort((i, o) => Number(o.isDefault) - Number(i.isDefault));
}
function normalizeGroups(t) {
  const o = (Array.isArray(t) ? t : Array.isArray(t?.groups) ? t.groups : [])
    .map(normalizeGroup)
    .filter((D) => D !== null);
  return {
    groups: defaultFirst(o),
  };
}
function applyOrder(data, offset, o) {
  const D = data.slice(offset, offset + o.length);
  const A = new Set(D.map((l) => l.id));
  if (o.length !== D.length || o.some((l) => !A.has(l))) {
    return data;
  }
  const w = new Map(data.map((l) => [l.id, l]));
  const T = o.map((l) => w.get(l)).filter((l) => !!l);
  const k = [...data.slice(0, offset), ...T, ...data.slice(offset + o.length)];
  return defaultFirst(k);
}
async function fetchGroups(signal) {
  const i = await apiGet("/api/admin/v1/groups", {
    signal,
  });
  return normalizeGroups(i);
}
async function addGroup(t) {
  const i = await apiPost(
    "/admin/groups/add",
    {
      name: t.trim(),
    },
    {
      raw: true,
    },
  );
  unwrapApi(i, "POST", "添加分组失败");
  return normalizeGroup(i?.group);
}
async function renameGroup(t, i) {
  await apiPost(`/admin/groups/${encodeURIComponent(t)}/edit`, {
    name: i.trim(),
  });
}
// 删分组前看看哪些通知规则、路由监控方案按它选服务器：删掉后这些就不管原来的服务器了
async function groupUsageNote(t) {
  try {
    const i = await apiGet(`/api/admin/v1/groups/${encodeURIComponent(t)}/usage`, {
      timeoutMs: 5000,
    });
    const names = (label, list) => {
      const o = Array.isArray(list) ? list : [];
      return o.length > 0
        ? [
            `${label}${o
              .slice(0, 5)
              .map((D) => `「${D}」`)
              .join("")}${o.length > 5 ? `等 ${o.length} 个` : ""}`,
          ]
        : [];
    };
    const o = [...names("通知规则", i?.rules), ...names("路由监控方案", i?.routePolicies)];
    return o.length > 0
      ? `。正在按此分组选服务器的有：${o.join("，")}。删除后它们不再管这些服务器，请先改好它们的范围`
      : "";
  } catch {
    return "。没查到有没有通知规则或路由监控方案在用它，删除前请先确认";
  }
}
async function deleteGroup(t) {
  await apiPost(`/admin/groups/${encodeURIComponent(t)}/del`);
}
async function saveGroupOrder(groups) {
  await apiPost("/admin/groups/order", {
    groups,
  });
}
function GroupDrawer({ open, group, saving, onSave, onClose }) {
  const [w, T] = useState("");
  const [k, l] = useState("");
  const dirty = open && w.trim() !== (group ? group.name : "").trim();
  useEffect(() => {
    if (open) {
      T(group ? group.name : "");
      l("");
    }
  }, [open, group]);
  const M = async (C) => {
    C.preventDefault();
    if (saving) {
      return;
    }
    const N = w.trim();
    if (!N) {
      l("输入分组名称");
      return;
    }
    l("");
    await onSave(N, group);
  };
  return (
    <Drawer
      open={open}
      title={group ? "编辑分组" : "新增分组"}
      size="normal"
      busy={saving}
      dirty={dirty}
      discardMessage="未保存的分组名称修改将会丢失。"
      onClose={onClose}
      footer={<FormDrawerFooter onCancel={onClose} formId="grp-editor-form" busy={saving} />}
    >
      <form id="grp-editor-form" className="admin-form-stack" onSubmit={(C) => void M(C)}>
        <FormField label="分组名称" htmlFor="grp-name-input" required error={k}>
          <Input
            id="grp-name-input"
            data-dialog-autofocus
            maxLength={50}
            placeholder="输入分组名称"
            value={w}
            disabled={saving}
            onChange={(C) => {
              T(C.target.value);
              if (k) {
                l("");
              }
            }}
          />
        </FormField>
      </form>
    </Drawer>
  );
}
function groupServersHref(t) {
  return `/admin/servers?group=${encodeURIComponent(t)}`;
}
const initialData = [];
function GroupsPage(t) {
  const { confirm, dialog } = useConfirm();
  const searchInputRef = useRef(null);
  const ref = useRef(null);
  const w = useRef(false);
  const T = useRef(false);
  const k = useRef(null);
  useEffect(() => () => k.current?.(), []);
  const [l, z] = useState(false);
  const M = useRef(false);
  M.current = l;
  const [group, N] = useState(null);
  const [q, Q] = useState("");
  const [$, fe] = useState(false);
  const [saving, ge] = useState(false);
  const [c, Z] = useState(false);
  const [O, E] = useState(null);
  const [H, x] = useState(null);
  const normalize = useCallback((e) => {
    if (Array.isArray(e?.groups)) {
      return normalizeGroups(e).groups;
    }
    return null;
  }, []);
  const { data, setData, loaded, refreshing, loadError, reload } = usePageResource({
    fetcher: async () => (await fetchGroups()).groups,
    normalize,
    initialData,
    pathname: "/admin/groups",
    objectLabel: "分组列表",
    actionLabel: "读取分组",
    reloadOnAiTools: (e) => e.some((a) => a.includes("group") || a.includes("server")),
  });
  const u = useListTable({
    items: data,
    storageKey: "groups",
    defaultPageSize: 20,
    matchSearch: (e, a) => e.name.toLowerCase().includes(a),
  });
  const u_isSearching = u.isSearching;
  const onClick = useCallback(() => {
    N(null);
    z(true);
  }, []);
  const ee = useCallback((e) => {
    N(e);
    z(true);
  }, []);
  const V = useCallback(
    async (e, a, n) => {
      const d = e.trim();
      const h = n === "quick" ? w : T;
      const y = n === "quick" ? fe : ge;
      if (!d || h.current) {
        return false;
      }
      h.current = true;
      y(true);
      try {
        const b = await runWithToast(
          async () => {
            if (a) {
              await renameGroup(a.id, d);
              invalidatePageData("/admin/groups");
              invalidateResources("servers:add-context");
              return null;
            }
            const p = await addGroup(d);
            invalidatePageData("/admin/groups");
            invalidateResources("servers:add-context");
            return p;
          },
          {
            action: "保存分组",
            successMessage: "分组已保存",
          },
        );
        if (b.ok) {
          if (loaded) {
            if (a) {
              setData((p) =>
                p.map((g) => {
                  if (g.id === a.id) {
                    return {
                      ...g,
                      name: d,
                    };
                  }
                  return g;
                }),
              );
            } else if (b.value) {
              const p = b.value;
              setData((g) => defaultFirst([p, ...g.filter((we) => we.id !== p.id)]));
            }
          }
          reload({
            silent: true,
          });
          return true;
        }
        return false;
      } finally {
        h.current = false;
        y(false);
      }
    },
    [loaded, reload, setData],
  );
  const ye = useCallback(
    async (e) => {
      e.preventDefault();
      const a = q.trim();
      if (!a || w.current) {
        return;
      }
      if (await V(a, null, "quick")) {
        Q("");
      } else {
        requestAnimationFrame(() => {
          if (!M.current) {
            ref.current?.focus({
              preventScroll: true,
            });
          }
        });
      }
    },
    [q, V],
  );
  const ae = useCallback(
    async (e) => {
      const usage = await groupUsageNote(e.id);
      await confirm({
        title: `删除「${e.name}」？`,
        message: `会移除此分组；仅属于该分组的服务器将回到默认分组，其他服务器保留其余分组${usage}`,
        confirmLabel: "确认删除",
        tone: "danger",
        run: async () => {
          const a = await runWithToast(
            async () => {
              await deleteGroup(e.id);
              invalidatePageData("/admin/groups");
              invalidateResources("servers:add-context");
            },
            {
              action: "删除分组",
              successMessage: "分组已删除",
            },
          );
          if (a.ok) {
            setData((n) => n.filter((d) => d.id !== e.id));
            reload({
              silent: true,
            });
          }
          return a.ok;
        },
      });
    },
    [confirm, reload, setData],
  );
  const te = useDragCleanup(c);
  const F = useCallback(
    async (e, a) => {
      te();
      setData(e);
      Z(true);
      try {
        if (
          !(
            await runWithToast(
              async () => {
                await saveGroupOrder(e.map((d) => d.id));
                invalidatePageData("/admin/groups");
                invalidateResources("servers:add-context");
              },
              {
                action: "保存分组排序",
                successMessage: "排序已保存",
              },
            )
          ).ok
        ) {
          setData(a);
        }
      } finally {
        Z(false);
      }
    },
    [te, setData],
  );
  const R = useCallback(
    (e, a) => {
      if (u_isSearching || c) {
        return;
      }
      const n = data.findIndex((p) => p.id === e);
      const d = n + a;
      if (n < 0 || d < 0 || d >= data.length || data[n]?.isDefault || data[d]?.isDefault) {
        return;
      }
      const h = data;
      const y = [...data];
      const [b] = y.splice(n, 1);
      if (b) {
        y.splice(d, 0, b);
        F(defaultFirst(y), h);
      }
    },
    [data, u_isSearching, c, F],
  );
  const onCommit = useCallback(
    (e, a) => {
      if (!e || !a || e === a || u_isSearching || c) {
        return;
      }
      const n = u.pageRows.map((g) => g.id);
      const d = n.indexOf(e);
      const h = n.indexOf(a);
      if (d < 0 || h < 0) {
        return;
      }
      const y = [...n];
      const [b] = y.splice(d, 1);
      if (!b) {
        return;
      }
      y.splice(h, 0, b);
      const p = applyOrder(data, u.offset, y);
      if (p.map((g) => g.id).join(",") !== data.map((g) => g.id).join(",")) {
        F(p, data);
      }
    },
    [u_isSearching, c, u.pageRows, data, u.offset, F],
  );
  const ve = useCallback(
    (e, a) => {
      e.preventDefault();
      const n = O || e.dataTransfer.getData("text/plain");
      E(null);
      x(null);
      if (!a.isDefault) {
        onCommit(n, a.id);
      }
    },
    [O, onCommit],
  );
  const ne = useCallback(
    (event, a) => {
      if (!(a.isDefault || u_isSearching || c)) {
        k.current = startRowDrag({
          event,
          sourceId: a.id,
          rowSelector: "tr.grp-row[data-group-id]",
          idAttr: "data-group-id",
          isLocked: (n) => n.getAttribute("data-locked") === "true",
          onStart: (n) => {
            E(n);
            x(n);
          },
          onTargetChange: x,
          onCommit,
          onEnd: () => {
            k.current = null;
            E(null);
            x(null);
          },
        });
      }
    },
    [u_isSearching, c, onCommit],
  );
  const re = useCallback(
    (e, a) => {
      if (!(a.isDefault || u_isSearching || c)) {
        if (e.key === "ArrowUp") {
          e.preventDefault();
          R(a.id, -1);
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          R(a.id, 1);
        }
      }
    },
    [u_isSearching, c, R],
  );
  const columns = useMemo(
    () => [
      {
        key: "drag",
        title: <span className="sr-only">拖动排序</span>,
        width: "48px",
        headerClassName: "grp-col-drag",
        cellClassName: "grp-col-drag",
        mobileLabel: "",
        render: (e) => {
          if (e.isDefault) {
            return (
              <span
                className="grp-drag-handle"
                data-locked="true"
                role="img"
                aria-label="系统默认分组固定置顶"
                data-tooltip="系统默认分组固定置顶"
              >
                <I_2 name="lock" size="sm" tone="muted" />
              </span>
            );
          }
          return (
            <button
              type="button"
              className="ds-button grp-drag-handle"
              data-variant="ghost"
              data-size="sm"
              data-shape="square"
              disabled={u_isSearching || c}
              aria-label={`调整 ${e.name} 的顺序`}
              data-tooltip={u_isSearching ? "清空搜索后可拖动调整顺序" : "拖动或用方向键调整顺序"}
              onPointerDown={(a) => ne(a, e)}
              onKeyDown={(a) => re(a, e)}
            >
              <I_2 name="drag" size="sm" />
            </button>
          );
        },
      },
      {
        key: "name",
        title: "分组",
        headerClassName: "grp-col-name",
        mobilePrimary: true,
        render: (e) => (
          <div className="grp-primary-cell">
            <a
              className="grp-name-link"
              href={groupServersHref(e.id)}
              data-tooltip={e.name}
              aria-label={`查看 ${e.name} 分组的服务器`}
            >
              {e.name}
            </a>
            {e.isDefault ? <Badge tone="neutral">系统默认</Badge> : null}
          </div>
        ),
      },
      {
        key: "count",
        title: "服务器",
        width: "120px",
        nowrap: true,
        render: (e) => <span className="grp-count-num">{`${e.serverCount} 台`}</span>,
      },
      {
        key: "actions",
        title: "操作",
        align: "right",
        width: "160px",
        nowrap: true,
        render: (e) => {
          const a = data.findIndex((h) => h.id === e.id);
          const n = !u_isSearching && !e.isDefault && a > 0 && !data[a - 1]?.isDefault;
          const d = !u_isSearching && !e.isDefault && a >= 0 && a < data.length - 1;
          return (
            <div className="grp-row-actions">
              <Button variant="ghost" size="sm" icon="edit" onClick={() => ee(e)}>
                编辑
              </Button>
              <MoreMenu
                ariaLabel={`${e.name} 更多操作`}
                menuClassName="grp-row-menu"
                items={[
                  {
                    key: "up",
                    label: "上移",
                    icon: "move-up",
                    disabled: !n || c,
                    onSelect: () => R(e.id, -1),
                  },
                  {
                    key: "down",
                    label: "下移",
                    icon: "move-down",
                    disabled: !d || c,
                    onSelect: () => R(e.id, 1),
                  },
                  {
                    key: "delete",
                    label: "删除",
                    icon: "delete",
                    danger: true,
                    dividerBefore: true,
                    disabled: e.isDefault || c,
                    tooltip: e.isDefault ? "系统默认分组不能删除" : undefined,
                    onSelect: () => void ae(e),
                  },
                ]}
              />
            </div>
          );
        },
      },
    ],
    [data, ae, re, ne, u_isSearching, R, ee, c],
  );
  const empty = useMemo(() => {
    if (data.length === 0) {
      return {
        kind: "empty",
        title: "暂无分组",
        action: {
          label: "新增分组",
          onClick,
        },
      };
    }
    return {
      kind: "empty",
      title: "没有匹配的分组",
      action: {
        label: "清除搜索",
        onClick: () => {
          u.setSearch("");
          searchInputRef.current?.focus();
        },
      },
    };
  }, [data.length, onClick, u]);
  return (
    <div className="admin-entry-stack grp-page" data-admin-page-view="groups">
      <PageHeader
        title="分组管理"
        badge={loaded ? <Badge>{`共 ${data.length} 个分组`}</Badge> : null}
        actions={
          <>
            <Button icon="refresh" loading={refreshing} onClick={() => void reload()}>
              刷新
            </Button>
            <Button variant="primary" icon="add" onClick={onClick}>
              新增分组
            </Button>
          </>
        }
      />
      <Card padded={false}>
        <div className="admin-card-toolbar">
          <ListToolbar
            search={u.search}
            onSearchChange={u.setSearch}
            searchPlaceholder="搜索分组"
            searchAriaLabel="搜索分组"
            searchInputRef={searchInputRef}
            actions={
              <form className="grp-quick-add" aria-label="快速新增分组" onSubmit={(e) => void ye(e)}>
                <Input
                  ref={ref}
                  id="grp-quick-name-input"
                  size="sm"
                  className="grp-quick-input"
                  maxLength={50}
                  placeholder="输入分组名称，回车新增"
                  aria-label="快速新增分组名称"
                  value={q}
                  disabled={$}
                  onChange={(e) => Q(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && q && !$) {
                      e.preventDefault();
                      Q("");
                    }
                  }}
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  icon="add"
                  loading={$}
                  disabled={$ || !q.trim()}
                >
                  新增
                </Button>
              </form>
            }
          />
        </div>
        {loaded && loadError ? (
          <Banner
            tone="warning"
            className="grp-refresh-error"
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
          rowKey={(e) => e.id}
          rowClassName="grp-row"
          loading={!loaded && refreshing}
          error={loaded ? "" : loadError}
          errorTitle="分组列表加载失败"
          onRetry={() => void reload()}
          empty={empty}
          rowProps={(e) => {
            const a = u_isSearching || c || e.isDefault;
            return {
              "data-group-id": e.id,
              "data-locked": e.isDefault ? "true" : undefined,
              "data-dragging": O === e.id ? "true" : undefined,
              "data-drop-target": H === e.id && O !== e.id ? "true" : undefined,
              draggable: !a,
              onDragStart: (n) => {
                if (a) {
                  n.preventDefault();
                  return;
                }
                n.dataTransfer.effectAllowed = "move";
                n.dataTransfer.setData("text/plain", e.id);
                E(e.id);
              },
              onDragOver: (n) => {
                if (!(e.isDefault || u_isSearching || c || !O)) {
                  n.preventDefault();
                  n.dataTransfer.dropEffect = "move";
                  edgeAutoScroll(n.clientY, n.currentTarget);
                  if (H !== e.id) {
                    x(e.id);
                  }
                }
              },
              onDragLeave: () => {
                if (H === e.id) {
                  x(null);
                }
              },
              onDrop: (n) => ve(n, e),
              onDragEnd: () => {
                E(null);
                x(null);
              },
            };
          }}
        />
        {loaded && u.totalItems > 0 ? (
          <Pagination
            totalItems={u.totalItems}
            currentPage={u.page}
            pageSize={u.pageSize}
            ariaLabel="分组分页"
            onPageChange={u.setPage}
            onPageSizeChange={u.setPageSize}
          />
        ) : null}
      </Card>
      <GroupDrawer
        open={l}
        group={group}
        saving={saving}
        onSave={async (e, a) => {
          if (await V(e, a, "drawer")) {
            z(false);
            N(null);
          }
        }}
        onClose={() => {
          z(false);
          N(null);
        }}
      />
      {dialog}
    </div>
  );
}
export function prefetch(t, i) {
  return fetchGroups().catch(() => null);
}
export { GroupsPage as default };
