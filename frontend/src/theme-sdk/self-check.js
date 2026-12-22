const LOG_PREFIX = "[Nodelux 主题自检]";
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"]);
const collapseSpace = (e) => e.replace(/\s+/g, " ").trim();
const tryUrl = (e, t) => {
  try {
    return new URL(e, t);
  } catch {
    return null;
  }
};
const pageKey = (e) => {
  if (e) {
    return e.origin + (e.pathname.replace(/\/+$/, "") || "/") + e.search;
  }
  return "";
};
function isVisible(e) {
  if (typeof e.checkVisibility === "function") {
    return e.checkVisibility({
      checkVisibilityCSS: true,
      visibilityProperty: true,
    });
  }
  if (getComputedStyle(e).visibility === "hidden") {
    return false;
  }
  for (let t = e; t; t = t.parentElement) {
    if (t.hasAttribute("hidden") || getComputedStyle(t).display === "none") {
      return false;
    }
  }
  return true;
}
function visibleText(e) {
  let t = e.createTreeWalker(e.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (s) => {
      for (let o = s.parentElement; o; o = o.parentElement) {
        if (SKIP_TAGS.has(o.tagName)) {
          return NodeFilter.FILTER_REJECT;
        }
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let c = [];
  for (let s = t.nextNode(); s; s = t.nextNode()) {
    c.push(s.nodeValue ?? "");
  }
  return collapseSpace(c.join(" "));
}
export function checkPage(e, t, c, s) {
  let o = [];
  let a = e.location?.origin ?? location.origin;
  let h = [...e.querySelectorAll("a[href]")].map((link) => ({
    a: link,
    url: tryUrl(link.href, a),
  }));
  let l = (r) => {
    let u = pageKey(tryUrl(r, a));
    return h.some((n) => pageKey(n.url) === u);
  };
  if (c.layout === "site") {
    for (let n of t.navigation.items) {
      if (!l(n.href)) {
        o.push(
          `\u5BFC\u822A\u5C11\u4E86\u7AD9\u957F\u914D\u7F6E\u7684\u5165\u53E3\u300C${n.label}\u300D\uFF08${n.href}\uFF09`,
        );
      }
    }
    let r = new Set(t.navigation.items.map((n) => tryUrl(n.href, a)?.pathname));
    let u = [...e.querySelectorAll('nav a[href], [role="navigation"] a[href]')].map((n) => tryUrl(n.href, a));
    for (let n of ["network-quality", "service-status"]) {
      let i = s(n);
      if (!r.has(i) && u.some((p) => p?.origin === a && p.pathname === i)) {
        o.push(`\u5BFC\u822A\u91CC\u6709\u7AD9\u957F\u6CA1\u6253\u5F00\u7684\u5165\u53E3\uFF08${i}\uFF09`);
      }
    }
    if (t.footer.showFooter !== false) {
      let n = visibleText(e);
      for (let i of t.footer.customText
        .split(
          `
`,
        )
        .map(collapseSpace)
        .filter(Boolean)) {
        if (!n.includes(i)) {
          o.push(`\u9875\u811A\u5C11\u4E86\u7AD9\u957F\u5199\u7684\u6587\u5B57\u300C${i}\u300D`);
        }
      }
      for (let i of t.footer.links) {
        if (!l(i.url)) {
          o.push(
            `\u9875\u811A\u5C11\u4E86\u7AD9\u957F\u914D\u7F6E\u7684\u94FE\u63A5\u300C${i.text}\u300D\uFF08${i.url}\uFF09`,
          );
        }
      }
    }
  } else {
    let r = s("service-status");
    for (let u of t.navigation.items) {
      let n = tryUrl(u.href, a);
      if (!(!n || (n.origin === a && (n.pathname === r || n.pathname.startsWith(`${r}/`))))) {
        if (h.some((i) => pageKey(i.url) === pageKey(n) && isVisible(i.a))) {
          o.push(
            `\u670D\u52A1\u72B6\u6001\u662F\u72EC\u7ACB\u5355\u9875\uFF0C\u9875\u9762\u4E0A\u4E0D\u5E94\u663E\u793A\u7AD9\u70B9\u5BFC\u822A\u300C${u.label}\u300D`,
          );
        }
      }
    }
  }
  if (t.branding.showNodeluxLink) {
    let r = tryUrl(t.branding.href, a);
    if (
      r &&
      !h.some((u) => u.url?.origin === r.origin && u.url.pathname.startsWith(r.pathname) && isVisible(u.a))
    ) {
      o.push(
        `\u7AD9\u957F\u7684\u5957\u9910\u8981\u6C42\u663E\u793A Nodelux \u94FE\u63A5\uFF08${t.branding.href}\uFF09\uFF0C\u9875\u9762\u4E0A\u6CA1\u6709\u627E\u5230`,
      );
    }
  }
  return o;
}
export function startSelfCheck(e, t = console.warn) {
  let set = new Set();
  let s;
  let o = () => {
    for (let l of checkPage(document, e.config.get(), e.route.get(), e.href)) {
      if (!set.has(l)) {
        set.add(l);
        t(`${LOG_PREFIX} ${l}`);
      }
    }
  };
  let a = () => {
    clearTimeout(s);
    s = setTimeout(o, 1000);
  };
  console.info(
    `${LOG_PREFIX} \u7BA1\u7406\u5458\u9884\u89C8\u548C\u4E3B\u9898\u5F00\u53D1\u65F6\u4F1A\u5BF9\u7167\u7AD9\u957F\u7684\u8BBE\u7F6E\u68C0\u67E5\u9875\u9762\uFF08\u5BFC\u822A\u3001\u670D\u52A1\u72B6\u6001\u72EC\u7ACB\u5355\u9875\u3001\u9875\u811A\u3001Nodelux \u94FE\u63A5\uFF09\uFF0C\u6CA1\u6309\u8BBE\u7F6E\u753B\u7684\u4F1A\u5728\u8FD9\u91CC\u63D0\u793A`,
  );
  let h = [e.route.subscribe(a), e.config.subscribe(a)];
  return () => {
    clearTimeout(s);
    for (let l of h) {
      l();
    }
  };
}
