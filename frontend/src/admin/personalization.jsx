import { HttpError as H, apiFetch as r_1, describeRequestError as d_1 } from "../app/http";
import {
  apiGet,
  apiPost,
  formatBytesOr,
  Switch,
  IconButton,
  Select,
  SegmentedControl,
  Drawer,
  Input,
  Button,
  useAsyncAction,
  Banner,
  Badge,
  useDraft,
  FormDrawerFooter,
  useQuery,
  readErrorMessage,
  formatDateTime,
  Textarea,
  useConfirm,
  SettingsLayout,
  SettingsSection,
  SettingsGrid,
  SettingsCell,
  ConfirmDialog,
} from "./admin-core";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Icon as I_2 } from "../app/Icon";
import { useAdminLocation, readInitialPageData, pendingPageData, addLeaveGuard } from "./admin-router";
import { toast as n_2, saveThemeCache as c } from "../app/ui-core";
import {
  COLOR_PRESETS as B,
  themeStore as t_2,
  LOGO_BLACK_URL as l_2,
  LOGO_WHITE_URL as b,
} from "../app/runtime";
import { StateLines as CA_2, StateView as S_2 } from "../app/State";
import { ColorPicker, SIDEBAR_STATE_KEY, useAdminBootstrap, BOOTSTRAP_CHANGED_EVENT } from "./admin";
import "../app/format";
import "../app/shared-utils";
import "../app/traffic-libs";
import "../app/shared-libs";
const WALLPAPER_TEST_ERRORS = {
  "private-dns": "测试失败：域名解析到内网地址，保存壁纸设置后再试",
  "upstream-cert": "测试失败：壁纸源证书未通过校验（自签、过期或与地址不符）",
  "private-redirect": "测试失败：地址跳转到了内网地址",
  "private-reserved": "测试失败：不能访问链路本地、云元数据等保留地址",
  "lan-demo": "测试失败：公开演示环境不能访问内网地址",
  "lan-not-verified": "测试失败：无法确认请求来自本站后台，刷新页面后重试",
};
async function fetchPersonalization(t) {
  const a = await apiGet("/api/admin/personalization", {
    signal: t,
    fallbackError: "读取个性化设置失败",
  });
  if (!a || !a.settings) {
    throw new H("读取个性化设置失败", 200, a, "GET");
  }
  return a;
}
async function savePersonalization(t) {
  await apiPost(
    "/api/admin/personalization",
    {
      personalization: t,
    },
    {
      fallbackError: "保存设置失败",
    },
  );
}
async function saveViewSettings(t) {
  await apiPost(
    "/api/admin/personalization",
    {
      personalization: t,
      action: "reset",
    },
    {
      fallbackError: "恢复默认失败",
    },
  );
}
async function saveSiteName(name) {
  await apiPost(
    "/admin/setting",
    {
      site: {
        name,
      },
    },
    {
      fallbackError: "保存站点名称失败",
    },
  );
}
function sameOriginWallpaperUrl(t, a) {
  if (a === "random-api" || typeof window === "undefined" || !window.location?.origin) {
    return null;
  }
  try {
    const l = new URL(t, window.location.origin);
    if (
      l.origin === window.location.origin &&
      l.pathname !== "/api/wallpaper-proxy" &&
      (l.protocol === "http:" || l.protocol === "https:")
    ) {
      return l.toString();
    }
  } catch {
    return null;
  }
  return null;
}
async function testWallpaperUrl(url, sourceMode, csrfToken) {
  const n = url.trim();
  if (!n) {
    return {
      ok: false,
      message: "先填写壁纸地址",
      tone: "warning",
    };
  }
  if (/^file:/i.test(n)) {
    return {
      ok: false,
      message: "不支持 file:// 本地文件，本机图片可在素材库上传",
      tone: "warning",
    };
  }
  const o = sameOriginWallpaperUrl(n, sourceMode);
  const v =
    o ||
    `/api/wallpaper-proxy?u=${encodeURIComponent(n)}${sourceMode === "random-api" ? "&mode=random-api" : ""}`;
  const headers = o
    ? {
        "Cache-Control": "no-cache",
      }
    : {
        Range: "bytes=0-1",
        "Cache-Control": "no-cache",
        ...(csrfToken
          ? {
              "X-CSRF-Token": csrfToken,
            }
          : {}),
      };
  const r = await r_1(v, {
    method: "HEAD",
    headers,
  });
  if (r.status === 413) {
    return {
      ok: false,
      message: "测试失败：文件超过上限（图片 8 MB，视频 30 MB）",
    };
  }
  if (r.status === 415) {
    return {
      ok: false,
      message: "测试失败：不是图片或视频",
    };
  }
  const m = r.headers.get("X-Wallpaper-Proxy-Error") || "";
  if (m && WALLPAPER_TEST_ERRORS[m]) {
    return {
      ok: false,
      message: WALLPAPER_TEST_ERRORS[m],
    };
  }
  if (r.status === 403) {
    return {
      ok: false,
      message: "测试失败：地址被拒绝",
    };
  }
  if (!r.ok && r.status !== 206) {
    return {
      ok: false,
      message: `测试失败：HTTP ${r.status}`,
    };
  }
  const d = (r.headers.get("content-type") || "").split(";")[0]?.trim() || "";
  const g = d.toLowerCase();
  if (o && !g.startsWith("image/") && !g.startsWith("video/")) {
    return {
      ok: false,
      message: "测试失败：不是图片或视频",
    };
  }
  const y = d || "未知类型";
  const f = r.headers.get("content-length");
  const c = f && !Number.isNaN(Number(f)) ? formatBytesOr(Number(f)) : "未知大小";
  return {
    ok: true,
    message: `可用：${y}，${c}`,
  };
}
async function fetchPublicFiles(t) {
  const a = await apiGet("/api/admin/public-files", {
    signal: t,
    fallbackError: "读取公开素材列表失败",
  });
  if (!Array.isArray(a)) {
    throw new H("读取公开素材列表失败", 200, a, "GET");
  }
  return a;
}
async function uploadPublicFile(t, a, signal) {
  const formData = new FormData();
  formData.append("file", t);
  if (a && a.trim()) {
    formData.append("filename", a.trim());
  }
  return (
    (await apiPost("/api/admin/public-files/upload", formData, {
      signal,
      fallbackError: "上传素材失败",
    })) ?? null
  );
}
const FIELD_LABEL_CLASS =
  "inline-flex items-center min-h-6 text-theme-secondary text-xs font-semibold leading-tight";
const SLIDER_LABEL_CLASS = "text-theme-secondary text-xs font-medium shrink-0";
const SLIDER_VALUE_CLASS = "text-theme-accent text-xs font-semibold tabular-nums text-right min-w-9";
const SUBSECTION_CLASS = "flex flex-col gap-3 px-3.5 py-3 border-t border-theme-light";
function Field({ label, action, tile = false, children }) {
  return (
    <div className={`flex flex-col gap-2 min-w-0${tile ? " surface-tile p-3.5" : ""}`}>
      {action ? (
        <div className="flex items-center justify-between flex-wrap gap-2">
          <span className={FIELD_LABEL_CLASS}>{label}</span>
          {action}
        </div>
      ) : (
        <div className={FIELD_LABEL_CLASS}>{label}</div>
      )}
      {children}
    </div>
  );
}
function SettingRow({
  title,
  desc,
  error,
  tooltip,
  icon,
  lead,
  htmlFor,
  control,
  sub = false,
  disabled = false,
  className = "",
  controlClassName = "",
  rootProps,
}) {
  const CC = htmlFor ? "label" : "div";
  return (
    <div
      className={`pz-row${sub ? " sm:ml-3" : ""}${className ? ` ${className}` : ""}`}
      data-disabled={disabled ? "true" : undefined}
      {...rootProps}
    >
      <CC
        className="flex items-center gap-2.5 min-w-0 flex-[1_1_180px]"
        {...(htmlFor
          ? {
              htmlFor,
            }
          : {})}
      >
        {lead ??
          (icon ? (
            <span
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-theme-card border border-theme-light shrink-0"
              aria-hidden="true"
            >
              <I_2 name={icon} size="base" tone="muted" />
            </span>
          ) : null)}
        <span className="flex flex-col gap-0.5 min-w-0">
          <span className="text-theme-main text-13 font-semibold leading-snug" data-tooltip={tooltip}>
            {title}
          </span>
          {error ? (
            <span className="admin-field-error">{error}</span>
          ) : desc ? (
            <span className="text-theme-secondary text-xs leading-snug break-words">{desc}</span>
          ) : null}
        </span>
      </CC>
      {control ? (
        <div
          className={`pz-row-control inline-flex items-center gap-2 shrink-0 max-w-full${controlClassName ? ` ${controlClassName}` : ""}`}
        >
          {control}
        </div>
      ) : null}
    </div>
  );
}
function InlineSwitch({ label, text, tooltip, checked, disabled, onChange }) {
  return (
    <label className="inline-flex items-center gap-2 text-theme-main text-xs font-medium cursor-pointer">
      <Switch label={label} checked={checked} disabled={disabled} onChange={onChange} />
      <span data-tooltip={tooltip}>{text}</span>
    </label>
  );
}
function SliderRow({ label, ariaLabel, min, max, step, value, display, onChange }) {
  return (
    <label className="grid grid-cols-[68px_minmax(0,1fr)_44px] items-center gap-2">
      <span className={SLIDER_LABEL_CLASS}>{label}</span>
      <input
        type="range"
        className="pz-range pz-range--full"
        aria-label={ariaLabel ?? label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(m) => onChange(Number(m.target.value))}
      />
      <output className={SLIDER_VALUE_CLASS}>{display}</output>
    </label>
  );
}
function MoveButtons({ index, total, label, onMove }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      <IconButton
        icon="move-up"
        iconSize="xs"
        label={`上移${label}`}
        tooltip="上移"
        disabled={index <= 0}
        onClick={() => onMove(index, index - 1)}
      />
      <IconButton
        icon="move-down"
        iconSize="xs"
        label={`下移${label}`}
        tooltip="下移"
        disabled={index >= total - 1}
        onClick={() => onMove(index, index + 1)}
      />
    </span>
  );
}
const VIEW_OPTIONS = [
  {
    value: "",
    label: "跟随默认视图",
  },
  {
    value: "card",
    label: "卡片",
  },
  {
    value: "list",
    label: "列表",
  },
];
const DEVICE_VIEW_FIELDS = [
  {
    key: "desktopView",
    title: "电脑端",
    ariaLabel: "电脑端默认视图",
  },
  {
    key: "mobileView",
    title: "手机端",
    ariaLabel: "手机端默认视图",
  },
];
const SORT_DIRECTIONS = [
  {
    value: "desc",
    label: "降序",
  },
  {
    value: "asc",
    label: "升序",
  },
];
const SORT_FIELDS = [
  {
    value: "aggregate",
    label: "综合",
  },
  {
    value: "isp",
    label: "三网",
  },
];
const NETWORK_FIELDS = [
  {
    key: "latency",
    title: "延迟",
    label: "显示延迟",
  },
  {
    key: "packetLoss",
    title: "丢包率",
    label: "显示丢包率",
  },
];
const CARD_FIELDS = [
  {
    key: "expireTime",
    title: "到期时间",
    label: "显示到期时间",
  },
  {
    key: "uptime",
    title: "在线时长",
    label: "显示在线时长",
  },
  {
    key: "resourceValues",
    title: "资源数值",
    label: "显示资源数值",
    tooltip: "在进度条旁显示 CPU、内存、硬盘的具体数值",
  },
];
const CARD_STYLES = [
  {
    value: "framed",
    label: "一体",
  },
  {
    value: "split",
    label: "分行",
  },
];
const CARD_GLASS_OPTIONS = [
  {
    value: "auto",
    label: "跟随毛玻璃",
  },
  {
    value: "on",
    label: "常开",
  },
  {
    value: "off",
    label: "关闭",
  },
];
const TRAFFIC_UNITS = [
  {
    value: "bits",
    label: "Mbps",
  },
  {
    value: "bytes",
    label: "MB/s",
  },
];
function FieldsDrawer({ open, settings, sortOptions, onClose, onUpdate }) {
  const { viewSettings, homeFieldVisibility } = settings;
  const r = homeFieldVisibility.latency || homeFieldVisibility.packetLoss;
  const m = (key, g) =>
    onUpdate((y) => ({
      ...y,
      homeFieldVisibility: {
        ...y.homeFieldVisibility,
        [key]: g,
      },
    }));
  return (
    <Drawer open={open} title="服务器列表" size="normal" onClose={onClose}>
      <div className="admin-form-stack">
        <Field label="分设备视图">
          <div className="pz-rows">
            {DEVICE_VIEW_FIELDS.map((d) => (
              <SettingRow
                title={d.title}
                control={
                  <Select
                    size="sm"
                    ariaLabel={d.ariaLabel}
                    value={viewSettings[d.key]}
                    options={VIEW_OPTIONS}
                    onChange={(g) =>
                      onUpdate((y) => ({
                        ...y,
                        viewSettings: {
                          ...y.viewSettings,
                          [d.key]: g,
                        },
                      }))
                    }
                  />
                }
                key={d.key}
              />
            ))}
          </div>
        </Field>
        <Field label="排序">
          <div className="pz-rows">
            <SettingRow
              title="访客默认排序"
              tooltip="访客自行调整后以访客本机设置为准"
              control={
                <Select
                  size="sm"
                  ariaLabel="访客默认排序"
                  value={viewSettings.defaultSort.type}
                  options={sortOptions.map((d) => ({
                    value: d.type,
                    label: d.label,
                  }))}
                  onChange={(type) =>
                    onUpdate((g) => ({
                      ...g,
                      viewSettings: {
                        ...g.viewSettings,
                        defaultSort: {
                          ...g.viewSettings.defaultSort,
                          type,
                        },
                      },
                    }))
                  }
                />
              }
            />
            <SettingRow
              title="排序方向"
              control={
                <SegmentedControl
                  size="sm"
                  ariaLabel="排序方向"
                  value={viewSettings.defaultSort.direction}
                  options={SORT_DIRECTIONS}
                  onChange={(direction) =>
                    onUpdate((g) => ({
                      ...g,
                      viewSettings: {
                        ...g.viewSettings,
                        defaultSort: {
                          ...g.viewSettings.defaultSort,
                          direction,
                        },
                      },
                    }))
                  }
                />
              }
            />
            <SettingRow
              title="离线节点排到最后"
              control={
                <Switch
                  label="离线节点排到最后"
                  checked={settings.nodesStatus.offlineNodesLast}
                  onChange={(offlineNodesLast) =>
                    onUpdate((g) => ({
                      ...g,
                      nodesStatus: {
                        ...g.nodesStatus,
                        offlineNodesLast,
                      },
                    }))
                  }
                />
              }
            />
          </div>
        </Field>
        <Field label="卡片字段">
          <div className="pz-rows">
            {NETWORK_FIELDS.map((d) => (
              <SettingRow
                title={d.title}
                control={
                  <Switch
                    label={d.label}
                    checked={homeFieldVisibility[d.key]}
                    onChange={(g) => m(d.key, g)}
                  />
                }
                key={d.key}
              />
            ))}
            <SettingRow
              sub
              disabled={!r}
              title="默认网络读数"
              tooltip="访客自行切换后以访客本机设置为准"
              desc={r ? undefined : "需先开启延迟或丢包率"}
              control={
                <SegmentedControl
                  size="sm"
                  ariaLabel="默认网络读数"
                  value={viewSettings.defaultNetwork}
                  options={SORT_FIELDS.map((d) => ({
                    ...d,
                    disabled: !r,
                  }))}
                  onChange={(d) =>
                    onUpdate((g) => ({
                      ...g,
                      viewSettings: {
                        ...g.viewSettings,
                        defaultNetwork: d,
                      },
                    }))
                  }
                />
              }
            />
            <SettingRow
              sub
              disabled={!r}
              title="三网显示线路"
              tooltip="首页三网卡片与列表同行展示各网回程线路标签（如 CN2 GIA / 9929 / CMIN2）"
              desc={r ? "三网模式下同行显示回程线路名称" : "需先开启延迟或丢包率"}
              control={
                <Switch
                  label="三网显示线路"
                  checked={viewSettings.showIspRoutes}
                  disabled={!r}
                  onChange={(d) =>
                    onUpdate((g) => ({
                      ...g,
                      viewSettings: {
                        ...g.viewSettings,
                        showIspRoutes: d,
                      },
                    }))
                  }
                />
              }
            />
            {CARD_FIELDS.map((d) => (
              <SettingRow
                title={d.title}
                tooltip={d.tooltip}
                control={
                  <Switch
                    label={d.label}
                    checked={homeFieldVisibility[d.key]}
                    onChange={(g) => m(d.key, g)}
                  />
                }
                key={d.key}
              />
            ))}
          </div>
        </Field>
        <Field label="显示方式">
          <div className="pz-rows">
            <SettingRow
              title="列表样式"
              tooltip="一体时各行在同一张卡片内，分行时每行独立成卡"
              control={
                <SegmentedControl
                  size="sm"
                  ariaLabel="列表样式"
                  value={viewSettings.listStyle}
                  options={CARD_STYLES}
                  onChange={(d) =>
                    onUpdate((g) => ({
                      ...g,
                      viewSettings: {
                        ...g.viewSettings,
                        listStyle: d,
                      },
                    }))
                  }
                />
              }
            />
            <SettingRow
              title="数字衬底"
              tooltip="为延迟、丢包数字增加底色衬底，壁纸下更易读"
              control={
                <SegmentedControl
                  size="sm"
                  ariaLabel="数字衬底"
                  value={settings.networkStatus.metricPill}
                  options={CARD_GLASS_OPTIONS}
                  onChange={(metricPill) =>
                    onUpdate((g) => ({
                      ...g,
                      networkStatus: {
                        ...g.networkStatus,
                        metricPill,
                      },
                    }))
                  }
                />
              }
            />
            <SettingRow
              title="网速单位"
              tooltip="Mbps 按位计，MB/s 按字节计"
              control={
                <SegmentedControl
                  size="sm"
                  ariaLabel="网速单位"
                  value={settings.speedUnit}
                  options={TRAFFIC_UNITS}
                  onChange={(speedUnit) =>
                    onUpdate((g) => ({
                      ...g,
                      speedUnit,
                    }))
                  }
                />
              }
            />
          </div>
        </Field>
      </div>
    </Drawer>
  );
}
const WALLPAPER_SELECTION_KEY = "nodelux_file_management_wallpaper_selection";
const MAX_CUSTOM_CSS_BYTES = 128 * 1024;
const MAX_CUSTOM_LINKS = 5;
const MAX_FOOTER_TEXT = 500;
const MAX_LINK_TEXT = 30;
const maxLength = 24;
const MAX_NAV_LINKS = 5;
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const REFERRAL_CODE_RE = /^[A-Za-z0-9_-]{3,24}$/;
function normalizeReferralCode(referralCode) {
  if (typeof referralCode !== "string") {
    return "";
  }
  return referralCode.trim().toUpperCase();
}
function referralCodeError(referralCode) {
  const a = referralCode.trim();
  if (a) {
    if (REFERRAL_CODE_RE.test(a)) {
      return "";
    }
    return "页脚推广码仅支持 3–24 位字母、数字、下划线或短横线";
  }
  return "";
}
const WALLPAPER_PRESETS = [
  {
    id: "starry-night",
    name: "星空",
    url: "/bgsvg/starry-night.svg",
    thumb: "/bgsvg/starry-night.svg",
  },
  {
    id: "aurora",
    name: "晨曦 / 极光",
    url: "/bgsvg/monitor-dashboard.svg",
    dayUrl: "/bgsvg/day-aurora.svg",
    nightUrl: "/bgsvg/monitor-dashboard.svg",
    thumb: "/bgsvg/monitor-dashboard.svg",
  },
  {
    id: "arch",
    name: "光影",
    url: "/bgsvg/night-arch.svg",
    dayUrl: "/bgsvg/day-arch.svg",
    nightUrl: "/bgsvg/night-arch.svg",
    thumb: "/bgsvg/night-arch.svg",
  },
  {
    id: "stream",
    name: "云脉 / 流线",
    url: "/bgsvg/deep-space.svg",
    dayUrl: "/bgsvg/day-stream.svg",
    nightUrl: "/bgsvg/deep-space.svg",
    thumb: "/bgsvg/deep-space.svg",
  },
];
const WALLPAPER_SLOTS = [
  {
    key: "day",
    label: "日间",
  },
  {
    key: "night",
    label: "夜间",
  },
  {
    key: "desktop-day",
    label: "电脑日间",
  },
  {
    key: "desktop-night",
    label: "电脑夜间",
  },
  {
    key: "mobile-day",
    label: "手机日间",
  },
  {
    key: "mobile-night",
    label: "手机夜间",
  },
];
const DRAWER_HASHES = {
  "pz-fields": "fields",
  "pz-brand": "brand",
  "pz-screen": "screen",
  "pz-wallpaper": "wallpaper",
  "pz-nav-public": "nav-public",
  "pz-nav-node": "nav-node",
  "pz-nav-admin": "nav-admin",
  "pz-footer": "footer",
  "pz-css": "advanced",
};
const SECTION_DRAWERS = {
  nodes: {
    drawer: "pz-fields",
  },
  view: {
    drawer: "pz-fields",
  },
  asset: {
    card: "pz-card-asset",
  },
  region: {
    card: "pz-card-map",
  },
  glass: {
    card: "pz-card-glass",
  },
};
function parseDrawerHash(t) {
  const a = String(t || "")
    .replace(/^#/, "")
    .trim();
  if (!a) {
    return {
      drawer: null,
      card: null,
    };
  }
  const l = SECTION_DRAWERS[a];
  if (l) {
    return {
      drawer: l.drawer ?? null,
      card: l.card ?? null,
    };
  }
  return {
    drawer: Object.keys(DRAWER_HASHES).find((o) => DRAWER_HASHES[o] === a) ?? null,
    card: null,
  };
}
function normalizeHex(t) {
  if (typeof t !== "string") {
    return "";
  }
  const a = t.trim();
  if (!a || !HEX_COLOR_RE.test(a)) {
    return "";
  }
  if (a.length === 4) {
    return `#${a[1]}${a[1]}${a[2]}${a[2]}${a[3]}${a[3]}`.toLowerCase();
  }
  return a.toLowerCase();
}
function pickAccentColor(accentColor, a) {
  return normalizeHex(accentColor) || normalizeHex(a);
}
function isValidHex(t) {
  const a = t.trim();
  return !a || HEX_COLOR_RE.test(a);
}
function brandingPreset(t) {
  const a = t || {};
  const l = normalizeHex(a.brandColor) || String(a.brandColor || "").trim();
  const n = normalizeHex(a.surfaceColor) || String(a.surfaceColor || "").trim();
  const o = normalizeHex(a.surfaceColorDark) || String(a.surfaceColorDark || "").trim();
  return (
    B.find(
      (v) =>
        normalizeHex(v.brandColor) === l &&
        normalizeHex(v.surfaceColor) === n &&
        normalizeHex(v.surfaceColorDark) === o,
    ) ?? null
  );
}
function isVideoUrl(t) {
  return /\.(mp4|webm|ogg)(\?.*)?$/i.test(t.trim());
}
function defaultFieldVisibility() {
  return {
    latency: true,
    packetLoss: true,
    expireTime: true,
    uptime: true,
    resourceValues: false,
  };
}
function normalizeFieldVisibility(homeFieldVisibility) {
  const a = homeFieldVisibility && typeof homeFieldVisibility === "object" ? homeFieldVisibility : {};
  return {
    latency: a.latency !== false,
    packetLoss: a.packetLoss !== false,
    expireTime: a.expireTime !== false,
    uptime: a.uptime !== false,
    resourceValues: a.resourceValues === true,
  };
}
function normalizeViewPair(t) {
  const a = t && typeof t === "object" ? t : {};
  return {
    dayUrl: typeof a.dayUrl === "string" ? a.dayUrl : "",
    nightUrl: typeof a.nightUrl === "string" ? a.nightUrl : "",
  };
}
function defaultShowcaseSettings(t = "") {
  return {
    background: {
      mode: "video",
      videoUrl: "/bgsvg/tron.mp4",
    },
    glass: {
      blurPx: 8,
    },
    map: {
      globeTexture: "day",
      countryContrast: "balanced",
      useAccentForHealthyRegions: false,
    },
    appearance: {
      accentColor: normalizeHex(t),
      applyToGlobalDark: false,
    },
    panel: {
      redTint: true,
    },
  };
}
function defaultOrbitSettings(t = "") {
  return {
    globe: {
      material: "glass",
    },
    appearance: {
      accentColor: normalizeHex(t),
    },
  };
}
function normalizeShowcaseSettings(t, a = "") {
  const l = defaultShowcaseSettings(a);
  const n = t && typeof t === "object" ? t : {};
  const o = (y) => {
    if (n[y] && typeof n[y] === "object") {
      return n[y];
    }
    return {};
  };
  const v = o("background");
  const w = o("glass");
  const r = o("map");
  const m = o("appearance");
  const d = o("panel");
  const g = Number(w.blurPx);
  return {
    background: {
      mode: v.mode === "still" || v.mode === "none" ? v.mode : "video",
      videoUrl:
        typeof v.videoUrl === "string" && v.videoUrl.trim() ? v.videoUrl.trim() : l.background.videoUrl,
    },
    glass: {
      blurPx: Number.isFinite(g) ? Math.max(0, Math.min(20, Math.round(g))) : l.glass.blurPx,
    },
    map: {
      globeTexture: r.globeTexture === "night" ? "night" : "day",
      countryContrast:
        r.countryContrast === "soft" || r.countryContrast === "strong" ? r.countryContrast : "balanced",
      useAccentForHealthyRegions: r.useAccentForHealthyRegions === true,
    },
    appearance: {
      accentColor: normalizeHex(m.accentColor) || l.appearance.accentColor,
      applyToGlobalDark: m.applyToGlobalDark === true,
    },
    panel: {
      redTint: typeof d.redTint === "boolean" ? d.redTint : l.panel.redTint,
    },
  };
}
function normalizeOrbitSettings(t, a = "") {
  const l = defaultOrbitSettings(a);
  const n = t && typeof t === "object" ? t : {};
  const o = n.globe && typeof n.globe === "object" ? n.globe : {};
  const v = n.appearance && typeof n.appearance === "object" ? n.appearance : {};
  const w = typeof o.material === "string" ? o.material.trim().toLowerCase() : "";
  return {
    globe: {
      material: ["matte", "glass", "night", "obsidian"].includes(w) ? w : l.globe.material,
    },
    appearance: {
      accentColor: normalizeHex(v.accentColor) || l.appearance.accentColor,
    },
  };
}
function defaultFooter() {
  return {
    version: 1,
    showFooter: true,
    showNodeluxLink: true,
    showGithub: true,
    showVersion: true,
    showCredits: true,
    customLinks: [],
    customText: "",
    referralCode: "",
  };
}
function defaultSettings(t = "") {
  const a = defaultShowcaseSettings(t);
  const l = defaultOrbitSettings(t);
  return {
    viewSettings: {
      defaultView: "card",
      desktopView: "",
      mobileView: "",
      listStyle: "framed",
      defaultSort: {
        type: "default",
        direction: "desc",
      },
      defaultNetwork: "aggregate",
      showIspRoutes: true,
    },
    branding: {
      logo: "",
      brandColor: "",
      surfaceColor: "",
      surfaceColorDark: "",
    },
    wallpaper: {
      enabled: false,
      url: "",
      dayUrl: "",
      nightUrl: "",
      device: {
        desktop: {
          dayUrl: "",
          nightUrl: "",
        },
        mobile: {
          dayUrl: "",
          nightUrl: "",
        },
      },
      sourceMode: "static",
      brightness: 75,
      fixed: true,
      size: "cover",
      repeat: "repeat",
      blur: {
        enabled: false,
        amount: 5,
      },
    },
    glassmorphism: {
      enabled: false,
      profile: "balanced",
      blur: 8,
      lightOpacity: 0.75,
      darkOpacity: 0.18,
      saturation: 100,
      dayAutoLift: true,
    },
    assetPreview: {
      enabled: false,
      guestVisible: false,
      valueDisplayMode: "remaining",
      decimalPlaces: 2,
      enableAnimation: true,
    },
    regionDisplay: {
      enabled: true,
      showGlobe: true,
      defaultExpanded: false,
      rememberCollapseState: true,
      hideMobileGlobe: false,
      mapFlags: true,
      mapSpeed: false,
      mapArcs: false,
      mapView: "2d",
    },
    nodesStatus: {
      enabled: true,
      offlineNodesLast: false,
    },
    networkStatus: {
      enabled: true,
      metricPill: "auto",
    },
    homeFieldVisibility: defaultFieldVisibility(),
    speedUnit: "bits",
    theme: {
      defaultMode: "system",
      pageTransitionsEnabled: true,
    },
    navigation: {
      scrollBehavior: "fixed",
      public: {
        items: {},
        order: [],
        links: [],
      },
      node: {
        items: {},
        order: [],
        tools: {},
        toolOrder: [],
      },
      admin: {
        hidden: [],
        shown: [],
        order: {},
      },
    },
    footer: defaultFooter(),
    publicUserCustomCss: {
      enabled: false,
      css: "",
    },
    homeShowcaseTheme: {
      enabled: false,
      settings: a,
    },
    themeSettings: {
      version: 1,
      themes: {
        homeShowcase: {
          settings: a,
        },
        orbit: {
          enabled: false,
          settings: l,
        },
      },
    },
  };
}
function viewSettingsPayload(t = "") {
  const a = defaultSettings(t);
  return {
    viewSettings: a.viewSettings,
    branding: a.branding,
    wallpaper: a.wallpaper,
    glassmorphism: a.glassmorphism,
    homeFieldVisibility: a.homeFieldVisibility,
    theme: a.theme,
    navigation: {
      scrollBehavior: "fixed",
    },
    publicUserCustomCss: {
      enabled: false,
    },
    homeShowcaseTheme: a.homeShowcaseTheme,
    themeSettings: a.themeSettings,
  };
}
function normalizeSettings(t, a = "") {
  const l = defaultSettings(a);
  const n = t && typeof t === "object" ? t : {};
  const o = n.viewSettings || {};
  const o_defaultTheme = o.defaultTheme;
  const w = o.defaultView === "list" || o_defaultTheme === "list" ? "list" : "card";
  const desktopView = o.desktopView === "card" || o.desktopView === "list" ? o.desktopView : "";
  const mobileView = o.mobileView === "card" || o.mobileView === "list" ? o.mobileView : "";
  const d = o.listStyle === "split" ? "split" : "framed";
  const defaultSort = {
    type: typeof o.defaultSort?.type === "string" && o.defaultSort.type ? o.defaultSort.type : "default",
    direction: o.defaultSort?.direction === "asc" ? "asc" : "desc",
  };
  const y = o.defaultNetwork === "isp" ? "isp" : "aggregate";
  const f = o.showIspRoutes !== false;
  const c = n.branding || {};
  const u = n.wallpaper || {};
  const C = u.device || {};
  const z = u.blur || {};
  const h = n.glassmorphism || {};
  const x = n.assetPreview || {};
  const T = n.regionDisplay || {};
  const b = n.nodesStatus || {};
  const L = n.networkStatus || {};
  const O = n.theme || {};
  const D = n.navigation || {};
  const p = n.footer || {};
  const S = n.publicUserCustomCss || {};
  const E = n.themeSettings?.themes;
  const B = normalizeShowcaseSettings(E?.homeShowcase?.settings ?? n.homeShowcaseTheme?.settings, a);
  const k = normalizeOrbitSettings(E?.orbit?.settings, a);
  const P = n.homeShowcaseTheme?.enabled === true;
  const J = E?.orbit?.enabled === true && !P;
  return {
    viewSettings: {
      defaultView: w,
      desktopView,
      mobileView,
      listStyle: d,
      defaultSort,
      defaultNetwork: y,
      showIspRoutes: f,
    },
    branding: {
      logo: typeof c.logo === "string" ? c.logo : "",
      brandColor: typeof c.brandColor === "string" ? c.brandColor : "",
      surfaceColor: typeof c.surfaceColor === "string" ? c.surfaceColor : "",
      surfaceColorDark: typeof c.surfaceColorDark === "string" ? c.surfaceColorDark : "",
    },
    wallpaper: {
      enabled: u.enabled === true,
      url: typeof u.url === "string" ? u.url : "",
      dayUrl: typeof u.dayUrl === "string" ? u.dayUrl : "",
      nightUrl: typeof u.nightUrl === "string" ? u.nightUrl : "",
      device: {
        desktop: normalizeViewPair(C.desktop),
        mobile: normalizeViewPair(C.mobile),
      },
      sourceMode: u.sourceMode === "random-api" ? "random-api" : "static",
      brightness: typeof u.brightness === "number" && Number.isFinite(u.brightness) ? u.brightness : 75,
      fixed: u.fixed !== false,
      size: u.size === "contain" || u.size === "repeat" ? u.size : "cover",
      repeat: typeof u.repeat === "string" && u.repeat ? u.repeat : "repeat",
      blur: {
        enabled: z.enabled === true,
        amount: typeof z.amount === "number" && Number.isFinite(z.amount) ? z.amount : 5,
      },
      dominantColor: typeof u.dominantColor === "string" ? u.dominantColor : "",
    },
    glassmorphism: {
      enabled: h.enabled === true,
      profile: typeof h.profile === "string" ? h.profile : "balanced",
      blur: typeof h.blur === "number" && Number.isFinite(h.blur) ? h.blur : 8,
      lightOpacity:
        typeof h.lightOpacity === "number" && Number.isFinite(h.lightOpacity) ? h.lightOpacity : 0.75,
      darkOpacity: typeof h.darkOpacity === "number" && Number.isFinite(h.darkOpacity) ? h.darkOpacity : 0.18,
      saturation: typeof h.saturation === "number" && Number.isFinite(h.saturation) ? h.saturation : 100,
      dayAutoLift: h.dayAutoLift !== false,
    },
    assetPreview: {
      enabled: x.enabled === true,
      guestVisible: x.guestVisible === true,
      valueDisplayMode: x.valueDisplayMode === "created" ? "created" : "remaining",
      decimalPlaces:
        typeof x.decimalPlaces === "number" && Number.isInteger(x.decimalPlaces) ? x.decimalPlaces : 2,
      enableAnimation: x.enableAnimation !== false,
    },
    regionDisplay: {
      enabled: T.enabled !== false,
      showGlobe: T.showGlobe !== false,
      defaultExpanded: T.defaultExpanded === true,
      rememberCollapseState: T.rememberCollapseState !== false,
      hideMobileGlobe: T.hideMobileGlobe === true,
      mapFlags: T.mapFlags !== false,
      mapSpeed: T.mapSpeed === true,
      mapArcs: T.mapArcs === true,
      mapView: T.mapView === "3d" ? "3d" : "2d",
    },
    nodesStatus: {
      enabled: b.enabled !== false,
      offlineNodesLast: b.offlineNodesLast === true,
    },
    networkStatus: {
      enabled: L.enabled !== false,
      metricPill: L.metricPill === "on" || L.metricPill === "off" ? L.metricPill : "auto",
    },
    homeFieldVisibility: normalizeFieldVisibility(n.homeFieldVisibility),
    speedUnit: n.speedUnit === "bytes" ? "bytes" : "bits",
    theme: {
      defaultMode: O.defaultMode === "light" || O.defaultMode === "dark" ? O.defaultMode : "system",
      pageTransitionsEnabled: O.pageTransitionsEnabled !== false,
    },
    navigation: {
      scrollBehavior: D.scrollBehavior === "scroll" ? "scroll" : "fixed",
      public: {
        items: {
          ...(D.public?.items || {}),
        },
        order: Array.isArray(D.public?.order) ? [...D.public.order] : [],
        links: Array.isArray(D.public?.links)
          ? D.public.links.map((H) => ({
              ...H,
            }))
          : [],
      },
      node: {
        items: {
          ...(D.node?.items || {}),
        },
        order: Array.isArray(D.node?.order) ? [...D.node.order] : [],
        tools: {
          ...(D.node?.tools || {}),
        },
        toolOrder: Array.isArray(D.node?.toolOrder) ? [...D.node.toolOrder] : [],
      },
      admin: {
        hidden: Array.isArray(D.admin?.hidden) ? [...D.admin.hidden] : [],
        shown: Array.isArray(D.admin?.shown) ? [...D.admin.shown] : [],
        order: D.admin?.order
          ? Object.fromEntries(
              Object.entries(D.admin.order).map(([H, oe]) => [H, Array.isArray(oe) ? [...oe] : []]),
            )
          : {},
      },
    },
    footer: {
      version: typeof p.version === "number" ? p.version : l.footer.version,
      showFooter: p.showFooter !== false,
      showNodeluxLink: p.showNodeluxLink !== false,
      showGithub: p.showGithub !== false,
      showVersion: p.showVersion !== false,
      showCredits: p.showCredits !== false,
      customLinks: Array.isArray(p.customLinks)
        ? p.customLinks.map((H) => ({
            ...H,
          }))
        : [],
      customText: typeof p.customText === "string" ? p.customText : "",
      referralCode: normalizeReferralCode(p.referralCode),
    },
    publicUserCustomCss: {
      enabled: S.enabled === true,
      css: typeof S.css === "string" ? S.css : "",
    },
    homeShowcaseTheme: {
      enabled: P,
      settings: B,
    },
    themeSettings: {
      version: 1,
      themes: {
        homeShowcase: {
          settings: B,
        },
        orbit: {
          enabled: J,
          settings: k,
        },
      },
    },
  };
}
function linkError(text, a) {
  const l = text.trim();
  const n = a.trim();
  if (!l) {
    return "链接文字未填写";
  }
  if (l.length > MAX_LINK_TEXT) {
    return `链接文字超过 ${MAX_LINK_TEXT} 个字`;
  }
  if (!n) {
    return "链接地址未填写";
  }
  try {
    const o = new URL(n);
    if (o.protocol !== "http:" && o.protocol !== "https:") {
      return "链接地址需以 http:// 或 https:// 开头";
    }
  } catch {
    return "链接地址格式无效";
  }
  return "";
}
function cleanCustomLinks(customLinks, a) {
  const l = [];
  for (const n of customLinks) {
    const text = n.text.trim();
    const v = n.url.trim();
    if (!linkError(text, v)) {
      l.push({
        id: n.id || randomId(),
        text,
        url: v,
        iconKey: n.iconKey,
        newWindow: n.newWindow !== false,
      });
      continue;
    }
    const w = n.id ? a.find((r) => r.id === n.id) : undefined;
    if (w) {
      l.push({
        ...w,
      });
    }
  }
  return l;
}
function navLinkError(text, url) {
  const l = text.trim();
  const n = url.trim();
  if (!l || [...l].length > 20) {
    return "链接文字填 1–20 个字";
  }
  if (!n || n.length > 512) {
    return "链接地址不能为空，最长 512 个字符";
  }
  if (/[\\\s]/.test(n)) {
    return "链接地址不能含空格或反斜线";
  }
  if (n.startsWith("/")) {
    if (n.startsWith("//")) {
      return "站内路径只能以单个 / 开头";
    }
    return "";
  }
  if (/^https?:\/\/[^/]/i.test(n)) {
    return "";
  }
  return "链接地址需以 http://、https:// 或 / 开头";
}
function customCssError(css) {
  if (new TextEncoder().encode(css).length > MAX_CUSTOM_CSS_BYTES) {
    return `自定义 CSS 不能超过 ${MAX_CUSTOM_CSS_BYTES} 字节`;
  }
  if (/@import\s/i.test(css)) {
    return "不允许使用 @import";
  }
  if (/\bexpression\s*\(/i.test(css) || /-moz-binding\s*:/i.test(css) || /javascript\s*:/i.test(css)) {
    return "包含不允许的内容（expression、-moz-binding 或 javascript:）";
  }
  if (/url\s*\(\s*["']?(?:https?:)?\/\//i.test(css)) {
    return "url() 不能使用 http(s) 绝对地址";
  }
  return "";
}
function randomId(t = "") {
  const a = new Uint8Array(4);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(a);
  } else {
    for (let n = 0; n < a.length; n += 1) {
      a[n] = Math.floor(Math.random() * 256);
    }
  }
  const l = Array.from(a, (n) => n.toString(16).padStart(2, "0")).join("");
  return `${t}${l}`;
}
function deepEqual(t, a) {
  return JSON.stringify(t) === JSON.stringify(a);
}
function changedFields(t, a) {
  const l = {};
  for (const [n, o] of Object.entries(a || {})) {
    if (!deepEqual(t?.[n], o)) {
      l[n] = o;
    }
  }
  return l;
}
function navigationChanges(navigation, a) {
  const l = {};
  if (navigation.scrollBehavior !== a.scrollBehavior) {
    l.scrollBehavior = a.scrollBehavior;
  }
  for (const n of ["public", "node", "admin"]) {
    const o = navigation[n];
    const v = a[n];
    const w = {};
    for (const [r, m] of Object.entries(v)) {
      if (!deepEqual(o[r], m)) {
        if (r === "items" || r === "tools" || (n === "admin" && r === "order")) {
          w[r] = changedFields(o[r], m);
        } else {
          w[r] = m;
        }
      }
    }
    if (Object.keys(w).length > 0) {
      l[n] = w;
    }
  }
  return l;
}
function settingsPatch(t, a, l) {
  const n = {};
  const o = ["viewSettings", "regionDisplay", "nodesStatus", "networkStatus", "homeFieldVisibility"];
  for (const h of o) {
    if (!deepEqual(t[h], a[h])) {
      n[h] = {
        ...a[h],
      };
    }
  }
  const v = (branding) => ({
    logo: branding.logo.trim(),
    brandColor: normalizeHex(branding.brandColor) || branding.brandColor.trim(),
    surfaceColor: normalizeHex(branding.surfaceColor) || branding.surfaceColor.trim(),
    surfaceColorDark: normalizeHex(branding.surfaceColorDark) || branding.surfaceColorDark.trim(),
  });
  const w = v(a.branding);
  if (!deepEqual(v(t.branding), w)) {
    n.branding = w;
  }
  const r = {};
  for (const h of ["url", "dayUrl", "nightUrl"]) {
    if (t.wallpaper[h].trim() !== a.wallpaper[h].trim()) {
      r[h] = a.wallpaper[h].trim();
    }
  }
  for (const h of ["enabled", "sourceMode", "brightness", "fixed", "size"]) {
    if (t.wallpaper[h] !== a.wallpaper[h]) {
      r[h] = a.wallpaper[h];
    }
  }
  if (!deepEqual(t.wallpaper.device, a.wallpaper.device)) {
    r.device = {
      desktop: {
        dayUrl: a.wallpaper.device.desktop.dayUrl.trim(),
        nightUrl: a.wallpaper.device.desktop.nightUrl.trim(),
      },
      mobile: {
        dayUrl: a.wallpaper.device.mobile.dayUrl.trim(),
        nightUrl: a.wallpaper.device.mobile.nightUrl.trim(),
      },
    };
  }
  if (!deepEqual(t.wallpaper.blur, a.wallpaper.blur)) {
    r.blur = {
      ...a.wallpaper.blur,
    };
  }
  if (Object.keys(r).length > 0) {
    n.wallpaper = r;
  }
  const m = {};
  for (const h of [
    "enabled",
    "profile",
    "blur",
    "lightOpacity",
    "darkOpacity",
    "saturation",
    "dayAutoLift",
  ]) {
    if (t.glassmorphism[h] !== a.glassmorphism[h]) {
      m[h] = a.glassmorphism[h];
    }
  }
  if (Object.keys(m).length > 0) {
    n.glassmorphism = m;
  }
  const d = (assetPreview) => ({
    enabled: assetPreview.enabled,
    valueDisplayMode: assetPreview.valueDisplayMode,
    decimalPlaces: assetPreview.decimalPlaces,
    enableAnimation: assetPreview.enableAnimation,
  });
  const g = d(a.assetPreview);
  if (!deepEqual(d(t.assetPreview), g)) {
    n.assetPreview = g;
  }
  if (t.speedUnit !== a.speedUnit) {
    n.speedUnit = a.speedUnit;
  }
  const y = {};
  if (t.theme.defaultMode !== a.theme.defaultMode) {
    y.defaultMode = a.theme.defaultMode;
  }
  if (t.theme.pageTransitionsEnabled !== a.theme.pageTransitionsEnabled) {
    y.pageTransitionsEnabled = a.theme.pageTransitionsEnabled;
  }
  if (Object.keys(y).length > 0) {
    n.theme = y;
  }
  const f = navigationChanges(t.navigation, a.navigation);
  if (Object.keys(f).length > 0) {
    n.navigation = f;
  }
  const c = {};
  if (t.publicUserCustomCss.enabled !== a.publicUserCustomCss.enabled) {
    c.enabled = a.publicUserCustomCss.enabled;
  }
  if (t.publicUserCustomCss.css !== a.publicUserCustomCss.css) {
    c.css = a.publicUserCustomCss.css;
  }
  if (Object.keys(c).length > 0) {
    n.publicUserCustomCss = c;
  }
  if (!deepEqual(t.themeSettings, a.themeSettings)) {
    n.themeSettings = a.themeSettings;
  }
  if (t.homeShowcaseTheme.enabled !== a.homeShowcaseTheme.enabled) {
    n.homeShowcaseTheme = {
      enabled: a.homeShowcaseTheme.enabled,
      settings: a.themeSettings.themes.homeShowcase.settings,
    };
  }
  const u = normalizeReferralCode(t.footer.referralCode);
  const C = normalizeReferralCode(a.footer.referralCode);
  {
    const h = l.savedFooterLinks ?? t.footer.customLinks;
    const x = {
      ...a.footer,
      referralCode: C,
      customLinks: cleanCustomLinks(a.footer.customLinks, h),
    };
    const T = {
      ...t.footer,
      referralCode: u,
      customLinks: t.footer.customLinks,
    };
    if (!deepEqual(T, x)) {
      n.footer = x;
    }
  }
  return n;
}
function wallpaperUrlFor(t, a) {
  if (a === "common") {
    return t.url;
  }
  if (a === "day") {
    return t.dayUrl;
  }
  if (a === "night") {
    return t.nightUrl;
  }
  const [l, n] = a.split("-");
  return t.device[l][n === "day" ? "dayUrl" : "nightUrl"];
}
function setWallpaperUrl(t, a, l) {
  if (a === "common") {
    return {
      ...t,
      url: l,
    };
  }
  if (a === "day") {
    return {
      ...t,
      dayUrl: l,
    };
  }
  if (a === "night") {
    return {
      ...t,
      nightUrl: l,
    };
  }
  const [n, o] = a.split("-");
  const v = o === "day" ? "dayUrl" : "nightUrl";
  return {
    ...t,
    device: {
      ...t.device,
      [n]: {
        ...t.device[n],
        [v]: l,
      },
    },
  };
}
function resolvePresetTarget(t, a) {
  if (t !== "auto") {
    return t;
  }
  return `${a.mobile ? "mobile" : "desktop"}-${a.dark ? "night" : "day"}`;
}
function wallpaperSummary(settings_wallpaper) {
  const a = settings_wallpaper.url.trim();
  const l = WALLPAPER_SLOTS.filter((w) => wallpaperUrlFor(settings_wallpaper, w.key).trim() !== "");
  const differsFromCommon = l.some((w) => wallpaperUrlFor(settings_wallpaper, w.key).trim() !== a);
  const filledLabels = l.map((w) => w.label);
  const v =
    filledLabels.length <= 3
      ? filledLabels.join("、")
      : `${filledLabels.slice(0, 2).join("、")}等 ${filledLabels.length} 项`;
  return {
    filledCount: l.length,
    filledLabels,
    differsFromCommon,
    summaryText: differsFromCommon ? `${v}另有单独设置，前台按单独设置显示` : "",
  };
}
function wallpaperUrls(settings_wallpaper) {
  return WALLPAPER_SLOTS.map((a) => wallpaperUrlFor(settings_wallpaper, a.key));
}
function applyWallpaperUrls(t, a) {
  let l = t;
  WALLPAPER_SLOTS.forEach((n, o) => {
    l = setWallpaperUrl(l, n.key, a[o] ?? "");
  });
  return l;
}
function readWallpaperSelection() {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const t = window.sessionStorage.getItem(WALLPAPER_SELECTION_KEY);
    if (!t) {
      return null;
    }
    const a = JSON.parse(t);
    if (!a || typeof a !== "object") {
      return null;
    }
    const l = typeof a.url === "string" ? a.url.trim() : "";
    if (!l) {
      return null;
    }
    const n = [
      "common",
      "auto",
      "day",
      "night",
      "desktop-day",
      "desktop-night",
      "mobile-day",
      "mobile-night",
    ];
    const target = typeof a.target === "string" && n.includes(a.target) ? a.target : "common";
    return {
      name: typeof a.name === "string" ? a.name : "",
      url: l,
      type: typeof a.type === "string" ? a.type : "",
      target,
    };
  } catch {
    return null;
  }
}
function clearWallpaperSelection() {
  if (!(typeof window === "undefined")) {
    try {
      window.sessionStorage.removeItem(WALLPAPER_SELECTION_KEY);
    } catch {}
  }
}
function sectionSummaries(t, a) {
  const n = brandingPreset(t.branding);
  const brand = n ? n.label : "自定义";
  const screen = t.themeSettings.themes.orbit.enabled ? "Orbit 值守大屏" : "未启用";
  let navPublic = "默认";
  let navNode = "全部显示";
  let navAdmin = "按默认显示";
  if (a) {
    const y = t.navigation.public;
    const f =
      y.order.filter((z) => {
        if (y.links.find((x) => x.id === z)) {
          return true;
        }
        return y.items[z] !== "hidden" && (z !== "showcase" || a.showcase.enabled);
      }).length + 1;
    const c = y.order.filter(
      (z) => (y.links.find((x) => x.id === z)?.visibility || y.items[z]) === "admin",
    ).length;
    navPublic = `${f} 个入口${c ? ` · ${c} 个仅管理员` : ""}`;
    const u =
      Object.values(t.navigation.node.items).filter((z) => z !== "all").length +
      Object.values(t.navigation.node.tools).filter((z) => z === false).length;
    navNode = u > 0 ? `${u} 项有调整` : "全部显示";
    navAdmin =
      [
        t.navigation.admin.shown.length ? `加入 ${t.navigation.admin.shown.length} 项` : "",
        t.navigation.admin.hidden.length ? `隐藏 ${t.navigation.admin.hidden.length} 项` : "",
      ]
        .filter(Boolean)
        .join(" · ") || "按默认显示";
  }
  let footer = "默认";
  const g = normalizeReferralCode(t.footer.referralCode) !== "";
  if (t.footer.showFooter) {
    if (t.footer.customLinks.length > 0) {
      footer = `${t.footer.customLinks.length} 个链接`;
    } else if (g) {
      footer = "已设推广码";
    }
  } else {
    footer = "已隐藏";
  }
  return {
    brand,
    screen,
    navPublic,
    navNode,
    navAdmin,
    footer,
  };
}
function moveItem(t, a, l) {
  if (a === l || a < 0 || l < 0 || a >= t.length || l >= t.length) {
    return [...t];
  }
  const n = [...t];
  const [o] = n.splice(a, 1);
  n.splice(l, 0, o);
  return n;
}
const ACCENT_PRESET_NOTES = {
  "vercel-black": "默认",
  "graphite-gray": "中性灰阶",
  "classic-blue-black": "经典蓝黑",
  "warm-black": "琥珀强调",
  "cool-black": "冷色强调",
};
const BRAND_COLOR_FIELDS = [
  {
    key: "brandColor",
    id: "pz-brand-color-input",
    title: "强调色",
    desc: "留空使用默认蓝色",
    resetLabel: "恢复默认强调色",
    hideResetWhenEmpty: true,
  },
  {
    key: "surfaceColor",
    id: "pz-surface-light-input",
    title: "日间底色",
    desc: "留空使用内建浅色底",
    resetLabel: "恢复默认日间底色",
  },
  {
    key: "surfaceColorDark",
    id: "pz-surface-dark-input",
    title: "夜间底色",
    desc: "留空使用内建纯黑底",
    resetLabel: "恢复默认夜间底色",
  },
];
const WALLPAPER_FIT_OPTIONS = [
  {
    value: "cover",
    label: "等比例填充",
  },
  {
    value: "contain",
    label: "拉伸填充",
  },
  {
    value: "repeat",
    label: "平铺填充",
  },
];
const WALLPAPER_SLOT_OPTIONS = [
  {
    value: "common",
    label: "通用",
  },
  {
    value: "auto",
    label: "当前设备/明暗",
  },
  {
    value: "day",
    label: "日间",
  },
  {
    value: "night",
    label: "夜间",
  },
  {
    value: "desktop-day",
    label: "电脑日间",
  },
  {
    value: "desktop-night",
    label: "电脑夜间",
  },
  {
    value: "mobile-day",
    label: "手机日间",
  },
  {
    value: "mobile-night",
    label: "手机夜间",
  },
];
const GLOBE_MATERIALS = [
  {
    value: "glass",
    label: "玻璃",
  },
  {
    value: "matte",
    label: "哑光",
  },
  {
    value: "night",
    label: "夜景",
  },
  {
    value: "obsidian",
    label: "黑曜石",
  },
];
const SCREEN_THEMES = [
  {
    id: "orbit",
    name: "Orbit 值守大屏",
    desc: "三维地球、核心指标与异常聚焦清单",
    img: "/img/themes/orbit-preview-n3.jpg",
    href: "/theme/orbit",
  },
];
function BrandDrawer({ open, siteName, settings, onClose, onSiteNameChange, onUpdate, onOpenMediaPicker }) {
  const settings_branding = settings.branding;
  const m = brandingPreset(settings_branding);
  const [d, g] = useState("idle");
  useEffect(() => {
    g("idle");
  }, [settings_branding.logo]);
  const y = !siteName.trim();
  const f = B[0]?.brandColor || "";
  const c = (u) =>
    onUpdate((C) => ({
      ...C,
      branding: {
        ...C.branding,
        ...u,
      },
    }));
  return (
    <Drawer open={open} title="站点品牌与配色" size="normal" onClose={onClose}>
      <div className="admin-form-stack">
        <Field label="站点名称">
          <div className="pz-rows">
            <SettingRow
              htmlFor="pz-site-name-input"
              title="站点名称"
              tooltip="显示在浏览器标签、后台左上角与通知中"
              error={y ? "站点名称不能为空" : undefined}
              controlClassName="flex-[1_1_200px] justify-end"
              control={
                <Input
                  id="pz-site-name-input"
                  data-invalid={y ? "true" : undefined}
                  maxLength={64}
                  autoComplete="organization"
                  value={siteName}
                  onChange={(u) => onSiteNameChange(u.target.value, false)}
                  onBlur={(u) => onSiteNameChange(u.target.value, true)}
                />
              }
            />
          </div>
        </Field>
        <Field label="配色包">
          <div
            className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,140px),1fr))] gap-2"
            role="group"
            aria-label="官方主题预设"
          >
            {B.map((u) => {
              const C = m?.id === u.id;
              return (
                <button
                  type="button"
                  className="pz-theme-preset flex flex-col gap-2 px-3 py-2.5 text-theme-main text-left cursor-pointer"
                  aria-pressed={C}
                  data-active={C ? "true" : undefined}
                  onClick={() =>
                    c({
                      brandColor: u.brandColor,
                      surfaceColor: u.surfaceColor,
                      surfaceColorDark: u.surfaceColorDark,
                    })
                  }
                  key={u.id}
                >
                  <span className="flex items-center justify-between gap-1.5">
                    <span className="text-13 font-semibold">{u.label}</span>
                    {C ? <I_2 name="selected" size="sm" tone="accent" /> : null}
                  </span>
                  <span className="flex items-center gap-1.5">
                    {[u.brandColor, u.surfaceColor, u.surfaceColorDark].map((z, h) => (
                      <span
                        className="pz-swatch-dot"
                        style={{
                          "--pz-swatch": z,
                        }}
                        aria-hidden="true"
                        key={h}
                      />
                    ))}
                  </span>
                  <span className="text-11 text-theme-secondary">{ACCENT_PRESET_NOTES[u.id] || ""}</span>
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="自定义颜色">
          <div className="pz-rows">
            {BRAND_COLOR_FIELDS.map((u) => {
              const C = settings_branding[u.key];
              const z = isValidHex(C);
              const h = normalizeHex(C) || (u.key === "brandColor" ? f : "");
              return (
                <SettingRow
                  htmlFor={u.id}
                  title={u.title}
                  desc={u.desc}
                  error={z ? undefined : "格式需为 #RGB 或 #RRGGBB"}
                  control={
                    <>
                      <span
                        className="pz-swatch-dot"
                        style={
                          h
                            ? {
                                "--pz-swatch": h,
                              }
                            : undefined
                        }
                        aria-hidden="true"
                      />
                      <Input
                        id={u.id}
                        mono
                        className="pz-input-color"
                        data-invalid={z ? undefined : "true"}
                        placeholder="默认"
                        autoComplete="off"
                        spellCheck={false}
                        value={C}
                        onChange={(x) =>
                          c({
                            [u.key]: x.target.value,
                          })
                        }
                        onBlur={() => {
                          const x = normalizeHex(C);
                          if (x || !C.trim()) {
                            c({
                              [u.key]: x,
                            });
                          }
                        }}
                      />
                      {!u.hideResetWhenEmpty || C ? (
                        <IconButton
                          icon="reset"
                          label={u.resetLabel}
                          onClick={() =>
                            c({
                              [u.key]: "",
                            })
                          }
                        />
                      ) : null}
                    </>
                  }
                  key={u.key}
                />
              );
            })}
          </div>
        </Field>
        <Field label="站点 Logo" tile>
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-[52px] h-[52px] border border-theme-light rounded-[10px] bg-theme-card overflow-hidden shrink-0">
              {settings_branding.logo.trim() ? (
                <img
                  src={settings_branding.logo.trim()}
                  alt="站点 Logo 预览"
                  className={d === "error" ? "hidden" : "w-full h-full object-contain"}
                  onLoad={() => g("loaded")}
                  onError={() => g("error")}
                />
              ) : null}
              {!settings_branding.logo.trim() || d === "error" ? (
                <I_2 name={d === "error" ? "error" : "photo"} size="base" tone="muted" />
              ) : null}
            </div>
            <p className="m-0 text-xs text-theme-secondary">
              {settings_branding.logo.trim()
                ? d === "error"
                  ? "图片无法访问，检查地址是否有效"
                  : "已填入自定义 Logo 地址"
                : "留空使用默认图标"}
            </p>
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <Input
              aria-label="站点 Logo 地址"
              placeholder="https://your.cdn/logo.png"
              value={settings_branding.logo}
              onChange={(u) =>
                c({
                  logo: u.target.value,
                })
              }
            />
            <Button
              icon="photo-search"
              onClick={() =>
                onOpenMediaPicker({
                  title: "素材库",
                  targetLabel: "站点 Logo",
                  accept: "image",
                  onSelect: (logo) =>
                    c({
                      logo,
                    }),
                })
              }
            >
              素材库
            </Button>
          </div>
        </Field>
      </div>
    </Drawer>
  );
}
function preloadImage(t) {
  if (isVideoUrl(t) || typeof Image === "undefined") {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("壁纸加载失败"));
    image.src = t;
  });
}
function WallpaperDrawer({
  open,
  settings,
  csrfToken,
  presetTarget,
  onPresetTargetChange,
  onClose,
  onUpdate,
  onOpenMediaPicker,
}) {
  const settings_wallpaper = settings.wallpaper;
  const d = useAsyncAction();
  const [g, y] = useState(null);
  const f = useRef(null);
  const c = useRef(false);
  const u = useRef(0);
  const C = useRef(true);
  const z = wallpaperSummary(settings_wallpaper);
  useEffect(() => {
    C.current = true;
    return () => {
      C.current = false;
      u.current += 1;
    };
  }, []);
  useEffect(() => {
    if (!open) {
      c.current = false;
      u.current += 1;
      return;
    }
    if (!c.current) {
      c.current = true;
      if (z.filledCount > 0 && f.current) {
        f.current.open = true;
      }
    }
  }, [open, z.filledCount]);
  useEffect(() => {
    if (z.differsFromCommon) {
      y(null);
    }
  }, [z.differsFromCommon]);
  const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  const x =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 768px)").matches;
  const T = resolvePresetTarget(presetTarget, {
    dark,
    mobile: x,
  });
  const b = wallpaperUrlFor(settings_wallpaper, T).trim();
  const L = (p) =>
    onUpdate((S) => ({
      ...S,
      wallpaper: p(S.wallpaper),
    }));
  const O = async (p) => {
    const S = presetTarget === "common" && !!(p.dayUrl && p.nightUrl);
    const E =
      presetTarget === "night" || presetTarget.endsWith("-night") || (presetTarget === "auto" && dark);
    const B = p.dayUrl && p.nightUrl ? (E ? p.nightUrl : p.dayUrl) : p.url;
    const k = ++u.current;
    const P = S && p.dayUrl && p.nightUrl ? [p.dayUrl, p.nightUrl] : [B];
    try {
      await Promise.all(P.map(preloadImage));
      if (!C.current || k !== u.current) {
        return;
      }
      y(null);
      L((J) => {
        let H = {
          ...J,
          enabled: true,
          sourceMode: "static",
        };
        if (S && p.dayUrl && p.nightUrl) {
          H = {
            ...H,
            url: B,
            dayUrl: p.dayUrl,
            nightUrl: p.nightUrl,
          };
        } else if (presetTarget === "common") {
          H = {
            ...H,
            url: B,
            dayUrl: "",
            nightUrl: "",
          };
        } else {
          H = setWallpaperUrl(H, T, B);
        }
        return H;
      });
      n_2(S ? "日夜壁纸已配对" : "壁纸已选择", "success");
    } catch (error) {
      if (C.current && k === u.current) {
        n_2(error?.message || "壁纸加载失败", "error");
      }
    }
  };
  const D = () =>
    void d.run(
      async () => {
        const p = await testWallpaperUrl(settings_wallpaper.url, settings_wallpaper.sourceMode, csrfToken);
        n_2(p.message, p.ok ? "success" : (p.tone ?? "error"));
      },
      {
        action: "测试壁纸链接",
        method: "GET",
        silentError: true,
        onError: (p) =>
          n_2(
            d_1(p, "测试壁纸链接", {
              method: "GET",
            }).message || "测试失败",
            "error",
          ),
      },
    );
  return (
    <Drawer open={open} title="壁纸" size="normal" onClose={onClose}>
      <div className="admin-form-stack">
        {settings_wallpaper.enabled ? null : <Banner tone="info">壁纸已关闭，在页面卡片上开启后生效</Banner>}
        <Field label="预设壁纸">
          <div className="grid grid-cols-2 min-[520px]:grid-cols-4 gap-2">
            {WALLPAPER_PRESETS.map((p) => {
              const E =
                presetTarget === "common" && !!(p.dayUrl && p.nightUrl)
                  ? settings_wallpaper.dayUrl.trim() === p.dayUrl &&
                    settings_wallpaper.nightUrl.trim() === p.nightUrl
                  : b !== "" &&
                    (b === p.url || b === p.dayUrl || b === p.nightUrl) &&
                    (presetTarget !== "common" ||
                      (!settings_wallpaper.dayUrl.trim() && !settings_wallpaper.nightUrl.trim()));
              return (
                <button
                  type="button"
                  className="pz-wp-preset flex flex-col gap-1.5 p-1.5 text-theme-secondary cursor-pointer"
                  aria-pressed={E}
                  data-selected={E ? "true" : undefined}
                  onClick={() => void O(p)}
                  key={p.id}
                >
                  <span className="flex w-full h-14 overflow-hidden rounded-md bg-theme-card">
                    {p.dayUrl ? <img src={p.dayUrl} alt="" className="w-1/2 h-full object-cover" /> : null}
                    <img
                      src={p.thumb}
                      alt=""
                      className={`${p.dayUrl ? "w-1/2" : "w-full"} h-full object-cover`}
                    />
                  </span>
                  <span className="text-xs font-medium text-center">{p.name}</span>
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="图片或视频地址" tile>
          <div className="flex items-center gap-2 min-w-0">
            <Input
              aria-label="壁纸地址"
              placeholder="图片或视频地址"
              value={settings_wallpaper.url}
              onChange={(p) => {
                y(null);
                L((S) => ({
                  ...S,
                  url: p.target.value,
                }));
              }}
            />
            <Button
              icon="photo-search"
              onClick={() =>
                onOpenMediaPicker({
                  title: "素材库",
                  targetLabel: "通用壁纸",
                  accept: "all",
                  onSelect: (url) => {
                    y(null);
                    L((S) => ({
                      ...S,
                      enabled: true,
                      sourceMode: "static",
                      url,
                    }));
                  },
                })
              }
            >
              素材库
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button size="sm" loading={d.busy} onClick={D}>
              {d.busy ? "测试中" : "测试链接"}
            </Button>
            <InlineSwitch
              label="随机 API"
              text="随机 API"
              tooltip="每次打开或刷新页面时向接口重新拉取图片"
              checked={settings_wallpaper.sourceMode === "random-api"}
              onChange={(p) =>
                L((S) => ({
                  ...S,
                  sourceMode: p ? "random-api" : "static",
                }))
              }
            />
          </div>
          {z.differsFromCommon ? (
            <div className="flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-theme-light">
              <span className="text-xs text-theme-main flex-1">{z.summaryText}</span>
              <Button
                size="sm"
                onClick={() => {
                  const p = wallpaperUrls(settings_wallpaper);
                  L((S) => applyWallpaperUrls(S, []));
                  y(p);
                }}
              >
                统一用这张
              </Button>
            </div>
          ) : g ? (
            <div className="flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-theme-light">
              <span className="text-xs text-theme-main flex-1">已清空单独设置，前台统一用这张</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const p = g;
                  y(null);
                  L((S) => applyWallpaperUrls(S, p));
                }}
              >
                撤销
              </Button>
            </div>
          ) : null}
        </Field>
        <Field label="显示效果">
          <div className="pz-rows">
            <SettingRow
              title="填充方式"
              control={
                <Select
                  size="sm"
                  ariaLabel="填充方式"
                  value={settings_wallpaper.size}
                  options={WALLPAPER_FIT_OPTIONS}
                  onChange={(size) =>
                    L((S) => ({
                      ...S,
                      size,
                    }))
                  }
                />
              }
            />
            <SettingRow
              title="亮度"
              tooltip="内置日间壁纸固定 100%，其余壁纸按此亮度显示"
              controlClassName="pz-slider-control"
              control={
                <>
                  <output className={SLIDER_VALUE_CLASS}>{settings_wallpaper.brightness}%</output>
                  <input
                    type="range"
                    className="pz-range"
                    aria-label="壁纸亮度"
                    min={10}
                    max={100}
                    step={5}
                    value={settings_wallpaper.brightness}
                    onChange={(p) =>
                      L((S) => ({
                        ...S,
                        brightness: Number(p.target.value),
                      }))
                    }
                  />
                </>
              }
            />
            <SettingRow
              title="固定背景"
              control={
                <Switch
                  label="固定背景"
                  checked={settings_wallpaper.fixed}
                  onChange={(fixed) =>
                    L((S) => ({
                      ...S,
                      fixed,
                    }))
                  }
                />
              }
            />
            <SettingRow
              title="背景模糊"
              tooltip="光影预设固定 4px，其余壁纸使用此处设置"
              control={
                <Switch
                  label="背景模糊"
                  checked={settings_wallpaper.blur.enabled}
                  onChange={(p) =>
                    L((S) => ({
                      ...S,
                      blur: {
                        ...S.blur,
                        enabled: p,
                      },
                    }))
                  }
                />
              }
            />
            {settings_wallpaper.blur.enabled ? (
              <SettingRow
                sub
                title="模糊强度"
                controlClassName="pz-slider-control"
                control={
                  <>
                    <output className={SLIDER_VALUE_CLASS}>{settings_wallpaper.blur.amount}px</output>
                    <input
                      type="range"
                      className="pz-range"
                      aria-label="模糊强度"
                      min={0}
                      max={20}
                      step={1}
                      value={settings_wallpaper.blur.amount}
                      onChange={(p) =>
                        L((S) => ({
                          ...S,
                          blur: {
                            ...S.blur,
                            amount: Number(p.target.value),
                          },
                        }))
                      }
                    />
                  </>
                }
              />
            ) : null}
          </div>
        </Field>
        <details ref={f} className="surface-tile p-3">
          <summary className="flex items-center gap-2 text-13 font-semibold text-theme-main cursor-pointer">
            <span>日夜、设备分别设置</span>
            {z.filledCount > 0 ? (
              <Badge tone="info">
                {"已设置 "}
                {z.filledCount}
                {" 项"}
              </Badge>
            ) : null}
          </summary>
          <div className="flex flex-col gap-3 mt-3">
            <p className="m-0 text-xs text-theme-secondary">
              留空或加载失败时回退通用壁纸；分设备设置优先于日夜设置
            </p>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-theme-secondary">点击上方预设写入</span>
              <SegmentedControl
                size="sm"
                className="flex-wrap"
                ariaLabel="预设写入目标"
                value={presetTarget}
                options={WALLPAPER_SLOT_OPTIONS}
                onChange={onPresetTargetChange}
              />
            </div>
            <div className="flex flex-col gap-2">
              {WALLPAPER_SLOTS.map((p) => {
                const S = wallpaperUrlFor(settings_wallpaper, p.key);
                return (
                  <div className="flex items-center gap-2 min-w-0" key={p.key}>
                    <label
                      className={`w-16 shrink-0 text-xs ${S.trim() ? "text-theme-main font-semibold" : "text-theme-secondary"}`}
                      htmlFor={`pz-wp-slot-${p.key}`}
                    >
                      {p.label}
                    </label>
                    <Input
                      id={`pz-wp-slot-${p.key}`}
                      size="sm"
                      placeholder="留空用通用壁纸"
                      value={S}
                      onChange={(E) => {
                        y(null);
                        L((B) => setWallpaperUrl(B, p.key, E.target.value));
                      }}
                    />
                    <IconButton
                      icon="photo-search"
                      label={`从素材库选择${p.label}壁纸`}
                      onClick={() =>
                        onOpenMediaPicker({
                          title: "素材库",
                          targetLabel: `${p.label}壁纸`,
                          accept: "all",
                          onSelect: (E) => {
                            y(null);
                            L((B) =>
                              setWallpaperUrl(
                                {
                                  ...B,
                                  enabled: true,
                                  sourceMode: "static",
                                },
                                p.key,
                                E,
                              ),
                            );
                          },
                        })
                      }
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </details>
      </div>
    </Drawer>
  );
}
function ScreenDrawer({
  open,
  settings,
  accentPresets,
  onClose,
  onUpdate,
}) {
  const enabled = settings.themeSettings.themes.orbit.enabled;
  const settings_2 = settings.themeSettings.themes.orbit.settings;
  const accentColor = accentPresets[0]?.color || "";
  const O = (k, P) => {
    onUpdate((J) => ({
      ...J,
      homeShowcaseTheme: {
        ...J.homeShowcaseTheme,
        enabled: false,
      },
      themeSettings: {
        ...J.themeSettings,
        themes: {
          ...J.themeSettings.themes,
          orbit: {
            ...J.themeSettings.themes.orbit,
            enabled: k === "orbit" ? P : false,
          },
        },
      },
    }));
  };
  const D = (k) =>
    onUpdate((P) => ({
      ...P,
      themeSettings: {
        ...P.themeSettings,
        themes: {
          ...P.themeSettings.themes,
          orbit: {
            ...P.themeSettings.themes.orbit,
            settings: k(P.themeSettings.themes.orbit.settings),
          },
        },
      },
    }));
  return (
    <>
      <Drawer
        open={open}
        title="大屏主题"
        description="同一时间只启用一个；都不启用时大屏页显示默认首页"
        size="wide"
        onClose={onClose}
      >
        <div className="admin-form-stack">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-3">
            {SCREEN_THEMES.map((k) => {
              const P = enabled;
              return (
                <article
                  className="pz-screen-card flex flex-col overflow-hidden"
                  data-enabled={P ? "true" : "false"}
                  data-selected={k.id === "orbit" ? "true" : "false"}
                  key={k.id}
                >
                  <button
                    type="button"
                    className="flex flex-col gap-1.5 p-0 border-0 bg-transparent text-inherit text-left cursor-pointer"
                    aria-pressed={k.id === "orbit"}
                  >
                    <span className="block aspect-video overflow-hidden bg-theme-card">
                      <img
                        src={k.img}
                        alt={`${k.name}预览`}
                        loading="lazy"
                        className="block w-full h-full object-cover"
                      />
                    </span>
                    <span className="flex items-center justify-between gap-2 px-3 pt-2">
                      <span className="text-13 font-semibold text-theme-main">{k.name}</span>
                      <Badge tone={P ? "success" : "neutral"}>{P ? "使用中" : "未启用"}</Badge>
                    </span>
                    <span className="px-3 text-xs text-theme-secondary leading-snug">{k.desc}</span>
                  </button>
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5 mt-auto">
                    <InlineSwitch
                      label={`启用 ${k.name}`}
                      text="启用"
                      checked={P}
                      onChange={(J) => O(k.id, J)}
                    />
                    <a
                      href={k.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-theme-secondary"
                    >
                      <I_2 name="external-link" size="xs" />
                      预览
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
          <div className="flex flex-col gap-3 p-3.5 surface-tile">
            <div className="text-13 font-semibold text-theme-main">
              Orbit 值守大屏 · 设置
            </div>
            <div className="flex flex-wrap items-start gap-4">
              <div className="flex flex-col gap-1.5">
                <span className={FIELD_LABEL_CLASS}>球体材质</span>
                <SegmentedControl
                  size="sm"
                  ariaLabel="球体材质"
                  value={settings_2.globe.material}
                  options={GLOBE_MATERIALS}
                  onChange={(material) =>
                    D((P) => ({
                      ...P,
                      globe: {
                        material,
                      },
                    }))
                  }
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className={FIELD_LABEL_CLASS} htmlFor="pz-orbit-accent-input">
                  强调色
                </label>
                <div className="flex items-center gap-2">
                  <ColorPicker
                    id="pz-orbit-accent-input"
                    ariaLabel="选择 Orbit 强调色"
                    value={pickAccentColor(settings_2.appearance.accentColor, accentColor)}
                    onChange={(accentColor) =>
                      D((P) => ({
                        ...P,
                        appearance: {
                          accentColor,
                        },
                      }))
                    }
                  />
                  <Button
                    size="sm"
                    onClick={() =>
                      D((k) => ({
                        ...k,
                        appearance: {
                          accentColor,
                        },
                      }))
                    }
                  >
                    默认
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Drawer>
    </>
  );
}
const MEDIA_ACCEPT = ".jpg,.jpeg,.png,.webp,.gif,.svg,.mp4,.webm,.mov";
const IMAGE_ACCEPT = ".jpg,.jpeg,.png,.webp,.gif,.svg";
function MediaPickerDialog({ request, onClose }) {
  const [l, n] = useState("");
  const [o, v] = useState("");
  const [w, r] = useState("");
  const [m, d] = useState(false);
  const g = useRef(null);
  const y = useRef(0);
  const f = useRef(null);
  const c = useQuery((b) => fetchPublicFiles(b), [request], {
    enabled: !!request,
  });
  const u = c.data ?? [];
  const reason = c.error ? readErrorMessage(c.error, "公开素材") : "";
  useEffect(() => {
    y.current += 1;
    f.current?.abort();
    f.current = null;
    if (request) {
      n("");
      v("");
      r("");
      return () => {
        y.current += 1;
        f.current?.abort();
        f.current = null;
      };
    }
  }, [request]);
  const z = useMemo(() => {
    const b = l.trim().toLowerCase();
    return u.filter((L) => {
      if (
        L.blocked ||
        !L.url ||
        (request?.accept === "image" && L.type !== "image") ||
        (request?.accept === "all" && L.type !== "image" && L.type !== "video")
      ) {
        return false;
      }
      return !b || L.name.toLowerCase().includes(b);
    });
  }, [u, l, request?.accept]);
  const h = useMemo(() => {
    if (w) {
      return (
        u.find((b) => !b.blocked && b.url === w && (request?.accept !== "image" || b.type === "image")) ??
        null
      );
    }
    return null;
  }, [u, w, request?.accept]);
  const x = (b) => {
    if (!(!b?.url || !request || m)) {
      request.onSelect(b.url);
      n_2(`已填充到${request.targetLabel}`, "success");
      onClose();
    }
  };
  const T = async (b) => {
    if (!b || !request) {
      return;
    }
    const y_current = y.current;
    f.current?.abort();
    const abortController = new AbortController();
    f.current = abortController;
    d(true);
    try {
      const D = await uploadPublicFile(b, o, abortController.signal);
      if (y_current !== y.current || abortController.signal.aborted) {
        return;
      }
      v("");
      if (D?.url) {
        request.onSelect(D.url);
        n_2(`已上传并填充到${request.targetLabel}`, "success");
        onClose();
      } else {
        await c.reload();
        if (y_current !== y.current) {
          return;
        }
        n_2("素材已上传", "success");
      }
    } catch (error) {
      if (y_current !== y.current || abortController.signal.aborted) {
        return;
      }
      n_2(
        d_1(error, "上传素材", {
          method: "POST",
        }).message || "上传素材失败",
        "error",
      );
    } finally {
      if (f.current === abortController) {
        f.current = null;
      }
      if (y_current === y.current) {
        d(false);
        if (g.current) {
          g.current.value = "";
        }
      }
    }
  };
  return (
    <Drawer
      open={!!request}
      title={request?.title || "素材库"}
      description={request ? `选择或上传到「${request.targetLabel}」` : undefined}
      size="wide"
      busy={m}
      onClose={onClose}
      footer={
        <FormDrawerFooter
          onCancel={onClose}
          busy={m}
          submitLabel="使用所选素材"
          submitIcon="confirm"
          submitDisabled={!h || m}
          onSubmit={() => x(h)}
          left={
            <span className="block truncate" data-media-selected-hint="true">
              {h ? `已选：${h.name}` : "先点选素材确认画面，或双击直接使用"}
            </span>
          }
        />
      }
    >
      <div className="admin-form-stack">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="admin-toolbar-search flex-1">
            <I_2 name="search" size="sm" className="admin-toolbar-search-icon" />
            <input
              type="search"
              className="admin-toolbar-search-input"
              value={l}
              onChange={(b) => n(b.target.value)}
              placeholder="按文件名筛选"
              aria-label="筛选素材"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              size="sm"
              className="pz-media-filename"
              value={o}
              disabled={m}
              placeholder="文件名（可选）"
              aria-label="上传文件名（可选）"
              onChange={(b) => v(b.target.value)}
            />
            <input
              ref={g}
              type="file"
              className="admin-sr-only"
              accept={request?.accept === "image" ? IMAGE_ACCEPT : MEDIA_ACCEPT}
              onChange={(b) => void T(b.target.files?.[0] ?? null)}
            />
            <Button variant="primary" icon="upload" loading={m} onClick={() => g.current?.click()}>
              {m ? "上传中" : "上传素材"}
            </Button>
            <IconButton
              variant="default"
              size="md"
              icon="refresh"
              label="刷新素材列表"
              disabled={c.loading || m}
              onClick={() => void c.reload()}
            />
          </div>
        </div>
        {c.loading && c.data === undefined ? (
          <CA_2 count={4} />
        ) : reason ? (
          <S_2
            kind="error"
            title="公开素材读取失败"
            reason={reason}
            action={{
              label: "重试",
              onClick: () => void c.reload(),
            }}
          />
        ) : z.length === 0 ? (
          <S_2
            kind="empty"
            title={l.trim() ? "没有匹配的公开素材" : "暂无公开素材"}
            reason="可点击上方上传图片或视频，或在公开素材页集中管理"
          />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,170px),1fr))] gap-2.5">
            {z.map((b) => {
              const L = !!(b.url && w === b.url);
              const O = formatDateTime(b.mtime, {
                fallback: "",
              });
              return (
                <button
                  type="button"
                  className="pz-media-card flex flex-col overflow-hidden p-0 text-inherit text-left cursor-pointer"
                  aria-pressed={L}
                  data-selected={L ? "true" : undefined}
                  onClick={() => b.url && r(b.url)}
                  onDoubleClick={() => {
                    if (b.url) {
                      r(b.url);
                      x(b);
                    }
                  }}
                  key={b.name}
                >
                  <span className="relative flex items-center justify-center w-full aspect-[16/10] overflow-hidden bg-theme-card border-b border-theme-light">
                    {b.type === "video" ? (
                      <>
                        <video
                          src={b.url || ""}
                          muted
                          loop
                          playsInline
                          preload="metadata"
                          className="pz-media-video block w-full h-full object-cover"
                          aria-label={b.name}
                          onMouseEnter={(D) => void D.currentTarget.play().catch(() => null)}
                          onMouseLeave={(D) => {
                            D.currentTarget.pause();
                            try {
                              D.currentTarget.currentTime = 0;
                            } catch {}
                          }}
                        />
                        <span
                          className="absolute top-1.5 right-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 border border-theme-light rounded-full bg-theme-card text-theme-main text-11 font-medium leading-tight pointer-events-none"
                          aria-hidden="true"
                        >
                          <I_2 name="video" size="xs" />
                          <span>视频</span>
                        </span>
                      </>
                    ) : (
                      <img
                        src={b.url || ""}
                        alt={b.name}
                        loading="lazy"
                        className="block w-full h-full object-cover"
                      />
                    )}
                  </span>
                  <span className="flex flex-col gap-1 p-2 min-w-0">
                    <span className="text-xs font-semibold text-theme-main truncate" title={b.name}>
                      {b.name}
                    </span>
                    <span className="flex items-center justify-between gap-1.5 text-11 text-theme-secondary">
                      <Badge tone="neutral">{b.type === "video" ? "视频" : "图片"}</Badge>
                      <span>{formatBytesOr(b.size)}</span>
                    </span>
                    {O ? (
                      <span className="text-11 text-theme-secondary admin-mono truncate" title={O}>
                        {O}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Drawer>
  );
}
const VISIBILITY_OPTIONS = [
  {
    value: "all",
    label: "所有人",
  },
  {
    value: "admin",
    label: "仅管理员",
  },
  {
    value: "hidden",
    label: "隐藏入口",
  },
];
const PAGE_VISIBILITY_OPTIONS = [
  {
    value: "all",
    label: "所有人",
  },
  {
    value: "admin",
    label: "仅管理员",
  },
];
const PUBLIC_PAGE_DESCS = {
  "network-quality": "各节点延迟、丢包看板",
  "service-status": "公开的服务可用性页面",
  showcase: "独立的大屏展示页",
};
const NODE_TAB_DESCS = {
  "ip-info": "IP 归属、风险与流媒体检测",
  "network-quality": "该节点各线路延迟与丢包",
  "mtr-monitor": "路由与线路识别，游客看到脱敏 IP",
};
const ADMIN_ONLY_TAB_DESCS = {
  terminal: "SSH 终端与文件管理",
  "manual-diagnosis": "按需运行 TCPing、iperf3",
};
const FOOTER_TOGGLES = [
  {
    key: "showNodeluxLink",
    title: "Nodelux 链接",
  },
  {
    key: "showGithub",
    title: "GitHub 链接",
  },
  {
    key: "showVersion",
    title: "版本号",
  },
];
function useDragReorder(t) {
  const [a, l] = useState(null);
  return (n, o, v = true) => {
    if (v) {
      return {
        draggable: true,
        onDragStart: () =>
          l({
            key: n,
            index: o,
          }),
        onDragOver: (w) => w.preventDefault(),
        onDrop: () => {
          if (a && a.key === n && a.index !== o) {
            t(n, a.index, o);
          }
          l(null);
        },
        onDragEnd: () => l(null),
      };
    }
    return {};
  };
}
function PublicNavDrawer({ open, settings, model, onClose, onOpenScreenDrawer, onUpdate }) {
  const _public = settings.navigation.public;
  const [r, m] = useState(null);
  const { draft, isDirty, setField, reset } = useDraft(
    {
      text: "",
      url: "",
      icon: "link",
      newWindow: false,
    },
    {
      active: open && !!r,
    },
  );
  useEffect(() => {
    if (!open) {
      m(null);
    }
  }, [open]);
  const c = (x) =>
    onUpdate((T) => ({
      ...T,
      navigation: {
        ...T.navigation,
        public: x(T.navigation.public),
      },
    }));
  const onMove = (x, T) =>
    c((b) => ({
      ...b,
      order: moveItem(b.order, x, T),
    }));
  const C = useDragReorder((x, T, b) => onMove(T, b));
  const z = (x) => {
    if (x) {
      m(x.id);
      reset({
        text: x.text,
        url: x.url,
        icon: x.icon || "link",
        newWindow: x.newWindow,
      });
    } else {
      m(randomId("link:"));
      reset({
        text: "",
        url: "",
        icon: "link",
        newWindow: false,
      });
    }
  };
  const h = () => {
    if (!r) {
      return;
    }
    const x = navLinkError(draft.text, draft.url);
    if (x) {
      n_2(x, "warning");
      return;
    }
    const T = {
      text: draft.text.trim(),
      url: draft.url.trim(),
      icon: draft.icon || "link",
      newWindow: draft.newWindow,
    };
    c((b) => {
      const L = b.links.some((p) => p.id === r);
      const links = L
        ? b.links.map((p) => {
            if (p.id === r) {
              return {
                ...p,
                ...T,
              };
            }
            return p;
          })
        : [
            ...b.links,
            {
              id: r,
              ...T,
              visibility: "all",
            },
          ];
      const order = L ? b.order : [...b.order, r];
      return {
        ...b,
        links,
        order,
      };
    });
    m(null);
  };
  return (
    <Drawer open={open} title="前台导航" size="normal" dirty={isDirty} onClose={onClose}>
      <div className="admin-form-stack">
        <Field label="固定">
          <div className="pz-rows">
            <SettingRow title="首页" control={<Badge tone="neutral">固定显示</Badge>} />
          </div>
        </Field>
        <Field
          label="入口与顺序"
          action={
            <Button
              size="sm"
              icon="add"
              disabled={_public.links.length >= MAX_NAV_LINKS}
              tooltip={
                _public.links.length >= MAX_NAV_LINKS ? `最多 ${MAX_NAV_LINKS} 个自定义链接` : undefined
              }
              onClick={() => z()}
            >
              添加链接
            </Button>
          }
        >
          <div
            className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs text-theme-secondary"
            aria-label="可见范围说明"
          >
            <span>
              <strong className="text-theme-main font-semibold">所有人</strong>
              {" 导航显示，游客可进"}
            </span>
            <span>
              <strong className="text-theme-main font-semibold">仅管理员</strong>
              {" 隐藏且拦截游客"}
            </span>
            <span>
              <strong className="text-theme-main font-semibold">隐藏入口</strong>
              {" 不进导航，直链可进"}
            </span>
          </div>
          <div className="pz-rows">
            {_public.order.map((x, T) => {
              const b = _public.links.find((S) => S.id === x);
              const L = model.public.find((S) => S.id === x);
              if (!b && !L) {
                return null;
              }
              const O = !b && x === "showcase" && !model.showcase.enabled;
              const D = b ? b.text : L.label;
              const p = b
                ? `${b.url}${b.newWindow ? " · 新窗口" : ""}`
                : x === "showcase"
                  ? model.showcase.enabled
                    ? `当前启用：${model.showcase.label}`
                    : "需先启用大屏主题"
                  : PUBLIC_PAGE_DESCS[x] || "";
              return (
                <SettingRow
                  className="cursor-grab active:cursor-grabbing"
                  disabled={O}
                  rootProps={C("public", T)}
                  lead={
                    <span className="inline-flex items-center shrink-0" aria-hidden="true">
                      <I_2 name="drag" size="sm" tone="muted" />
                    </span>
                  }
                  title={D}
                  desc={
                    <>
                      {p}
                      {O ? (
                        <>
                          {" "}
                          <button
                            type="button"
                            className="text-link text-xs bg-transparent border-0 p-0 cursor-pointer"
                            onClick={onOpenScreenDrawer}
                          >
                            去启用
                          </button>
                        </>
                      ) : null}
                    </>
                  }
                  controlClassName="flex-wrap"
                  control={
                    <>
                      <MoveButtons index={T} total={_public.order.length} label={D} onMove={onMove} />
                      {b ? (
                        <>
                          <SegmentedControl
                            size="sm"
                            ariaLabel={`${D}可见范围`}
                            value={b.visibility}
                            options={PAGE_VISIBILITY_OPTIONS}
                            onChange={(visibility) =>
                              c((E) => ({
                                ...E,
                                links: E.links.map((B) => {
                                  if (B.id === x) {
                                    return {
                                      ...B,
                                      visibility,
                                    };
                                  }
                                  return B;
                                }),
                              }))
                            }
                          />
                          <Button variant="ghost" size="sm" onClick={() => z(b)}>
                            编辑
                          </Button>
                          <Button
                            variant="ghost"
                            tone="danger"
                            size="sm"
                            onClick={() => {
                              if (r === x) {
                                m(null);
                              }
                              c((S) => ({
                                ...S,
                                links: S.links.filter((E) => E.id !== x),
                                order: S.order.filter((E) => E !== x),
                              }));
                            }}
                          >
                            删除
                          </Button>
                        </>
                      ) : (
                        <SegmentedControl
                          size="sm"
                          ariaLabel={`${D}可见范围`}
                          value={_public.items[x] ?? "all"}
                          options={VISIBILITY_OPTIONS.map((S) => ({
                            ...S,
                            disabled: O,
                          }))}
                          onChange={(S) =>
                            c((E) => ({
                              ...E,
                              items: {
                                ...E.items,
                                [x]: S,
                              },
                            }))
                          }
                        />
                      )}
                    </>
                  }
                  key={x}
                />
              );
            })}
          </div>
          {r ? (
            <div className="flex flex-col gap-2.5 p-3 surface-tile">
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,160px),1fr))] gap-2 items-center">
                <Input
                  size="sm"
                  placeholder="链接文字（1–20 字）"
                  maxLength={20}
                  value={draft.text}
                  onChange={(x) => setField("text", x.target.value)}
                />
                <Input
                  type="url"
                  size="sm"
                  placeholder="https://… 或 /站内路径"
                  maxLength={512}
                  value={draft.url}
                  onChange={(x) => setField("url", x.target.value)}
                />
                <Select
                  size="sm"
                  ariaLabel="链接图标"
                  value={draft.icon}
                  options={(model.linkIcons || ["link"]).map((x) => ({
                    value: x,
                    label: x,
                  }))}
                  onChange={(x) => setField("icon", x)}
                />
                <InlineSwitch
                  label="新窗口打开"
                  text="新窗口"
                  checked={draft.newWindow}
                  onChange={(x) => setField("newWindow", x)}
                />
              </div>
              <div className="flex items-center gap-2">
                <Button variant="primary" size="sm" onClick={h}>
                  {_public.links.some((x) => x.id === r) ? "保存链接" : "添加"}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => m(null)}>
                  取消
                </Button>
              </div>
            </div>
          ) : null}
        </Field>
      </div>
    </Drawer>
  );
}
function NodeTabsDrawer({ open, settings, model, onClose, onUpdate }) {
  const node = settings.navigation.node;
  const w = (m) =>
    onUpdate((d) => ({
      ...d,
      navigation: {
        ...d.navigation,
        node: m(d.navigation.node),
      },
    }));
  const r = useDragReorder((m, d, g) =>
    w((y) => ({
      ...y,
      [m]: moveItem(y[m], d, g),
    })),
  );
  return (
    <Drawer open={open} title="节点详情标签" size="normal" onClose={onClose}>
      <div className="admin-form-stack">
        <Field label="固定">
          <div className="pz-rows">
            <SettingRow
              title="概况"
              desc="打开节点详情时的第一个标签"
              control={<Badge tone="neutral">固定显示</Badge>}
            />
          </div>
        </Field>
        <Field label="信息标签">
          <div
            className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs text-theme-secondary"
            aria-label="可见范围说明"
          >
            <span>
              <strong className="text-theme-main font-semibold">所有人</strong>
              {" 显示标签，游客可看"}
            </span>
            <span>
              <strong className="text-theme-main font-semibold">仅管理员</strong>
              {" 隐藏且拦截游客"}
            </span>
            <span>
              <strong className="text-theme-main font-semibold">隐藏入口</strong>
              {" 不显示，直链仍可看"}
            </span>
          </div>
          <div className="pz-rows">
            {node.order.map((m, d) => {
              const g = model.node.find((y) => y.id === m);
              if (g) {
                return (
                  <SettingRow
                    className="cursor-grab active:cursor-grabbing"
                    rootProps={r("order", d)}
                    lead={
                      <span className="inline-flex items-center shrink-0" aria-hidden="true">
                        <I_2 name="drag" size="sm" tone="muted" />
                      </span>
                    }
                    title={g.label}
                    desc={NODE_TAB_DESCS[m] || undefined}
                    controlClassName="flex-wrap"
                    control={
                      <>
                        <MoveButtons
                          index={d}
                          total={node.order.length}
                          label={g.label}
                          onMove={(y, f) =>
                            w((c) => ({
                              ...c,
                              order: moveItem(c.order, y, f),
                            }))
                          }
                        />
                        <SegmentedControl
                          size="sm"
                          ariaLabel={`${g.label}可见范围`}
                          value={node.items[m] ?? "all"}
                          options={VISIBILITY_OPTIONS}
                          onChange={(y) =>
                            w((f) => ({
                              ...f,
                              items: {
                                ...f.items,
                                [m]: y,
                              },
                            }))
                          }
                        />
                      </>
                    }
                    key={m}
                  />
                );
              }
              return null;
            })}
          </div>
        </Field>
        <Field label="管理员工具（游客不可见）">
          <div className="pz-rows">
            {node.toolOrder.map((m, d) => {
              const g = model.tools.find((f) => f.id === m);
              if (!g) {
                return null;
              }
              const y = m === "terminal" && !model.websshEnabled;
              return (
                <SettingRow
                  className="cursor-grab active:cursor-grabbing"
                  disabled={y}
                  rootProps={r("toolOrder", d)}
                  lead={
                    <span className="inline-flex items-center shrink-0" aria-hidden="true">
                      <I_2 name="drag" size="sm" tone="muted" />
                    </span>
                  }
                  title={g.label}
                  desc={y ? "需先在安全访问开启网页终端" : ADMIN_ONLY_TAB_DESCS[m] || ""}
                  control={
                    <>
                      <MoveButtons
                        index={d}
                        total={node.toolOrder.length}
                        label={g.label}
                        onMove={(f, c) =>
                          w((u) => ({
                            ...u,
                            toolOrder: moveItem(u.toolOrder, f, c),
                          }))
                        }
                      />
                      <Switch
                        label={`显示${g.label}`}
                        checked={!!node.tools[m]}
                        disabled={y}
                        onChange={(f) =>
                          w((c) => ({
                            ...c,
                            tools: {
                              ...c.tools,
                              [m]: f,
                            },
                          }))
                        }
                      />
                    </>
                  }
                  key={m}
                />
              );
            })}
          </div>
        </Field>
      </div>
    </Drawer>
  );
}
function AdminMenuDrawer({ open, settings, model, onClose, onUpdate }) {
  const admin = settings.navigation.admin;
  const w = (c) => c.fixed || (c.defaultHidden ? admin.shown.includes(c.id) : !admin.hidden.includes(c.id));
  const r = (c) => {
    if (c.pluginName) {
      return `${c.pluginName} · 插件关闭时自动隐藏`;
    }
    if (c.plugin) {
      return "插件关闭时自动隐藏";
    }
    if (c.feature === "webssh") {
      return "网页终端关闭时自动隐藏";
    }
    return "";
  };
  const m = (c, u) => {
    if (!c.fixed) {
      onUpdate((C) => {
        const z = c.defaultHidden ? "shown" : "hidden";
        const h = new Set(C.navigation.admin[z]);
        if (u === c.defaultHidden) {
          h.add(c.id);
        } else {
          h.delete(c.id);
        }
        return {
          ...C,
          navigation: {
            ...C.navigation,
            admin: {
              ...C.navigation.admin,
              [z]: Array.from(h),
            },
          },
        };
      });
    }
  };
  const d = (c, u, C, z) =>
    onUpdate((h) => ({
      ...h,
      navigation: {
        ...h.navigation,
        admin: {
          ...h.navigation.admin,
          order: {
            ...h.navigation.admin.order,
            [c]: moveItem(u, C, z),
          },
        },
      },
    }));
  const g = useDragReorder((c, u, C) => d(c, admin.order[c] || [], u, C));
  const y = model.admin.flatMap((c) => c.items.filter((u) => u.fixed).map((u) => u.text));
  const f = (c) => c.fixed && !!c.children?.some((u) => u.pluginName);
  return (
    <Drawer open={open} title="后台菜单" size="normal" onClose={onClose}>
      <div className="admin-form-stack">
        <Field label="固定">
          <div className="pz-rows">
            <SettingRow
              title={y.join("、") || "基础入口"}
              desc="恢复设置、安全与授权入口不能隐藏"
              control={<Badge tone="neutral">固定显示</Badge>}
            />
          </div>
        </Field>
        {model.admin
          .filter((c) => c.items.some((u) => !u.fixed || f(u)))
          .map((c) => {
            const u = admin.order[c.id] || [];
            const C = c.items.filter(f).map((h) => h.id);
            const z = [...u, ...C];
            return (
              <Field label={c.section} key={c.id}>
                <div className="pz-rows">
                  {z.map((h, x) => {
                    const T = c.items.find((E) => E.id === h);
                    if (!T) {
                      return null;
                    }
                    const b = w(T);
                    const L = (T.children || []).filter((E) => !E.fixed);
                    const O = admin.order[h] || L.map((E) => E.id);
                    const D = b ? r(T) : L.length ? "已隐藏，子项同步隐藏" : r(T);
                    const p = !T.fixed;
                    const S = u.indexOf(h);
                    return (
                      <div className="pz-row pz-row--stack" {...g(c.id, S, p)} key={h}>
                        <div className="flex items-center justify-between flex-wrap gap-x-3 gap-y-2.5 min-w-0">
                          <div className="flex items-center gap-2.5 min-w-0 flex-[1_1_180px]">
                            {p ? (
                              <span className="inline-flex items-center shrink-0" aria-hidden="true">
                                <I_2 name="drag" size="sm" tone="muted" />
                              </span>
                            ) : null}
                            <span className="flex flex-col gap-0.5 min-w-0">
                              <span className="text-theme-main text-13 font-semibold leading-snug">
                                {T.text}
                              </span>
                              {D ? (
                                <span className="text-theme-secondary text-xs leading-snug break-words">
                                  {D}
                                </span>
                              ) : null}
                            </span>
                          </div>
                          <div className="inline-flex items-center gap-2 shrink-0 max-w-full">
                            {p ? (
                              <MoveButtons
                                index={x}
                                total={u.length}
                                label={T.text}
                                onMove={(E, B) => d(c.id, u, E, B)}
                              />
                            ) : null}
                            {T.fixed ? (
                              <Badge tone="neutral">固定显示</Badge>
                            ) : (
                              <Switch label={`显示${T.text}`} checked={b} onChange={(E) => m(T, E)} />
                            )}
                          </div>
                        </div>
                        {L.length > 0 ? (
                          <div
                            className="flex flex-wrap gap-x-3.5 gap-y-2 pt-2 border-t border-theme-light data-[disabled=true]:opacity-55"
                            data-disabled={b ? undefined : "true"}
                          >
                            {O.map((E, B) => {
                              const k = L.find((P) => P.id === E);
                              if (k) {
                                return (
                                  <div
                                    className="inline-flex items-center gap-1.5 text-xs text-theme-main"
                                    data-tooltip={r(k) || undefined}
                                    key={E}
                                  >
                                    <Switch
                                      label={`显示${k.text}`}
                                      checked={w(k)}
                                      disabled={!b}
                                      onChange={(P) => m(k, P)}
                                    />
                                    <span>{k.text}</span>
                                    {O.length > 1 ? (
                                      <MoveButtons
                                        index={B}
                                        total={O.length}
                                        label={k.text}
                                        onMove={(P, J) => d(h, O, P, J)}
                                      />
                                    ) : null}
                                  </div>
                                );
                              }
                              return null;
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </Field>
            );
          })}
        <p className="m-0 text-xs text-theme-secondary">隐藏仅收起侧栏入口，不关闭功能；保存后侧栏立即同步</p>
      </div>
    </Drawer>
  );
}
function FooterDrawer({
  open,
  settings,
  savedFooterLinks,
  footerIconKeys,
  onClose,
  onUpdate,
}) {
  const settings_footer = settings.footer;
  const m = referralCodeError(settings_footer.referralCode);
  const d = (f, c) =>
    onUpdate(
      (u) => ({
        ...u,
        footer: {
          ...u.footer,
          ...f,
        },
      }),
      c,
    );
  const g = () => {
    if (settings_footer.customLinks.length >= MAX_CUSTOM_LINKS) {
      n_2(`最多添加 ${MAX_CUSTOM_LINKS} 个自定义链接`, "warning");
      return;
    }
    d({
      customLinks: [
        ...settings_footer.customLinks,
        {
          id: randomId(),
          text: "",
          url: "",
          iconKey: "",
          newWindow: true,
        },
      ],
    });
  };
  const y = (f, c) =>
    d({
      customLinks: settings_footer.customLinks.map((u) => {
        if (u.id === f) {
          return {
            ...u,
            ...c,
          };
        }
        return u;
      }),
    });
  return (
    <Drawer open={open} title="页脚" size="normal" onClose={onClose}>
      <div className="admin-form-stack">
        <Field label={<label htmlFor="pz-footer-referral-code">页脚推广码</label>}>
          <Input
            id="pz-footer-referral-code"
            size="sm"
            maxLength={maxLength}
            placeholder="选填，例如 NODELUX"
            autoComplete="off"
            spellCheck={false}
            value={settings_footer.referralCode}
            aria-invalid={m ? "true" : undefined}
            onChange={(f) =>
              d(
                {
                  referralCode: f.target.value.toUpperCase(),
                },
                {
                  textDelay: true,
                },
              )
            }
            onBlur={(f) => {
              const c = f.target.value.trim().toUpperCase();
              if (c !== settings_footer.referralCode) {
                d({
                  referralCode: c,
                });
              }
            }}
          />
          {m ? (
            <p className="m-0 flex items-center gap-1.5 text-theme-error text-xs" role="alert">
              <I_2 name="warning" size="xs" tone="danger" />
              <span>{m}</span>
            </p>
          ) : (
            <p className="m-0 text-xs text-theme-secondary">
              开启 Nodelux 链接时，将自动附带该推广码跳转至官网
            </p>
          )}
        </Field>
        <fieldset className="border-0 p-0 m-0 admin-form-stack min-w-0">
          <div className="pz-rows">
            <SettingRow
              title="显示页脚"
              desc="关闭后前台不显示页脚"
              control={
                <Switch
                  label="显示页脚"
                  checked={settings_footer.showFooter}
                  onChange={(showFooter) =>
                    d({
                      showFooter,
                    })
                  }
                />
              }
            />
          </div>
          {settings_footer.showFooter ? (
            <>
              <Field label="内建项">
                <div className="pz-rows">
                  {FOOTER_TOGGLES.map((f) => (
                    <SettingRow
                      title={f.title}
                      control={
                        <Switch
                          label={f.title}
                          checked={settings_footer[f.key]}
                          onChange={(c) =>
                            d({
                              [f.key]: c,
                            })
                          }
                        />
                      }
                      key={f.key}
                    />
                  ))}
                </div>
              </Field>
              <Field
                label={`自定义链接（最多 ${MAX_CUSTOM_LINKS} 个）`}
                action={
                  <Button
                    size="sm"
                    icon="add"
                    disabled={settings_footer.customLinks.length >= MAX_CUSTOM_LINKS}
                    onClick={g}
                  >
                    添加链接
                  </Button>
                }
              >
                {settings_footer.customLinks.length > 0 ? (
                  <div className="flex flex-col gap-2.5">
                    {settings_footer.customLinks.map((f) => {
                      const c = linkError(f.text, f.url);
                      const u = savedFooterLinks.find((C) => C.id === f.id);
                      return (
                        <div className="flex flex-col gap-2 p-2.5 surface-tile" key={f.id}>
                          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] items-start gap-2">
                            <Input
                              size="sm"
                              placeholder="链接文字"
                              maxLength={MAX_LINK_TEXT}
                              value={f.text}
                              onChange={(C) =>
                                y(f.id, {
                                  text: C.target.value,
                                })
                              }
                            />
                            <Input
                              type="url"
                              size="sm"
                              placeholder="https://..."
                              value={f.url}
                              onChange={(C) =>
                                y(f.id, {
                                  url: C.target.value,
                                })
                              }
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Select
                              size="sm"
                              ariaLabel="链接图标"
                              className="pz-footer-icon-select"
                              value={f.iconKey}
                              options={[
                                {
                                  value: "",
                                  label: "无图标",
                                },
                                ...footerIconKeys.map((C) => ({
                                  value: C,
                                  label: C,
                                })),
                              ]}
                              onChange={(iconKey) =>
                                y(f.id, {
                                  iconKey,
                                })
                              }
                            />
                            <InlineSwitch
                              label="新窗口打开"
                              text="新窗口"
                              checked={f.newWindow}
                              onChange={(newWindow) =>
                                y(f.id, {
                                  newWindow,
                                })
                              }
                            />
                            <IconButton
                              icon="delete"
                              tone="danger"
                              label="删除链接"
                              className="ml-auto"
                              onClick={() =>
                                d({
                                  customLinks: settings_footer.customLinks.filter((C) => C.id !== f.id),
                                })
                              }
                            />
                          </div>
                          {c ? (
                            <p className="m-0 flex items-center gap-1.5 text-theme-warning text-xs">
                              <I_2 name="warning" size="xs" tone="warning" />
                              <span>
                                {u ? `${c}，暂不保存，前台仍显示「${u.text}」` : `${c}，填完整后自动保存`}
                              </span>
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </Field>
              <Field
                label={
                  <label htmlFor="pz-footer-custom-text">
                    {"自定义文字（备案号 / 版权声明，最多 "}
                    {MAX_FOOTER_TEXT}
                    {" 字符）"}
                  </label>
                }
              >
                <Textarea
                  id="pz-footer-custom-text"
                  rows={3}
                  maxLength={MAX_FOOTER_TEXT}
                  placeholder="支持换行，例如备案号或版权声明"
                  value={settings_footer.customText}
                  onChange={(f) =>
                    d({
                      customText: f.target.value,
                    })
                  }
                />
              </Field>
            </>
          ) : null}
        </fieldset>
      </div>
    </Drawer>
  );
}
function CustomCssDrawer({ open, settings, onClose, onUpdate }) {
  const settings_publicUserCustomCss = settings.publicUserCustomCss;
  const v = customCssError(settings_publicUserCustomCss.css);
  const length = new TextEncoder().encode(settings_publicUserCustomCss.css).length;
  return (
    <Drawer
      open={open}
      title="自定义 CSS"
      description="只影响前台页面，不影响后台"
      size="wide"
      onClose={onClose}
    >
      <div className="admin-form-stack">
        {settings_publicUserCustomCss.enabled ? null : (
          <Banner tone="info">自定义 CSS 已关闭，内容保留，在页面卡片上开启后生效</Banner>
        )}
        <Field
          label={
            <label htmlFor="pz-custom-css-editor">
              CSS 内容（{length}
              {" / "}
              {MAX_CUSTOM_CSS_BYTES}
              {" 字节）"}
            </label>
          }
          action={
            <a
              href="https://docs.cccw.xyz/theme-custom-css"
              target="_blank"
              rel="noopener noreferrer"
              className="text-link text-xs"
            >
              写法说明
            </a>
          }
        >
          {v ? <Banner tone="danger">{v}</Banner> : null}
          <Textarea
            id="pz-custom-css-editor"
            mono
            className="min-h-[320px]"
            spellCheck={false}
            autoComplete="off"
            placeholder={'/* 仅前台生效，建议加 [data-home-shell="1"] 前缀限定范围 */'}
            value={settings_publicUserCustomCss.css}
            onChange={(r) => {
              const value = r.target.value;
              onUpdate(
                (d) => ({
                  ...d,
                  publicUserCustomCss: {
                    ...d.publicUserCustomCss,
                    css: value,
                  },
                }),
                {
                  textDelay: true,
                },
              );
            }}
          />
        </Field>
      </div>
    </Drawer>
  );
}
function cssUrl(t) {
  return `url("${t.replace(/["\\]/g, "\\$&")}")`;
}
function themePreviewInput(t) {
  const { wallpaper, glassmorphism } = t;
  return {
    defaultMode: t.theme.defaultMode,
    brandColor: t.branding.brandColor,
    surfaceColor: t.branding.surfaceColor,
    surfaceColorDark: t.branding.surfaceColorDark,
    darkAccentOverride: "",
    glass: {
      enabled: glassmorphism.enabled,
      blur: glassmorphism.blur,
      lightOpacity: glassmorphism.lightOpacity,
      darkOpacity: glassmorphism.darkOpacity,
      saturation: glassmorphism.saturation,
      dayAutoLift: glassmorphism.dayAutoLift,
    },
    wallpaper: {
      enabled: wallpaper.enabled,
      url: wallpaper.url,
      dayUrl: wallpaper.dayUrl,
      nightUrl: wallpaper.nightUrl,
      device: {
        desktop: {
          dayUrl: wallpaper.device.desktop.dayUrl,
          nightUrl: wallpaper.device.desktop.nightUrl,
        },
        mobile: {
          dayUrl: wallpaper.device.mobile.dayUrl,
          nightUrl: wallpaper.device.mobile.nightUrl,
        },
      },
      sourceMode: wallpaper.sourceMode,
      brightness: wallpaper.brightness,
      fixed: wallpaper.fixed,
      size: wallpaper.size,
      blur: {
        enabled: wallpaper.blur.enabled,
        amount: wallpaper.blur.amount,
      },
      dominantColor: wallpaper.dominantColor || "",
    },
    pageTransitions: t.theme.pageTransitionsEnabled,
    customCss: null,
  };
}
function applyThemePreview(t) {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }
  const a = themePreviewInput(t);
  c(a);
  const document_documentElement = document.documentElement;
  const n = t.branding.logo.trim();
  document_documentElement.style.setProperty("--ds-logo-light", cssUrl(n || l_2));
  document_documentElement.style.setProperty("--ds-logo-dark", cssUrl(n || b));
  try {
    t_2.syncSiteTheme(a);
  } catch {}
  try {
    window.sessionStorage.setItem("personalization-settings", JSON.stringify(t));
  } catch {}
}
function applyBootstrapPatch(t, a) {
  if (!(typeof window === "undefined")) {
    if (Array.isArray(a.adminMenu) && a.adminMenu.length > 0) {
      t.admin.menu = a.adminMenu;
    }
    if (typeof a.siteName === "string" && a.siteName.trim()) {
      t.site.name = a.siteName.trim();
      document.title = `个性化 - ${t.site.name}`;
    }
    if (a.customCss) {
      t.theme.publicCustomCssAvailable = a.customCss.available;
      t.theme.publicCustomCssEnabled = a.customCss.available && a.customCss.enabled;
    }
    try {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SIDEBAR_STATE_KEY,
        }),
      );
    } catch {
      const l = new Event("storage");
      Object.defineProperty(l, "key", {
        value: SIDEBAR_STATE_KEY,
      });
      window.dispatchEvent(l);
    }
  }
}
const AUTOSAVE_DELAY_MS = 800;
const DIRTY_SAVE_DELAY_MS = 1300;
const ASSET_MODES = [
  {
    value: "remaining",
    label: "剩余价值",
    tooltip: "尚未消耗的价值",
  },
  {
    value: "created",
    label: "创造价值",
    tooltip: "已经使用的价值",
  },
];
const DECIMAL_OPTIONS = [
  {
    value: "0",
    label: "整数",
  },
  {
    value: "2",
    label: "2 位",
  },
  {
    value: "3",
    label: "3 位",
  },
  {
    value: "5",
    label: "5 位",
  },
];
const MAP_MODES = [
  {
    value: "2d",
    label: "2D 地图",
  },
  {
    value: "3d",
    label: "3D 地球",
  },
];
const MAP_TOGGLES = [
  {
    key: "mapFlags",
    label: "显示国旗",
    text: "国旗",
  },
  {
    key: "mapSpeed",
    label: "显示地区速度",
    text: "地区速度",
  },
  {
    key: "mapArcs",
    label: "显示连线动画",
    text: "连线动画",
  },
];
const LAYOUT_OPTIONS = [
  {
    value: "card",
    label: "卡片",
  },
  {
    value: "list",
    label: "列表",
  },
];
const THEME_MODES = [
  {
    value: "system",
    label: "跟随系统",
  },
  {
    value: "light",
    label: "日间",
  },
  {
    value: "dark",
    label: "夜间",
  },
];
const NAV_SCROLL_OPTIONS = [
  {
    value: "fixed",
    label: "固定在顶部",
    tooltip: "滚动页面时始终停留在顶部",
  },
  {
    value: "scroll",
    label: "跟随滚动",
    tooltip: "向下浏览时随页面内容离开视口",
  },
];
function setLocationHash(t) {
  if (typeof window === "undefined") {
    return;
  }
  const a = window.location.pathname + window.location.search;
  const l = a + (t ? `#${t}` : "");
  if (l !== a + window.location.hash) {
    try {
      window.history.replaceState(window.history.state, "", l);
    } catch {}
  }
}
const SAVE_STATE_RANK = {
  saved: 0,
  dirty: 1,
  saving: 2,
  failed: 3,
};
function mergeSaveState(t, a, l) {
  const n = SAVE_STATE_RANK[t.state];
  const o = SAVE_STATE_RANK[a.state];
  if (n > o) {
    return t;
  }
  if (o > n || l === "siteName") {
    return a;
  }
  return t;
}
function brandingSnapshot(t) {
  if (t) {
    return {
      brandColor: (t.brandColor || "").toLowerCase(),
      surfaceColor: (t.surfaceColor || "").toLowerCase(),
      surfaceColorDark: (t.surfaceColorDark || "").toLowerCase(),
      glassEnabled: !!t.glass?.enabled,
      wallpaperEnabled: !!t.wallpaper?.enabled,
    };
  }
  return null;
}
function PersonalizationPage(t) {
  const a = useAdminBootstrap();
  const l = useAdminLocation();
  const n = useRef(undefined);
  if (n.current === undefined) {
    const s = readInitialPageData();
    n.current = s && s.settings ? s : null;
  }
  const [o, v] = useState(n.current);
  const w = o?.homeShowcaseAccentPresets?.[0]?.color || "";
  const [r, m] = useState(() => normalizeSettings(o?.settings, w));
  const [d, g] = useState(() => o?.siteName || a.site.name || "Nodelux");
  const [savedFooterLinks, f] = useState(() => {
    if (o?.settings?.footer?.customLinks) {
      return [...o.settings.footer.customLinks];
    }
    return [];
  });
  const [c, u] = useState({
    state: "saved",
    message: "修改自动保存",
  });
  const [C, z] = useState(null);
  const [h, x] = useState({
    "pz-card-asset": false,
    "pz-card-map": false,
    "pz-card-glass": false,
  });
  const [presetTarget, b] = useState("common");
  const [request, O] = useState(null);
  const [open, p] = useState(false);
  const S = useAsyncAction();
  const { confirm, dialog } = useConfirm();
  const k = useRef(r);
  const P = useRef(r);
  P.current = r;
  const J = useRef(o);
  J.current = o;
  const H = useRef(d.trim());
  const oe = useRef(d);
  const K = useRef(null);
  const Ke = useRef(false);
  const Te = useRef(null);
  const Le = useRef(c);
  const ke = useRef(c);
  const st = useRef(c.state);
  const it = useRef(S.busy);
  it.current = S.busy;
  const ot = useRef(false);
  const De = useRef(null);
  const $ = useRef(null);
  const we = useRef(false);
  const ce = useRef(false);
  const ae = useRef(false);
  const Xe = useRef(Promise.resolve());
  const Pe = useRef(false);
  const Dt = useRef(false);
  const Pt = useRef(false);
  const At = useRef(false);
  const ct = useRef(null);
  const Z = useCallback((s, i) => {
    if (s === "settings") {
      Le.current = i;
    } else {
      ke.current = i;
    }
    const N = mergeSaveState(Le.current, ke.current, s);
    st.current = N.state;
    u(N);
  }, []);
  const wa = useCallback((s) => {
    Le.current = s;
    ke.current = s;
    st.current = s.state;
    u(s);
  }, []);
  const fe = useCallback((s) => {
    ot.current = true;
    try {
      applyThemePreview(s);
    } finally {
      De.current = brandingSnapshot(t_2.getSnapshot()?.input);
      ot.current = false;
    }
  }, []);
  const Ae = useCallback((s) => {
    const i = Xe.current.then(s, s);
    Xe.current = i.catch(() => null);
    return i;
  }, []);
  const Et = useCallback(
    (s) => {
      const i = s.homeShowcaseAccentPresets?.[0]?.color || "";
      const N = normalizeSettings(s.settings, i);
      v(s);
      m(N);
      k.current = N;
      P.current = N;
      f(
        N.footer.customLinks.map((_) => ({
          ..._,
        })),
      );
      const A = s.siteName || a.site.name || "Nodelux";
      g(A);
      H.current = A.trim();
      oe.current = A;
    },
    [a.site.name],
  );
  const dt = useQuery(
    async (s) => {
      const i = pendingPageData();
      const N = i ? await i.catch(() => null) : null;
      const A = N && N.settings ? N : await fetchPersonalization(s);
      if (!s.aborted) {
        Et(A);
      }
      return A;
    },
    [],
    {
      enabled: !n.current,
    },
  );
  const Ee = useCallback(async () => {
    if (!ae.current) {
      if (we.current) {
        ce.current = true;
        return;
      }
      we.current = true;
      ce.current = false;
      await Ae(async () => {
        try {
          if (ae.current) {
            return;
          }
          const s = J.current;
          if (!s) {
            return;
          }
          const i = k.current;
          const N = P.current;
          if (
            !isValidHex(N.branding.brandColor) ||
            !isValidHex(N.branding.surfaceColor) ||
            !isValidHex(N.branding.surfaceColorDark)
          ) {
            Z("settings", {
              state: "failed",
              message: "颜色格式需为 #RGB 或 #RRGGBB",
            });
            return;
          }
          const A = customCssError(N.publicUserCustomCss.css);
          if (A) {
            Z("settings", {
              state: "failed",
              message: A,
            });
            return;
          }
          const _ = referralCodeError(N.footer.referralCode);
          if (_) {
            Z("settings", {
              state: "failed",
              message: _,
            });
            return;
          }
          const M = settingsPatch(i, N, {
            savedFooterLinks: i.footer.customLinks,
          });
          if (Object.keys(M).length === 0) {
            Z("settings", {
              state: "saved",
              message: "修改自动保存",
            });
            if (Pe.current) {
              Pe.current = false;
              clearWallpaperSelection();
            }
            return;
          }
          Z("settings", {
            state: "saving",
            message: "正在保存",
          });
          await savePersonalization(M);
          if (ae.current) {
            return;
          }
          const customLinks =
            M.footer && typeof M.footer === "object" && "customLinks" in M.footer
              ? (M.footer.customLinks ?? i.footer.customLinks)
              : i.footer.customLinks;
          const referralCode = normalizeReferralCode(N.footer.referralCode);
          k.current = {
            ...N,
            footer: {
              ...N.footer,
              referralCode,
              customLinks,
            },
          };
          f(
            customLinks.map((le) => ({
              ...le,
            })),
          );
          if (Pe.current) {
            Pe.current = false;
            clearWallpaperSelection();
          }
          const _e = Object.keys(M);
          if (_e.some((le) => ["branding", "wallpaper", "glassmorphism", "theme"].includes(le))) {
            fe(k.current);
          }
          if ("publicUserCustomCss" in M) {
            const le = k.current.publicUserCustomCss;
            applyBootstrapPatch(a, {
              customCss: {
                available: !!le.css.trim(),
                enabled: le.enabled,
              },
            });
          }
          if (
            (M.navigation && typeof M.navigation === "object" && "admin" in M.navigation) ||
            "homeShowcaseTheme" in M ||
            "themeSettings" in M
          ) {
            try {
              const le = await fetchPersonalization();
              if (ae.current) {
                return;
              }
              v((Mt) => {
                if (Mt) {
                  return {
                    ...Mt,
                    navigationModel: le.navigationModel,
                    adminMenu: le.adminMenu,
                    activeFrontendTheme: le.activeFrontendTheme,
                  };
                }
                return le;
              });
              applyBootstrapPatch(a, {
                adminMenu: le.adminMenu,
              });
            } catch {}
          }
          if (ae.current) {
            return;
          }
          const Je = [
            "branding",
            "wallpaper",
            "glassmorphism",
            "homeFieldVisibility",
            "theme",
            "themeSettings",
            "homeShowcaseTheme",
          ];
          const _t = _e.some((le) => !Je.includes(le)) ? "已自动保存，访客页刷新生效" : "已自动保存";
          Z("settings", {
            state: "saved",
            message: _t,
          });
          n_2(_t, "success");
        } catch (error) {
          if (ae.current) {
            return;
          }
          fe(k.current);
          const i =
            d_1(error, "保存设置", {
              method: "POST",
            }).message || "保存失败";
          Z("settings", {
            state: "failed",
            message: i,
          });
          n_2(i, "error");
        } finally {
          we.current = false;
          if (ce.current && !ae.current) {
            ce.current = false;
            $.current = window.setTimeout(() => {
              $.current = null;
              Ee();
            }, AUTOSAVE_DELAY_MS);
          }
        }
      });
    }
  }, [a, Ae, fe, Z]);
  const Oe = useCallback(
    (s = AUTOSAVE_DELAY_MS) => {
      if (!ae.current) {
        if ($.current !== null) {
          window.clearTimeout($.current);
        }
        Z("settings", {
          state: "dirty",
          message: "即将自动保存",
        });
        $.current = window.setTimeout(() => {
          $.current = null;
          Ee();
        }, s);
      }
    },
    [Ee, Z],
  );
  useEffect(
    () => () => {
      if ($.current !== null) {
        window.clearTimeout($.current);
      }
      if (K.current !== null) {
        window.clearTimeout(K.current);
      }
    },
    [],
  );
  useEffect(() => {
    De.current = brandingSnapshot(t_2.getSnapshot()?.input);
    return t_2.subscribe(() => {
      if (ot.current) {
        return;
      }
      const s = t_2.getSnapshot();
      if (!s?.input || s.saving.size > 0) {
        return;
      }
      const i = brandingSnapshot(s.input);
      if (!i) {
        return;
      }
      const De_current = De.current;
      if (!De_current) {
        De.current = i;
        return;
      }
      if (ae.current || we.current || $.current !== null) {
        return;
      }
      const A =
        i.brandColor !== De_current.brandColor ||
        i.surfaceColor !== De_current.surfaceColor ||
        i.surfaceColorDark !== De_current.surfaceColorDark;
      const _ = i.glassEnabled !== De_current.glassEnabled;
      const M = i.wallpaperEnabled !== De_current.wallpaperEnabled;
      De.current = i;
      if (!A && !_ && !M) {
        return;
      }
      const k_current = k.current;
      const s_input = s.input;
      const _e = (ie) => ({
        ...ie,
        branding: A
          ? {
              ...ie.branding,
              brandColor: s_input.brandColor ?? ie.branding.brandColor,
              surfaceColor: s_input.surfaceColor ?? ie.branding.surfaceColor,
              surfaceColorDark: s_input.surfaceColorDark ?? ie.branding.surfaceColorDark,
            }
          : ie.branding,
        glassmorphism: _
          ? {
              ...ie.glassmorphism,
              enabled: s_input.glass.enabled,
            }
          : ie.glassmorphism,
        wallpaper: M
          ? {
              ...ie.wallpaper,
              enabled: s_input.wallpaper.enabled,
            }
          : ie.wallpaper,
      });
      k.current = _e(k_current);
      m((ie) => {
        const Je = _e(ie);
        P.current = Je;
        return Je;
      });
    });
  }, []);
  useEffect(() => {
    const s = (i) => {
      if (ae.current) {
        return;
      }
      const N = i.detail?.patch;
      const A = N?.theme?.publicCustomCssEnabled;
      if (!(typeof A !== "boolean" || N?.theme?.publicCustomCssAvailable === false)) {
        k.current = {
          ...k.current,
          publicUserCustomCss: {
            ...k.current.publicUserCustomCss,
            enabled: A,
          },
        };
        m((_) => {
          if (_.publicUserCustomCss.enabled === A) {
            return _;
          }
          const M = {
            ..._,
            publicUserCustomCss: {
              ..._.publicUserCustomCss,
              enabled: A,
            },
          };
          P.current = M;
          return M;
        });
      }
    };
    window.addEventListener(BOOTSTRAP_CHANGED_EVENT, s);
    return () => window.removeEventListener(BOOTSTRAP_CHANGED_EVENT, s);
  }, []);
  const onUpdate = useCallback(
    (s, i) => {
      const P_current = P.current;
      const A = s(P_current);
      P.current = A;
      m(A);
      const _ =
        typeof i?.delay === "number" ? i.delay : i?.textDelay ? DIRTY_SAVE_DELAY_MS : AUTOSAVE_DELAY_MS;
      Oe(_);
      if (!i?.textDelay) {
        if (
          (A.branding !== P_current.branding ||
            A.wallpaper !== P_current.wallpaper ||
            A.glassmorphism !== P_current.glassmorphism ||
            A.theme !== P_current.theme) &&
          isValidHex(A.branding.brandColor) &&
          isValidHex(A.branding.surfaceColor) &&
          isValidHex(A.branding.surfaceColorDark)
        ) {
          fe(A);
        }
      }
    },
    [Oe, fe],
  );
  const Se = useCallback(
    async (s) => {
      if (K.current !== null) {
        window.clearTimeout(K.current);
        K.current = null;
      }
      const siteName = s.trim();
      if (siteName === H.current) {
        if (ke.current.state !== "saved") {
          Z("siteName", {
            state: "saved",
            message: "修改自动保存",
          });
        }
        return;
      }
      if (!siteName) {
        Z("siteName", {
          state: "failed",
          message: "站点名称不能为空",
        });
        return;
      }
      Ke.current = true;
      Z("siteName", {
        state: "saving",
        message: "正在保存",
      });
      const N = (async () => {
        try {
          await saveSiteName(siteName);
          H.current = siteName;
          applyBootstrapPatch(a, {
            siteName,
          });
          Z("siteName", {
            state: "saved",
            message: "已自动保存",
          });
          n_2("站点名称已保存", "success");
        } catch (error) {
          const _ =
            d_1(error, "保存站点名称", {
              method: "POST",
            }).message || "保存站点名称失败";
          Z("siteName", {
            state: "failed",
            message: _,
          });
          n_2(_, "error");
        }
      })();
      Te.current = N;
      try {
        await N;
      } finally {
        if (Te.current === N) {
          Ke.current = false;
          Te.current = null;
        }
      }
    },
    [a, Z],
  );
  const onSiteNameChange = useCallback(
    (s, i = false) => {
      g(s);
      oe.current = s;
      if (i) {
        Se(s);
        return;
      }
      if (K.current !== null) {
        window.clearTimeout(K.current);
      }
      Z("siteName", {
        state: "dirty",
        message: "即将自动保存",
      });
      K.current = window.setTimeout(() => {
        K.current = null;
        Se(oe.current);
      }, DIRTY_SAVE_DELAY_MS);
    },
    [Se, Z],
  );
  const Ue = useCallback(() => {
    const J_current = J.current;
    if (J_current) {
      return (
        Object.keys(
          settingsPatch(k.current, P.current, {
            savedFooterLinks: k.current.footer.customLinks,
          }),
        ).length > 0
      );
    }
    return false;
  }, []);
  const Re = useCallback(() => {
    if (
      $.current !== null ||
      K.current !== null ||
      we.current ||
      ce.current ||
      Ke.current ||
      Le.current.state !== "saved" ||
      ke.current.state !== "saved" ||
      oe.current.trim() !== H.current
    ) {
      return true;
    }
    return Ue();
  }, [Ue]);
  const Ot = useCallback(async () => {
    if (K.current !== null) {
      window.clearTimeout(K.current);
      K.current = null;
    }
    if (Te.current) {
      await Te.current;
    }
    if (oe.current.trim() !== H.current) {
      await Se(oe.current);
    }
    const s = $.current !== null;
    if ($.current !== null) {
      window.clearTimeout($.current);
      $.current = null;
    }
    if (we.current) {
      await Xe.current;
      if ($.current !== null) {
        window.clearTimeout($.current);
        $.current = null;
      }
    }
    const i = Ue();
    if (s || ce.current || i) {
      ce.current = false;
      await Ee();
      await Xe.current;
    }
  }, [Se, Ee, Ue]);
  useEffect(() => {
    const s = (i) => {
      if (!(!Re() && !it.current)) {
        i.preventDefault();
        i.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", s);
    return () => window.removeEventListener("beforeunload", s);
  }, [Re]);
  useEffect(
    () =>
      addLeaveGuard(async () => {
        if (it.current) {
          return false;
        }
        if (
          !Re() ||
          (($.current !== null || K.current !== null || we.current || ce.current || Ke.current) &&
            st.current !== "failed" &&
            (await Ot(), !Re()))
        ) {
          return true;
        }
        if (
          await confirm({
            title: "放弃未保存的修改？",
            message: "当前修改尚未保存成功，离开后将丢失并恢复为已保存外观。",
            confirmLabel: "放弃并离开",
            cancelLabel: "留在当前页",
            tone: "danger",
          })
        ) {
          if ($.current !== null) {
            window.clearTimeout($.current);
            $.current = null;
          }
          if (K.current !== null) {
            window.clearTimeout(K.current);
            K.current = null;
          }
          ce.current = false;
          fe(k.current);
          return true;
        }
        return false;
      }),
    [Re, Ot, confirm, fe],
  );
  useEffect(() => {
    if (!o || Dt.current) {
      return;
    }
    Dt.current = true;
    const s = readWallpaperSelection();
    if (!s) {
      return;
    }
    const i = s.target || "common";
    b(i);
    const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");
    const A =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 768px)").matches;
    const _ = resolvePresetTarget(i, {
      dark,
      mobile: A,
    });
    Pe.current = true;
    Pt.current = true;
    m((M) => {
      const Ce = {
        ...M,
        wallpaper: setWallpaperUrl(
          {
            ...M.wallpaper,
            enabled: true,
            sourceMode: "static",
          },
          _,
          s.url,
        ),
      };
      P.current = Ce;
      return Ce;
    });
    z("pz-wallpaper");
    setLocationHash("wallpaper");
    n_2("已从公开素材带入壁纸文件", "success");
    Oe(0);
  }, [o, Oe]);
  const ne = useCallback((s, i = true) => {
    z(s);
    if (i) {
      setLocationHash(DRAWER_HASHES[s]);
    }
  }, []);
  const onClose = useCallback(() => {
    z(null);
    setLocationHash("");
  }, []);
  useEffect(() => {
    if (!o) {
      return;
    }
    const s = (N, A) => {
      const _ = parseDrawerHash(N);
      if (_.drawer) {
        z(_.drawer);
      } else if (_.card) {
        x((M) => ({
          ...M,
          [_.card]: true,
        }));
        setLocationHash("");
      } else if (N && A) {
        setLocationHash("");
      }
    };
    if (At.current) {
      if (l.hash !== ct.current) {
        ct.current = l.hash;
        s(l.hash, false);
      }
    } else {
      At.current = true;
      ct.current = l.hash;
      if (!Pt.current) {
        s(window.location.hash || l.hash, true);
      }
    }
    const i = () => s(window.location.hash, false);
    window.addEventListener("hashchange", i);
    return () => window.removeEventListener("hashchange", i);
  }, [o, l.hash]);
  const onConfirm = async () => {
    ae.current = true;
    if ($.current !== null) {
      window.clearTimeout($.current);
      $.current = null;
    }
    if (K.current !== null) {
      window.clearTimeout(K.current);
      K.current = null;
    }
    ce.current = false;
    try {
      await S.run(
        () =>
          Ae(async () => {
            await saveViewSettings(viewSettingsPayload(w));
            try {
              window.sessionStorage.removeItem("personalization-settings");
            } catch {}
            const s = await fetchPersonalization();
            Et(s);
            const i = normalizeSettings(s.settings, s.homeShowcaseAccentPresets?.[0]?.color || "");
            fe(i);
            applyBootstrapPatch(a, {
              adminMenu: s.adminMenu,
              siteName: s.siteName,
              customCss: {
                available: !!i.publicUserCustomCss.css.trim(),
                enabled: i.publicUserCustomCss.enabled,
              },
            });
            p(false);
            wa({
              state: "saved",
              message: "已恢复默认外观",
            });
          }),
        {
          action: "恢复默认",
          successMessage: "已恢复默认外观",
          onError: (s, message) =>
            Z("settings", {
              state: "failed",
              message,
            }),
        },
      );
    } finally {
      ae.current = false;
    }
  };
  const ut = (s) =>
    x((i) => ({
      ...i,
      [s]: !i[s],
    }));
  const me = useMemo(
    () => sectionSummaries(r, o?.navigationModel ?? null),
    [r, o?.navigationModel],
  );
  const Ye =
    r.wallpaper.enabled &&
    r.wallpaper.sourceMode !== "random-api" &&
    r.wallpaper.url.trim() &&
    !isVideoUrl(r.wallpaper.url)
      ? r.wallpaper.url.trim()
      : "";
  const onLocalSearchNavigate = (s) => {
    if (s.domain !== "appearance") {
      return false;
    }
    const i = s.href.indexOf("#");
    const N = i >= 0 ? s.href.slice(i) : "";
    const A = N
      ? parseDrawerHash(N)
      : {
          drawer: null,
          card: null,
        };
    if (A.drawer) {
      ne(A.drawer);
      return true;
    }
    if (A.card) {
      x((M) => ({
        ...M,
        [A.card]: true,
      }));
      document.getElementById(A.card)?.scrollIntoView?.({
        behavior: "smooth",
        block: "center",
      });
    }
    return true;
  };
  if (dt.error && !o) {
    return (
      <div className="min-w-0 max-w-full admin-entry-stack" data-admin-page-view="personalization">
        <SettingsLayout activeDomain="appearance">
          <div className="admin-sg-grid glass-card">
            <S_2
              kind="error"
              title="个性化设置读取失败"
              reason={readErrorMessage(dt.error, "个性化设置")}
              action={{
                label: "重试",
                onClick: () => void dt.reload(),
              }}
            />
          </div>
        </SettingsLayout>
      </div>
    );
  }
  const loading = !o;
  const be = o?.activeFrontendTheme ?? null;
  const badge = be ? <Badge tone="neutral">仅官方默认主题</Badge> : undefined;
  const Ut = Math.round(r.glassmorphism.lightOpacity * 100);
  const Rt = Math.round(r.glassmorphism.darkOpacity * 100);
  const Na = [
    {
      label: "模糊",
      min: 0,
      max: 20,
      step: 1,
      value: r.glassmorphism.blur,
      display: `${r.glassmorphism.blur}px`,
      onChange: (blur) =>
        onUpdate((i) => ({
          ...i,
          glassmorphism: {
            ...i.glassmorphism,
            blur,
          },
        })),
    },
    {
      label: "饱和度",
      min: 80,
      max: 150,
      step: 5,
      value: r.glassmorphism.saturation,
      display: `${r.glassmorphism.saturation}%`,
      onChange: (saturation) =>
        onUpdate((i) => ({
          ...i,
          glassmorphism: {
            ...i.glassmorphism,
            saturation,
          },
        })),
    },
    {
      label: "日间透明度",
      min: 10,
      max: 100,
      step: 5,
      value: Ut,
      display: (Ut / 100).toFixed(2),
      onChange: (s) =>
        onUpdate((i) => ({
          ...i,
          glassmorphism: {
            ...i.glassmorphism,
            lightOpacity: s / 100,
          },
        })),
    },
    {
      label: "夜间透明度",
      min: 10,
      max: 100,
      step: 5,
      value: Rt,
      display: (Rt / 100).toFixed(2),
      onChange: (s) =>
        onUpdate((i) => ({
          ...i,
          glassmorphism: {
            ...i.glassmorphism,
            darkOpacity: s / 100,
          },
        })),
    },
  ];
  const za = [
    {
      id: "pz-nav-public",
      icon: "layout-navbar",
      title: "前台导航",
      desc: "入口显示、可见范围与顺序",
      badge: me.navPublic,
    },
    {
      id: "pz-nav-node",
      icon: "list-details",
      title: "节点详情标签",
      desc: "详情页标签显隐与顺序",
      badge: me.navNode,
    },
    {
      id: "pz-nav-admin",
      icon: "menu",
      title: "后台菜单",
      desc: "侧栏入口显隐与排序",
      badge: me.navAdmin,
    },
    {
      id: "pz-footer",
      icon: "layout-bottombar",
      title: "页脚",
      desc: "底部链接与备案文字",
      badge: me.footer,
      badgeTone: "neutral",
    },
  ];
  const Ta =
    c.state === "failed"
      ? "text-theme-error"
      : c.state === "dirty"
        ? "text-theme-warning"
        : c.state === "saving"
          ? "text-theme-accent"
          : "text-theme-secondary";
  const La = r.theme.defaultMode === "dark" ? "夜间" : r.theme.defaultMode === "light" ? "日间" : "跟随系统";
  const strip = [
    {
      key: "brand",
      label: "品牌与配色",
      dot: "neutral",
      loading,
      value: me.brand,
      meta: `默认明暗：${La}`,
      actionLabel: "编辑 →",
      onClick: () => ne("pz-brand"),
    },
    {
      key: "wallpaper",
      label: "壁纸与毛玻璃",
      dot: r.wallpaper.enabled || r.glassmorphism.enabled ? "success" : "neutral",
      loading,
      value: r.wallpaper.enabled ? "壁纸已启用" : "默认纯色",
      meta: r.glassmorphism.enabled ? `毛玻璃模糊 ${r.glassmorphism.blur}px` : "毛玻璃已关闭",
      actionLabel: "设置 →",
      onClick: () => ne("pz-wallpaper"),
    },
    {
      key: "home-view",
      label: "首页默认视图",
      dot: "success",
      loading,
      value: r.viewSettings.defaultView === "list" ? "列表视图" : "卡片视图",
      meta: `列表样式：${r.viewSettings.listStyle === "split" ? "分行" : "一体"}`,
      actionLabel: "配置 →",
      onClick: () => ne("pz-fields"),
    },
    {
      key: "screen",
      label: "大屏主题",
      dot: me.screen === "未启用" ? "neutral" : "success",
      loading,
      value: me.screen,
      meta: "Orbit 值守大屏",
      actionLabel: "选择 →",
      onClick: () => ne("pz-screen"),
    },
  ];
  const Pa = (
    <div
      className={`inline-flex items-center gap-1.5 min-w-0 text-xs ${Ta}`}
      data-state={c.state}
      role="status"
      aria-live="polite"
    >
      <I_2
        name={
          c.state === "saving"
            ? "loading"
            : c.state === "failed"
              ? "error"
              : c.state === "dirty"
                ? "cloud-upload"
                : "cloud-check"
        }
        size="sm"
        spin={c.state === "saving"}
        tone={
          c.state === "failed"
            ? "danger"
            : c.state === "dirty"
              ? "warning"
              : c.state === "saving"
                ? "accent"
                : "muted"
        }
      />
      <span className="whitespace-nowrap">{c.message}</span>
      {c.state === "failed" ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            const s = ke.current.state === "failed" || oe.current.trim() !== H.current;
            const i = Le.current.state === "failed" || Ue() || $.current !== null || ce.current;
            if (s) {
              Se(oe.current);
            }
            if (i) {
              Oe(0);
            }
          }}
        >
          重试
        </Button>
      ) : null}
    </div>
  );
  return (
    <div className="min-w-0 max-w-full admin-entry-stack" data-admin-page-view="personalization">
      <SettingsLayout
        activeDomain="appearance"
        statusSlot={loading ? null : Pa}
        actions={
          <a href="/" target="_blank" rel="noopener noreferrer" className="ds-button" data-size="sm">
            <span>查看真实前台</span>
            <I_2 name="external-link" size="xs" />
          </a>
        }
        strip={strip}
        onLocalSearchNavigate={onLocalSearchNavigate}
      >
        {be ? (
          <Banner
            tone="info"
            icon="color-swatch"
            role="status"
            actions={
              <>
                {be.hasSettingsSchema ? (
                  <a
                    href={`/admin/plugins?themeSettings=${encodeURIComponent(be.id)}#installed`}
                    className="ds-button"
                    data-size="sm"
                    data-variant="primary"
                  >
                    前往该主题设置
                  </a>
                ) : null}
                <a href="/admin/plugins#installed" className="ds-button" data-size="sm">
                  管理前台主题
                </a>
              </>
            }
          >
            <div className="flex flex-col gap-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <strong className="text-13 font-semibold text-theme-main">
                  当前前台正在使用自定义主题「{be.name}」
                </strong>
                {be.version ? <Badge tone="neutral">v{be.version}</Badge> : null}
              </div>
              <p className="m-0 text-xs text-theme-secondary">
                站点名称、导航、页脚、首页区块开关与默认明暗仍全站生效；下方的官方配色、壁纸、毛玻璃与自定义
                CSS 仅作用于官方默认主题。
              </p>
            </div>
          </Banner>
        ) : null}
        <SettingsSection title="外观与品牌">
          <SettingsGrid columns={2}>
            <SettingsCell
              title="默认明暗"
              description="新访客首次进入时的模式"
              loading={loading}
              loadingSlot="segmented"
              control={
                <SegmentedControl
                  size="sm"
                  ariaLabel="默认明暗"
                  value={r.theme.defaultMode}
                  options={THEME_MODES}
                  onChange={(defaultMode) =>
                    onUpdate((i) => ({
                      ...i,
                      theme: {
                        ...i.theme,
                        defaultMode,
                      },
                    }))
                  }
                />
              }
            />
            <SettingsCell
              title="站点品牌与配色"
              description={
                be ? "名称与 Logo 全站通用；配色与底色仅官方默认主题生效" : "名称、配色包、底色、Logo"
              }
              loading={loading}
              loadingSlot="summary"
              summary={me.brand}
              onClick={() => ne("pz-brand")}
            />
            <SettingsCell
              leading={
                <span
                  className="pz-wp-thumb-lead inline-flex items-center justify-center w-8 h-8 rounded-lg bg-theme-card border border-theme-light shrink-0 overflow-hidden bg-cover bg-center"
                  data-has-thumb={!loading && Ye ? "true" : undefined}
                  style={
                    !loading && Ye
                      ? {
                          "--pz-wp-thumb": `url("${Ye.replace(/["\\]/g, "\\$&")}")`,
                        }
                      : undefined
                  }
                  aria-hidden="true"
                >
                  {loading || !Ye ? <I_2 name="photo-video" size="base" tone="muted" /> : null}
                </span>
              }
              title="壁纸"
              badge={badge}
              description="背景图片、视频或动态预设"
              loading={loading}
              loadingSlot="wide"
              onClick={() => ne("pz-wallpaper")}
              control={
                <>
                  <Button variant="ghost" size="sm" onClick={() => ne("pz-wallpaper")}>
                    设置
                    <I_2 name="open" size="xs" />
                  </Button>
                  <Switch
                    label="启用壁纸"
                    checked={r.wallpaper.enabled}
                    onChange={(s) =>
                      onUpdate((i) => ({
                        ...i,
                        wallpaper: {
                          ...i.wallpaper,
                          enabled: s,
                        },
                      }))
                    }
                  />
                </>
              }
            />
            <SettingsCell
              id="pz-card-glass"
              title="毛玻璃"
              badge={badge}
              description="半透明磨砂卡片，可与壁纸独立开关"
              loading={loading}
              loadingSlot="wide"
              expanded={h["pz-card-glass"]}
              control={
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-expanded={h["pz-card-glass"]}
                    onClick={() => ut("pz-card-glass")}
                  >
                    细项
                    <I_2 name={h["pz-card-glass"] ? "collapse" : "expand"} size="xs" />
                  </Button>
                  <Switch
                    label="启用毛玻璃"
                    checked={r.glassmorphism.enabled}
                    onChange={(s) =>
                      onUpdate((i) => ({
                        ...i,
                        glassmorphism: {
                          ...i.glassmorphism,
                          enabled: s,
                        },
                      }))
                    }
                  />
                </>
              }
              expandedContent={
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-x-[18px] gap-y-2.5">
                    {Na.map((s) => (
                      <SliderRow {...s} key={s.label} />
                    ))}
                  </div>
                  <InlineSwitch
                    label="日间自动提亮"
                    text="日间自动提亮"
                    tooltip="根据壁纸明暗自动调节日间磨砂卡片亮度"
                    checked={r.glassmorphism.dayAutoLift}
                    onChange={(dayAutoLift) =>
                      onUpdate((i) => ({
                        ...i,
                        glassmorphism: {
                          ...i.glassmorphism,
                          dayAutoLift,
                        },
                      }))
                    }
                  />
                </div>
              }
            />
            <SettingsCell
              title="页面切换动画"
              description="控制访客前台页面切换时的过渡动效"
              loading={loading}
              loadingSlot="switch"
              control={
                <Switch
                  label="页面切换动画"
                  checked={r.theme.pageTransitionsEnabled}
                  onChange={(pageTransitionsEnabled) =>
                    onUpdate((i) => ({
                      ...i,
                      theme: {
                        ...i.theme,
                        pageTransitionsEnabled,
                      },
                    }))
                  }
                />
              }
            />
            <SettingsCell
              title="大屏主题"
              description="独立全屏展示页，抽屉内支持封面预览与新标签页直达"
              loading={loading}
              loadingSlot="summary"
              summary={me.screen}
              summaryDot={me.screen === "未启用" ? "neutral" : "success"}
              onClick={() => ne("pz-screen")}
            />
          </SettingsGrid>
        </SettingsSection>
        <SettingsSection title="首页内容">
          <SettingsGrid columns={2}>
            <SettingsCell
              title="服务器列表"
              description="访客默认视图、排序与字段"
              loading={loading}
              loadingSlot="wide"
              onClick={() => ne("pz-fields")}
              control={
                <>
                  <SegmentedControl
                    size="sm"
                    ariaLabel="默认视图"
                    value={r.viewSettings.defaultView}
                    options={LAYOUT_OPTIONS}
                    onChange={(s) => {
                      onUpdate((i) => ({
                        ...i,
                        viewSettings: {
                          ...i.viewSettings,
                          defaultView: s,
                        },
                      }));
                    }}
                  />
                  <Button variant="ghost" size="sm" onClick={() => ne("pz-fields")}>
                    设置
                    <I_2 name="open" size="xs" />
                  </Button>
                </>
              }
            />
            <SettingsCell
              title="节点统计"
              description="顶部在线与离线数量"
              loading={loading}
              loadingSlot="switch"
              control={
                <Switch
                  label="节点统计"
                  checked={r.nodesStatus.enabled}
                  onChange={(s) =>
                    onUpdate((i) => ({
                      ...i,
                      nodesStatus: {
                        ...i.nodesStatus,
                        enabled: s,
                      },
                    }))
                  }
                />
              }
            />
            <SettingsCell
              title="网络统计"
              description="顶部实时速度与周期流量"
              loading={loading}
              loadingSlot="switch"
              control={
                <Switch
                  label="网络统计"
                  checked={r.networkStatus.enabled}
                  onChange={(s) =>
                    onUpdate((i) => ({
                      ...i,
                      networkStatus: {
                        ...i.networkStatus,
                        enabled: s,
                      },
                    }))
                  }
                />
              }
            />
            <SettingsCell
              id="pz-card-asset"
              title="资产预览"
              description="剩余价值、月均成本和收机溢价合计"
              loading={loading}
              loadingSlot="wide"
              expanded={h["pz-card-asset"]}
              control={
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-expanded={h["pz-card-asset"]}
                    onClick={() => ut("pz-card-asset")}
                  >
                    细项
                    <I_2 name={h["pz-card-asset"] ? "collapse" : "expand"} size="xs" />
                  </Button>
                  <Switch
                    label="资产预览"
                    checked={r.assetPreview.enabled}
                    onChange={(s) =>
                      onUpdate((i) => ({
                        ...i,
                        assetPreview: {
                          ...i.assetPreview,
                          enabled: s,
                        },
                      }))
                    }
                  />
                </>
              }
              expandedContent={
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className={SLIDER_LABEL_CLASS}>显示金额</span>
                    <SegmentedControl
                      size="sm"
                      ariaLabel="显示金额"
                      value={r.assetPreview.valueDisplayMode}
                      options={ASSET_MODES}
                      onChange={(valueDisplayMode) =>
                        onUpdate((i) => ({
                          ...i,
                          assetPreview: {
                            ...i.assetPreview,
                            valueDisplayMode,
                          },
                        }))
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className={SLIDER_LABEL_CLASS}>小数位</span>
                    <SegmentedControl
                      size="sm"
                      ariaLabel="小数位"
                      value={String(r.assetPreview.decimalPlaces)}
                      options={DECIMAL_OPTIONS}
                      onChange={(s) =>
                        onUpdate((i) => ({
                          ...i,
                          assetPreview: {
                            ...i.assetPreview,
                            decimalPlaces: Number(s),
                          },
                        }))
                      }
                    />
                  </div>
                  <InlineSwitch
                    label="数字滚动动画"
                    text="数字滚动动画"
                    checked={r.assetPreview.enableAnimation}
                    onChange={(enableAnimation) =>
                      onUpdate((i) => ({
                        ...i,
                        assetPreview: {
                          ...i.assetPreview,
                          enableAnimation,
                        },
                      }))
                    }
                  />
                </div>
              }
            />
            <SettingsCell
              span="full"
              title="地区分布"
              description="各地区节点数量标签"
              loading={loading}
              loadingSlot="switch"
              control={
                <Switch
                  label="地区分布"
                  checked={r.regionDisplay.enabled}
                  onChange={(s) =>
                    onUpdate((i) => ({
                      ...i,
                      regionDisplay: {
                        ...i.regionDisplay,
                        enabled: s,
                      },
                    }))
                  }
                />
              }
              expanded
              expandedContent={
                <div
                  className="pz-subcard"
                  id="pz-card-map"
                  data-disabled={r.regionDisplay.enabled ? undefined : "true"}
                >
                  <SettingRow
                    className="px-3 py-2.5"
                    icon="map-2"
                    title="地图"
                    desc={r.regionDisplay.enabled ? "地区标签旁的地区地图" : "需先开启地区分布"}
                    control={
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!r.regionDisplay.enabled}
                          aria-expanded={h["pz-card-map"]}
                          onClick={() => ut("pz-card-map")}
                        >
                          细项
                          <I_2 name={h["pz-card-map"] ? "collapse" : "expand"} size="xs" />
                        </Button>
                        <Switch
                          label="地区地图"
                          checked={r.regionDisplay.showGlobe}
                          disabled={!r.regionDisplay.enabled}
                          onChange={(showGlobe) =>
                            onUpdate((i) => ({
                              ...i,
                              regionDisplay: {
                                ...i.regionDisplay,
                                showGlobe,
                              },
                            }))
                          }
                        />
                      </>
                    }
                  />
                  {h["pz-card-map"] && r.regionDisplay.enabled ? (
                    <div className={`${SUBSECTION_CLASS} px-3 py-2.5`}>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <span className={SLIDER_LABEL_CLASS}>样式</span>
                        <SegmentedControl
                          size="sm"
                          ariaLabel="地图样式"
                          value={r.regionDisplay.mapView}
                          options={MAP_MODES}
                          onChange={(mapView) =>
                            onUpdate((i) => ({
                              ...i,
                              regionDisplay: {
                                ...i.regionDisplay,
                                mapView,
                              },
                            }))
                          }
                        />
                        <InlineSwitch
                          label="手机上隐藏"
                          text="手机上隐藏"
                          checked={r.regionDisplay.hideMobileGlobe}
                          onChange={(hideMobileGlobe) =>
                            onUpdate((i) => ({
                              ...i,
                              regionDisplay: {
                                ...i.regionDisplay,
                                hideMobileGlobe,
                              },
                            }))
                          }
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <span className={SLIDER_LABEL_CLASS}>叠加层</span>
                        {MAP_TOGGLES.map((s) => (
                          <InlineSwitch
                            label={s.label}
                            text={s.text}
                            checked={r.regionDisplay[s.key]}
                            onChange={(i) =>
                              onUpdate((N) => ({
                                ...N,
                                regionDisplay: {
                                  ...N.regionDisplay,
                                  [s.key]: i,
                                },
                              }))
                            }
                            key={s.key}
                          />
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              }
            />
          </SettingsGrid>
        </SettingsSection>
        <SettingsSection title="导航与页脚">
          <SettingsGrid columns={2}>
            {za.map((s) => (
              <SettingsCell
                title={s.title}
                description={s.desc}
                loading={loading}
                loadingSlot="summary"
                summary={s.badge}
                onClick={() => ne(s.id)}
                key={s.id}
              />
            ))}
            <SettingsCell
              span="full"
              title="顶部导航"
              description="滚动页面时顶部导航栏的停靠方式"
              loading={loading}
              loadingSlot="segmented"
              control={
                <SegmentedControl
                  size="sm"
                  ariaLabel="顶部导航滚动方式"
                  value={r.navigation.scrollBehavior}
                  options={NAV_SCROLL_OPTIONS}
                  onChange={(scrollBehavior) =>
                    onUpdate((i) => ({
                      ...i,
                      navigation: {
                        ...i.navigation,
                        scrollBehavior,
                      },
                    }))
                  }
                />
              }
            />
          </SettingsGrid>
        </SettingsSection>
        <SettingsSection title="高级与重置">
          <SettingsGrid columns={2}>
            <SettingsCell
              title="自定义 CSS"
              badge={badge}
              description="仅影响前台，关闭后保留内容"
              loading={loading}
              loadingSlot="wide"
              onClick={() => ne("pz-css")}
              control={
                <>
                  <Button variant="ghost" size="sm" onClick={() => ne("pz-css")}>
                    编辑
                    <I_2 name="open" size="xs" />
                  </Button>
                  <Switch
                    label="启用自定义 CSS"
                    checked={r.publicUserCustomCss.enabled}
                    onChange={(s) =>
                      onUpdate((i) => ({
                        ...i,
                        publicUserCustomCss: {
                          ...i.publicUserCustomCss,
                          enabled: s,
                        },
                      }))
                    }
                  />
                </>
              }
            />
            <SettingsCell
              title="恢复默认外观"
              description="重置配色、壁纸、毛玻璃与卡片布局"
              loading={loading}
              loadingSlot="action"
              control={
                <Button variant="ghost" tone="danger" size="sm" onClick={() => p(true)}>
                  恢复默认
                </Button>
              }
            />
          </SettingsGrid>
        </SettingsSection>
      </SettingsLayout>
      <FieldsDrawer
        open={C === "pz-fields"}
        settings={r}
        sortOptions={
          o?.homeSortOptions || [
            {
              type: "default",
              label: "默认",
            },
          ]
        }
        onClose={onClose}
        onUpdate={onUpdate}
      />
      <BrandDrawer
        open={C === "pz-brand"}
        siteName={d}
        settings={r}
        onClose={onClose}
        onSiteNameChange={onSiteNameChange}
        onUpdate={onUpdate}
        onOpenMediaPicker={O}
      />
      <WallpaperDrawer
        open={C === "pz-wallpaper"}
        settings={r}
        csrfToken={a.viewer.csrfToken}
        presetTarget={presetTarget}
        onPresetTargetChange={b}
        onClose={onClose}
        onUpdate={onUpdate}
        onOpenMediaPicker={O}
      />
      <ScreenDrawer
        open={C === "pz-screen"}
        settings={r}
        accentPresets={o?.homeShowcaseAccentPresets || []}
        onClose={onClose}
        onUpdate={onUpdate}
      />
      {o?.navigationModel ? (
        <>
          <PublicNavDrawer
            open={C === "pz-nav-public"}
            settings={r}
            model={o.navigationModel}
            onClose={onClose}
            onOpenScreenDrawer={() => ne("pz-screen")}
            onUpdate={onUpdate}
          />
          <NodeTabsDrawer
            open={C === "pz-nav-node"}
            settings={r}
            model={o.navigationModel}
            onClose={onClose}
            onUpdate={onUpdate}
          />
          <AdminMenuDrawer
            open={C === "pz-nav-admin"}
            settings={r}
            model={o.navigationModel}
            onClose={onClose}
            onUpdate={onUpdate}
          />
        </>
      ) : null}
      <FooterDrawer
        open={C === "pz-footer"}
        settings={r}
        savedFooterLinks={savedFooterLinks}
        footerIconKeys={o?.footerIconKeys || []}
        onClose={onClose}
        onUpdate={onUpdate}
      />
      <CustomCssDrawer open={C === "pz-css"} settings={r} onClose={onClose} onUpdate={onUpdate} />
      <MediaPickerDialog request={request} onClose={() => O(null)} />
      {dialog}
      <ConfirmDialog
        open={open}
        title="恢复默认外观"
        confirmLabel={S.busy ? "正在恢复" : "确认恢复默认"}
        confirmVariant="primary"
        tone="danger"
        busy={S.busy}
        onCancel={() => p(false)}
        onConfirm={onConfirm}
        message={
          <div className="flex flex-col gap-2.5 text-13 leading-relaxed text-theme-main">
            <p className="m-0">
              <strong>将重置为默认：</strong>
              Logo、配色、壁纸、毛玻璃、默认明暗、卡片字段、默认视图、访客默认排序与网络读数、顶部导航滚动方式；大屏主题和自定义
              CSS 将关闭（CSS 内容保留）。
            </p>
            <p className="m-0 text-theme-secondary">
              <strong>保持不变：</strong>
              游客可见范围、首页模块开关、导航菜单和页脚设置。
            </p>
          </div>
        }
      />
    </div>
  );
}
export function prefetch(t, a) {
  return fetchPersonalization().catch(() => null);
}
export { PersonalizationPage as default, prefetch as prefetchPersonalizationData };
