import { fetchJSON as a, HttpError as H, describeRequestError as d_1 } from "../app/http";
import { copyText as c } from "../app/clipboard";
import { useState, useRef, useEffect, useMemo, Fragment, useCallback } from "react";
import {
  useAdminLocation,
  useEmerge,
  useGlideIndicator,
  invalidatePageData,
  GlideIndicator,
  readInitialPageData,
  pendingPageData,
} from "./admin-router";
import { Dialog as D, toast as n_1 } from "../app/ui-core";
import { Icon as I_1 } from "../app/Icon";
import { StateNote as CB_1, ErrorState as R_1 } from "../app/State";
import {
  Drawer,
  FormField,
  Select,
  PageHeader,
  Card,
  SubTabs,
  ListToolbar,
  TabPanel,
  EmptyState,
  useConfirm,
} from "./admin-core";
import "./admin";
import "../app/format";
import "../app/traffic-libs";
import "../app/shared-utils";
import "../app/shared-libs";
import "../app/runtime";
const VIEW_STORAGE_KEY = "ssh_scripts_view";
const categoryNames = {
  system: "系统维护",
  monitor: "监控检查",
  deploy: "部署发布",
  security: "安全加固",
  network: "网络管理",
  backup: "备份恢复",
  custom: "自定义",
};
const CATEGORY_ORDER = ["system", "monitor", "deploy", "security", "network", "backup", "custom"];
function normalizeVariables(variables) {
  let s = [];
  if (Array.isArray(variables)) {
    s = variables;
  } else if (typeof variables === "string" && variables.trim()) {
    try {
      const n = JSON.parse(variables);
      if (Array.isArray(n)) {
        s = n;
      }
    } catch {
      s = [];
    }
  }
  return s.map((n) => {
    const o = n && typeof n === "object" ? n : {};
    return {
      name: String(o.name ?? ""),
      description: String(o.description ?? ""),
      default: String(o.default ?? o.defaultValue ?? ""),
    };
  });
}
function normalizeScript(t, s = 0) {
  const n = t && typeof t === "object" ? t : {};
  const o = String(n.id ?? s + 1);
  const h = String(n.category || "custom").trim() || "custom";
  const name = String(n.name || "").trim() || `脚本 #${o}`;
  const description = String(n.description || "").trim();
  const tags = String(n.tags || "").trim();
  const tagsList = tags
    ? tags
        .split(",")
        .map((B) => B.trim())
        .filter(Boolean)
    : [];
  const content = String(n.content || "");
  const A = normalizeVariables(n.variables);
  const examples = Array.isArray(n.examples) ? n.examples : [];
  const usageCount = Number(n.usage_count ?? n.usageCount ?? 0) || 0;
  return {
    id: o,
    name,
    category: h,
    description,
    tags,
    tagsList,
    content,
    variables: A,
    examples,
    usageCount,
  };
}
function normalizeLibrary(t) {
  const s = t && typeof t === "object" ? t : {};
  const n = Array.isArray(s.scripts) ? s.scripts : [];
  const o = Array.isArray(s.categories) ? s.categories : [];
  const h = s.categoryNames && typeof s.categoryNames === "object" ? s.categoryNames : {};
  return {
    scripts: n.map((f, g) => normalizeScript(f, g)),
    categories: o.map((f) => {
      const g = f && typeof f === "object" ? f : {};
      return {
        category: String(g.category || "custom"),
        count: Number(g.count || 0) || 0,
      };
    }),
    categoryNames: {
      ...categoryNames,
      ...h,
    },
  };
}
function categoryLabel(t, s = categoryNames) {
  return s[t] || t || "自定义";
}
function commandPreview(content) {
  const s = String(content || "")
    .split(
      `
`,
    )
    .map((h) => h.trim())
    .filter((h) => h && !h.startsWith("#!"));
  const n = s.filter((h) => !h.startsWith("#"));
  return (n.length ? n : s).slice(0, 2).join(" ; ") || "#!/bin/bash";
}
function contentHead(content) {
  const s = String(content || "").trim();
  if (s) {
    return s
      .split(
        `
`,
      )
      .slice(0, 2).join(`
`);
  }
  return "#!/bin/bash";
}
function scriptMeta(t) {
  const s = [];
  if (t.tagsList.length) {
    s.push(t.tagsList.slice(0, 2).join("、") + (t.tagsList.length > 2 ? ` +${t.tagsList.length - 2}` : ""));
  }
  const length = t.variables.filter((o) => o.name && o.name.trim()).length;
  if (length > 0) {
    s.push(`${length} 个变量`);
  }
  if (s.length) {
    return s.join(" · ");
  }
  return "—";
}
function groupByCategory(scripts, s, categoryNames, o = "") {
  const h = o.trim().toLowerCase();
  const f = h ? scripts.filter((y) => scriptMatches(y, h, categoryNames)) : scripts;
  const map = new Map();
  const set = new Set();
  for (const y of scripts) {
    set.add(y.category);
  }
  if (s && s !== "all") {
    set.add(s);
  }
  for (const y of f) {
    map.set(y.category, (map.get(y.category) || 0) + 1);
  }
  const m = Array.from(set).sort((y, A) => {
    const _ = CATEGORY_ORDER.indexOf(y);
    const k = CATEGORY_ORDER.indexOf(A);
    if (_ >= 0 && k >= 0) {
      return _ - k;
    }
    if (_ >= 0) {
      return -1;
    }
    if (k >= 0) {
      return 1;
    }
    return y.localeCompare(A);
  });
  return [
    {
      id: "all",
      label: "全部",
      count: f.length,
    },
    ...m.map((y) => ({
      id: y,
      label: categoryLabel(y, categoryNames),
      count: map.get(y) || 0,
    })),
  ];
}
function scriptMatches(t, s, n) {
  if (s) {
    return [t.name, t.description, t.tags, t.content, categoryLabel(t.category, n)]
      .join(
        `
`,
      )
      .toLowerCase()
      .includes(s);
  }
  return true;
}
function filterScripts(scripts, s, n, categoryNames) {
  const h = n.trim().toLowerCase();
  return scripts.filter((f) => {
    if (s && s !== "all" && f.category !== s) {
      return false;
    }
    return scriptMatches(f, h, categoryNames);
  });
}
function toForm(script) {
  if (script) {
    return {
      id: script.id,
      name: script.name,
      category: script.category || "custom",
      description: script.description || "",
      tags: script.tags || "",
      content: script.content || "",
      variables: script.variables.map((s) => ({
        name: String(s.name || ""),
        description: String(s.description || ""),
        default: String(s.default || ""),
      })),
      examples: Array.isArray(script.examples) ? [...script.examples] : [],
    };
  }
  return {
    id: "",
    name: "",
    category: "custom",
    description: "",
    tags: "",
    content: "",
    variables: [],
    examples: [],
  };
}
function formSnapshot(t) {
  return JSON.stringify({
    name: t.name,
    category: t.category,
    description: t.description,
    tags: t.tags,
    content: t.content,
    variables: t.variables,
  });
}
function scriptTemplate() {
  return [
    "#!/bin/bash",
    "set -euo pipefail",
    "",
    ": ${TARGET_DIR:=/var/log}",
    "",
    'echo "正在检查目录: $TARGET_DIR"',
    'df -h "$TARGET_DIR"',
    "",
  ].join(`
`);
}
function initialView(search) {
  try {
    const n = new URLSearchParams(search || "").get("view");
    if (n === "cards" || n === "table") {
      return n;
    }
  } catch {}
  try {
    const s = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (s === "cards" || s === "table") {
      return s;
    }
  } catch {}
  return "table";
}
function saveView(t) {
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, t);
  } catch {}
}
async function copyContent(content) {
  if (content) {
    return c(content, null);
  }
  return false;
}
function ensureOk(t, s) {
  if (!t || t.status !== true) {
    const n =
      (typeof t?.data === "string" && t.data) || (typeof t?.message === "string" && t.message) || "请求失败";
    throw new H(n, 200, t, s);
  }
  return t.data;
}
async function fetchScripts(signal) {
  const s = await a("/api/admin/v1/ssh-scripts", {
    cache: "no-store",
    signal,
  });
  return normalizeLibrary(ensureOk(s, "GET"));
}
async function fetchScript(t, signal) {
  const n = await a("/admin/ssh_scripts/get", {
    method: "POST",
    body: JSON.stringify({
      id: t,
    }),
    signal,
  });
  const o = ensureOk(n, "POST");
  return normalizeScript(o, 0);
}
async function saveScript(t) {
  const s = t.id ? "/admin/ssh_scripts/upd" : "/admin/ssh_scripts/add";
  const n = await a(s, {
    method: "POST",
    body: JSON.stringify(t),
  });
  ensureOk(n, "POST");
}
async function deleteScript(t) {
  const s = await a("/admin/ssh_scripts/del", {
    method: "POST",
    body: JSON.stringify({
      id: t,
    }),
  });
  ensureOk(s, "POST");
}
async function markScriptUsed(t) {
  try {
    const s = await a("/admin/ssh_scripts/use", {
      method: "POST",
      body: JSON.stringify({
        id: t,
      }),
    });
    return !!(s && s.status === true);
  } catch {
    return false;
  }
}
function ScriptDetailDrawer({
  script,
  categoryNames,
  reading,
  copying,
  onCopy,
  onEdit,
  onRequestDelete,
  onClose,
}) {
  const g = script ? script.variables.filter((m) => m.name && m.name.trim()) : [];
  const footer = script ? (
    <div className="ssh-drawer-footer">
      <button
        type="button"
        className="ds-button ssh-drawer-footer-danger"
        data-tone="danger"
        onClick={() => onRequestDelete(script)}
      >
        <I_1 name="delete" size="sm" />
        <span>删除</span>
      </button>
      <button type="button" className="ds-button" onClick={onClose}>
        关闭
      </button>
      <button type="button" className="ds-button" disabled={reading} onClick={() => onEdit(script)}>
        <I_1 name={reading ? "loading" : "edit"} spin={reading} size="sm" />
        <span>{reading ? "读取中" : "编辑"}</span>
      </button>
      <button
        type="button"
        className="ds-button"
        data-variant="primary"
        disabled={copying}
        onClick={() => onCopy(script)}
      >
        <I_1 name={copying ? "loading" : "copy"} spin={copying} size="sm" />
        <span>{copying ? "读取中" : "复制脚本"}</span>
      </button>
    </div>
  ) : null;
  return (
    <Drawer open={!!script} title={script?.name || "脚本详情"} size="wide" footer={footer} onClose={onClose}>
      {script ? (
        <div className="ssh-drawer-stack">
          {script.description ? <p className="ssh-detail-desc">{script.description}</p> : null}
          <div className="surface-tile ssh-detail-meta-grid">
            <div className="ssh-detail-meta-item">
              <span className="ssh-detail-meta-label">分类</span>
              <span className="ssh-detail-meta-val">{categoryLabel(script.category, categoryNames)}</span>
            </div>
            <div className="ssh-detail-meta-item">
              <span className="ssh-detail-meta-label">标签</span>
              <span className="ssh-detail-meta-val" data-tooltip={script.tags || "无"}>
                {script.tags || "无"}
              </span>
            </div>
            <div className="ssh-detail-meta-item">
              <span className="ssh-detail-meta-label">环境变量</span>
              <span className="ssh-detail-meta-val">{`${g.length} 个`}</span>
            </div>
            <div className="ssh-detail-meta-item">
              <span className="ssh-detail-meta-label">累计复制</span>
              <span className="ssh-detail-meta-val">{`${script.usageCount} 次`}</span>
            </div>
          </div>
          <div>
            <div className="ssh-detail-code-head">
              <span className="ssh-detail-code-title">脚本代码</span>
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                data-variant="ghost"
                disabled={copying}
                onClick={() => onCopy(script)}
              >
                <I_1 name="copy" size="sm" />
                <span>复制脚本</span>
              </button>
            </div>
            <pre className="ssh-detail-code">
              <code>{script.content}</code>
            </pre>
          </div>
          {g.length > 0 ? (
            <div className="surface-tile ssh-vars-panel">
              <h3 className="ssh-vars-title">{`环境变量（${g.length}）`}</h3>
              <table className="ssh-detail-vars-table">
                <thead>
                  <tr>
                    <th>变量名</th>
                    <th>默认值</th>
                    <th>说明</th>
                  </tr>
                </thead>
                <tbody>
                  {g.map((m, y) => (
                    <tr key={`${m.name}-${y}`}>
                      <td>
                        <code className="font-mono">{m.name}</code>
                      </td>
                      <td>
                        <code className="font-mono text-theme-secondary">{m.default || "—"}</code>
                      </td>
                      <td>
                        <span className="text-theme-secondary">{m.description || "—"}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </Drawer>
  );
}
function ScriptEditDrawer({ open, script, categoryNames, saving, onSave, onRequestDelete, onClose }) {
  const [d, m] = useState(() => toForm(script));
  const [y, A] = useState(() => formSnapshot(toForm(script)));
  const [_, k] = useState("");
  const [B, C] = useState("");
  const [X, T] = useState(false);
  const { confirm, dialog } = useConfirm();
  const W = useRef(null);
  const j = useRef(null);
  const K = script?.id ?? "";
  useEffect(() => {
    if (!open) {
      T(false);
      k("");
      C("");
      return;
    }
    const i = toForm(script);
    m(i);
    A(formSnapshot(i));
    k("");
    C("");
  }, [open, K]);
  const Z = !!(script && script.id);
  const dirty = open && formSnapshot(d) !== y;
  useEffect(() => {
    if (!dirty || typeof window === "undefined") {
      return;
    }
    const i = (p) => {
      p.preventDefault();
      p.returnValue = "";
    };
    window.addEventListener("beforeunload", i);
    return () => window.removeEventListener("beforeunload", i);
  }, [dirty]);
  const options = useMemo(() => {
    const i = new Set(CATEGORY_ORDER);
    if (d.category) {
      i.add(d.category);
    }
    return Array.from(i).map((p) => ({
      value: p,
      label: categoryLabel(p, categoryNames),
    }));
  }, [categoryNames, d.category]);
  const L = () => {
    if (!saving) {
      if (dirty) {
        T(true);
        return;
      }
      onClose();
    }
  };
  const ie = async () => {
    if (
      d.content.trim() &&
      !(await confirm({
        title: "用模板替换现在的脚本？",
        message: "已经写好的脚本内容会整个换成模板。",
        confirmLabel: "替换",
        tone: "danger",
      }))
    ) {
      return;
    }
    m((i) => ({
      ...i,
      content: scriptTemplate(),
    }));
    C("");
    j.current?.focus();
  };
  const ee = async () => {
    if (!d.content.trim()) {
      n_1("脚本内容为空", "warning");
      return;
    }
    const i = await copyContent(d.content);
    n_1(i ? "已复制代码" : "复制失败：浏览器未授予剪贴板权限", i ? "success" : "error");
  };
  const P = async (i) => {
    i.preventDefault();
    if (saving) {
      return;
    }
    const p = d.name.trim();
    const l = d.content.trim();
    if (!p) {
      k("输入脚本名称");
      W.current?.focus();
      return;
    }
    if (!l) {
      C("输入脚本内容");
      j.current?.focus();
      return;
    }
    const E = d.variables
      .map((N) => ({
        name: N.name.trim(),
        description: N.description.trim(),
        default: N.default.trim(),
      }))
      .filter((N) => N.name);
    const S = {
      ...(d.id
        ? {
            id: d.id,
          }
        : {}),
      name: p,
      category: d.category || "custom",
      description: d.description.trim(),
      tags: d.tags.trim(),
      content: d.content,
      variables: E,
      examples: d.examples,
    };
    await onSave(S);
  };
  return (
    <>
      <Drawer
        open={open}
        title={Z ? "编辑脚本" : "新增脚本"}
        size="wide"
        busy={saving}
        dirty={dirty}
        discardTitle="放弃未保存修改？"
        discardMessage="当前脚本编辑内容尚未保存，关闭后修改将丢失"
        footer={
          <div className="ssh-drawer-footer">
            {Z && script ? (
              <button
                type="button"
                className="ds-button ssh-drawer-footer-danger"
                data-tone="danger"
                disabled={saving}
                onClick={() => onRequestDelete(script)}
              >
                <I_1 name="delete" size="sm" />
                <span>删除脚本</span>
              </button>
            ) : null}
            <button type="button" className="ds-button" disabled={saving} onClick={L}>
              取消
            </button>
            <button
              type="submit"
              form="ssh-script-editor-form"
              className="ds-button"
              data-variant="primary"
              disabled={saving}
            >
              <I_1 name={saving ? "loading" : "save"} size="sm" spin={saving} />
              <span>{saving ? "正在保存" : "保存脚本"}</span>
            </button>
          </div>
        }
        onClose={onClose}
      >
        <form id="ssh-script-editor-form" className="ssh-drawer-stack" onSubmit={(i) => void P(i)}>
          <div className="ssh-form-grid-2">
            <FormField label="脚本名称" htmlFor="ssh-script-name-input" required error={_ || undefined}>
              <input
                ref={W}
                id="ssh-script-name-input"
                type="text"
                className="ssh-input"
                autoComplete="off"
                data-dialog-autofocus
                placeholder="例如：清理系统日志"
                value={d.name}
                onChange={(i) => {
                  k("");
                  const value = i.currentTarget.value;
                  m((l) => ({
                    ...l,
                    name: value,
                  }));
                }}
              />
            </FormField>
            <FormField label="分类" htmlFor="ssh-script-category-select">
              <Select
                id="ssh-script-category-select"
                value={d.category}
                options={options}
                onChange={(i) =>
                  m((p) => ({
                    ...p,
                    category: i,
                  }))
                }
              />
            </FormField>
          </div>
          <div className="ssh-form-grid-2">
            <FormField label="用途说明" htmlFor="ssh-script-desc-input">
              <input
                id="ssh-script-desc-input"
                type="text"
                className="ssh-input"
                autoComplete="off"
                placeholder="例如：清理 7 天前压缩日志"
                value={d.description}
                onChange={(i) => {
                  const value = i.currentTarget.value;
                  m((l) => ({
                    ...l,
                    description: value,
                  }));
                }}
              />
            </FormField>
            <FormField label="标签" htmlFor="ssh-script-tags-input" hint="多个标签用逗号分隔">
              <input
                id="ssh-script-tags-input"
                type="text"
                className="ssh-input"
                autoComplete="off"
                placeholder="日志, 巡检"
                value={d.tags}
                onChange={(i) => {
                  const value = i.currentTarget.value;
                  m((l) => ({
                    ...l,
                    tags: value,
                  }));
                }}
              />
            </FormField>
          </div>
          <FormField
            label="脚本内容"
            htmlFor="ssh-script-content-input"
            required
            error={B || undefined}
            hint="非交互顺序执行"
            labelAction={
              <div className="ssh-field-actions">
                <button type="button" className="ds-button" data-size="sm" data-variant="ghost" onClick={ie}>
                  <I_1 name="template" size="sm" />
                  <span>插入模板</span>
                </button>
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  data-variant="ghost"
                  onClick={() => void ee()}
                >
                  <I_1 name="copy" size="sm" />
                  <span>复制代码</span>
                </button>
              </div>
            }
          >
            <textarea
              ref={j}
              id="ssh-script-content-input"
              rows={10}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              className="ssh-textarea"
              placeholder="#!/bin/bash"
              value={d.content}
              onChange={(i) => {
                C("");
                const value = i.currentTarget.value;
                m((l) => ({
                  ...l,
                  content: value,
                }));
              }}
            />
          </FormField>
          <div className="surface-tile ssh-vars-panel">
            <div className="ssh-vars-head">
              <h3 className="ssh-vars-title">环境变量</h3>
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                onClick={() =>
                  m((i) => ({
                    ...i,
                    variables: [
                      ...i.variables,
                      {
                        name: "",
                        description: "",
                        default: "",
                      },
                    ],
                  }))
                }
              >
                <I_1 name="add" size="xs" />
                <span>添加变量</span>
              </button>
            </div>
            {d.variables.length === 0 ? (
              <p className="ssh-vars-empty">例如 PORT、BACKUP_DIR</p>
            ) : (
              d.variables.map((i, p) => (
                <div className="ssh-var-row" key={p}>
                  <input
                    type="text"
                    className="ssh-input"
                    aria-label="变量名"
                    placeholder="变量名（如 PORT）"
                    value={i.name}
                    onChange={(l) => {
                      const value = l.currentTarget.value;
                      m((S) => ({
                        ...S,
                        variables: S.variables.map((N, R) => {
                          if (R === p) {
                            return {
                              ...N,
                              name: value,
                            };
                          }
                          return N;
                        }),
                      }));
                    }}
                  />
                  <input
                    type="text"
                    className="ssh-input"
                    aria-label="默认值"
                    placeholder="默认值"
                    value={i.default}
                    onChange={(l) => {
                      const value = l.currentTarget.value;
                      m((S) => ({
                        ...S,
                        variables: S.variables.map((N, R) => {
                          if (R === p) {
                            return {
                              ...N,
                              default: value,
                            };
                          }
                          return N;
                        }),
                      }));
                    }}
                  />
                  <input
                    type="text"
                    className="ssh-input"
                    aria-label="变量说明"
                    placeholder="用途说明"
                    value={i.description}
                    onChange={(l) => {
                      const value = l.currentTarget.value;
                      m((S) => ({
                        ...S,
                        variables: S.variables.map((N, R) => {
                          if (R === p) {
                            return {
                              ...N,
                              description: value,
                            };
                          }
                          return N;
                        }),
                      }));
                    }}
                  />
                  <button
                    type="button"
                    className="ds-button"
                    data-size="sm"
                    data-variant="ghost"
                    data-shape="square"
                    data-tone="danger"
                    aria-label="移除变量"
                    onClick={() =>
                      m((l) => ({
                        ...l,
                        variables: l.variables.filter((E, S) => S !== p),
                      }))
                    }
                  >
                    <I_1 name="remove" size="sm" />
                  </button>
                </div>
              ))
            )}
          </div>
        </form>
      </Drawer>
      {dialog}
      {X ? (
        <D
          title="放弃未保存修改？"
          onClose={() => T(false)}
          footer={
            <>
              <button type="button" className="ds-button" onClick={() => T(false)}>
                继续编辑
              </button>
              <button
                type="button"
                className="ds-button"
                data-tone="danger"
                onClick={() => {
                  T(false);
                  onClose();
                }}
              >
                放弃修改
              </button>
            </>
          }
        >
          <p className="text-13 text-theme-secondary">当前脚本编辑内容尚未保存，关闭后修改将丢失</p>
        </D>
      ) : null}
    </>
  );
}
const SKELETON_TABLE_ROWS = 5;
const SKELETON_CARD_COUNT = 4;
const SKEL_NAME_WIDTHS = ["64%", "52%", "72%", "58%", "68%"];
const SKEL_DESC_WIDTHS = ["82%", "68%", "76%", "62%", "78%"];
const SKEL_META_WIDTHS = ["68%", "56%", "74%", "62%", "66%"];
const SKEL_CMD_WIDTHS = ["88%", "76%", "92%", "80%", "84%"];
const SKEL_TAG_WIDTHS = ["72%", "58%", "66%", "52%", "64%"];
const SKEL_BADGE_WIDTHS = ["46px", "38px", "52px", "42px", "48px"];
const SKEL_ACTION_WIDTHS = ["132px", "118px", "140px", "124px", "136px"];
function isInteractiveTarget(target) {
  return target instanceof Element && !!target.closest("button, a, input, select, textarea, label");
}
function SshScriptsPage(t) {
  const s = useAdminLocation();
  const n = useMemo(() => readInitialPageData(), []);
  const o = useMemo(() => {
    const a = new URLSearchParams(s.search || "");
    return {
      category: String(a.get("category") || "all").trim() || "all",
      search: String(a.get("search") || ""),
      view: initialView(s.search),
    };
  }, []);
  const [h, f] = useState(() => {
    if (n) {
      return normalizeLibrary(n);
    }
    return {
      scripts: [],
      categories: [],
      categoryNames,
    };
  });
  const [g, d] = useState(() => !!n);
  const [m, y] = useState(false);
  const [A, _] = useState(null);
  const [k, B] = useState(o.view);
  const [C, X] = useState(o.category);
  const [T, W] = useState(o.search);
  const [j, K] = useState(null);
  const [open, x] = useState(false);
  const [G, L] = useState(null);
  const [saving, ee] = useState(false);
  const [P, I] = useState(null);
  const [i, p] = useState(false);
  const [reading, setReading] = useState(""); // 正在读取内容的动作：open:编号 或 edit:编号
  const [copying, setCopying] = useState(""); // 正在复制的脚本编号
  const l = useRef(true);
  const E = useRef(0);
  const S = useRef(0);
  const N = useRef(null);
  const R = useRef(0);
  const ce = useRef(null);
  const le = useCallback(() => {
    S.current += 1;
    N.current?.abort();
    N.current = null;
    setReading("");
  }, []);
  const O = useCallback(async (a = {}) => {
    const r = ++E.current;
    y(true);
    try {
      const c = await fetchScripts();
      if (!(!l.current || r !== E.current)) {
        f(c);
        d(true);
        _(null);
      }
      return c;
    } catch (error) {
      if (!l.current || r !== E.current) {
        return null;
      }
      const b = d_1(error, "读取脚本列表", {
        read: true,
        method: "GET",
        object: "SSH 脚本列表",
      });
      if (b.kind !== "canceled") {
        _(error);
        if (!a.silent) {
          n_1(b.message || "读取脚本列表失败", b.kind === "unknown" ? "warning" : "error");
        }
      }
      return null;
    } finally {
      if (l.current && r === E.current) {
        y(false);
      }
    }
  }, []);
  useEffect(() => {
    l.current = true;
    let a = true;
    if (!g) {
      const r = pendingPageData();
      if (r) {
        r.then((c) => {
          if (a) {
            if (c && Array.isArray(c.scripts)) {
              f(normalizeLibrary(c));
              d(true);
              _(null);
            } else {
              O({
                silent: true,
              });
            }
          }
        }).catch(() => {
          if (a) {
            O({
              silent: true,
            });
          }
        });
      } else {
        O({
          silent: true,
        });
      }
    }
    return () => {
      a = false;
      l.current = false;
      N.current?.abort();
      ce.current?.abort();
    };
  }, [g, O]);
  useEffect(() => {
    if (!(typeof window === "undefined")) {
      try {
        const a = new URL(window.location.href);
        if (T.trim()) {
          a.searchParams.set("search", T.trim());
        } else {
          a.searchParams.delete("search");
        }
        if (C && C !== "all") {
          a.searchParams.set("category", C);
        } else {
          a.searchParams.delete("category");
        }
        if (k === "cards") {
          a.searchParams.set("view", "cards");
        } else {
          a.searchParams.delete("view");
        }
        window.history.replaceState(null, "", a.pathname + a.search + a.hash);
      } catch {}
    }
  }, [T, C, k]);
  const M = !g && !A;
  const ye = useEmerge(M);
  const Ne = useRef(null);
  const indicator = useGlideIndicator({
    hostRef: Ne,
    activeSelector: 'button[aria-pressed="true"]',
    deps: [k],
  });
  const items = useMemo(() => {
    const a = groupByCategory(h.scripts, C, h.categoryNames, T);
    if (M) {
      return a.map((r) => ({
        ...r,
        count: undefined,
        countLoading: true,
      }));
    }
    return a;
  }, [h.scripts, C, h.categoryNames, T, M]);
  const oe = useMemo(
    () => filterScripts(h.scripts, C, T, h.categoryNames),
    [h.scripts, C, T, h.categoryNames],
  );
  const He = C !== "all" || T.trim().length > 0;
  const V = useCallback((a) => {
    f((r) => {
      const c = r.scripts.findIndex((u) => u.id === a.id);
      const scripts =
        c >= 0
          ? r.scripts.map((u, te) => {
              if (te === c) {
                return a;
              }
              return u;
            })
          : [a, ...r.scripts];
      return {
        ...r,
        scripts,
      };
    });
  }, []);
  const U = useCallback(
    async (a) => {
      const r = ++S.current;
      N.current?.abort();
      const abortController = new AbortController();
      N.current = abortController;
      setReading(`open:${a.id}`);
      try {
        const b = await fetchScript(a.id, abortController.signal);
        if (!l.current || r !== S.current || abortController.signal.aborted) {
          return;
        }
        V(b);
        K(b);
      } catch (error) {
        if (!l.current || r !== S.current || abortController.signal.aborted) {
          return;
        }
        const u = d_1(error, "读取脚本详情", {
          read: true,
          method: "POST",
          object: "脚本详情",
        });
        if (u.kind !== "canceled") {
          n_1(u.message || "读取脚本详情失败", u.kind === "unknown" ? "warning" : "error");
        }
      } finally {
        if (l.current && r === S.current) {
          setReading("");
        }
      }
    },
    [V],
  );
  const de = useCallback(
    async (a) => {
      const r = ++S.current;
      N.current?.abort();
      const abortController = new AbortController();
      N.current = abortController;
      setReading(`edit:${a.id}`);
      try {
        const b = await fetchScript(a.id, abortController.signal);
        if (!l.current || r !== S.current || abortController.signal.aborted) {
          return;
        }
        V(b);
        K(null);
        L(b);
        x(true);
      } catch (error) {
        if (!l.current || r !== S.current || abortController.signal.aborted) {
          return;
        }
        const u = d_1(error, "读取脚本", {
          read: true,
          method: "POST",
          object: "脚本内容",
        });
        if (u.kind !== "canceled") {
          n_1(u.message || "读取脚本失败", u.kind === "unknown" ? "warning" : "error");
        }
      } finally {
        if (l.current && r === S.current) {
          setReading("");
        }
      }
    },
    [V],
  );
  const ue = useCallback(
    async (a) => {
      const r = ++R.current;
      ce.current?.abort();
      const abortController = new AbortController();
      ce.current = abortController;
      setCopying(a.id);
      try {
        const b = await fetchScript(a.id, abortController.signal);
        if (!l.current || r !== R.current || abortController.signal.aborted) {
          return;
        }
        V(b);
        const u = await copyContent(b.content);
        if (!l.current || r !== R.current) {
          return;
        }
        if (!u) {
          n_1("复制失败，请手动复制", "error");
          return;
        }
        n_1("已复制脚本内容", "success");
        setCopying("");
        if ((await markScriptUsed(b.id)) && l.current) {
          f((H) => ({
            ...H,
            scripts: H.scripts.map((ae) => {
              if (ae.id === b.id) {
                return {
                  ...ae,
                  usageCount: (Number(ae.usageCount) || 0) + 1,
                };
              }
              return ae;
            }),
          }));
          K((H) => {
            if (H && H.id === b.id) {
              return {
                ...H,
                usageCount: (Number(H.usageCount) || 0) + 1,
              };
            }
            return H;
          });
        }
      } catch (error) {
        if (!l.current || r !== R.current || abortController.signal.aborted) {
          return;
        }
        const u = d_1(error, "读取脚本", {
          read: true,
          method: "POST",
          object: "脚本内容",
        });
        if (u.kind !== "canceled") {
          n_1(u.message || "读取脚本失败", u.kind === "unknown" ? "warning" : "error");
        }
      } finally {
        if (l.current && r === R.current) {
          setCopying("");
        }
      }
    },
    [V],
  );
  const onSave = useCallback(
    async (a) => {
      ee(true);
      try {
        await saveScript(a);
        if (!l.current) {
          return;
        }
        x(false);
        L(null);
        n_1(a.id ? "已保存脚本" : "已新增脚本", "success");
        invalidatePageData("/admin/ssh_scripts");
        await O({
          silent: true,
        });
      } catch (error) {
        if (!l.current) {
          return;
        }
        const c = d_1(error, "保存脚本", {
          method: "POST",
        });
        if (c.kind !== "canceled") {
          n_1(c.message || "保存脚本失败", c.kind === "unknown" ? "warning" : "error");
        }
      } finally {
        if (l.current) {
          ee(false);
        }
      }
    },
    [O],
  );
  const je = useCallback(async () => {
    if (!P || i) {
      return;
    }
    const a = P.id;
    p(true);
    try {
      await deleteScript(a);
      if (!l.current) {
        return;
      }
      I(null);
      if (j?.id === a) {
        K(null);
      }
      if (G?.id === a) {
        x(false);
        L(null);
      }
      f((r) => ({
        ...r,
        scripts: r.scripts.filter((c) => c.id !== a),
      }));
      n_1("已删除脚本", "success");
      invalidatePageData("/admin/ssh_scripts");
      await O({
        silent: true,
      });
    } catch (error) {
      if (!l.current) {
        return;
      }
      const c = d_1(error, "删除脚本", {
        method: "POST",
      });
      if (c.kind !== "canceled") {
        n_1(c.message || "删除脚本失败", c.kind === "unknown" ? "warning" : "error");
      }
    } finally {
      if (l.current) {
        p(false);
      }
    }
  }, [P, i, j?.id, G?.id, O]);
  const Ke = A
    ? d_1(A, "读取脚本列表", {
        read: true,
        method: "GET",
        object: "SSH 脚本列表",
      })
    : null;
  return (
    <div className="admin-entry-stack ssh-page" data-admin-page-view="ssh-scripts">
      <PageHeader
        title="SSH 脚本"
        actions={
          <>
            <div
              ref={Ne}
              className="ds-segmented ds-glide-host"
              data-glide-ready={indicator.ready ? "true" : undefined}
              role="group"
              aria-label="视图切换"
            >
              <GlideIndicator variant="segment" indicator={indicator} />
              <button
                type="button"
                aria-pressed={k === "table"}
                onClick={() => {
                  B("table");
                  saveView("table");
                }}
              >
                <I_1 name="view-list" size="xs" />
                <span>表格</span>
              </button>
              <button
                type="button"
                aria-pressed={k === "cards"}
                onClick={() => {
                  B("cards");
                  saveView("cards");
                }}
              >
                <I_1 name="view-grid" size="xs" />
                <span>卡片</span>
              </button>
            </div>
            <button
              type="button"
              className="ds-button"
              data-variant="primary"
              onClick={() => {
                le();
                L(null);
                x(true);
              }}
            >
              <I_1 name="add" size="sm" />
              <span>新增脚本</span>
            </button>
          </>
        }
      />
      <Card padded={false}>
        <div className="ssh-card-header-bar">
          <SubTabs value={C} ariaLabel="脚本分类" transition items={items} onChange={X} />
          {g && A ? <CB_1 note="failed" subject="SSH 脚本" onRetry={() => void O()} /> : null}
        </div>
        <div className="ssh-toolbar-wrap">
          <ListToolbar
            search={T}
            onSearchChange={W}
            searchPlaceholder="搜索名称、描述、标签或代码"
            searchAriaLabel="搜索脚本"
            actions={
              <button type="button" className="ds-button" disabled={m} onClick={() => void O()}>
                <I_1 name="refresh" size="sm" spin={m} />
                <span>刷新</span>
              </button>
            }
          />
        </div>
        <TabPanel tabKey={C} className="ssh-workspace">
          {!g && A ? (
            <div className="ssh-state-wrap">
              <R_1 error={A} fallbackTitle="SSH 脚本加载失败" reason={Ke?.message} onRetry={() => void O()} />
            </div>
          ) : g && oe.length === 0 ? (
            <div className="ssh-state-wrap">
              {He ? (
                <EmptyState
                  kind="empty"
                  title="没有匹配的脚本"
                  action={{
                    label: "清除筛选",
                    onClick: () => {
                      X("all");
                      W("");
                    },
                  }}
                />
              ) : (
                <EmptyState
                  kind="empty"
                  title="暂无脚本"
                  action={{
                    label: "新增脚本",
                    onClick: () => {
                      L(null);
                      x(true);
                    },
                  }}
                />
              )}
            </div>
          ) : k === "cards" ? (
            <div className="ssh-cards-body">
              {M ? (
                <div className="ssh-card-grid" aria-busy="true">
                  {Array.from(
                    {
                      length: SKELETON_CARD_COUNT,
                    },
                    (a, r) => (
                      <div className="ssh-skel-card" aria-hidden="true" key={`skel-card-${r}`}>
                        <div className="ssh-script-card-head">
                          <div className="ssh-script-card-head-main ssh-skel-card-head-main">
                            <span
                              className="ds-skel-inline ssh-skel-card-title"
                              style={{
                                width: SKEL_NAME_WIDTHS[r],
                              }}
                            />
                            <span
                              className="ds-skel-inline ssh-skel-card-cat"
                              style={{
                                width: SKEL_META_WIDTHS[r],
                              }}
                            />
                          </div>
                          <div className="ssh-script-card-actions">
                            <span className="ds-skel-inline ssh-skel-card-sq" data-shape="control" />
                            <span className="ds-skel-inline ssh-skel-card-sq" data-shape="control" />
                            <span className="ds-skel-inline ssh-skel-card-sq" data-shape="control" />
                          </div>
                        </div>
                        <div className="ssh-skel-card-desc">
                          <span className="ds-skel-inline ssh-skel-card-line" />
                          <span className="ds-skel-inline ssh-skel-card-line ssh-skel-card-line--short" />
                        </div>
                        <span className="ds-skel-inline ssh-skel-card-code" data-shape="control" />
                        <div className="ssh-script-card-foot">
                          <span
                            className="ds-skel-inline ssh-skel-card-foot-meta"
                            style={{
                              width: SKEL_TAG_WIDTHS[r],
                            }}
                          />
                          <span className="ds-skel-inline ssh-skel-card-foot-usage" />
                        </div>
                      </div>
                    ),
                  )}
                </div>
              ) : (
                <div className={`ssh-card-grid${ye ? " ds-value-emerge" : ""}`}>
                  {oe.map((a) => {
                    const r = categoryLabel(a.category, h.categoryNames);
                    const c = contentHead(a.content);
                    const b = scriptMeta(a);
                    return (
                      <article
                        className="ssh-script-card"
                        aria-busy={reading === `open:${a.id}` || undefined}
                        tabIndex={0}
                        onClick={(u) => {
                          if (!(
                            isInteractiveTarget(u.target) ||
                            (window.getSelection && String(window.getSelection()))
                          )) {
                            U(a);
                          }
                        }}
                        onKeyDown={(u) => {
                          if (!(u.key !== "Enter" && u.key !== " ")) {
                            if (u.target === u.currentTarget) {
                              u.preventDefault();
                              U(a);
                            }
                          }
                        }}
                        key={a.id}
                      >
                        <div className="ssh-script-card-head">
                          <div className="ssh-script-card-head-main">
                            <h3 className="ssh-script-card-title" data-tooltip={a.name}>
                              {a.name}
                            </h3>
                            <span className="ssh-script-card-cat">{r}</span>
                          </div>
                          <div className="ssh-script-card-actions">
                            <button
                              type="button"
                              className="ds-button"
                              data-size="sm"
                              data-variant="ghost"
                              data-shape="square"
                              aria-label="复制脚本"
                              data-tooltip="复制脚本"
                              disabled={copying === a.id}
                              onClick={() => void ue(a)}
                            >
                              <I_1
                                name={copying === a.id ? "loading" : "copy"}
                                spin={copying === a.id}
                                size="sm"
                              />
                            </button>
                            <button
                              type="button"
                              className="ds-button"
                              data-size="sm"
                              data-variant="ghost"
                              data-shape="square"
                              aria-label="编辑"
                              data-tooltip="编辑"
                              disabled={reading === `edit:${a.id}`}
                              onClick={() => void de(a)}
                            >
                              <I_1
                                name={reading === `edit:${a.id}` ? "loading" : "edit"}
                                spin={reading === `edit:${a.id}`}
                                size="sm"
                              />
                            </button>
                            <button
                              type="button"
                              className="ds-button"
                              data-size="sm"
                              data-variant="ghost"
                              data-shape="square"
                              data-tone="danger"
                              aria-label="删除"
                              data-tooltip="删除"
                              onClick={() => I(a)}
                            >
                              <I_1 name="delete" size="sm" />
                            </button>
                          </div>
                        </div>
                        <p className="ssh-script-card-desc">{a.description || "无用途说明"}</p>
                        <pre className="ssh-script-card-code">
                          <code>{c}</code>
                        </pre>
                        <div className="ssh-script-card-foot">
                          <span className="truncate">{b}</span>
                          <span className="shrink-0">{`已复制 ${a.usageCount} 次`}</span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="ssh-table-wrap">
              <table className="admin-table ssh-table">
                <thead>
                  <tr>
                    <th>脚本名称</th>
                    <th>分类</th>
                    <th>代码摘要</th>
                    <th>标签 / 变量</th>
                    <th>复制次数</th>
                    <th>操作</th>
                  </tr>
                </thead>
                {M ? (
                  <tbody aria-busy="true" data-table-loading="true">
                    {Array.from(
                      {
                        length: SKELETON_TABLE_ROWS,
                      },
                      (a, r) => (
                        <tr className="admin-table-row admin-table-skel-row" key={`skel-${r}`}>
                          <td className="ssh-col-primary">
                            <div className="ssh-primary-cell ssh-skel-primary-cell">
                              <span
                                className="ds-skel-inline admin-table-skel-bar"
                                style={{
                                  width: SKEL_NAME_WIDTHS[r],
                                }}
                                aria-hidden="true"
                              />
                              <span
                                className="ds-skel-inline admin-table-skel-bar ssh-skel-desc-bar"
                                style={{
                                  width: SKEL_DESC_WIDTHS[r],
                                }}
                                aria-hidden="true"
                              />
                            </div>
                          </td>
                          <td data-label="分类">
                            <span
                              className="ds-skel-inline admin-table-skel-bar"
                              style={{
                                width: SKEL_META_WIDTHS[r],
                              }}
                              aria-hidden="true"
                            />
                          </td>
                          <td className="ssh-col-code" data-label="代码摘要">
                            <span
                              className="ds-skel-inline admin-table-skel-bar ssh-skel-code-bar"
                              data-shape="control"
                              style={{
                                width: SKEL_CMD_WIDTHS[r],
                              }}
                              aria-hidden="true"
                            />
                          </td>
                          <td data-label="标签 / 变量">
                            <span
                              className="ds-skel-inline admin-table-skel-bar"
                              style={{
                                width: SKEL_TAG_WIDTHS[r],
                              }}
                              aria-hidden="true"
                            />
                          </td>
                          <td className="ssh-col-usage admin-cell-right" data-label="复制次数">
                            <span
                              className="ds-skel-inline admin-table-skel-bar ssh-skel-right-bar"
                              style={{
                                width: SKEL_BADGE_WIDTHS[r],
                              }}
                              aria-hidden="true"
                            />
                          </td>
                          <td className="ssh-col-actions admin-cell-right" data-label="操作">
                            <span
                              className="ds-skel-inline admin-table-skel-bar ssh-skel-right-bar"
                              style={{
                                width: SKEL_ACTION_WIDTHS[r],
                              }}
                              aria-hidden="true"
                            />
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                ) : (
                  <tbody className={ye ? "ds-value-emerge" : undefined}>
                    {oe.map((a) => {
                      const r = categoryLabel(a.category, h.categoryNames);
                      const c = commandPreview(a.content);
                      const b = scriptMeta(a);
                      return (
                        <tr
                          className="ssh-row"
                          tabIndex={0}
                          onClick={(u) => {
                            if (!(
                              isInteractiveTarget(u.target) ||
                              (window.getSelection && String(window.getSelection()))
                            )) {
                              U(a);
                            }
                          }}
                          onKeyDown={(u) => {
                            if (!(u.key !== "Enter" && u.key !== " ")) {
                              if (u.target === u.currentTarget) {
                                u.preventDefault();
                                U(a);
                              }
                            }
                          }}
                          key={a.id}
                        >
                          <td className="ssh-col-primary">
                            <div className="ssh-primary-cell">
                              <div className="ssh-primary-name" data-tooltip={a.name}>
                                {a.name}
                              </div>
                              <div className="ssh-primary-desc">{a.description || "无用途说明"}</div>
                            </div>
                          </td>
                          <td data-label="分类">
                            <span className="ssh-secondary-text">{r}</span>
                          </td>
                          <td className="ssh-col-code" data-label="代码摘要">
                            <code className="ssh-code-summary">{c}</code>
                          </td>
                          <td data-label="标签 / 变量">
                            <span className="ssh-secondary-text">{b}</span>
                          </td>
                          <td className="ssh-col-usage" data-label="复制次数">
                            <span className="ssh-secondary-text">{`${a.usageCount} 次`}</span>
                          </td>
                          <td className="ssh-col-actions" data-label="操作">
                            <div className="ssh-row-actions">
                              <button
                                type="button"
                                className="ds-button"
                                data-size="sm"
                                data-variant="ghost"
                                disabled={reading === `open:${a.id}`}
                                onClick={() => void U(a)}
                              >
                                {reading === `open:${a.id}` ? "读取中" : "查看"}
                              </button>
                              <button
                                type="button"
                                className="ds-button"
                                data-size="sm"
                                data-variant="ghost"
                                disabled={copying === a.id}
                                onClick={() => void ue(a)}
                              >
                                {copying === a.id ? "读取中" : "复制"}
                              </button>
                              <button
                                type="button"
                                className="ds-button"
                                data-size="sm"
                                data-variant="ghost"
                                disabled={reading === `edit:${a.id}`}
                                onClick={() => void de(a)}
                              >
                                {reading === `edit:${a.id}` ? "读取中" : "编辑"}
                              </button>
                              <button
                                type="button"
                                className="ds-button"
                                data-size="sm"
                                data-variant="ghost"
                                data-tone="danger"
                                onClick={() => I(a)}
                              >
                                删除
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                )}
              </table>
            </div>
          )}
        </TabPanel>
      </Card>
      <ScriptDetailDrawer
        script={j}
        categoryNames={h.categoryNames}
        reading={!!j && reading === `edit:${j.id}`}
        copying={!!j && copying === j.id}
        onCopy={(a) => void ue(a)}
        onEdit={(a) => void de(a)}
        onRequestDelete={(a) => I(a)}
        onClose={() => {
          le();
          K(null);
        }}
      />
      <ScriptEditDrawer
        open={open}
        script={G}
        categoryNames={h.categoryNames}
        saving={saving}
        onSave={onSave}
        onRequestDelete={(a) => I(a)}
        onClose={() => {
          le();
          x(false);
          L(null);
        }}
      />
      {P ? (
        <D
          title="删除脚本？"
          busy={i}
          onClose={() => {
            if (!i) {
              I(null);
            }
          }}
          footer={
            <>
              <button type="button" className="ds-button" disabled={i} onClick={() => I(null)}>
                取消
              </button>
              <button
                type="button"
                className="ds-button"
                data-tone="danger"
                disabled={i}
                onClick={() => void je()}
              >
                <I_1 name={i ? "loading" : "delete"} size="sm" spin={i} />
                <span>{i ? "正在删除" : "删除脚本"}</span>
              </button>
            </>
          }
        >
          <p className="text-13 text-theme-secondary">
            {P.name ? `将永久删除脚本「${P.name}」，删除后不可恢复` : "脚本删除后不可恢复"}
          </p>
        </D>
      ) : null}
    </div>
  );
}
export function prefetch(t, s) {
  return fetchScripts().catch(() => null);
}
export { SshScriptsPage as default, prefetch as prefetchSshScriptsData };
