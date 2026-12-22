import { HttpError as H_1, apiFetch as r } from "../app/http";
import {
  apiGet,
  apiPost,
  apiDelete,
  KeyValueGrid,
  FormDrawerFooter,
  Button,
  Drawer,
  useDraft,
  useAsyncAction,
  useConfirm,
  SubTabs,
  Banner,
  readErrorMessage,
  FormField,
  Input,
  SettingRow,
  Switch,
  NumberInput,
  useQuery,
  PageHeader,
  Card,
  ListToolbar,
  Select,
  TabPanel,
  EmptyState,
  IconButton,
} from "./admin-core";
import "../app/format";
import "../app/shared-utils";
import { Fragment, useEffect, useMemo, useRef, useState, useCallback } from "react";
import { Icon as I_1 } from "../app/Icon";
import {
  pendingPageData,
  useEmerge,
  invalidatePageData,
  readInitialPageData,
  isSpaHref,
  navigate,
} from "./admin-router";
import { BusinessTime as B } from "../app/business-time";
import { copyText as c_1 } from "../app/clipboard";
import { toast as n_1 } from "../app/ui-core";
import { StateLines as CA, ErrorState as R_2, StateNote as CB_2 } from "../app/State";
import { useAdminBootstrap } from "./admin";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/runtime";
const DEFAULT_URL_PREFIX = "/media";
const DEFAULT_RATE_LIMIT = 120;
const accept = ".jpg,.jpeg,.png,.webp,.gif,.svg,.mp4,.webm,.mov";
const WALLPAPER_SELECTION_KEY = "nodelux_file_management_wallpaper_selection";
const ALLOWED_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".svg",
  ".mp4",
  ".webm",
  ".mov",
]);
const pad2 = (e) => String(e).padStart(2, "0");
function formatFileSize(e) {
  const a = Number(e || 0);
  if (!Number.isFinite(a) || a <= 0) {
    return "0 B";
  }
  const i = ["B", "KB", "MB", "GB", "TB"];
  let l = a;
  let d = 0;
  while (l >= 1024 && d < i.length - 1) {
    l /= 1024;
    d += 1;
  }
  return `${l >= 10 || d === 0 ? l.toFixed(0) : l.toFixed(1)} ${i[d]}`;
}
function formatModifiedTime(mtime) {
  const a = Date.parse(mtime);
  if (!Number.isFinite(a)) {
    return "—";
  }
  const i = B.parts(a);
  return `${String(i.year).padStart(4, "0")}/${pad2(i.month0 + 1)}/${pad2(i.day)} ${pad2(i.hour)}:${pad2(i.minute)}`;
}
function normalizeUrlPrefix(e) {
  let a = typeof e === "string" ? e.trim() : "";
  if (!a) {
    a = DEFAULT_URL_PREFIX;
  }
  if (!a.startsWith("/")) {
    a = `/${a}`;
  }
  a = a.replace(/\/{2,}/g, "/");
  if (a.length > 1 && a.endsWith("/")) {
    a = a.slice(0, -1);
  }
  if (a === "/") {
    return DEFAULT_URL_PREFIX;
  }
  return a || DEFAULT_URL_PREFIX;
}
function clampRateLimit(e) {
  const a = Number(e);
  if (Number.isFinite(a)) {
    return Math.max(1, Math.min(10000, Math.floor(a)));
  }
  return DEFAULT_RATE_LIMIT;
}
function guessUrlPrefix(e) {
  for (const a of e) {
    if (!a.url || a.blocked) {
      continue;
    }
    const i = encodeURIComponent(a.name);
    if (a.url.endsWith(`/${i}`)) {
      const l = a.url.slice(0, -(i.length + 1));
      if (l) {
        return normalizeUrlPrefix(l);
      }
    }
  }
  return null;
}
function toSettings(e, a = []) {
  const i = guessUrlPrefix(a);
  return {
    urlPrefix: normalizeUrlPrefix(e?.urlPrefix || i || DEFAULT_URL_PREFIX),
    rateLimitEnabled: e?.rateLimitEnabled !== undefined ? !!e.rateLimitEnabled : true,
    rateLimitPerMinute: clampRateLimit(e?.rateLimitPerMinute),
  };
}
function fileExtLabel(e) {
  const i = String(e?.name || "").match(/\.([a-z0-9]{2,5})$/i);
  if (i) {
    return i[1].toUpperCase();
  }
  if (e?.type === "video") {
    return "VIDEO";
  }
  if (e?.type === "image") {
    return "IMG";
  }
  return "FILE";
}
function fileTypeLabel(type) {
  switch (type) {
    case "image":
      return "图片";
    case "video":
      return "视频";
    default:
      return "文件";
  }
}
function fileTypeIcon(type) {
  switch (type) {
    case "image":
      return "file-image";
    case "video":
      return "video";
    default:
      return "file";
  }
}
function isUnavailable(e) {
  return !!(e && (e.blocked || !e.url));
}
function isMediaType(type) {
  return type === "image" || type === "video";
}
function absoluteUrl(url) {
  if (!url) {
    return "";
  }
  try {
    return new URL(url, window.location.origin).href;
  } catch {
    return url;
  }
}
function isValidFilename(e) {
  const a = e.trim();
  return !(!a || a.includes("\0") || a.includes("/") || a.includes("\\") || a.startsWith("."));
}
function hasAllowedExtension(e) {
  const a = e.trim().toLowerCase();
  const i = a.lastIndexOf(".");
  if (i <= 0) {
    return false;
  }
  return ALLOWED_EXTENSIONS.has(a.slice(i));
}
function uploadError(e, a) {
  if (!e) {
    return "选择要上传的素材文件";
  }
  if (e.size <= 0) {
    return "不能上传空文件";
  }
  const i = a.trim();
  const l = i || e.name;
  if (isValidFilename(l)) {
    if (hasAllowedExtension(l)) {
      return null;
    }
    if (i) {
      return "自定义文件名需保留支持的媒体扩展名（如 .png、.webp、.mp4）";
    }
    return "仅支持 JPG、PNG、WebP、GIF、SVG、MP4、WebM、MOV 格式";
  }
  return "文件名只允许当前目录下的普通文件名，不能含斜杠或以点开头";
}
function countByType(e) {
  let image = 0;
  let video = 0;
  for (const l of e) {
    if (l.type === "image") {
      image += 1;
    } else if (l.type === "video") {
      video += 1;
    }
  }
  return {
    all: e.length,
    image,
    video,
  };
}
function filterAndSortFiles(e, a, i, l) {
  const d = i.trim().toLowerCase();
  const c = [
    ...e.filter((r) => {
      if (a !== "all" && r.type !== a) {
        return false;
      }
      if (d) {
        return [r.name, fileExtLabel(r), fileTypeLabel(r.type)].join(" ").toLowerCase().includes(d);
      }
      return true;
    }),
  ];
  c.sort((r, s) => {
    if (l === "name-asc") {
      return r.name.localeCompare(s.name);
    }
    if (l === "size-desc") {
      const v = (Number(s.size) || 0) - (Number(r.size) || 0);
      if (v !== 0) {
        return v;
      }
      return r.name.localeCompare(s.name);
    }
    const p = (Date.parse(s.mtime) || 0) - (Date.parse(r.mtime) || 0);
    if (p !== 0) {
      return p;
    }
    return r.name.localeCompare(s.name);
  });
  return c;
}
function rememberWallpaperSelection(e) {
  if (!e || !e.url) {
    return false;
  }
  try {
    window.sessionStorage.setItem(
      WALLPAPER_SELECTION_KEY,
      JSON.stringify({
        name: e.name || "",
        url: e.url || "",
        type: e.type || "",
        target: "common",
      }),
    );
    return true;
  } catch {
    return false;
  }
}
const FILES_API = "/api/admin/public-files";
const SETTINGS_API = "/api/admin/public-files/settings";
const UPLOAD_API = "/api/admin/public-files/upload";
const SAVE_SETTING_API = "/admin/setting";
async function fetchFiles(e) {
  const a = await apiGet(FILES_API, {
    signal: e,
    fallbackError: "读取公开素材列表失败",
  });
  if (!Array.isArray(a)) {
    throw new H_1("读取公开素材列表失败", 200, a, "GET");
  }
  return a;
}
async function fetchSettings(e) {
  const a = await apiGet(SETTINGS_API, {
    signal: e,
    fallbackError: "读取访问配置失败",
  });
  if (!a || typeof a !== "object") {
    throw new H_1("读取访问配置失败", 200, a, "GET");
  }
  return toSettings({
    urlPrefix: a.urlPrefix,
    rateLimitEnabled: a.rateLimit?.enabled,
    rateLimitPerMinute: a.rateLimit?.perMinute,
  });
}
async function fetchFilesAndSettings(e) {
  let a = null;
  let settingsError = null;
  const [files] = await Promise.all([
    fetchFiles(e),
    fetchSettings(e)
      .then((d) => {
        a = d;
      })
      .catch((d) => {
        settingsError = d;
      }),
  ]);
  return {
    files,
    settings: a,
    settingsError,
  };
}
function parseJsonObject(responseText) {
  try {
    const a = JSON.parse(responseText);
    if (a && typeof a === "object") {
      return a;
    }
    return null;
  } catch {
    return null;
  }
}
async function uploadFormData(body) {
  const a = await r(UPLOAD_API, {
    method: "POST",
    body,
  });
  const i = await a.json().catch(() => null);
  if (!a.ok || i?.success === false) {
    throw new H_1(i?.message || i?.msg || `请求失败：${a.status}`, a.status, i, "POST");
  }
  return i?.data ?? null;
}
function uploadWithProgress(e, a, csrfToken, l) {
  const formData = new FormData();
  formData.append("file", e);
  if (a.trim()) {
    formData.append("filename", a.trim());
  }
  if (typeof XMLHttpRequest === "undefined") {
    return uploadFormData(formData);
  }
  return new Promise((resolve, reject) => {
    const xmlHttpRequest = new XMLHttpRequest();
    xmlHttpRequest.open("POST", UPLOAD_API, true);
    xmlHttpRequest.withCredentials = true;
    xmlHttpRequest.setRequestHeader("Accept", "application/json");
    if (csrfToken) {
      xmlHttpRequest.setRequestHeader("X-CSRF-Token", csrfToken);
    }
    if (xmlHttpRequest.upload && l) {
      xmlHttpRequest.upload.onprogress = (s) => {
        if (s.lengthComputable && s.total > 0) {
          l({
            active: true,
            loaded: s.loaded,
            total: s.total,
            percent: Math.min(100, Math.round((s.loaded / s.total) * 100)),
          });
        } else {
          l({
            active: true,
            loaded: s.loaded || 0,
            total: e.size || 0,
            percent: 0,
          });
        }
      };
    }
    xmlHttpRequest.onload = () => {
      if (xmlHttpRequest.status === 401 || xmlHttpRequest.status === 403) {
        uploadFormData(formData).then(resolve, reject);
        return;
      }
      const s = parseJsonObject(xmlHttpRequest.responseText);
      if (xmlHttpRequest.status < 200 || xmlHttpRequest.status >= 300 || s?.success === false) {
        reject(
          new H_1(
            s?.message || s?.msg || `请求失败：${xmlHttpRequest.status}`,
            xmlHttpRequest.status || 500,
            s,
            "POST",
          ),
        );
        return;
      }
      l?.({
        active: true,
        loaded: e.size,
        total: e.size,
        percent: 100,
      });
      resolve(s?.data ?? null);
    };
    xmlHttpRequest.onerror = () => reject(new Error("网络请求失败"));
    xmlHttpRequest.onabort = () => {
      const s = new Error("请求已取消");
      s.name = "AbortError";
      reject(s);
    };
    xmlHttpRequest.send(formData);
  });
}
function deleteFile(name) {
  return apiDelete(`${FILES_API}/${encodeURIComponent(name)}`, {
    fallbackError: "删除失败",
  });
}
function saveSettings(e) {
  return apiPost(
    SAVE_SETTING_API,
    {
      public_files_url_prefix: e.urlPrefix,
      "public_files_rate_limit.enabled": e.rateLimitEnabled,
      "public_files_rate_limit.per_minute": e.rateLimitPerMinute,
    },
    {
      fallbackError: "保存失败",
    },
  );
}
function FileDetailDrawer({ file, deleting, onCopyUrl, onUseAsWallpaper, onRequestDelete, onClose }) {
  const c = isUnavailable(file);
  const r = !!(file && !c && isMediaType(file.type));
  const s = file && !c ? absoluteUrl(file.url) : "";
  const p = file ? fileExtLabel(file) : "";
  const v = file ? fileTypeLabel(file.type) : "";
  const items = file
    ? [
        {
          key: "name",
          label: "文件名",
          value: file.name,
          fullWidth: true,
        },
        {
          key: "type",
          label: "格式与类型",
          value: `${p} · ${v}`,
        },
        {
          key: "size",
          label: "文件大小",
          value: formatFileSize(file.size),
        },
        {
          key: "mtime",
          label: "上传时间",
          value: formatModifiedTime(file.mtime),
          fullWidth: true,
        },
        {
          key: "url",
          label: "公开外链",
          value: <code className="admin-code">{c ? "访问受限" : s}</code>,
          fullWidth: true,
        },
        ...(c
          ? [
              {
                key: "status",
                label: "访问状态",
                value: "受安全策略限制，公网访问已拦截",
                fullWidth: true,
              },
            ]
          : []),
      ]
    : [];
  return (
    <Drawer
      open={!!file}
      title={file?.name || "素材详情"}
      description={file ? `${v} · ${formatFileSize(file.size)}` : undefined}
      size="wide"
      busy={deleting}
      footer={
        file ? (
          <FormDrawerFooter
            onCancel={onClose}
            cancelLabel="关闭"
            busy={deleting}
            left={
              <Button tone="danger" icon="delete" disabled={deleting} onClick={() => onRequestDelete(file)}>
                删除
              </Button>
            }
            extra={
              <>
                <Button
                  icon="copy-link"
                  disabled={c || deleting}
                  tooltip={c ? "受限素材不能复制外链" : undefined}
                  onClick={() => onCopyUrl(file)}
                >
                  复制外链
                </Button>
                <Button
                  variant="primary"
                  icon="wallpaper"
                  disabled={!r || deleting}
                  tooltip={
                    c
                      ? "受限素材不能设为壁纸"
                      : isMediaType(file.type)
                        ? undefined
                        : "仅图片或视频素材可设为壁纸"
                  }
                  onClick={() => onUseAsWallpaper(file)}
                >
                  设为壁纸
                </Button>
              </>
            }
          />
        ) : null
      }
      onClose={onClose}
    >
      {file ? (
        <div className="admin-form-stack">
          <div className="fm-preview-media">
            {!c && file.type === "image" && file.url ? (
              <img src={file.url} alt={file.name} />
            ) : !c && file.type === "video" && file.url ? (
              <video src={file.url} controls preload="metadata" playsInline />
            ) : (
              <I_1
                name={c ? "shield-x" : fileTypeIcon(file.type)}
                className="ds-icon-placeholder"
                tone="muted"
              />
            )}
          </div>
          <div className="surface-tile p-3">
            <KeyValueGrid items={items} />
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}
const EMPTY_SETTINGS_FORM = {
  urlPrefix: "",
  rateLimitEnabled: false,
  rateLimitPerMinute: "",
};
function SettingsDrawer({
  open,
  settings,
  settingsError,
  settingsLoading = false,
  onRetrySettings,
  onSwitchToUpload,
  onSaved,
  onClose,
}) {
  const s = settings !== null;
  const p = !!settingsError;
  const v = s && !p && !settingsLoading;
  const { draft, isDirty, setField, reset } = useDraft(EMPTY_SETTINGS_FORM, {
    active: open && s && !p,
  });
  const b = useAsyncAction();
  const { confirm, dialog } = useConfirm();
  useEffect(() => {
    if (!(!open || !settings)) {
      reset({
        urlPrefix: settings.urlPrefix,
        rateLimitEnabled: settings.rateLimitEnabled,
        rateLimitPerMinute: String(settings.rateLimitPerMinute),
      });
    }
  }, [open, settings, reset]);
  const T = useMemo(() => normalizeUrlPrefix(draft.urlPrefix), [draft.urlPrefix]);
  useEffect(() => {
    if (!isDirty || typeof window === "undefined") {
      return;
    }
    const u = (S) => {
      S.preventDefault();
      S.returnValue = "";
    };
    window.addEventListener("beforeunload", u);
    return () => window.removeEventListener("beforeunload", u);
  }, [isDirty]);
  const F = async () => {
    if (!(
      b.busy ||
      (isDirty &&
        !(await confirm({
          title: "放弃未保存的访问配置？",
          message: "离开后当前未保存的配置修改将会丢失。",
          confirmLabel: "放弃修改",
          cancelLabel: "继续编辑",
          tone: "danger",
        })))
    )) {
      onSwitchToUpload();
    }
  };
  const A = async (u) => {
    u.preventDefault();
    if (b.busy || !v) {
      return;
    }
    const S = {
      urlPrefix: normalizeUrlPrefix(draft.urlPrefix),
      rateLimitEnabled: draft.rateLimitEnabled,
      rateLimitPerMinute: clampRateLimit(draft.rateLimitPerMinute),
    };
    setField("urlPrefix", S.urlPrefix);
    setField("rateLimitPerMinute", String(S.rateLimitPerMinute));
    await b.run(
      async () => {
        await saveSettings(S);
        await onSaved(S);
      },
      {
        action: "保存访问配置",
        method: "POST",
        successMessage: "已保存访问配置",
      },
    );
  };
  return (
    <>
      <Drawer
        open={open}
        title="访问配置"
        size="normal"
        busy={b.busy}
        dirty={isDirty}
        discardTitle="放弃未保存的访问配置？"
        discardMessage="离开后当前未保存的配置修改将会丢失。"
        footer={
          <FormDrawerFooter
            onCancel={onClose}
            formId="fm-settings-form"
            submitLabel="保存配置"
            submittingLabel="正在保存"
            busy={b.busy}
            submitDisabled={!v}
          />
        }
        onClose={onClose}
      >
        <div className="admin-form-stack">
          <SubTabs
            value="settings"
            ariaLabel="公开素材抽屉切换"
            items={[
              {
                id: "upload",
                label: "上传素材",
              },
              {
                id: "settings",
                label: "访问配置",
              },
            ]}
            onChange={(u) => {
              if (u === "upload") {
                F();
              }
            }}
          />
          {settingsLoading && !s ? (
            <CA count={3} />
          ) : s ? (
            <form id="fm-settings-form" className="admin-form-stack" onSubmit={(u) => void A(u)}>
              {p ? (
                <Banner
                  tone="danger"
                  actions={
                    <Button
                      size="sm"
                      icon="refresh"
                      loading={settingsLoading}
                      onClick={() => void onRetrySettings()}
                    >
                      重新读取
                    </Button>
                  }
                >{`当前访问配置读取失败（${readErrorMessage(settingsError, "访问配置")}），下方仅展示上次读取的旧值；重新读取成功前不可保存。`}</Banner>
              ) : null}
              <FormField label="公开访问路径前缀" htmlFor="fm-url-prefix-input" hint="修改后旧外链将失效">
                <Input
                  id="fm-url-prefix-input"
                  autoComplete="off"
                  data-dialog-autofocus
                  disabled={b.busy || p}
                  placeholder="/media"
                  value={draft.urlPrefix}
                  onChange={(u) => setField("urlPrefix", u.currentTarget.value)}
                  onBlur={(u) => setField("urlPrefix", normalizeUrlPrefix(u.currentTarget.value))}
                />
              </FormField>
              <div className="surface-tile p-3 flex items-center flex-wrap gap-x-2 gap-y-1 text-xs">
                <span className="font-semibold text-theme-main">外链地址示例</span>
                <code className="admin-code">{`${T}/example.webp`}</code>
              </div>
              <div className="surface-tile p-3 flex flex-col gap-2.5">
                <SettingRow
                  title="公开访问频率保护"
                  control={
                    <Switch
                      checked={draft.rateLimitEnabled}
                      label="启用访问限流"
                      disabled={b.busy || p}
                      onChange={(u) => setField("rateLimitEnabled", u)}
                    />
                  }
                />
                <FormField label="每 IP 每分钟请求上限" htmlFor="fm-rate-limit-input" hint="范围 1–10000">
                  <NumberInput
                    id="fm-rate-limit-input"
                    min={1}
                    max={10000}
                    step={1}
                    disabled={b.busy || p || !draft.rateLimitEnabled}
                    value={draft.rateLimitPerMinute}
                    onChange={(u) => setField("rateLimitPerMinute", u.currentTarget.value)}
                    onBlur={(u) =>
                      setField("rateLimitPerMinute", String(clampRateLimit(u.currentTarget.value)))
                    }
                  />
                </FormField>
              </div>
            </form>
          ) : (
            <R_2
              error={settingsError ?? new Error("访问配置读取失败")}
              fallbackTitle="访问配置读取失败"
              reason="未读取到当前真实配置，为避免覆盖已有外链前缀或限流规则，请重试后再编辑保存"
              onRetry={() => void onRetrySettings()}
              size="compact"
            />
          )}
        </div>
      </Drawer>
      {dialog}
    </>
  );
}
const IDLE_PROGRESS = {
  active: false,
  loaded: 0,
  total: 0,
  percent: 0,
};
const progressStyle = (percent) => ({
  width: `${Math.max(4, percent)}%`,
});
function UploadDrawer({ open, urlPrefix, onSwitchToSettings, onUploaded, onClose }) {
  const g = useAdminBootstrap();
  const ref = useRef(null);
  const [r, s] = useState(null);
  const [p, v] = useState("");
  const [h, L] = useState(false);
  const [N, E] = useState("");
  const [b, w] = useState(IDLE_PROGRESS);
  const x = useAsyncAction();
  const { confirm, dialog } = useConfirm();
  const A = () => {
    s(null);
    v("");
    E("");
    if (ref.current) {
      ref.current.value = "";
    }
  };
  useEffect(() => {
    if (!open) {
      L(false);
      w(IDLE_PROGRESS);
      A();
    }
  }, [open]);
  const dirty = open && (r !== null || p.trim().length > 0);
  useEffect(() => {
    if (!dirty || typeof window === "undefined") {
      return;
    }
    const o = (m) => {
      m.preventDefault();
      m.returnValue = "";
    };
    window.addEventListener("beforeunload", o);
    return () => window.removeEventListener("beforeunload", o);
  }, [dirty]);
  const S = async () => {
    if (!x.busy) {
      if (dirty) {
        if (
          !(await confirm({
            title: "放弃尚未上传的素材？",
            message: "离开后当前已选文件与自定义文件名将会丢失。",
            confirmLabel: "放弃修改",
            cancelLabel: "继续编辑",
            tone: "danger",
          }))
        ) {
          return;
        }
        A();
      }
      onSwitchToSettings();
    }
  };
  const z = useMemo(() => p.trim() || r?.name || "example.webp", [p, r]);
  const U = (o) => {
    s(o);
    E((o && uploadError(o, p)) || "");
  };
  const onDrop = (o) => {
    o.preventDefault();
    L(false);
    if (x.busy) {
      return;
    }
    const m = o.dataTransfer?.files;
    if (m && m.length > 0) {
      U(m[0]);
    }
  };
  const k = async (o) => {
    o.preventDefault();
    if (x.busy) {
      return;
    }
    const m = uploadError(r, p);
    if (m) {
      E(m);
      n_1(m, "warning");
      return;
    }
    if (r) {
      E("");
      w({
        active: true,
        loaded: 0,
        total: r.size,
        percent: 0,
      });
      try {
        await x.run(
          async () => {
            const I = await uploadWithProgress(r, p, g.viewer.csrfToken, (D) => w(D));
            A();
            await onUploaded(I);
          },
          {
            action: "上传素材",
            method: "POST",
            successMessage: "已上传素材",
          },
        );
      } finally {
        w(IDLE_PROGRESS);
      }
    }
  };
  return (
    <>
      <Drawer
        open={open}
        title="上传公开素材"
        size="normal"
        busy={x.busy}
        dirty={dirty}
        discardTitle="放弃尚未上传的素材？"
        discardMessage="离开后当前已选文件与自定义文件名将会丢失。"
        footer={
          <FormDrawerFooter
            onCancel={onClose}
            formId="fm-upload-form"
            submitLabel="上传素材"
            submittingLabel="正在上传"
            submitIcon="upload"
            busy={x.busy}
          />
        }
        onClose={onClose}
      >
        <div className="admin-form-stack">
          <SubTabs
            value="upload"
            ariaLabel="公开素材抽屉切换"
            items={[
              {
                id: "upload",
                label: "上传素材",
              },
              {
                id: "settings",
                label: "访问配置",
              },
            ]}
            onChange={(o) => {
              if (o === "settings") {
                S();
              }
            }}
          />
          <form id="fm-upload-form" className="admin-form-stack" onSubmit={(o) => void k(o)}>
            <FormField
              label="选择媒体文件"
              htmlFor="fm-upload-file-input"
              hint="支持 JPG、PNG、WebP、GIF、SVG、MP4、WebM、MOV，可拖拽至此"
              error={N || undefined}
            >
              <input
                ref={ref}
                id="fm-upload-file-input"
                type="file"
                accept={accept}
                className="admin-sr-only"
                disabled={x.busy}
                onChange={(o) => U(o.currentTarget.files?.[0] ?? null)}
              />
              <div
                className="fm-dropzone"
                data-dragover={h ? "true" : undefined}
                onDragOver={(o) => {
                  o.preventDefault();
                  if (!x.busy) {
                    L(true);
                  }
                }}
                onDragLeave={() => L(false)}
                onDrop={onDrop}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Button
                    size="sm"
                    icon="upload"
                    data-dialog-autofocus
                    disabled={x.busy}
                    onClick={() => ref.current?.click()}
                  >
                    选择文件
                  </Button>
                  <span
                    className="min-w-0 flex-1 truncate text-13 text-theme-secondary"
                    data-tooltip={r ? `${r.name}（${formatFileSize(r.size)}）` : undefined}
                  >
                    {r ? `${r.name}（${formatFileSize(r.size)}）` : "未选择文件"}
                  </span>
                </div>
              </div>
            </FormField>
            <FormField
              label="保存文件名"
              htmlFor="fm-upload-name-input"
              hint={
                <span>
                  外链路径预览：
                  <code className="admin-code">{`${urlPrefix}/${z}`}</code>
                </span>
              }
            >
              <Input
                id="fm-upload-name-input"
                autoComplete="off"
                disabled={x.busy}
                value={p}
                placeholder="留空则沿用原文件名"
                onChange={(o) => {
                  const value = o.currentTarget.value;
                  v(value);
                  if (r) {
                    E(uploadError(r, value) || "");
                  }
                }}
              />
            </FormField>
            {b.active ? (
              <div
                className="surface-tile px-3 py-2.5 flex flex-col gap-1.5"
                role="status"
                aria-live="polite"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-theme-secondary tabular-nums">
                  <span>{`正在上传（${b.percent}%）`}</span>
                  <span>{`${formatFileSize(b.loaded)} / ${formatFileSize(b.total)}`}</span>
                </div>
                <div className="fm-progress-track">
                  <div className="fm-progress-fill" style={progressStyle(b.percent)} />
                </div>
              </div>
            ) : null}
            <Banner tone="warning" role="status">
              上传后可通过外链公开访问，请勿上传含凭据或隐私的文件
            </Banner>
          </form>
        </div>
      </Drawer>
      {dialog}
    </>
  );
}
const length = 5;
function FileManagementPage(e) {
  const [a] = useState(() => readInitialPageData());
  const i = useRef(a ? null : pendingPageData());
  const l = useMemo(() => {
    if (Array.isArray(a?.files)) {
      return a.files;
    }
    return null;
  }, [a]);
  const d = useMemo(() => {
    if (a?.settings) {
      return toSettings(a.settings, l ?? []);
    }
    return null;
  }, [a, l]);
  const [g, c] = useState(0);
  const [r, s] = useState(null);
  const [p, v] = useState("all");
  const [h, L] = useState("");
  const [N, E] = useState("mtime-desc");
  const [b, w] = useState(false);
  const [x, T] = useState(false);
  const [F, A] = useState("");
  const [u, S] = useState(() => new Set());
  const z = useAsyncAction();
  const { confirm, dialog } = useConfirm();
  const k = useQuery(
    async (n) => {
      if (g === 0 && i.current) {
        const f = await i.current.catch(() => null);
        if (f && Array.isArray(f.files)) {
          return f.files;
        }
      }
      return fetchFiles(n);
    },
    [g],
    {
      enabled: !a || g > 0,
      keepPrevious: true,
    },
  );
  const o = useQuery(
    async (n) => {
      if (g === 0 && i.current) {
        const f = await i.current.catch(() => null);
        if (f?.settings) {
          return toSettings(f.settings, f.files ?? []);
        }
      }
      return fetchSettings(n);
    },
    [g],
    {
      enabled: !d || g > 0,
      keepPrevious: true,
    },
  );
  const m = k.data ?? l ?? [];
  const I = !!a || k.data !== undefined;
  const countLoading = !I && !k.error;
  const Re = useEmerge(countLoading);
  const M = r ?? o.data ?? d;
  const settingsError = o.error ?? (M ? null : (a?.settingsError ?? null));
  const loading = k.loading || o.loading;
  const Y = useCallback(() => {
    s(null);
    i.current = null;
    k.reload();
    o.reload({
      keepError: !!M,
    });
  }, [k.reload, M, o.reload]);
  const Z = useMemo(() => countByType(m), [m]);
  const fe = useMemo(() => m.filter(isUnavailable).length, [m]);
  const he = useMemo(() => filterAndSortFiles(m, p, h, N), [m, p, h, N]);
  const file = useMemo(() => {
    if (F) {
      return m.find((n) => n.name === F) ?? null;
    }
    return null;
  }, [m, F]);
  const We = p !== "all" || h.trim().length > 0;
  const be = useCallback(async (n) => {
    const f = absoluteUrl(n.url);
    if (!f || isUnavailable(n)) {
      n_1("受限素材不能复制外链", "warning");
      return;
    }
    const P = await c_1(f, null);
    n_1(P ? "已复制外链" : "复制失败，请手动复制", P ? "success" : "error");
  }, []);
  const onUseAsWallpaper = useCallback((n) => {
    if (!n.url || isUnavailable(n)) {
      n_1("受限素材不能设为壁纸", "warning");
      return;
    }
    if (!isMediaType(n.type)) {
      n_1("仅图片或视频素材可设为壁纸", "warning");
      return;
    }
    if (!rememberWallpaperSelection(n)) {
      n_1("无法带入个性化壁纸设置", "error");
      return;
    }
    const f = "/admin/personalization#wallpaper";
    if (isSpaHref("/admin/personalization")) {
      navigate(f);
    } else {
      window.location.assign(f);
    }
  }, []);
  const ve = useCallback(
    async (n) => {
      if (!(
        z.busy ||
        !(await confirm({
          title: "删除公开素材？",
          message: `将删除素材「${n.name}」，引用该外链的页面或壁纸将无法加载此文件`,
          confirmLabel: "删除素材",
          cancelLabel: "取消",
          tone: "danger",
        }))
      )) {
        await z.run(
          async () => {
            await deleteFile(n.name);
            if (F === n.name) {
              A("");
            }
            invalidatePageData("/admin/file-management");
            c((P) => P + 1);
          },
          {
            action: "删除素材",
            method: "DELETE",
            successMessage: "已删除素材",
          },
        );
      }
    },
    [confirm, z, F],
  );
  const Ge = fe > 0 ? `共 ${m.length} 项（受限 ${fe} 项）` : `共 ${m.length} 项`;
  const urlPrefix = M?.urlPrefix || guessUrlPrefix(m) || DEFAULT_URL_PREFIX;
  return (
    <div className="admin-entry-stack min-w-0" data-admin-page-view="file-management">
      <PageHeader
        title="公开素材"
        badge={
          countLoading ? (
            <span className="ds-skel-inline fm-subtitle-skel" aria-hidden="true" />
          ) : (
            <div className="inline-flex items-center flex-wrap gap-1.5 text-xs text-theme-secondary">
              <span>外链前缀</span>
              <code className="admin-code max-w-64 truncate inline-block align-middle">
                {M ? M.urlPrefix : guessUrlPrefix(m) || "未读取"}
              </code>
              <span>·</span>
              <span>{Ge}</span>
            </div>
          )
        }
        actions={
          <>
            <Button icon="refresh" loading={loading} onClick={Y}>
              刷新
            </Button>
            <Button
              icon="route"
              onClick={() => {
                w(false);
                T(true);
              }}
            >
              访问配置
            </Button>
            <Button
              variant="primary"
              icon="upload"
              onClick={() => {
                T(false);
                w(true);
              }}
            >
              上传素材
            </Button>
          </>
        }
      />
      <Card padded={false}>
        <div className="admin-card-toolbar flex items-center justify-between flex-wrap gap-x-4 gap-y-2.5">
          <SubTabs
            value={p}
            ariaLabel="素材类型筛选"
            transition
            items={[
              {
                id: "all",
                label: "全部",
                count: I ? Z.all : undefined,
                countLoading,
              },
              {
                id: "image",
                label: "图片",
                count: I ? Z.image : undefined,
                countLoading,
              },
              {
                id: "video",
                label: "视频",
                count: I ? Z.video : undefined,
                countLoading,
              },
            ]}
            onChange={v}
          />
          {I && k.error ? <CB_2 note="failed" subject="公开素材" onRetry={Y} /> : null}
        </div>
        <div className="admin-card-toolbar">
          <ListToolbar
            search={h}
            onSearchChange={L}
            searchPlaceholder="搜索文件名或格式"
            searchAriaLabel="搜索公开素材"
            filters={
              <Select
                size="sm"
                className="fm-sort-select"
                ariaLabel="排序方式"
                value={N}
                options={[
                  {
                    value: "mtime-desc",
                    label: "最新上传",
                  },
                  {
                    value: "name-asc",
                    label: "按文件名",
                  },
                  {
                    value: "size-desc",
                    label: "按文件大小",
                  },
                ]}
                onChange={(n) => E(n)}
              />
            }
          />
        </div>
        <TabPanel tabKey={p} className="p-3 sm:p-4">
          {countLoading ? (
            <div className="fm-gallery" aria-busy="true">
              {Array.from(
                {
                  length,
                },
                (n, f) => (
                  <div className="fm-skel-card" aria-hidden="true" key={f}>
                    <span className="ds-skel-inline fm-skel-thumb" />
                    <div className="flex flex-col gap-1 flex-1 min-w-0 px-3 py-2.5">
                      <span className="ds-skel-inline fm-skel-line fm-skel-line--title" />
                      <span className="ds-skel-inline fm-skel-line fm-skel-line--meta" />
                    </div>
                    <div className="flex items-center justify-between gap-1.5 px-2 py-1.5 border-t border-theme-light mt-auto">
                      <div className="flex items-center gap-1.5">
                        <span className="ds-skel-inline fm-skel-action" data-shape="control" />
                        <span className="ds-skel-inline fm-skel-action" data-shape="control" />
                      </div>
                      <span className="ds-skel-inline fm-skel-action-sq" data-shape="control" />
                    </div>
                  </div>
                ),
              )}
            </div>
          ) : !I && k.error ? (
            <R_2
              error={k.error}
              fallbackTitle="公开素材加载失败"
              reason={readErrorMessage(k.error, "公开素材列表")}
              onRetry={Y}
            />
          ) : he.length === 0 ? (
            We ? (
              <EmptyState
                kind="empty"
                title="没有匹配的公开素材"
                action={{
                  label: "清除筛选",
                  onClick: () => {
                    v("all");
                    L("");
                  },
                }}
              />
            ) : (
              <EmptyState
                kind="empty"
                title="暂无公开素材"
                action={{
                  label: "上传素材",
                  onClick: () => w(true),
                }}
              />
            )
          ) : (
            <div className={`fm-gallery${Re ? " ds-value-emerge" : ""}`}>
              {he.map((n, f) => {
                const disabled = isUnavailable(n);
                const je = !disabled && isMediaType(n.type);
                const qe = fileExtLabel(n);
                const Ve = fileTypeLabel(n.type);
                const we = `${formatFileSize(n.size)} · ${Ve} · ${formatModifiedTime(n.mtime)}`;
                const tooltip = disabled
                  ? "受限素材不能设为壁纸"
                  : isMediaType(n.type)
                    ? undefined
                    : "仅图片或视频素材可设为壁纸";
                const Je = u.has(n.name);
                return (
                  <article
                    className="fm-media-card"
                    data-active={file?.name === n.name ? "true" : undefined}
                    data-blocked={disabled ? "true" : undefined}
                    key={n.name}
                  >
                    <button
                      type="button"
                      className="fm-preview-trigger"
                      aria-label={`查看 ${n.name}`}
                      onClick={() => A(n.name)}
                    >
                      <div className="fm-thumb">
                        {!disabled && n.type === "image" && n.url ? (
                          <>
                            <img
                              className="fm-thumb-backdrop"
                              src={n.url}
                              alt=""
                              aria-hidden="true"
                              loading={f < 8 ? undefined : "lazy"}
                              decoding="async"
                            />
                            <img
                              className="fm-thumb-fg"
                              src={n.url}
                              alt={n.name}
                              data-cover={Je ? "true" : undefined}
                              loading={f < 8 ? undefined : "lazy"}
                              decoding="async"
                              onLoad={(Ke) => {
                                const Ke_currentTarget = Ke.currentTarget;
                                if (!Ke_currentTarget.naturalWidth || !Ke_currentTarget.naturalHeight) {
                                  return;
                                }
                                const xe = Ke_currentTarget.naturalWidth / Ke_currentTarget.naturalHeight;
                                if (xe >= 1.25 && xe <= 2.15) {
                                  S((ee) => {
                                    if (ee.has(n.name)) {
                                      return ee;
                                    }
                                    return new Set(ee).add(n.name);
                                  });
                                }
                              }}
                            />
                          </>
                        ) : !disabled && n.type === "video" && n.url ? (
                          <video className="fm-thumb-fg" src={n.url} muted preload="metadata" playsInline />
                        ) : (
                          <I_1
                            name={disabled ? "shield-x" : fileTypeIcon(n.type)}
                            className="ds-icon-placeholder"
                            tone="muted"
                          />
                        )}
                        <span className="fm-format-tag">{qe}</span>
                      </div>
                      <div className="flex flex-col gap-1 flex-1 min-w-0 px-3 py-2.5">
                        <h3 className="fm-card-name" data-tooltip={n.name}>
                          {n.name}
                        </h3>
                        <div className="flex items-center gap-1.5 min-w-0 text-xs text-theme-secondary leading-snug">
                          {disabled ? (
                            <>
                              <span className="inline-flex items-center gap-1.5 text-theme-warning shrink-0">
                                <span className="admin-dot" data-tone="warning" aria-hidden="true" />
                                <span>访问受限</span>
                              </span>
                              <span>·</span>
                            </>
                          ) : null}
                          <span className="min-w-0 truncate" data-tooltip={we}>
                            {we}
                          </span>
                        </div>
                      </div>
                    </button>
                    <div
                      className="flex items-center justify-between gap-1.5 px-2 py-1.5 border-t border-theme-light mt-auto"
                      role="toolbar"
                      aria-label={`${n.name} 的操作`}
                    >
                      <div className="flex flex-wrap items-center gap-1 min-w-0">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={disabled}
                          tooltip={disabled ? "受限素材不能复制外链" : undefined}
                          onClick={() => void be(n)}
                        >
                          复制外链
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!je}
                          tooltip={tooltip}
                          onClick={() => onUseAsWallpaper(n)}
                        >
                          设为壁纸
                        </Button>
                      </div>
                      <IconButton icon="delete" label="删除素材" tone="danger" onClick={() => void ve(n)} />
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </TabPanel>
      </Card>
      <UploadDrawer
        open={b}
        urlPrefix={urlPrefix}
        onSwitchToSettings={() => {
          w(false);
          T(true);
        }}
        onUploaded={async (n) => {
          w(false);
          if (n?.name) {
            A(n.name);
          }
          invalidatePageData("/admin/file-management");
          c((f) => f + 1);
        }}
        onClose={() => w(false)}
      />
      <SettingsDrawer
        open={x}
        settings={M}
        settingsError={settingsError}
        settingsLoading={o.loading}
        onRetrySettings={() =>
          o.reload({
            keepError: !!M,
          })
        }
        onSwitchToUpload={() => {
          T(false);
          w(true);
        }}
        onSaved={async (n) => {
          s(n);
          T(false);
          invalidatePageData("/admin/file-management");
          c((f) => f + 1);
        }}
        onClose={() => T(false)}
      />
      <FileDetailDrawer
        file={file}
        deleting={z.busy}
        onCopyUrl={(n) => void be(n)}
        onUseAsWallpaper={onUseAsWallpaper}
        onRequestDelete={(n) => void ve(n)}
        onClose={() => A("")}
      />
      {dialog}
    </div>
  );
}
export function prefetch(e, a) {
  return fetchFilesAndSettings().catch(() => null);
}
export { FileManagementPage as default, prefetch as prefetchFileManagementData };
