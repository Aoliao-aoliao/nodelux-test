import { useState, useRef, useEffect, Fragment } from "react";
import { flushSync } from "react-dom";
import { createRoot as c } from "react-dom/client";
import { tagColor } from "./node-view";
import { Dialog, toast } from "./ui-core";
import { fetchJSON, HttpError, describeRequestError } from "./http";
import { Icon, TAG_ICONS } from "./Icon";
import { TagIcon } from "./app";
import {
  assertOk,
  tagKey,
  isPurchaseTag,
  tagSuggestions,
  filterIcons,
  MAX_TAGS,
  MAX_TAG_LENGTH,
  tagChanged,
  TAG_COLORS,
  normalizeIcon,
  NO_ICON,
  ICON_LABELS,
  moveTagTo,
  validateTag,
  normalizeTagDraft,
  normalizeColor,
  updateTag,
  moveTagBy,
} from "./HomePage";
import "./format";
import "./traffic-libs";
import "./shared-utils";
import "./shared-libs";
import "./runtime";
import "./network-target-isp";
import "./purchase-premium";
import "./world-map";
const tagsApi = (s) => `/api/servers/${encodeURIComponent(s)}/tags`;
async function requestTags(s, d, u) {
  try {
    return assertOk(await fetchJSON(s, d), u);
  } catch (error) {
    if (error instanceof HttpError && error.payload) {
      assertOk(error.payload, error.message);
    }
    throw error;
  }
}
async function loadTags(s, d, signal) {
  const m = await requestTags(
    s,
    {
      signal,
      cache: "no-store",
    },
    d,
  );
  if (!Array.isArray(m) || m.some((n) => !n || typeof n.name !== "string")) {
    throw new Error(d);
  }
  return m;
}
const loadServerTags = (sid, signal) =>
  loadTags(tagsApi(sid), "标签加载失败", signal);
const loadTagCatalog = (signal) =>
  loadTags("/api/servers/tags/catalog", "标签库加载失败", signal);
async function saveTags(sid, method, u, m, n) {
  const w =
    method === "PATCH"
      ? "/reorder"
      : method === "DELETE"
        ? `/${encodeURIComponent(n)}`
        : "";
  await requestTags(
    tagsApi(sid) + w,
    {
      method,
      ...(u === undefined
        ? {}
        : {
            body: JSON.stringify(u),
          }),
    },
    m,
  );
}
const DEFAULT_TAG_COLOR = TAG_COLORS[5].hex;
const emptyDraft = () => ({
  name: "",
  color: DEFAULT_TAG_COLOR,
  icon: NO_ICON,
  href: "",
});
function TagEditorPanel({ sid, name, trigger, onClose }) {
  const [n, w] = useState([]);
  const [P, Ke] = useState([]);
  const [q, U] = useState("");
  const [i, x] = useState(emptyDraft);
  const [Ge, se] = useState(emptyDraft);
  const [o, ie] = useState("");
  const [le, ce] = useState(false);
  const [de, M] = useState("");
  const [L, Q] = useState("");
  const [me, _] = useState("");
  const [b, v] = useState(null);
  const [ue, he] = useState("");
  const [pe, fe] = useState("");
  const [Ue, Me] = useState(false);
  const [f, ge] = useState(false);
  const [g, D] = useState("load");
  const [B, F] = useState(null);
  const h = useRef(true);
  const J = useRef(null);
  const be = useRef(null);
  const V = useRef(null);
  const ye = useRef(null);
  const S = useRef(true);
  const ve = n.find((e) => tagKey(e) === o);
  const xe = isPurchaseTag(ve, sid);
  const X = o ? n.findIndex((e) => tagKey(e) === o) : -1;
  const Ne = tagSuggestions(P, n, q);
  const Ce = filterIcons(TAG_ICONS, de);
  const C = q.trim();
  const W = C ? n.some((e) => e.name.trim() === C) : false;
  const ke =
    f &&
    !g &&
    n.length < MAX_TAGS &&
    C.length > 0 &&
    C.length <= MAX_TAG_LENGTH &&
    !W;
  const Ee = !!o && tagChanged(i, Ge);
  function onClick() {
    ie("");
    v(null);
    M("");
    x((e) => ({
      name: "",
      color: e.color || DEFAULT_TAG_COLOR,
      icon: e.icon || NO_ICON,
      href: "",
    }));
    se((e) => ({
      name: "",
      color: e.color || DEFAULT_TAG_COLOR,
      icon: e.icon || NO_ICON,
      href: "",
    }));
  }
  function Y(e, a, r) {
    const l =
      e instanceof Error && e.message === a && !("kind" in e)
        ? Object.assign(new Error(""), {
            kind: "failed",
          })
        : e;
    const p = r
      ? describeRequestError(l, r.action, {
          read: true,
          object: r.object,
        })
      : describeRequestError(l, a.replace(/失败$/, ""));
    return {
      text: p.message,
      unknown: p.kind === "unknown",
    };
  }
  async function $(e = true) {
    const signal = ye.current.signal;
    const [r, l] = await Promise.allSettled([
      loadServerTags(sid, signal),
      e ? loadTagCatalog(signal) : Promise.resolve(null),
    ]);
    if (!signal.aborted) {
      if (r.status === "fulfilled") {
        w(r.value);
        ge(true);
        he("");
      } else {
        const p =
          Y(r.reason, "标签加载失败", {
            action: "加载标签",
            object: "标签",
          }).text || "标签加载失败";
        ge(false);
        he(p);
        toast(p, "error");
      }
      if (l.status === "fulfilled") {
        if (l.value) {
          Ke(l.value);
          fe("");
          Me(true);
        }
      } else {
        const p =
          Y(l.reason, "标签库加载失败", {
            action: "加载标签库",
            object: "标签库",
          }).text || "标签库加载失败";
        fe(p);
        toast(p, "error");
      }
    }
  }
  useEffect(() => {
    const abortController = new AbortController();
    ye.current = abortController;
    $().finally(() => {
      if (!abortController.signal.aborted) {
        h.current = false;
        D(null);
      }
    });
    return () => abortController.abort();
  }, []);
  useEffect(() => {
    if (f && !g && S.current) {
      S.current = false;
      J.current?.focus();
    }
  }, [f, g]);
  function H(e) {
    if (!Ee) {
      e();
      return;
    }
    F(() => e);
  }
  function Te() {
    if (!(h.current || B)) {
      H(onClose);
    }
  }
  async function k(e, a, r, l, p, j) {
    if (!(h.current || !f)) {
      h.current = true;
      D("save");
      try {
        await saveTags(sid, e, a, r, j);
        p?.();
        await $(e !== "PATCH");
        if (l) {
          toast(l, "success");
        }
      } catch (error) {
        const { text, unknown } = Y(error, r);
        toast(text, unknown ? "warning" : "error");
        if (unknown) {
          await $(e !== "PATCH");
        }
      } finally {
        h.current = false;
        D(null);
      }
    }
  }
  function onSubmit(e) {
    e.preventDefault();
    if (h.current || !f) {
      return;
    }
    const a = {
      name: q,
      color: o ? DEFAULT_TAG_COLOR : i.color,
      icon: o ? NO_ICON : i.icon,
      href: o ? "" : i.href,
    };
    const r = validateTag(a, n, "", sid);
    if (r) {
      v(r);
      if (r.field === "limit") {
        toast(r.message, "warning");
      } else if (r.field === "href") {
        ce(true);
        V.current?.focus();
      } else {
        J.current?.focus();
      }
      return;
    }
    v(null);
    k("POST", normalizeTagDraft(a), "添加标签失败", "标签已添加", () => {
      U("");
      if (!o) {
        x((l) => ({
          ...l,
          name: "",
          href: "",
        }));
      }
      S.current = true;
    });
  }
  function Qe(e) {
    e.preventDefault();
    if (h.current || !f || !o) {
      return;
    }
    const a = validateTag(i, n, o, sid);
    v(a);
    if (a) {
      (a.field === "href" ? V : be).current?.focus();
      return;
    }
    k(
      "PUT",
      {
        tags: updateTag(n, o, i, sid),
      },
      "保存标签失败",
      "标签已更新",
      () => {
        onClick();
        S.current = true;
      },
    );
  }
  function Be(e) {
    if (h.current || !f) {
      return;
    }
    const a = tagKey(e);
    if (a === o) {
      H(onClick);
      return;
    }
    H(() => {
      const l = {
        name: e.name.slice(0, MAX_TAG_LENGTH),
        color: normalizeColor(e.color || "") || tagColor(e.color),
        icon: normalizeIcon(e.icon, TAG_ICONS),
        href: isPurchaseTag(e, sid) ? "" : e.href || "",
      };
      x(l);
      se(l);
      ie(a);
      v(null);
      M("");
    });
  }
  function Je(e) {
    const a = tagKey(e);
    k(
      "DELETE",
      undefined,
      "删除标签失败",
      "标签已移除",
      () => {
        if (o === a) {
          onClick();
        }
      },
      a,
    );
  }
  function Ve(e) {
    if (h.current || !f || n.length >= MAX_TAGS) {
      return;
    }
    const a = normalizeTagDraft({
      name: e.name,
      color: normalizeColor(e.color || ""),
      icon: normalizeIcon(e.icon, TAG_ICONS),
      href: "",
    });
    k("POST", a, "添加标签失败", "标签已添加", () => {
      U("");
      S.current = true;
    });
  }
  function De(e, a) {
    const r = moveTagBy(n, e, a);
    if (r !== n) {
      k(
        "PATCH",
        {
          keys: r.map(tagKey),
        },
        "调整标签顺序失败",
      );
    }
  }
  function Xe(e) {
    const a = L;
    Q("");
    _("");
    const r = moveTagTo(n, a, e);
    if (r !== n) {
      k(
        "PATCH",
        {
          keys: r.map(tagKey),
        },
        "调整标签顺序失败",
      );
    }
  }
  async function Se() {
    if (!h.current) {
      h.current = true;
      D("load");
      try {
        await $();
      } finally {
        h.current = false;
        D(null);
      }
    }
  }
  const Z = !!o || le;
  const children =
    TAG_COLORS.find((e) => e.hex === i.color.toLowerCase())?.name ||
    "自定义颜色";
  return (
    <>
      <Dialog
        title="标签管理"
        description={
          <>
            {name}
            {" · "}
            {n.length}
            {" / "}
            {MAX_TAGS}
          </>
        }
        onClose={Te}
        busy={!!g}
        returnFocus={trigger}
        footer={
          <>
            <span className="text-12 text-theme-secondary">
              {g === "save" ? "正在保存…" : "操作即时保存"}
            </span>
            <button
              type="button"
              className="ds-button"
              data-size="sm"
              disabled={!!g}
              onClick={Te}
            >
              关闭
            </button>
          </>
        }
      >
        {ue && (
          <div
            role="alert"
            className="mb-3 text-13 text-theme-error flex items-center gap-2"
          >
            <span>{ue}</span>
            <button
              type="button"
              className="ds-button"
              data-size="sm"
              disabled={!!g}
              onClick={() => void Se()}
            >
              重试
            </button>
          </div>
        )}
        <fieldset disabled={!!g || !f} className="tag-editor-stack">
          <section aria-labelledby="tag-current-heading">
            <div className="tag-editor-sec-head">
              <h3 id="tag-current-heading" className="tag-editor-sec-title">
                当前标签
              </h3>
              {n.length > 0 && (
                <span className="text-11 text-theme-secondary">
                  {n.length > 1 ? "点胶囊改样式 · 拖拽可调序" : "点胶囊改样式"}
                </span>
              )}
            </div>
            <div className="tag-editor-applied" aria-live="polite">
              {f && !n.length && (
                <span className="text-12 text-theme-secondary">
                  暂无标签，在下方输入回车或点选已有标签
                </span>
              )}
              {n.map((e) => {
                const a = tagKey(e);
                const r = tagColor(e.color);
                const l = normalizeIcon(e.icon, TAG_ICONS);
                const p = isPurchaseTag(e, sid);
                const j = o === a;
                return (
                  <div
                    className="tag-editor-pill"
                    data-active={j ? "1" : undefined}
                    data-drag-over={me === a && L !== a ? "1" : undefined}
                    draggable={n.length > 1 && !g}
                    onDragStart={() => Q(a)}
                    onDragOver={(R) => {
                      if (L && L !== a) {
                        R.preventDefault();
                        _(a);
                      }
                    }}
                    onDragLeave={() => {
                      if (me === a) {
                        _("");
                      }
                    }}
                    onDrop={(R) => {
                      R.preventDefault();
                      Xe(a);
                    }}
                    onDragEnd={() => {
                      Q("");
                      _("");
                    }}
                    style={{
                      "--tag-c": r,
                    }}
                    key={a}
                  >
                    <button
                      type="button"
                      className="tag-editor-pill-main"
                      aria-pressed={j}
                      onClick={() => Be(e)}
                    >
                      {l !== NO_ICON && (
                        <TagIcon name={l} className="text-[11px]" />
                      )}
                      <span>{e.name}</span>
                      {p && <span className="tag-editor-sys-mark">商家</span>}
                    </button>
                    <button
                      type="button"
                      className="tag-editor-pill-del"
                      aria-label={`移除标签 ${e.name}`}
                      data-tooltip="移除"
                      onClick={() => Je(e)}
                    >
                      <Icon name="close" size="xs" />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
          <section aria-label="添加或搜索标签">
            <form className="tag-editor-combo" onSubmit={onSubmit} noValidate>
              <input
                ref={J}
                id="tag-quick-input"
                className="tag-editor-input"
                maxLength={MAX_TAG_LENGTH}
                autoComplete="off"
                placeholder={
                  n.length >= MAX_TAGS
                    ? "已达 5 个上限，移除上方标签后可添加"
                    : "输入标签名搜索或回车直接新建…"
                }
                value={q}
                disabled={n.length >= MAX_TAGS}
                aria-invalid={(!o && b?.field === "name") || W || undefined}
                onChange={(e) => {
                  U(e.target.value);
                  if (!o) {
                    v(null);
                  }
                }}
              />
              <button
                type="submit"
                className="ds-button"
                data-variant="primary"
                data-size="sm"
                disabled={!ke}
              >
                {ke ? "新建" : "添加"}
              </button>
            </form>
            {W && (
              <p role="alert" className="text-12 text-theme-warning mt-1">
                当前节点已有「{C}」
              </p>
            )}
            {!o && b && (
              <p role="alert" className="text-12 text-theme-error mt-1">
                {b.message}
              </p>
            )}
          </section>
          <section aria-labelledby="tag-lib-heading">
            <div className="tag-editor-sec-head">
              <span id="tag-lib-heading" className="tag-editor-sec-title">
                已有标签
              </span>
              <button
                type="button"
                className="tag-editor-text-toggle"
                aria-expanded={Z}
                onClick={() => {
                  if (o) {
                    H(onClick);
                  } else {
                    ce((e) => !e);
                  }
                }}
              >
                {o
                  ? "收起修改"
                  : le
                    ? "收起样式与链接"
                    : "自定义颜色 / 图标 / 链接"}
                <Icon name={Z ? "collapse" : "expand"} size="xs" />
              </button>
            </div>
            <div className="tag-editor-catalog" aria-live="polite">
              {n.length >= MAX_TAGS ? (
                <span className="text-12 text-theme-secondary">
                  已达 5 个标签上限
                </span>
              ) : Ne.length ? (
                Ne.map((e) => {
                  const a = tagColor(e.color);
                  return (
                    <button
                      type="button"
                      className="tag-editor-lib-chip"
                      aria-label={`添加已有标签 ${e.name}`}
                      onClick={() => Ve(e)}
                      key={e.name}
                    >
                      <span
                        className="tag-editor-lib-dot"
                        style={{
                          "--tag-c": a,
                        }}
                        aria-hidden="true"
                      />
                      <span>{e.name}</span>
                    </button>
                  );
                })
              ) : Ue ? (
                <span className="text-12 text-theme-secondary">
                  {C
                    ? "没有匹配的已有标签，按回车直接新建"
                    : "暂无可复用的已有标签"}
                </span>
              ) : null}
            </div>
            {pe && (
              <p className="mt-2 text-12 text-theme-error flex items-center gap-2">
                <span>{pe}</span>
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  disabled={!!g}
                  onClick={() => void Se()}
                >
                  重试
                </button>
              </p>
            )}
          </section>
          {Z && (
            <form
              className="tag-editor-config"
              onSubmit={o ? Qe : onSubmit}
              noValidate
            >
              <div className="tag-editor-sec-head">
                <span className="tag-editor-sec-title">
                  {o
                    ? `修改「${ve?.name || ""}」`
                    : "新建标签样式与链接（选填）"}
                </span>
                {o && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="ds-button"
                      data-size="sm"
                      data-shape="square"
                      disabled={X <= 0}
                      aria-label="前移标签"
                      data-tooltip="前移"
                      onClick={() => De(o, -1)}
                    >
                      <Icon name="move-up" size="xs" />
                    </button>
                    <button
                      type="button"
                      className="ds-button"
                      data-size="sm"
                      data-shape="square"
                      disabled={X < 0 || X >= n.length - 1}
                      aria-label="后移标签"
                      data-tooltip="后移"
                      onClick={() => De(o, 1)}
                    >
                      <Icon name="move-down" size="xs" />
                    </button>
                  </div>
                )}
              </div>
              {o && (
                <div>
                  <div className="tag-editor-sec-head">
                    <label
                      htmlFor="tag-edit-name"
                      className="text-12 text-theme-secondary"
                    >
                      名称
                    </label>
                    <span className="text-11 text-theme-secondary">
                      {i.name.length}
                      {" / "}
                      {MAX_TAG_LENGTH}
                    </span>
                  </div>
                  <input
                    ref={be}
                    id="tag-edit-name"
                    className="tag-editor-input"
                    maxLength={MAX_TAG_LENGTH}
                    autoComplete="off"
                    value={i.name}
                    aria-invalid={b?.field === "name" || undefined}
                    onChange={(e) => {
                      x({
                        ...i,
                        name: e.target.value,
                      });
                      v(null);
                    }}
                  />
                  {b?.field === "name" && (
                    <p role="alert" className="text-12 text-theme-error mt-1">
                      {b.message}
                    </p>
                  )}
                </div>
              )}
              <div>
                <div className="tag-editor-sec-head">
                  <span
                    id="tag-color-label"
                    className="text-12 text-theme-secondary"
                  >
                    颜色
                  </span>
                  <span className="text-11 text-theme-secondary">
                    {children}
                  </span>
                </div>
                <div
                  className="tag-editor-swatches"
                  role="group"
                  aria-labelledby="tag-color-label"
                >
                  {TAG_COLORS.map((e) => {
                    const a = i.color.toLowerCase() === e.hex;
                    return (
                      <button
                        type="button"
                        className="tag-editor-swatch"
                        aria-label={`选择${e.name}`}
                        data-tooltip={e.name}
                        aria-pressed={a}
                        style={{
                          "--swatch-c": e.hex,
                        }}
                        onClick={() =>
                          x({
                            ...i,
                            color: e.hex,
                          })
                        }
                        key={e.hex}
                      >
                        {a && <Icon name="selected" size="xs" />}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <div className="tag-editor-sec-head">
                  <label
                    htmlFor="tag-icon-search"
                    className="text-12 text-theme-secondary"
                  >
                    图标
                  </label>
                  <span className="text-11 text-theme-secondary">
                    {i.icon === NO_ICON ? "无图标" : i.icon}
                  </span>
                </div>
                <input
                  id="tag-icon-search"
                  type="search"
                  className="tag-editor-input tag-editor-input-sm mb-2"
                  autoComplete="off"
                  placeholder="搜中文或英文，如 云、库、家、cloud"
                  value={de}
                  onChange={(e) => M(e.target.value)}
                />
                <div
                  className="tag-editor-icons"
                  role="group"
                  aria-label="可选图标"
                >
                  {!Ce.length && (
                    <span className="text-12 text-theme-secondary">
                      没有匹配的图标
                    </span>
                  )}
                  {Ce.map((e) => {
                    const a = i.icon === e;
                    const r =
                      e === NO_ICON
                        ? "无图标（更省宽度）"
                        : `${e} · ${(ICON_LABELS[e] || "").split(" ")[0] || e}`;
                    return (
                      <button
                        type="button"
                        className="tag-editor-icon-cell"
                        data-wide={e === NO_ICON ? "1" : undefined}
                        aria-label={r}
                        data-tooltip={r}
                        aria-pressed={a}
                        onClick={() =>
                          x({
                            ...i,
                            icon: e,
                          })
                        }
                        key={e}
                      >
                        {e === NO_ICON ? (
                          <span>无图标</span>
                        ) : (
                          <TagIcon name={e} />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label
                  htmlFor={xe ? undefined : "tag-href"}
                  className="block text-12 text-theme-secondary mb-1"
                >
                  点击跳转链接（选填）
                </label>
                {xe ? (
                  <p className="text-12 text-theme-secondary">
                    {"此标签使用系统购买跳转，推广地址在 "}
                    <a className="text-link" href="/admin/merchants">
                      商家管理
                    </a>
                    {" 中修改"}
                  </p>
                ) : (
                  <input
                    ref={V}
                    id="tag-href"
                    className="tag-editor-input tag-editor-input-sm"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://example.com"
                    value={i.href}
                    aria-invalid={b?.field === "href" || undefined}
                    onChange={(e) => {
                      x({
                        ...i,
                        href: e.target.value,
                      });
                      v(null);
                    }}
                  />
                )}
                {b?.field === "href" && (
                  <p role="alert" className="text-12 text-theme-error mt-1">
                    {b.message}
                  </p>
                )}
              </div>
              {o && (
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    className="ds-button"
                    data-size="sm"
                    onClick={onClick}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="ds-button"
                    data-variant="primary"
                    data-size="sm"
                    disabled={!Ee}
                  >
                    保存修改
                  </button>
                </div>
              )}
            </form>
          )}
        </fieldset>
      </Dialog>
      {B && (
        <Dialog
          title="放弃未保存的修改？"
          onClose={() => F(null)}
          footer={
            <div className="flex gap-2">
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                data-dialog-autofocus
                onClick={() => F(null)}
              >
                继续编辑
              </button>
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                data-tone="danger"
                onClick={() => {
                  const e = B;
                  flushSync(() => F(null));
                  e();
                }}
              >
                放弃
              </button>
            </div>
          }
        >
          <p className="text-13 text-theme-secondary">
            当前标签的修改尚未保存。
          </p>
        </Dialog>
      )}
    </>
  );
}
let editorOpen = false;
export function openTagEditorPanel(sid, trigger) {
  if (editorOpen) {
    const P = document.querySelectorAll(".ds-dialog");
    P.item(P.length - 1)?.focus();
    return;
  }
  if (!sid.trim()) {
    return;
  }
  const divElement = document.createElement("div");
  document.body.appendChild(divElement);
  const m = c(divElement);
  editorOpen = true;
  const onClose = () => {
    m.unmount();
    divElement.remove();
    editorOpen = false;
  };
  const name =
    trigger
      ?.closest(".server-card")
      ?.querySelector(".card-title-link")
      ?.textContent?.trim() ||
    trigger
      ?.closest(".ds-list-row")
      ?.querySelector(".ds-list-name")
      ?.textContent?.trim() ||
    "当前服务器";
  m.render(
    <TagEditorPanel
      sid={sid}
      name={name}
      trigger={trigger}
      onClose={onClose}
    />,
  );
}
