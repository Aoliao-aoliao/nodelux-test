import { Fragment } from "react";
function sizeStyle({ w, h }) {
  if (!w && !h) {
    return;
  }
  const a = {};
  if (w) {
    a["--w"] = w;
  }
  if (h) {
    a["--h"] = h;
  }
  return a;
}
const cx = (...e) => e.filter(Boolean).join(" ");
function SkelLine({ w, h, strong, className }) {
  return (
    <i
      className={cx(
        "ds-skel-line",
        strong && "ds-skel-line--strong",
        className,
      )}
      style={sizeStyle({
        w,
        h,
      })}
    />
  );
}
export { SkelLine };
function SkelIcon({ w, round }) {
  return (
    <i
      className={cx("ds-skel-icon", round && "ds-skel-icon--round")}
      style={sizeStyle({
        w,
        h: w,
      })}
    />
  );
}
export { SkelIcon };
function SkelPill({ w, h }) {
  return (
    <i
      className="ds-skel-pill"
      style={sizeStyle({
        w,
        h,
      })}
    />
  );
}
export { SkelPill };
function SkelTrack({ w }) {
  return (
    <i
      className="ds-skel-track"
      style={sizeStyle({
        w,
      })}
    />
  );
}
export { SkelTrack };
function SkelBox({ className, part, children }) {
  return (
    <div className={cx("ds-skel-box", className)} data-part={part}>
      {children}
    </div>
  );
}
export { SkelBox };
function SkelPlot({ className }) {
  return <div className={cx("ds-skel-plot", className)} />;
}
export { SkelPlot };
function SkelGrow() {
  return <span className="ds-skel-grow" />;
}
export { SkelGrow };
function repeat(length, l) {
  return Array.from(
    {
      length,
    },
    (a, t) => l(t),
  );
}
function SkelEmpty({ admin }) {
  return (
    <div className="mt-4 mb-8 flex min-h-48 flex-col items-center justify-center gap-1 px-4 py-8">
      <SkelLine w="56px" h="20px" />
      <SkelLine w="65%" h="20px" />
      {admin ? (
        <span className="mt-2">
          <SkelPill w="96px" h="32px" />
        </span>
      ) : null}
    </div>
  );
}
function SkelCard() {
  return (
    <SkelBox className="ds-skel-card">
      <SkelLine w="40%" />
      <span className="ds-skel-metrics">
        {repeat(4, (e) => (
          <i key={e} />
        ))}
      </span>
      <span className="ds-skel-rows">
        {repeat(3, (e) => (
          <i key={e} />
        ))}
      </span>
    </SkelBox>
  );
}
function SkelListRow({ split }) {
  return (
    <div className={cx("ds-skel-row", split && "ds-skel-box")}>
      <SkelLine w="60%" />
      <SkelTrack />
      <SkelTrack />
      <SkelTrack />
    </div>
  );
}
function SkelList({ split }) {
  const l = (
    <div className={cx("ds-skel-list-head", split && "ds-skel-box")}>
      <SkelLine w="8%" />
    </div>
  );
  const a = repeat(12, (t) => <SkelListRow split={split} key={t} />);
  if (split) {
    return (
      <div className="ds-skel-list ds-skel-list--split" data-part="list">
        {l}
        {a}
      </div>
    );
  }
  return (
    <SkelBox className="ds-skel-list ds-skel-list--framed" part="list">
      {l}
      {a}
    </SkelBox>
  );
}
function SkelOverview({ part, tiles, asset }) {
  const t = <i className="ds-skel-line ds-skel-asset" data-part="asset" />;
  return (
    <SkelBox
      className={cx("ds-skel-overview", `ds-skel-overview--${part}`)}
      part={part}
    >
      <SkelLine className="ds-skel-title" />
      <span className="ds-skel-tiles">
        {repeat(tiles, (r) => (
          <i key={r} />
        ))}
      </span>
      {asset ? t : null}
      {asset && part === "nodes" ? null : <SkelLine w="50%" />}
    </SkelBox>
  );
}
function HomeSkeleton({ show }) {
  const l = !show;
  const a = l || show.nodes;
  const t = l || show.network;
  const r =
    l || !show.asset
      ? null
      : show.nodes
        ? "nodes"
        : show.network
          ? "network"
          : "solo";
  return (
    <div
      className="ds-skel-main"
      data-net={show?.networkIsp ? "isp" : undefined}
    >
      <div className="ds-skel-hero">
        {a || t ? (
          <div className="ds-skel-cards">
            {a ? (
              <SkelOverview part="nodes" tiles={3} asset={r === "nodes"} />
            ) : null}
            {t ? (
              <SkelOverview part="network" tiles={2} asset={r === "network"} />
            ) : null}
          </div>
        ) : null}
        {r === "solo" ? (
          <SkelBox className="ds-skel-asset-solo" part="asset">
            <SkelLine w="40%" />
          </SkelBox>
        ) : null}
        {l || show.map ? (
          <div
            className={cx(
              "ds-skel-map",
              show && !show.mobileMap && "ds-skel-map--desktop",
              show?.globe && "ds-skel-map--globe",
            )}
            data-part="map"
          />
        ) : null}
        {l || show.tags ? (
          <div className="ds-skel-tags" data-part="tags">
            {repeat(10, (c) => (
              <i key={c} />
            ))}
          </div>
        ) : null}
      </div>
      <div data-home-skeleton-nodes hidden={show?.empty === true}>
        <SkelBox
          className={cx(
            "ds-skel-toolbar",
            show?.toolbarFlat && "ds-skel-toolbar--flat",
          )}
          part="toolbar"
        >
          <div className="ds-skel-toolbar-row">
            <i />
            <i />
            <i />
            <span />
            <i className="ds-skel-btn" />
            <i className="ds-skel-btn" />
          </div>
          <div className="ds-skel-toolbar-panel">
            {repeat(6, (c) => (
              <i key={c} />
            ))}
          </div>
        </SkelBox>
        {l || show.view === "card" ? (
          <div className="ds-skel-grid" data-part="list">
            {repeat(8, (c) => (
              <SkelCard key={c} />
            ))}
          </div>
        ) : null}
        {l || (show.view === "list" && show.listStyle === "framed") ? (
          <SkelList split={false} />
        ) : null}
        {l || (show.view === "list" && show.listStyle === "split") ? (
          <SkelList split />
        ) : null}
      </div>
      {l ? (
        <>
          <div data-home-skeleton-empty="admin" hidden>
            <SkelEmpty admin />
          </div>
          <div data-home-skeleton-empty="guest" hidden>
            <SkelEmpty admin={false} />
          </div>
        </>
      ) : show.empty ? (
        <SkelEmpty admin={show.admin === true} />
      ) : null}
    </div>
  );
}
export { HomeSkeleton };
export { repeat };
