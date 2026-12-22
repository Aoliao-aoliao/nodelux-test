const AUTH_CHANNEL = "nodelux-auth-state";
const AUTH_STORAGE_KEY = "nodelux:auth-state:v1";
const AUTH_EVENT = "nodelux:auth-state";
const AUTH_EVENT_LEGACY = "nodelux-auth-state";
const LOGGED_OUT_COOKIE = "nodelux_logged_out";
function activationApi() {
  if (typeof window === "undefined") {
    return null;
  }
  const window_DSAdminActivation = window.DSAdminActivation;
  if (
    window_DSAdminActivation &&
    typeof window_DSAdminActivation === "object"
  ) {
    return window_DSAdminActivation;
  }
  return null;
}
function isPrerendering() {
  const e = activationApi();
  if (e?.isPrerendering) {
    try {
      return e.isPrerendering() === true;
    } catch {}
  }
  return typeof document !== "undefined" && document.prerendering === true;
}
export { isPrerendering };
function whenActivated(e) {
  let t = false;
  let n = false;
  const o = () => {
    if (!(t || n)) {
      n = true;
      e();
    }
  };
  const a = activationApi();
  if (a?.onActivated) {
    try {
      a.onActivated(o);
      return () => {
        t = true;
      };
    } catch {}
  }
  if (isPrerendering()) {
    if (typeof document !== "undefined") {
      document.addEventListener("prerenderingchange", o, {
        once: true,
      });
      return () => {
        t = true;
        document.removeEventListener("prerenderingchange", o);
      };
    }
    return () => {
      t = true;
    };
  }
  o();
  return () => {
    t = true;
  };
}
function isLogoutMessage(e) {
  if (!e || typeof e !== "object") {
    return false;
  }
  const e_type = e.type;
  return e_type === "logout" || e_type === "auth-invalidated";
}
function onAuthInvalidated(e) {
  if (typeof window === "undefined") {
    return () => {};
  }
  const t = [];
  const n = () => {
    try {
      e();
    } catch {}
  };
  const o = activationApi();
  const a = o?.AUTH_CHANNEL || AUTH_CHANNEL;
  const s = o?.AUTH_STORAGE_KEY || AUTH_STORAGE_KEY;
  if (o?.onAuthInvalidated) {
    try {
      let r = true;
      o.onAuthInvalidated(() => {
        if (r) {
          n();
        }
      });
      t.push(() => {
        r = false;
      });
    } catch {}
  }
  const i = (r) => {
    const r_detail = r.detail;
    if (r_detail === undefined || isLogoutMessage(r_detail)) {
      n();
    }
  };
  window.addEventListener(AUTH_EVENT, i);
  window.addEventListener(AUTH_EVENT_LEGACY, i);
  t.push(() => {
    window.removeEventListener(AUTH_EVENT, i);
    window.removeEventListener(AUTH_EVENT_LEGACY, i);
  });
  const h = (r) => {
    if (!(r.key !== s || !r.newValue)) {
      try {
        if (isLogoutMessage(JSON.parse(r.newValue))) {
          n();
        }
      } catch {}
    }
  };
  window.addEventListener("storage", h);
  t.push(() => window.removeEventListener("storage", h));
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const r = new BroadcastChannel(a);
      r.onmessage = (u) => {
        if (isLogoutMessage(u.data)) {
          n();
        }
      };
      t.push(() => {
        try {
          r.close();
        } catch {}
      });
    } catch {}
  }
  return () => {
    for (const r of t) {
      r();
    }
  };
}
export { onAuthInvalidated };
function broadcastLogout(source = "web") {
  if (typeof window === "undefined") {
    return;
  }
  const t = activationApi();
  if (t?.notifyLogout) {
    try {
      t.notifyLogout({
        source,
      });
      return;
    } catch {}
  }
  const detail = {
    type: "logout",
    ts: Date.now(),
    source,
  };
  const o = t?.AUTH_CHANNEL || AUTH_CHANNEL;
  const a = t?.AUTH_STORAGE_KEY || AUTH_STORAGE_KEY;
  try {
    window.dispatchEvent(
      new CustomEvent(AUTH_EVENT, {
        detail,
      }),
    );
  } catch {}
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const s = new BroadcastChannel(o);
      s.postMessage(detail);
      s.close();
    } catch {}
  }
  try {
    localStorage.setItem(a, JSON.stringify(detail));
  } catch {}
}
export { broadcastLogout };
function consumeServerLogout() {
  if (
    typeof document === "undefined" ||
    !new RegExp(`(?:^|;\\s*)${LOGGED_OUT_COOKIE}=1(?:;|$)`).test(
      document.cookie || "",
    )
  ) {
    return false;
  }
  try {
    document.cookie = `${LOGGED_OUT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
  } catch {}
  broadcastLogout("server-logout");
  return true;
}
export { consumeServerLogout, whenActivated };
