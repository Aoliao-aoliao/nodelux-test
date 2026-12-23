import {
  useRef,
  useState,
  useEffect,
  useMemo,
  Fragment,
  memo,
  useSyncExternalStore,
} from "react";
import {
  hasCoordinates,
  isGeoConflict,
  RISK_GROUPS,
  RISK_STATE_LABELS,
  GeoAttribution,
  GEO_CONFLICT_TEXT,
  RISK_LABELS,
} from "./ip-geo";
import {
  statusLabel,
  statusTone,
  formatQueriedAt,
  riskScore,
  riskFlag,
  countStatuses,
  serviceChange,
  countryLabel,
  buildProfileView,
  previousQuery,
} from "./profile";
import { StateView } from "./State";
import { Icon } from "./Icon";
import { Dialog, toast } from "./ui-core";
import { fetchJSON, apiFetch, describeRequestError } from "./http";
import { copyText } from "./clipboard";
import { isPluginDisabledError, TabSkeleton, SkelFill } from "./app";
import { WorldMap } from "./world-map";
import { WORLD_OUTLINE_DETAIL_URL } from "./world-outline-detail";
import "./runtime";
import "./format";
import "./traffic-libs";
function useIpProfile(sid, admin, c = fetchJSON, d = true) {
  let t = {
    location: null,
    streaming: null,
    locationError: "",
    streamingError: "",
    streamingDisabled: !d,
    loading: false,
    refreshingIP: false,
    settled: false,
  };
  let l = false;
  let s = 0;
  let o;
  let p = null;
  let b;
  const set = new Set();
  const y = (m) => {
    t = {
      ...t,
      ...m,
    };
    set.forEach((v) => v());
  };
  const g = () => l && !document.hidden;
  const N = `/api/servers/${encodeURIComponent(sid)}`;
  async function r(m, signal, method = "GET") {
    const I = await c(N + m, {
      signal,
      method,
      cache: "no-store",
    });
    // data 为空表示还没有结果，不是出错
    if (!I.success || I.data === undefined || I.data?.success === false) {
      throw new Error("服务响应异常");
    }
    return I.data;
  }
  function h() {
    clearTimeout(o);
    if (g()) {
      o = setTimeout(
        () => {
          refresh();
        },
        ["queued", "running"].includes(t.streaming?.lastAttempt?.status || "")
          ? 10000
          : 30000,
      );
    }
  }
  function w() {
    ++s;
    clearTimeout(o);
    clearTimeout(b);
    p?.abort();
    p = null;
    y({
      loading: false,
      refreshingIP: false,
    });
  }
  async function refresh() {
    if (!g() || t.loading || t.refreshingIP) {
      return;
    }
    clearTimeout(o);
    const m = ++s;
    const abortController = new AbortController();
    p = abortController;
    const x = (b = setTimeout(
      () => abortController.abort(new DOMException("timeout", "TimeoutError")),
      15000,
    ));
    y({
      loading: true,
    });
    const I = t.streamingDisabled ? ["location"] : ["streaming", "location"];
    await Promise.allSettled(
      I.map(async (k) => {
        try {
          const $ =
            k === "streaming"
              ? await r("/streaming-unlock", abortController.signal)
              : await r("/ip-info", abortController.signal);
          if (m === s) {
            y({
              [k]: $,
              [`${k}Error`]: "",
            });
          }
        } catch (error) {
          if (m !== s) {
            return;
          }
          if (k === "streaming" && isPluginDisabledError(error)) {
            y({
              streaming: null,
              streamingError: "",
              streamingDisabled: true,
            });
          } else {
            const object = k === "streaming" ? "平台结果" : "IP 信息";
            const m = describeRequestError(error, `读取${object}`, {
              read: true,
              object,
            });
            y({
              [`${k}Error`]: `${m.message || `${object}读取失败，请稍后刷新`}${t[k] ? "，当前保留上次结果。" : ""}`,
            });
          }
        }
      }),
    );
    clearTimeout(x);
    if (m === s) {
      p = null;
      y({
        loading: false,
        settled: true,
      });
      h();
    }
  }
  async function refreshIP() {
    if (!admin || !g() || t.loading || t.refreshingIP) {
      return null;
    }
    clearTimeout(o);
    const m = ++s;
    const abortController = new AbortController();
    p = abortController;
    const x = (b = setTimeout(
      () => abortController.abort(new DOMException("timeout", "TimeoutError")),
      30000,
    ));
    y({
      refreshingIP: true,
    });
    try {
      const location = await r(
        "/ip-location/refresh",
        abortController.signal,
        "POST",
      );
      if (m !== s) {
        return null;
      }
      y({
        location,
        locationError: "",
      });
      return {
        message: location?.historyWarning || "IP 信息已更新",
        tone: location?.historyWarning ? "warning" : "success",
      };
    } catch (error) {
      if (m === s) {
        const m = describeRequestError(error, "更新 IP 信息");
        return {
          message: m.message || "更新 IP 信息失败",
          tone: m.kind === "unknown" ? "warning" : "error",
        };
      }
      return null;
    } finally {
      clearTimeout(x);
      if (m === s) {
        p = null;
        y({
          refreshingIP: false,
        });
        h();
      }
    }
  }
  const q = () => {
    if (g()) {
      refresh();
    } else {
      w();
    }
  };
  return {
    getSnapshot: () => t,
    subscribe(m) {
      set.add(m);
      return () => {
        set.delete(m);
      };
    },
    start() {
      if (!l) {
        l = true;
        document.addEventListener("visibilitychange", q);
        refresh();
      }
    },
    stop() {
      l = false;
      document.removeEventListener("visibilitychange", q);
      w();
    },
    refresh,
    refreshIP,
  };
}
const BRAND_ICONS_URL = "/_nlx/assets/brands-BQoXsYA2.svg";
const CATALOG_ICONS_URL = "/_nlx/assets/catalog-DzCiRU8h.svg";
const MONO_BRANDS = new Set([
  "netflix",
  "disney",
  "prime",
  "openai",
  "tiktok",
  "claude",
  "gemini",
  "max",
  "hulu",
  "paramount",
]);
const KNOWN_BRANDS = new Set([
  "prime",
  "max",
  "hulu",
  "iqiyi",
  "catchplay",
  "ofiii",
  "hoy",
  "mytvsuper",
  "sonyliv",
  "viutv",
  "erogamescape",
  "fod",
  "jcom",
  "dam",
  "lemino",
  "mgstage",
  "musicjp",
  "nhk",
  "rakutenmagazine",
  "telasa",
  "tver",
  "videomarket",
  "kbs",
  "mewatch",
  "trueid",
  "kplus",
  "sooka",
  "tataplay",
  "mxplayer",
  "zee5",
  "kayo",
  "maori",
  "neon",
  "stan",
  "aetv",
  "amc",
  "britbox",
  "cw",
  "fox",
  "fubo",
  "kocowa",
  "mgm",
  "pluto",
  "shudder",
  "sling",
  "starz",
  "tlc",
  "tubi",
  "skyshowtime",
  "tnt",
  "bbc",
  "itvx",
  "sky",
  "france",
  "joyn",
  "zdf",
  "nlziet",
  "npo",
  "raiplay",
]);
const BRAND_ALIASES = {
  Netflix: "netflix",
  "Netflix CDN": "netflix",
  "Disney+": "disney",
  "Amazon Prime Video": "prime",
  "OpenAI ChatGPT": "openai",
  TikTok: "tiktok",
  "Anthropic Claude": "claude",
  "Google Gemini": "gemini",
  Max: "max",
  Hulu: "hulu",
  "Hulu Japan": "hulu",
  ParamountPlus: "paramount",
  Apple: "apple",
  "Bilibili Anime": "bilibili",
  Bing: "bing",
  Dazn: "dazn",
  "Google Play Store": "googleplay",
  iQiYi: "iqiyi",
  Reddit: "reddit",
  "Spotify Registration": "spotify",
  Steam: "steam",
  "TVBAnywhere+": "tvb",
  encoreTVB: "tvb",
  "Viu.com": "viu",
  WeTV: "wetv",
  "Wikipedia Editability": "wikipedia",
  "X (formerly Twitter)": "x",
  "Youtube CDN": "youtube",
  "Youtube Premium": "youtube",
  "4GTV": "4gtv",
  "Bahamut Anime": "bahamut",
  "CatchPlay+": "catchplay",
  "Friday Video": "friday",
  "Hami Video": "hami",
  KKTV: "kktv",
  LiTV: "litv",
  LineTV: "linetv",
  MyVideo: "myvideo",
  Ofiii: "ofiii",
  "Hoy TV": "hoy",
  MyTVSuper: "mytvsuper",
  "NBA TV": "nba",
  SonyLiv: "sonyliv",
  "Viu.TV": "viutv",
  Abema: "abema",
  AnimeFesta: "animefesta",
  "D Anime Store": "danime",
  DMM: "dmm",
  ErogameScape: "erogamescape",
  "FOD (Fuji TV)": "fod",
  "J:COM On Demand": "jcom",
  Kancolle: "kancolle",
  "Karaoke@DAM": "dam",
  Lemino: "lemino",
  MGStage: "mgstage",
  Mora: "mora",
  "Music.jp": "musicjp",
  "NHK+": "nhk",
  Niconico: "niconico",
  "Pretty Derby Japan": "umamusume",
  "Princess Connect Re:Dive Japan": "priconne",
  "Project Sekai: Colorful Stage": "projectsekai",
  Radiko: "radiko",
  "Rakuten Magazine": "rakutenmagazine",
  "Rakuten TV JP": "rakutentv",
  "Rakuten TV EU": "rakutentv",
  Telasa: "telasa",
  TVer: "tver",
  "U-NEXT": "unext",
  VideoMarket: "videomarket",
  Watcha: "watcha",
  Wowow: "wowow",
  SOOP: "soop",
  "Coupang Play": "coupang",
  KBS: "kbs",
  "Naver TV": "naver",
  "Panda TV": "panda",
  "Spotv Now": "spotv",
  Tving: "tving",
  Wavve: "wavve",
  "A&E TV": "aetv",
  "Acorn TV": "acorn",
  "AMC+": "amc",
  BritBox: "britbox",
  "CBC Gem": "cbc",
  Crave: "crave",
  Crunchyroll: "crunchyroll",
  "CW TV": "cw",
  "DirecTV Stream": "directv",
  "DirecTV GO": "directv",
  "Discovery+": "discovery",
  "Discovery+ UK": "discovery",
  "ESPN+": "espn",
  FOX: "fox",
  "Fubo TV": "fubo",
  FXNOW: "fx",
  Hotstar: "hotstar",
  "KOCOWA+": "kocowa",
  "MGM+": "mgm",
  "NBC TV": "nbc",
  "NFL+": "nfl",
  "Peacock TV": "peacock",
  Philo: "philo",
  "Pluto TV": "pluto",
  Shudder: "shudder",
  "Sling TV": "sling",
  Starz: "starz",
  "TLC GO": "tlc",
  "Tubi TV": "tubi",
  Viaplay: "viaplay",
  "Sky Show Time": "skyshowtime",
  TNTSports: "tnt",
  "Eurosport RO": "eurosport",
  "Setanta Sports": "setanta",
  "BBC iPlayer": "bbc",
  ITVX: "itvx",
  "Channel 4": "channel4",
  "Channel 5": "channel5",
  "Sky Go": "sky",
  "Sky DE": "sky",
  "Sky CH": "sky",
  "Sky Go NZ": "sky",
  "Canal+": "canal",
  Molotov: "molotov",
  "France TV": "france",
  Joyn: "joyn",
  ZDF: "zdf",
  NLZIET: "nlziet",
  "Video Land": "videoland",
  "NPO Start Plus": "npo",
  "Movistar Plus+": "movistar",
  "Rai Play": "raiplay",
  Amediateka: "amediateka",
  DSTV: "dstv",
  MeWatch: "mewatch",
  "AIS Play": "ais",
  TrueID: "trueid",
  "Galaxy Play": "galaxyplay",
  "K+": "kplus",
  Sooka: "sooka",
  "Tata Play": "tataplay",
  "MX Player": "mxplayer",
  Zee5: "zee5",
  "10 Play": "10play",
  "7Plus": "7plus",
  "ABC iView": "abc",
  "Channel 9": "channel9",
  "Doc Play": "docplay",
  "Kayo Sports": "kayo",
  "Maori TV": "maori",
  "Neon TV": "neon",
  "SBS on Demand": "sbs",
  Stan: "stan",
  "Three Now": "threenow",
  "Microsoft Copilot": "copilot",
  "Quora Poe": "poe",
  "Perplexity AI": "perplexity",
  "Mistral AI": "mistral",
  "x.AI Grok": "grok",
  "ByteDance Coze": "coze",
  DeepSeek: "deepseek",
  "Moonshot Kimi": "kimi",
  "Dola AI": "dola",
};
const BRAND_SET = new Set(Object.values(BRAND_ALIASES));
function ServiceIcon({ service, preferred }) {
  const c = preferred || BRAND_ALIASES[service.name];
  return (
    <span
      className={`ipp-brand${c && KNOWN_BRANDS.has(c) ? " ipp-brand-wide" : ""}`}
      aria-hidden="true"
    >
      {c && BRAND_SET.has(c) ? (
        <svg viewBox="0 0 64 64" focusable="false">
          <use
            href={`${MONO_BRANDS.has(c) ? BRAND_ICONS_URL : CATALOG_ICONS_URL}#${c}`}
          />
        </svg>
      ) : (
        <Icon name="device-desktop" />
      )}
    </span>
  );
}
function StatusBadge({ status }) {
  return (
    <span className={`ipp-badge ipp-pill ipp-${statusTone(status)}`}>
      <i />
      {statusLabel(status)}
    </span>
  );
}
function HistoryDots({ history }) {
  if (history.length) {
    return (
      <span
        className="ipp-timeline"
        role="img"
        aria-label={history
          .map(
            (n) => `${formatQueriedAt(n.at)} ${statusLabel(n.service?.status)}`,
          )
          .join("；")}
      >
        {history.map((n, c) => (
          <i
            className={`ipp-${statusTone(n.service?.status)}`}
            data-tooltip={`${formatQueriedAt(n.at)} · ${statusLabel(n.service?.status)}`}
            aria-hidden="true"
            key={c}
          />
        ))}
      </span>
    );
  }
  return <span className="ipp-muted">暂无记录</span>;
}
function Sparkline({
  samples,
  max = 100,
  steps = false,
  label,
  large = false,
}) {
  const ref = useRef(null);
  const s = useRef(null);
  const o = useRef({
    samples,
    max,
    steps,
    label,
  });
  o.current = {
    samples,
    max,
    steps,
    label,
  };
  const [p, b] = useState(false);
  const E = JSON.stringify([samples, max, steps, label]);
  const y = !samples.length || samples.every((g) => g.value === null);
  useEffect(() => {
    if (y) {
      return;
    }
    let g = false;
    import("./ip-profile-renderer")
      .then((N) => {
        if (!(g || !ref.current)) {
          s.current = N.mount(ref.current);
          s.current.update(o.current);
        }
      })
      .catch(() => {
        if (!g) {
          b(true);
        }
      });
    return () => {
      g = true;
      s.current?.destroy();
      s.current = null;
    };
  }, [y]);
  useEffect(() => {
    s.current?.update(o.current);
  }, [E]);
  if (y) {
    return <span className="ipp-muted">暂无历史数据</span>;
  }
  return (
    <div
      ref={ref}
      className={`ipp-spark${large ? " ipp-spark-large" : ""}`}
      role="img"
      aria-label={`${label}，${samples.map((g) => `${formatQueriedAt(g.at)} ${g.value ?? "未确定"}`).join("；")}`}
    >
      {p ? "图表加载失败" : null}
    </div>
  );
}
function nearbyLandPath(outline, lat, lon) {
  const d = Math.max(0.3, Math.cos((lat * Math.PI) / 180));
  return WorldMap.landPath(
    outline,
    WorldMap.centerOn(
      {
        lon,
        lat,
      },
      {
        width: 340,
        height: 200,
        spanDeg: 340 / (8 * d),
        anchor: [170, 108],
      },
    ),
  );
}
let outlineCache = null;
function useWorldOutline(i) {
  const [n, c] = useState(outlineCache);
  const [failed, t] = useState(false);
  useEffect(() => {
    if (!i || n) {
      return;
    }
    const abortController = new AbortController();
    t(false);
    WorldMap.load(WORLD_OUTLINE_DETAIL_URL, apiFetch, abortController.signal)
      .then((s) => {
        if (!abortController.signal.aborted) {
          outlineCache = s;
          c(s);
        }
      })
      .catch(() => {
        if (!abortController.signal.aborted) {
          t(true);
        }
      });
    return () => abortController.abort();
  }, [i, n]);
  return {
    outline: n,
    failed,
  };
}
function LocationMap({ location, outline, failed, loading }) {
  const t = hasCoordinates(location);
  const l = t ? location.latitude : 0;
  const s = t ? location.longitude : 0;
  const d = useMemo(() => {
    if (outline && t) {
      return nearbyLandPath(outline, l, s);
    }
    return "";
  }, [outline, t, l, s]);
  if (!t || failed || !outline) {
    return (
      <span className="ipp-map-empty">
        {failed
          ? "地图加载失败，刷新页面重试"
          : !t && !loading
            ? "暂无坐标"
            : "正在读取位置"}
      </span>
    );
  }
  const p = /^[a-z]{2}$/i.test(location.countryCode || "")
    ? location.countryCode.toUpperCase()
    : "";
  const b = isGeoConflict(location);
  return (
    <svg
      viewBox="0 0 340 200"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label={`${location.countryNameZh || location.country || ""}附近区域地图，${b ? "位置待确认" : "城市级近似位置"}`}
    >
      <path
        className="ipp-map-grid"
        d="M0 50H340M0 100H340M0 150H340M55 0V200M110 0V200M165 0V200M220 0V200M275 0V200"
      />
      {d && <path className="ipp-map-land" d={d} />}
      {!b && (
        <>
          <circle className="ipp-map-ring" cx="170" cy="108" r="19" />
          <circle className="ipp-map-ring" cx="170" cy="108" r="9" />
          <path className="ipp-map-callout" d="M175 108h25l8-10h40" />
          <circle className="ipp-map-point" cx="170" cy="108" r="4" />
          <text className="ipp-map-label" x="210" y="92">
            {p}
          </text>
        </>
      )}
    </svg>
  );
}
function FieldList({ rows }) {
  return (
    <dl className="ipp-fields">
      {rows.map(([n, c]) => (
        <Fragment key={n}>
          <dt>{n}</dt>
          <dd>{c ?? "—"}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
function HistoryTable({ labels, rows }) {
  return (
    <div className="ipp-table-scroll">
      <table className="ipp-history-table">
        <thead>
          <tr>
            {labels.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((c, d) => (
            <tr key={d}>
              {c.map((t, l) => (
                <td key={l}>{t ?? "—"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function DetailSection({ title, note, children }) {
  return (
    <section className="ipp-detail-section">
      <h3>
        {title}
        {note && <span>{note}</span>}
      </h3>
      {children}
    </section>
  );
}
const Note = ({ children }) => <p className="ipp-note">{children}</p>;
function ServiceDetail({ model, row, range, detailed, displayIP }) {
  const history = row.history.slice(-range);
  const row_current = row.current;
  return (
    <>
      <div className="ipp-detail-identity">
        <ServiceIcon service={row_current} preferred={row.brand} />
        <div>
          <h2>{row.title}</h2>
          <p>
            {row.groupTitle}
            {" · "}
            {model.report?.family}
          </p>
        </div>
      </div>
      <div className="ipp-detail-result">
        <div>
          <StatusBadge status={row_current.status} />
          <span>{countryLabel(row_current.region)}</span>
        </div>
        <p>
          {row.previous
            ? `${formatQueriedAt(model.comparable[1]?.checkedAt)}为“${statusLabel(row.previous.status)}”，本次为“${statusLabel(row_current.status)}”。`
            : "尚无同一检测范围的上次记录，本次结果不代表一直如此。"}
        </p>
      </div>
      <DetailSection
        title={`最近 ${history.length} 次检测`}
        note="每一格对应一次实际记录"
      >
        <div className="ipp-detail-timeline">
          <HistoryDots history={history} />
        </div>
        <HistoryTable
          labels={["检测时间", "结果", "识别地区"]}
          rows={[...history]
            .reverse()
            .map((o) => [
              formatQueriedAt(o.at),
              <StatusBadge status={o.service?.status} />,
              countryLabel(o.service?.region),
            ])}
        />
      </DetailSection>
      <DetailSection title="检测信息">
        <FieldList
          rows={[
            ["检测名称", row_current.name],
            ["检测范围", row.groupTitle],
            ["出口 IP", displayIP],
            ["最近检测", formatQueriedAt(model.report?.checkedAt)],
          ]}
        />
      </DetailSection>
      {detailed && (
        <DetailSection title="本次检测依据">
          <FieldList
            rows={[
              [
                "结果来源",
                row_current.cachedResult ? "检测器缓存" : "实时检测",
              ],
              [
                "耗时",
                row_current.durationMs == null
                  ? "—"
                  : `${row_current.durationMs} ms`,
              ],
            ]}
          />
          {row_current.reason && (
            <p className="ipp-raw">{row_current.reason}</p>
          )}
          {row_current.info && <p className="ipp-raw">{row_current.info}</p>}
          {row_current.error && <p className="ipp-raw">{row_current.error}</p>}
        </DetailSection>
      )}
      <Note>未确定指检测超时或异常；历史仅对比相同检测范围。</Note>
    </>
  );
}
function QualityPanel({ model, range, detailed, onRefresh }) {
  const model_location = model.location;
  if (!model_location) {
    return (
      <>
        <h2>
          {model.locationError ? "IP 质量信息加载失败" : "暂无 IP 质量信息"}
        </h2>
        <Note>{model.locationError || "尚未取得查询结果。"}</Note>
        {detailed && !model.locationError && (
          <button
            type="button"
            className="ds-button"
            disabled={model.refreshingIP || model.loading}
            onClick={onRefresh}
          >
            {model.refreshingIP ? "正在查询…" : "立即查询 IP 信息"}
          </button>
        )}
      </>
    );
  }
  const l = riskScore(model_location.aggregatedScores);
  const s = model.ipHistory.slice(-range);
  const o = RISK_STATE_LABELS;
  return (
    <>
      <h2>
        {"IP 风险 · "}
        {l == null ? "未确定" : `${l} / 100`}
      </h2>
      <p className="ipp-muted">
        {"查询于 "}
        {formatQueriedAt(model_location.queriedAt)}
      </p>
      <Sparkline
        large
        samples={s.map((p) => ({
          at: p.queriedAt,
          value: riskScore(p),
        }))}
        label="IP风险评分，0至100"
      />
      <DetailSection title="各项依据" note="未返回不等于通过">
        <HistoryTable
          labels={["检查项", "结果"]}
          rows={[
            ...RISK_GROUPS.map(({ detail, fields }) => [
              detail,
              o[riskFlag(model_location.threat, fields)],
            ]),
            [
              "置信度",
              model_location.aggregatedScores?.confidence == null
                ? "—"
                : `${model_location.aggregatedScores.confidence}%`,
            ],
            [
              "数据源分歧",
              model_location.divergence?.hasConflict == null
                ? "未确定"
                : model_location.divergence.hasConflict
                  ? "存在分歧"
                  : "未发现分歧",
            ],
          ]}
        />
      </DetailSection>
      {detailed && !!model_location.providerStats?.providers?.length && (
        <DetailSection title="数据来源">
          <HistoryTable
            labels={["来源", "状态", "耗时"]}
            rows={model_location.providerStats.providers.map((p) => [
              p.name,
              p.success ? "已返回" : "未返回",
              p.responseTime == null ? "—" : `${p.responseTime} ms`,
            ])}
          />
        </DetailSection>
      )}
      {detailed && !!model_location.evidence?.length && (
        <DetailSection title="数据源证据">
          <HistoryTable
            labels={["来源", "检查项", "结果"]}
            rows={model_location.evidence.map((p) => [
              p.provider,
              p.field,
              typeof p.value === "boolean" ? (p.value ? "是" : "否") : p.value,
            ])}
          />
        </DetailSection>
      )}
      <DetailSection title="评分记录" note={`最近 ${s.length} 条`}>
        {s.length ? (
          <HistoryTable
            labels={["查询时间", "风险评分", "置信度"]}
            rows={[...s]
              .reverse()
              .map((p) => [
                formatQueriedAt(p.queriedAt),
                riskScore(p) == null ? "未确定" : `${riskScore(p)} / 100`,
                p.confidence == null ? "—" : `${p.confidence}%`,
              ])}
          />
        ) : (
          <Note>暂无有效评分记录</Note>
        )}
      </DetailSection>
      {model_location.historyWarning && (
        <Note>{model_location.historyWarning}</Note>
      )}
      <Note>风险评分仅反映 IP 信誉，不代表流媒体可用性。</Note>
      {detailed && (
        <button
          type="button"
          className="ds-button"
          disabled={model.refreshingIP || model.loading}
          onClick={onRefresh}
        >
          {model.refreshingIP ? "正在更新…" : "更新 IP 信息"}
        </button>
      )}
    </>
  );
}
function LocationPanel({ model, admin, displayIP, map }) {
  const model_location = model.location;
  return (
    <>
      <h2>
        {model_location?.countryNameZh ||
          model_location?.country ||
          "地理归属未确定"}
      </h2>
      <p className="ipp-muted">
        {[model_location?.region, model_location?.city]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <div className="ipp-detail-map">{map}</div>
      <DetailSection title="位置与网络">
        <FieldList
          rows={[
            ["IP 地址", displayIP],
            [
              "国家 / 地区",
              model_location?.countryNameZh || model_location?.country,
            ],
            ["城市", model_location?.city],
            [
              "网络归属",
              admin
                ? model_location?.asn?.name || model_location?.organization
                : undefined,
            ],
            [
              "ASN",
              admin && model_location?.asn?.asn != null
                ? `AS${model_location.asn.asn}`
                : undefined,
            ],
            ["网络类型", admin ? model_location?.asn?.type : undefined],
            ["时区", admin ? model_location?.timezone?.name : undefined],
            ["查询时间", formatQueriedAt(model_location?.queriedAt)],
          ]}
        />
      </DetailSection>
      {isGeoConflict(model_location) ? (
        <Note>
          各数据源对这个 IP
          所在地区的判断不一致，位置待确认；地图只显示大致区域，不标定位点。
        </Note>
      ) : hasCoordinates(model_location) ? (
        <Note>地图按返回坐标绘制城市级近似位置，不代表精确机房地址。</Note>
      ) : null}
      <GeoAttribution
        className="ipp-muted"
        items={model_location?.attributions}
      />
    </>
  );
}
function PlatformPanel({ model, range, onPlatform }) {
  const d = model.comparable.slice(0, range);
  const t = new Set(model.comparable.map((l) => l.id));
  return (
    <>
      <h2>检测历史</h2>
      <p className="ipp-muted">
        {model.comparable.length}
        {" 次同范围记录 · 最近保留最多 7 次"}
      </p>
      <div className="ipp-history-count">
        {model.report ? model.counts.ok : "—"}
        <small>
          {"/ "}
          {model.rows.length}
          {" 项可用"}
        </small>
      </div>
      <Sparkline
        large
        samples={[...d].reverse().map((l) => ({
          at: l.checkedAt,
          value: countStatuses(l.services).ok,
        }))}
        max={Math.max(1, model.rows.length)}
        steps
        label="可用平台总数"
      />
      <DetailSection title="逐次记录" note="保留每次检测范围">
        {model.history.length ? (
          <HistoryTable
            labels={["检测时间", "可用 / 总数", "不可用", "受限 / 未定"]}
            rows={model.history.map((l) => {
              const s = countStatuses(l.services);
              return [
                <>
                  {formatQueriedAt(l.checkedAt)}
                  {!t.has(l.id) && <small>检测范围不同</small>}
                </>,
                `${s.ok} / ${l.services.length}`,
                s.no,
                `${s.partial} / ${s.unknown}`,
              ];
            })}
          />
        ) : (
          <Note>暂无平台检测记录</Note>
        )}
      </DetailSection>
      <DetailSection
        title="本次具体变化"
        note={
          model.hasComparison ? `${model.changes.length} 项` : "暂无可比记录"
        }
      >
        {model.changes.map((l) => (
          <button
            type="button"
            className="ipp-change-item"
            onClick={() => onPlatform(l.id)}
            key={l.id}
          >
            <ServiceIcon service={l.current} preferred={l.brand} />
            <strong>{l.title}</strong>
            <span className={`ipp-change ipp-${serviceChange(l).kind}`}>
              {serviceChange(l).text}
            </span>
          </button>
        ))}
      </DetailSection>
      <Note>仅对比相同协议与检测范围的批次。</Note>
    </>
  );
}
const DEFAULT_FILTER = {
  category: "popular",
  status: "all",
  query: "",
  limit: 24,
  range: 7,
  reveal: false,
};
const signed = (i) => (i > 0 ? "+" : "") + i;
const RISK_LEVELS = {
  low: ["低风险", "ok"],
  medium: ["中等风险", "partial"],
  high: ["高风险", "no"],
  critical: ["极高风险", "no"],
};
const IPProfile = memo(function ({
  sid,
  nodeName,
  admin,
  active = true,
  platformsEnabled = true,
}) {
  const s = useMemo(
    () => useIpProfile(sid, admin, undefined, platformsEnabled),
    [sid, admin, platformsEnabled],
  );
  const o = useSyncExternalStore(s.subscribe, s.getSnapshot);
  const p = !o.streamingDisabled;
  const b = p ? "IP 质量与平台检测" : "IP 质量";
  useEffect(() => {
    if (active) {
      s.start();
    }
    return () => s.stop();
  }, [s, active]);
  const [E, y] = useState(null);
  const g = o.streaming?.families || [];
  const N = g.find((a) => a.family === E) || g[0] || null;
  const model = useMemo(
    () =>
      buildProfileView(
        N && o.streaming
          ? {
              ...o,
              streaming: {
                ...o.streaming,
                report: N.report,
                history: N.history,
              },
            }
          : o,
      ),
    [o, N],
  );
  const [h, w] = useState(DEFAULT_FILTER);
  const [f, ne] = useState(false);
  const q = useRef(DEFAULT_FILTER);
  const [m, v] = useState(null);
  const x = useRef(null);
  useEffect(() => {
    if (!active) {
      v(null);
    }
  }, [active]);
  const I = useWorldOutline(active && hasCoordinates(model.location));
  const k = Math.max(model.samples.length, model.ipHistory.length);
  const $ = k <= 3 ? 7 : h.range;
  const J = (a) =>
    w((P) => ({
      ...P,
      ...a,
      limit: 24,
    }));
  const fe = (category = "popular") =>
    J({
      category,
      status: "all",
      query: "",
    });
  const onPlatform = (a) => {
    if (!m) {
      x.current = document.activeElement;
    }
    v(a);
  };
  const be = (a) => {
    if (a) {
      q.current = h;
      w({
        ...h,
        category: "popular",
        status: "all",
        query: "",
        limit: 24,
      });
    } else {
      w(q.current);
    }
    ne(a);
    window.scrollTo(0, 0);
  };
  const detailed = admin && !f;
  const href = `/admin/monitor?sid=${encodeURIComponent(sid)}&drawer=streaming#monitor-streaming`;
  const M = admin ? model.location?.queriedIP : null;
  const ke = detailed && h.reveal && M ? M : "IP 已隐藏";
  const Pe = async () => {
    const a = await s.refreshIP();
    if (a) {
      toast(a.message, a.tone);
    }
  };
  const Oe = async () => {
    if (!(!detailed || !h.reveal || !M)) {
      const a = await copyText(M);
      toast(a ? "IP 已复制" : "复制失败，请手动复制", a ? "success" : "error");
    }
  };
  const X = {
    model,
    range: $,
    detailed,
    displayIP: ke,
    admin,
  };
  const row = model.rows.find((a) => a.id === m);
  const Y = model.rows.filter(
    (a) =>
      (h.category === "all" ||
        (h.category === "popular" && a.popular >= 0) ||
        (h.category === "ai" && a.group === "ai") ||
        (h.category === "changes" && serviceChange(a).changed)) &&
      (h.status === "all" || statusTone(a.current.status) === h.status) &&
      [
        a.title,
        a.current.name,
        a.groupTitle,
        a.current.region,
        countryLabel(a.current.region),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(h.query.toLowerCase().trim()),
  );
  if (h.category === "popular") {
    Y.sort((a, P) => a.popular - P.popular);
  }
  const Q = Y.slice(0, h.limit);
  const _ = model.samples.slice(-$);
  const r_location = model.location;
  const H = riskScore(r_location?.aggregatedScores);
  const [Re, Ge] =
    H == null
      ? ["未确定", "unknown"]
      : RISK_LEVELS[r_location?.aggregatedScores?.riskLevel || ""] || [
          "风险等级未定",
          "unknown",
        ];
  const Le = RISK_GROUPS.some(
    ({ fields }) => riskFlag(r_location?.threat, fields) !== "unknown",
  );
  const qe = H != null || Le;
  const Fe = previousQuery(r_location);
  const Se = riskScore(Fe);
  const Ie = model.comparable[1];
  const length = model.changes.filter(
    (a) => serviceChange(a).kind === "gain",
  ).length;
  const length_1 = model.changes.filter(
    (a) => serviceChange(a).kind === "loss",
  ).length;
  const Te = model.changes.length - length - length_1;
  const Ce = model.popular.length - model.commonCounts.ok;
  const ee = f ? model.commonCounts : model.counts;
  const _e = new Set(model.popular.map((a) => a.id));
  const $e = isGeoConflict(r_location)
    ? `${r_location?.city ? `${r_location.city} · ` : ""}${GEO_CONFLICT_TEXT}`
    : hasCoordinates(r_location)
      ? `${r_location?.city ? `${r_location.city} · ` : ""}城市级近似位置`
      : r_location?.city || "";
  const Ae = ["queued", "running"].includes(model.lastAttempt?.status || "");
  const He = ["failed", "cancelled", "interrupted"].includes(
    model.lastAttempt?.status || "",
  );
  const we = [
    p && model.report ? o.streamingError : null,
    o.locationError,
    r_location?.historyWarning,
    p
      ? Ae && model.report
        ? "平台检测正在进行，当前展示已保存的结果。"
        : He
          ? model.report
            ? "最近一次平台检测未完成，当前保留上次结果。"
            : "最近一次平台检测未完成。"
          : null
      : null,
    p && N?.skipped
      ? `最近一次检测没有测 ${N.family}${N.skipped.reason ? `（${N.skipped.reason}）` : ""}，当前展示上次的结果。`
      : null,
  ].filter(Boolean);
  const We =
    p && g.length > 1 ? (
      <div className="ds-segmented" role="radiogroup" aria-label="出口类型">
        {g.map((a) => (
          <button
            type="button"
            role="radio"
            aria-checked={a === N}
            onClick={() => y(a.family)}
            key={a.family}
          >
            {a.family}
          </button>
        ))}
      </div>
    ) : null;
  const Ve = <LocationMap location={r_location} {...I} loading={o.loading} />;
  if (active) {
    if (o.settled) {
      return (
        <div className={`ipp${f ? " ipp-share" : ""}`} aria-busy={o.loading}>
          {f && (
            <div className="ipp-share-banner">
              <span>截图模式 · IP 已隐藏</span>
              <button
                type="button"
                className="ds-button"
                onClick={() => be(false)}
              >
                返回页面
              </button>
            </div>
          )}
          <div className="ipp-heading card glass-card">
            <div>
              <h2>{b}</h2>
              <p>
                <span>{f ? "节点检测报告" : nodeName}</span>
                <span>·</span>
                <span>
                  {p
                    ? model.report
                      ? `检测于 ${formatQueriedAt(model.report.checkedAt)}`
                      : o.loading
                        ? "正在读取检测结果…"
                        : o.streamingError
                          ? "平台检测结果加载失败"
                          : "暂无平台检测记录"
                    : r_location?.queriedAt
                      ? `查询于 ${formatQueriedAt(r_location.queriedAt)}`
                      : o.loading
                        ? "正在读取 IP 信息…"
                        : "暂无 IP 记录"}
                </span>
              </p>
            </div>
            {f ? (
              <span className="ipp-share-stamp">
                {"Nodelux "}
                <span>{b}</span>
              </span>
            ) : (
              <div className="ipp-actions">
                {admin && p && (
                  <a className="ds-button" href={href} aria-label="检测设置">
                    <Icon name="settings" />
                    <span>检测设置</span>
                  </a>
                )}
                <button
                  type="button"
                  className="ds-button"
                  aria-label="刷新结果"
                  data-tooltip="读取最新保存的检测结果"
                  disabled={o.loading || o.refreshingIP}
                  onClick={() => {
                    s.refresh();
                  }}
                >
                  <Icon name="refresh" />
                  <span>刷新</span>
                </button>
                <button
                  type="button"
                  className="ds-button"
                  aria-label="查看历史记录"
                  onClick={() => onPlatform("history")}
                >
                  <Icon name="history" />
                  <span>历史记录</span>
                </button>
                <button
                  type="button"
                  className="ds-button"
                  data-variant="primary"
                  aria-label="切换到截图模式"
                  data-tooltip="切换到截图模式"
                  onClick={() => be(true)}
                >
                  <Icon name="share" />
                  <span>分享</span>
                </button>
              </div>
            )}
          </div>
          {!!we.length && (
            <p className="ipp-notice" role="status">
              {we.join(" ")}
            </p>
          )}
          <div className={`ipp-layout${p ? "" : " ipp-layout-single"}`}>
            <aside
              className="ipp-identity card glass-card"
              aria-label="IP 归属与质量"
            >
              <button
                type="button"
                className="ipp-location"
                aria-label="查看 IP 地理归属"
                onClick={() => onPlatform("map")}
              >
                <div className="ipp-map-title">
                  <span>{r_location?.countryCode || "—"}</span>
                  <strong>
                    {r_location?.countryNameZh ||
                      r_location?.country ||
                      (o.loading ? "读取位置中" : "地理归属未确定")}
                  </strong>
                </div>
                <div className="ipp-map-art">{Ve}</div>
                {$e && <span className="ipp-map-caption">{$e}</span>}
                <span className="ipp-map-expand" aria-hidden="true">
                  <Icon name="fullscreen" />
                </span>
              </button>
              <div className="ipp-identity-info">
                <div className="ipp-ip-line">
                  <strong>{ke}</strong>
                  {(M || model.report?.family) && (
                    <span>
                      {M
                        ? M.includes(":")
                          ? "IPv6"
                          : "IPv4"
                        : model.report?.family}
                    </span>
                  )}
                  {detailed && M && (
                    <>
                      <button
                        type="button"
                        className="ipp-icon-button"
                        aria-label={h.reveal ? "隐藏 IP" : "显示 IP"}
                        data-tooltip={h.reveal ? "隐藏 IP" : "显示 IP"}
                        aria-pressed={h.reveal}
                        onClick={() =>
                          w((a) => ({
                            ...a,
                            reveal: !a.reveal,
                          }))
                        }
                      >
                        <Icon name={h.reveal ? "visible" : "hidden"} />
                      </button>
                      {h.reveal && (
                        <button
                          type="button"
                          className="ipp-icon-button"
                          aria-label="复制 IP"
                          data-tooltip="复制 IP 地址"
                          onClick={() => {
                            Oe();
                          }}
                        >
                          <Icon name="copy" />
                        </button>
                      )}
                    </>
                  )}
                </div>
                <p>
                  <b>
                    {admin && r_location?.asn?.asn != null
                      ? `AS${r_location.asn.asn}`
                      : "—"}
                  </b>
                  <span>
                    {admin
                      ? r_location?.asn?.name ||
                        r_location?.organization ||
                        (r_location?.limited
                          ? "网络详情已隐藏"
                          : "网络归属未确定")
                      : "网络详情已隐藏"}
                  </span>
                </p>
                <div className="ipp-tags">
                  {admin && r_location?.asn?.type && (
                    <span>{r_location.asn.type}</span>
                  )}
                  {(r_location?.threat?.isDatacenter === true ||
                    r_location?.threat?.isHosting === true) && (
                    <span>{RISK_LABELS.datacenter}</span>
                  )}
                </div>
              </div>
              <GeoAttribution
                className="ipp-attribution"
                items={r_location?.attributions}
              />
              <section className="ipp-risk">
                <div className="ipp-section-label">
                  <h2>IP 风险</h2>
                  <button
                    type="button"
                    className="ipp-link"
                    onClick={() => onPlatform("risk")}
                  >
                    查看依据
                  </button>
                </div>
                {qe ? (
                  <>
                    <div className="ipp-risk-overview">
                      <div>
                        <strong className="ipp-value">{H ?? "—"}</strong>
                        <span className={`ipp-badge ipp-pill ipp-${Ge}`}>
                          {Re}
                        </span>
                      </div>
                      <div className="ipp-risk-mini">
                        <span className="ipp-muted">
                          {H == null || Se == null
                            ? "暂无可比记录"
                            : `较上次 ${signed(H - Se)} 分`}
                        </span>
                        <Sparkline
                          samples={model.ipHistory.slice(-$).map((a) => ({
                            at: a.queriedAt,
                            value: riskScore(a),
                          }))}
                          label="IP 风险评分，越低风险越小"
                        />
                      </div>
                    </div>
                    <div className="ipp-risk-caption">
                      <span>越低风险越小</span>
                      <span>
                        {"0–100 · "}
                        {model.ipHistory.slice(-$).length}
                        {" 次记录"}
                      </span>
                    </div>
                    <div className="ipp-signals">
                      {RISK_GROUPS.map(({ summary, fields }) => {
                        const R = riskFlag(r_location?.threat, fields);
                        return (
                          <div key={summary}>
                            <span>{summary}</span>
                            <span className={`ipp-badge ipp-pill ipp-${R}`}>
                              <i />
                              {RISK_STATE_LABELS[R]}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="ipp-risk-empty surface-tile">
                    <p>
                      {o.locationError && !r_location
                        ? "IP 质量信息加载失败"
                        : r_location
                          ? "这次没有查到代理和风险信息，可稍后再查"
                          : "尚未获取该节点的 IP 归属与风险评分"}
                    </p>
                    {o.locationError && !r_location ? (
                      <button
                        type="button"
                        className="ds-button"
                        data-size="sm"
                        disabled={o.loading || o.refreshingIP}
                        onClick={() => {
                          s.refresh();
                        }}
                      >
                        重试
                      </button>
                    ) : (
                      detailed && (
                        <button
                          type="button"
                          className="ds-button"
                          data-size="sm"
                          disabled={o.refreshingIP || o.loading}
                          onClick={() => {
                            Pe();
                          }}
                        >
                          {o.refreshingIP ? "正在查询…" : "立即查询 IP 信息"}
                        </button>
                      )
                    )}
                  </div>
                )}
              </section>
            </aside>
            {p && (
              <div className="ipp-results">
                {model.report ? (
                  <>
                    <section
                      className="ipp-metrics card glass-card"
                      aria-label="检测结果概览"
                    >
                      <div className="ipp-metric">
                        <div className="ipp-metric-label">
                          可用平台
                          <span>
                            {_.length ? `最近 ${_.length} 次检测` : "暂无记录"}
                          </span>
                        </div>
                        <div className="ipp-metric-main">
                          <div>
                            <strong className="ipp-value">
                              {model.counts.ok}
                            </strong>
                            <span className="ipp-denominator">
                              {"/ "}
                              {model.rows.length}
                            </span>
                            <p>
                              {Ie
                                ? `较上次 ${signed(model.counts.ok - countStatuses(Ie.services).ok)} 项`
                                : "暂无可比记录"}
                            </p>
                          </div>
                          <Sparkline
                            samples={_.map((a) => ({
                              at: a.checkedAt,
                              value: countStatuses(a.services).ok,
                            }))}
                            max={Math.max(1, model.rows.length)}
                            steps
                            label="可用平台数量，单位项"
                          />
                        </div>
                      </div>
                      <div className="ipp-metric">
                        <div className="ipp-metric-label">
                          常用平台
                          <span>
                            {model.popular.length}
                            {" 项"}
                          </span>
                        </div>
                        <div className="ipp-metric-main">
                          <div>
                            <strong className="ipp-value">
                              {model.commonCounts.ok}
                            </strong>
                            <span className="ipp-denominator">
                              {"/ "}
                              {model.popular.length}
                            </span>
                            <p>
                              {model.popular.length
                                ? Ce > 0
                                  ? `${Ce} 项不可用或受限`
                                  : "全部可用"
                                : "本次范围未含常用平台"}
                            </p>
                          </div>
                          <Sparkline
                            samples={_.map((a) => ({
                              at: a.checkedAt,
                              value: countStatuses(
                                a.services.filter((P) => _e.has(P.id)),
                              ).ok,
                            }))}
                            max={Math.max(1, model.popular.length)}
                            steps
                            label="常用平台可用数量，单位项"
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        className="ipp-metric ipp-changes"
                        data-tooltip="与同一检测范围的上次结果比较，可查看具体变化"
                        disabled={!model.hasComparison || f}
                        onClick={() => fe("changes")}
                      >
                        <div className="ipp-metric-label">
                          本次变化
                          <Icon name="forward" />
                        </div>
                        <div className="ipp-metric-main">
                          <strong className="ipp-value">
                            {model.hasComparison ? model.changes.length : "—"}
                          </strong>
                          <div className="ipp-breakdown">
                            {model.hasComparison ? (
                              model.changes.length ? (
                                <>
                                  {!!length && (
                                    <span className="ipp-gain">
                                      {"↑ "}
                                      {length}
                                      {" 项变为可用"}
                                    </span>
                                  )}
                                  {!!length_1 && (
                                    <span className="ipp-loss">
                                      {"↓ "}
                                      {length_1}
                                      {" 项不可用"}
                                    </span>
                                  )}
                                  {!!Te && (
                                    <span>
                                      {Te}
                                      {" 项其他变化"}
                                    </span>
                                  )}
                                </>
                              ) : (
                                <span>与上次一致</span>
                              )
                            ) : (
                              "暂无可比记录"
                            )}
                          </div>
                        </div>
                      </button>
                    </section>
                    <section
                      className="ipp-platforms card glass-card"
                      aria-labelledby="ipp-platform-title"
                    >
                      <div className="ipp-platform-heading">
                        <h2 id="ipp-platform-title">
                          {f ? "常用平台结果" : "平台结果"}
                          <span>{`${ee.ok} 可用 · ${ee.no} 不可用 · ${ee.partial} 受限 · ${ee.unknown} 未确定`}</span>
                        </h2>
                        <div className="ipp-platform-tools">
                          {We}
                          {!f && (
                            <label className="ipp-range">
                              <span>趋势范围</span>
                              <select
                                aria-label="趋势范围"
                                value={$}
                                disabled={k <= 3}
                                onChange={(a) => {
                                  const range = Number(a.target.value);
                                  w((R) => ({
                                    ...R,
                                    range,
                                  }));
                                }}
                              >
                                {k > 3 && <option value="3">最近 3 次</option>}
                                <option value="7">
                                  {k ? `最近 ${k} 次` : "暂无记录"}
                                </option>
                              </select>
                            </label>
                          )}
                        </div>
                      </div>
                      {!f && (
                        <div className="ipp-toolbar">
                          <div
                            className="ipp-categories"
                            role="group"
                            aria-label="平台范围"
                          >
                            {[
                              ["popular", "常用", model.popular.length],
                              ["all", "全部", model.rows.length],
                              [
                                "ai",
                                "AI 服务",
                                model.rows.filter((a) => a.group === "ai")
                                  .length,
                              ],
                              ["changes", "有变化", model.changes.length],
                            ].map(([a, P, R]) => (
                              <button
                                type="button"
                                aria-pressed={h.category === a}
                                onClick={() =>
                                  J({
                                    category: String(a),
                                  })
                                }
                                key={a}
                              >
                                {P}
                                <span>{R}</span>
                              </button>
                            ))}
                          </div>
                          <div className="ipp-list-tools">
                            <select
                              aria-label="检测状态"
                              value={h.status}
                              onChange={(a) =>
                                J({
                                  status: a.target.value,
                                })
                              }
                            >
                              <option value="all">全部状态</option>
                              <option value="ok">可用</option>
                              <option value="partial">部分受限</option>
                              <option value="no">不可用</option>
                              <option value="unknown">未确定</option>
                            </select>
                            <label
                              className={`ipp-search${h.query ? " ipp-has-query" : ""}`}
                            >
                              <Icon name="search" />
                              <input
                                type="search"
                                placeholder="搜索平台…"
                                aria-label="搜索平台"
                                autoComplete="off"
                                value={h.query}
                                onChange={(a) =>
                                  J({
                                    query: a.target.value,
                                  })
                                }
                              />
                            </label>
                          </div>
                        </div>
                      )}
                      <div className="ipp-table-head" aria-hidden="true">
                        <span>平台 / 检测范围</span>
                        <span>当前结果</span>
                        <span>识别地区</span>
                        <span>
                          {"最近 "}
                          {_.length}
                          {" 次检测"}
                          <small>过去 → 现在</small>
                        </span>
                        <span>较上次变化</span>
                        <span />
                      </div>
                      <div>
                        {Q.length ? (
                          Q.map((a) => (
                            <button
                              type="button"
                              className="ipp-row"
                              data-platform={a.id}
                              aria-label={`${a.title}，${a.groupTitle}，${statusLabel(a.current.status)}，${serviceChange(a).text}，查看详情`}
                              onClick={() => onPlatform(a.id)}
                              key={a.id}
                            >
                              <span className="ipp-platform-name">
                                <ServiceIcon
                                  service={a.current}
                                  preferred={a.brand}
                                />
                                <span>
                                  <strong>{a.title}</strong>
                                  <small>{a.groupTitle}</small>
                                </span>
                              </span>
                              <span className="ipp-row-status">
                                <StatusBadge status={a.current.status} />
                              </span>
                              <span className="ipp-row-region">
                                {countryLabel(a.current.region)}
                                {/^[a-z]{2}$/i.test(a.current.region || "") && (
                                  <small>
                                    {a.current.region.toUpperCase()}
                                  </small>
                                )}
                              </span>
                              <span className="ipp-row-history">
                                <HistoryDots history={a.history.slice(-$)} />
                              </span>
                              <span
                                className={`ipp-row-change ipp-change ipp-${serviceChange(a).kind}`}
                              >
                                {serviceChange(a).text}
                              </span>
                              <span className="ipp-mobile-result">
                                <StatusBadge status={a.current.status} />
                                <HistoryDots history={a.history.slice(-$)} />
                              </span>
                              <Icon name="open" className="ipp-row-arrow" />
                            </button>
                          ))
                        ) : (
                          <StateView
                            kind="empty"
                            title="没有匹配的平台"
                            action={{
                              label: "清除筛选",
                              onClick: () => fe("all"),
                            }}
                          />
                        )}
                      </div>
                      <div className="ipp-list-footer">
                        <span>
                          {"显示 "}
                          {Q.length}
                          {" / "}
                          {Y.length}
                          {" 项"}
                        </span>
                        <div className="ipp-legend">
                          {[
                            ["ok", "可用"],
                            ["partial", "受限"],
                            ["no", "不可用"],
                            ["unknown", "未确定"],
                          ].map(([a, P]) => (
                            <span className={`ipp-badge ipp-${a}`} key={a}>
                              <i />
                              {P}
                            </span>
                          ))}
                        </div>
                        {Q.length < Y.length && (
                          <button
                            type="button"
                            className="ipp-link"
                            onClick={() =>
                              w((a) => ({
                                ...a,
                                limit: a.limit + 24,
                              }))
                            }
                          >
                            再显示 24 项 ↓
                          </button>
                        )}
                      </div>
                    </section>
                  </>
                ) : (
                  <section
                    className="ipp-platforms ipp-platforms-empty card glass-card"
                    aria-label="平台检测结果"
                  >
                    {o.streamingError ? (
                      <StateView
                        kind="error"
                        title="平台检测结果加载失败"
                        reason={o.streamingError}
                        onRetry={() => {
                          s.refresh();
                        }}
                      />
                    ) : Ae ? (
                      <StateView
                        kind="empty"
                        title="平台检测正在进行"
                        reason="完成后将自动显示可用状态与历史变化"
                      />
                    ) : (
                      <div
                        className="ds-state ipp-empty-state"
                        role="status"
                        data-state="empty"
                      >
                        <p className="ds-state-title">暂无平台检测记录</p>
                        <p className="ds-state-reason">
                          {detailed
                            ? "开启流媒体与 AI 平台检测后，将在此展示可用状态与历史变化"
                            : "该节点尚未执行平台检测"}
                        </p>
                        {detailed && (
                          <a
                            className="ds-button ipp-empty-action"
                            data-variant="primary"
                            href={href}
                          >
                            <span>前往配置检测</span>
                            <Icon name="open" size="xs" />
                          </a>
                        )}
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}
          </div>
          <footer className="ipp-footer card glass-card">
            <span className="ipp-footer-brand">
              Nodelux<span>看懂你的每一台服务器</span>
            </span>
            <span>
              {p && model.report
                ? `${model.rows.length} 项平台 · ${model.history.length} 次已保存报告 · ${formatQueriedAt(model.report.checkedAt)}`
                : ""}
            </span>
          </footer>
          {m && (row || ["risk", "map", "history"].includes(m)) && (
            <Dialog
              title="检测详情"
              description={
                m === "risk"
                  ? "IP 质量 · 判断依据"
                  : m === "map"
                    ? "IP 归属 · 地理位置"
                    : m === "history"
                      ? "历史记录"
                      : `平台详情 · ${row?.groupTitle}`
              }
              variant="drawer"
              className="ipp-detail"
              returnFocus={x.current}
              onClose={() => v(null)}
            >
              {m === "risk" ? (
                <QualityPanel
                  {...X}
                  onRefresh={() => {
                    Pe();
                  }}
                />
              ) : m === "map" ? (
                <LocationPanel {...X} map={Ve} />
              ) : m === "history" ? (
                <PlatformPanel {...X} onPlatform={onPlatform} />
              ) : row ? (
                <ServiceDetail {...X} row={row} />
              ) : null}
            </Dialog>
          )}
        </div>
      );
    }
    return (
      <SkelFill>
        <TabSkeleton tab="ip-info" />
      </SkelFill>
    );
  }
  return null;
});
export { IPProfile as default };
