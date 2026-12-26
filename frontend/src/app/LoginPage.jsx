import {
  useRef,
  useEffect,
  useState,
  useMemo,
  useLayoutEffect,
  Fragment,
} from "react";
import { usePageTitle, usePageData } from "./app";
import { toast, Dialog } from "./ui-core";
import { Icon } from "./Icon";
import { apiFetch, describeRequestError } from "./http";
import { consumeServerLogout, broadcastLogout } from "./auth-sync";
import { copyText } from "./clipboard";
import "./runtime";
import "./format";
import "./traffic-libs";
const captchaLoads = new Map();
const captchaFails = new Map();
let captchaPending = 0;
let captchaReady = false;
let capAssets = null;
function flushCapAssets() {
  if (captchaPending || !captchaReady || !capAssets) {
    return;
  }
  const _window = window;
  _window.CAP_CUSTOM_WASM_URL = capAssets.wasm;
  _window.CAP_PAKO_URL = capAssets.pako;
  capAssets = null;
}
function setCapAssets(e) {
  const _window = window;
  if (!capAssets) {
    capAssets = {
      wasm: _window.CAP_CUSTOM_WASM_URL,
      pako: _window.CAP_PAKO_URL,
    };
  }
  captchaPending++;
  _window.CAP_CUSTOM_WASM_URL = e.wasmUrl;
  _window.CAP_PAKO_URL = e.pakoUrl;
  return () => {
    captchaPending--;
    flushCapAssets();
  };
}
function loadCaptcha(e) {
  const e_provider = e.provider;
  const o = captchaLoads.get(e_provider);
  if (o) {
    return o;
  }
  const u = new Promise((resolve, reject) => {
    const scriptElement = document.createElement("script");
    const fails = captchaFails.get(e_provider) || 0;
    // 模块脚本同一个地址失败过一次，有的浏览器不会再去取：重新加载时换个地址
    scriptElement.src =
      e.provider === "turnstile"
        ? `${e.scriptSrc}?render=explicit`
        : fails && e.provider === "cap"
          ? `${e.scriptSrc}?retry=${fails}`
          : e.scriptSrc;
    if (e.provider === "cap") {
      scriptElement.type = "module";
    }
    const g = () => {
      scriptElement.onload = null;
      scriptElement.onerror = null;
      if (e.provider === "cap") {
        captchaReady = true;
        flushCapAssets();
      }
    };
    scriptElement.onload = () => {
      g();
      resolve();
    };
    scriptElement.onerror = () => {
      g();
      // 没加载出来的不留着，下次要用时重新加载，不用刷新页面
      scriptElement.remove();
      captchaLoads.delete(e_provider);
      captchaFails.set(e_provider, fails + 1);
      reject(new Error("captcha"));
    };
    document.head.appendChild(scriptElement);
  });
  captchaLoads.set(e_provider, u);
  return u;
}
const CAPTCHA_ERRORS = {
  loadFailed: "人机验证没有加载出来，点「登录」会重新加载；还不行就刷新页面",
  expired: "人机验证已过期，请重新验证",
  failed: "人机验证出错，请重试",
};
function useCaptcha(e) {
  const container = useRef(null);
  const o = useRef({
    token: () => "",
    reset: () => {},
  });
  const u = useRef("");
  // 这一轮是「没加载出来、再加载一次」：加载出来之前仍算没加载出来，点「登录」照样交给面板
  const retrying = useRef(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const retried = retrying.current;
    retrying.current = false;
    if (!retried || !e.enabled || !container.current) {
      u.current = "";
    }
    if (!e.enabled || !container.current) {
      return;
    }
    const a_current = container.current;
    const _window = window;
    const abortController = new AbortController();
    let g = () => {};
    const s_CAP_CUSTOM_FETCH = _window.CAP_CUSTOM_FETCH;
    let U = () => {};
    if (e.provider === "cap") {
      U = setCapAssets(e);
      _window.CAP_CUSTOM_FETCH = async (k, b = {}) => {
        const abortController_1 = new AbortController();
        const f = () => abortController_1.abort();
        abortController.signal.addEventListener("abort", f, {
          once: true,
        });
        b.signal?.addEventListener("abort", f, {
          once: true,
        });
        if (abortController.signal.aborted || b.signal?.aborted) {
          f();
        }
        try {
          return await apiFetch(k, {
            ...b,
            recoverAuth: false,
            signal: abortController_1.signal,
          });
        } finally {
          abortController.signal.removeEventListener("abort", f);
          b.signal?.removeEventListener("abort", f);
        }
      };
    }
    // 网络抖一下就加载不出来：隔 1.5 秒、3 秒各再试一次，都不行才提示。
    // 头一次没加载出来就先记下：这几秒里点「登录」照样交给面板，设了「跳过验证」的由面板决定放不放行，不会被拦成「请先完成人机验证」
    const load = (n) =>
      loadCaptcha(e).catch((error) => {
        if (!abortController.signal.aborted) {
          u.current = CAPTCHA_ERRORS.loadFailed;
        }
        if (n >= 2 || abortController.signal.aborted) {
          throw error;
        }
        return new Promise((resolve) => setTimeout(resolve, 1500 * (n + 1))).then(() => {
          if (abortController.signal.aborted) {
            throw error;
          }
          return load(n + 1);
        });
      });
    load(0)
      .then(() => {
        if (!abortController.signal.aborted) {
          u.current = "";
          if (e.provider === "turnstile" && _window.turnstile) {
            const k = _window.turnstile;
            let b = "";
            const y = k.render(a_current, {
              sitekey: e.siteKey,
              callback: (f) => {
                b = f;
                u.current = "";
              },
              "expired-callback": () => {
                b = "";
                toast(CAPTCHA_ERRORS.expired, "warning");
              },
              "error-callback": () => {
                b = "";
                u.current = CAPTCHA_ERRORS.failed;
                toast(CAPTCHA_ERRORS.failed, "error");
              },
            });
            o.current = {
              token: () => b || k.getResponse(y) || "",
              reset: () => {
                b = "";
                k.reset(y);
              },
            };
            g = () => k.remove(y);
          } else if (e.provider === "cap") {
            const k = document.createElement("cap-widget");
            k.setAttribute("data-cap-api-endpoint", e.endpoint);
            const b = () => toast(CAPTCHA_ERRORS.failed, "error");
            k.addEventListener("error", b);
            a_current.appendChild(k);
            o.current = {
              token: () => k.tokenValue || "",
              reset: () => k.reset(),
            };
            g = () => {
              k.removeEventListener("error", b);
              k.remove();
            };
          } else {
            throw new Error("captcha");
          }
        }
      })
      .catch(() => {
        if (!abortController.signal.aborted) {
          u.current = CAPTCHA_ERRORS.loadFailed;
          // 点「登录」引起的重新加载不再提示一遍：点的时候已经说过了
          if (!retried) {
            toast(CAPTCHA_ERRORS.loadFailed, "error");
          }
        }
      });
    return () => {
      abortController.abort();
      g();
      o.current = {
        token: () => "",
        reset: () => {},
      };
      if (e.provider === "cap") {
        U();
        _window.CAP_CUSTOM_FETCH = s_CAP_CUSTOM_FETCH;
      }
    };
  }, [e, again]);
  return {
    container,
    token: () => o.current.token(),
    reset: () => o.current.reset(),
    problem: () => u.current,
    // 没加载出来的再加载一次
    reload: () => {
      if (u.current === CAPTCHA_ERRORS.loadFailed) {
        retrying.current = true;
        setAgain((n) => n + 1);
      }
    },
  };
}
const TWO_FACTOR_ORDER = ["telegram", "totp", "email", "backup"];
function messageOf(e, a) {
  return (typeof e.data === "string" && e.data) || e.msg || e.message || a;
}
function dataOf(e) {
  if (e.data && typeof e.data === "object") {
    return e.data;
  }
}
function isAdminSession(e) {
  const a = dataOf(e);
  return (
    (e.code === 1 || e.status === 1 || e.status === true) &&
    a?.authenticated === true &&
    a.admin === true
  );
}
function safeReturnTo(search, origin, o) {
  try {
    const u = new URLSearchParams(search);
    const d = o || u.get("returnTo") || u.get("return") || u.get("redirect");
    if (!d) {
      return "/";
    }
    const s = new URL(d, origin);
    if (
      s.origin === origin &&
      s.pathname.startsWith("/") &&
      !s.pathname.startsWith("//")
    ) {
      // # 后面的（看的是哪个标签）服务器收不到，跳来登录时由浏览器带着，回去时接上
      return s.pathname + s.search + (s.hash || (o ? "" : location.hash));
    }
  } catch {}
  return "/";
}
function cookieHint(protocol) {
  if (protocol === "http:") {
    return "登录状态未生效，请使用 HTTPS 访问后重试";
  }
  return "登录状态未生效，请重新登录；仍失败时检查网络和浏览器 Cookie 设置";
}
async function postAuth(e, signal, o) {
  const u = await apiFetch(e, {
    recoverAuth: false,
    signal,
    cache: "no-store",
    headers: {
      "Cache-Control": "no-store",
    },
    ...(o === undefined
      ? {}
      : {
          method: "POST",
          body: JSON.stringify(o),
        }),
  });
  const d = await u.json();
  signal.throwIfAborted();
  if (u.ok) {
    return d;
  }
  return {
    ...d,
    status: 0,
    code: 0,
  };
}
function delay(e, a) {
  a.throwIfAborted();
  return new Promise((resolve, reject) => {
    const d = () => {
      clearTimeout(h);
      a.removeEventListener("abort", s);
      resolve();
    };
    const s = () => {
      clearTimeout(h);
      a.removeEventListener("abort", s);
      reject(a.reason);
    };
    const h = setTimeout(d, e);
    a.addEventListener("abort", s, {
      once: true,
    });
  });
}
function waitVisible(e) {
  e.throwIfAborted();
  if (document.hidden) {
    return new Promise((resolve, reject) => {
      const u = () => {
        document.removeEventListener("visibilitychange", d);
        e.removeEventListener("abort", s);
      };
      const d = () => {
        if (!document.hidden) {
          u();
          resolve();
        }
      };
      const s = () => {
        u();
        reject(e.reason);
      };
      document.addEventListener("visibilitychange", d);
      e.addEventListener("abort", s, {
        once: true,
      });
    });
  }
  return Promise.resolve();
}
async function pollSession(e, a = 12) {
  for (let o = 0; o < a; o++) {
    await waitVisible(e);
    try {
      if (isAdminSession(await postAuth(`/status?_=${Date.now()}`, e))) {
        return true;
      }
    } catch {
      e.throwIfAborted();
    }
    if (o < a - 1) {
      await delay(250, e);
    }
  }
  return false;
}
function useOAuthLogin(e, a) {
  const abortController = new AbortController();
  const { signal } = abortController;
  let d = null;
  let s = false;
  const h = () => {
    try {
      if (d && !d.closed) {
        d.close();
      }
    } catch {}
  };
  const g = () => {
    abortController.abort();
    window.removeEventListener("message", k);
    h();
  };
  const w = () => {
    g();
    a();
  };
  const U = async (y) => {
    if (signal.aborted || s) {
      return;
    }
    s = true;
    const f = await pollSession(signal);
    if (signal.aborted) {
      return;
    }
    if (!f) {
      w();
      toast(cookieHint(location.protocol), "error");
      return;
    }
    g();
    toast("登录成功，正在跳转", "success");
    const back = safeReturnTo(location.search, location.origin); // 从哪个页面跳来登录的，就回哪
    const S =
      back === "/" ? safeReturnTo("", location.origin, y) : back;
    if (S === location.pathname + location.search + location.hash) {
      location.reload();
    } else {
      location.replace(S);
    }
  };
  const k = (y) => {
    if (!(signal.aborted || y.origin !== location.origin || !y.data || s)) {
      if (y.data.type === "github:login:failed") {
        const f =
          (typeof y.data.message === "string" && y.data.message.trim()) ||
          "GitHub 登录失败，请重试";
        w();
        toast(f, "error");
      } else {
        if (y.data.type === "github:login:success") {
          U(
            typeof y.data.redirectTo === "string"
              ? y.data.redirectTo
              : undefined,
          ).catch(() => {});
        }
      }
    }
  };
  (async () => {
    try {
      d = window.open("", "githubLogin", "width=480,height=620");
    } catch {}
    const y = !d || d.closed;
    if (y) {
      toast("浏览器拦截了弹窗，将使用新标签页继续登录", "warning");
    } else {
      try {
        d.document.title = "GitHub 登录中";
        const f = d.document.createElement("p");
        f.textContent =
          "正在跳转到 GitHub，在授权页完成登录后本窗口自动继续，请勿关闭";
        d.document.body.replaceChildren(f);
      } catch {}
    }
    try {
      const f = await postAuth(
        `/github/login?popup=1&rememberDevice=${e ? "1" : "0"}`,
        signal,
      );
      const S = dataOf(f);
      if (!(f.code === 1 || f.status === 1) || !S?.authUrl) {
        toast(messageOf(f, "GitHub 登录未配置"), "warning");
        w();
        return;
      }
      window.addEventListener("message", k);
      if (y) {
        d = window.open(S.authUrl, "_blank");
      }
      if (!d || d.closed) {
        toast("无法打开新标签页，允许本站弹窗后重试", "warning");
        w();
        return;
      }
      if (y) {
        toast("已在新标签页打开 GitHub 登录，完成后本页将自动刷新", "info");
      } else {
        d.location.href = S.authUrl;
      }
      const L = Date.now();
      while (!signal.aborted && !s) {
        if (!document.hidden) {
          await delay(1000, signal);
        }
        await waitVisible(signal);
        if (s) {
          return;
        }
        const I = await pollSession(signal, 1);
        if (signal.aborted || s) {
          return;
        }
        if (I) {
          await U("/admin/dashboard"); // 比弹窗的消息先查到已登录，去处和那边一样
          return;
        }
        let H = false;
        try {
          H = !d || d.closed;
        } catch {}
        if (H) {
          w();
          toast("GitHub 登录未完成，请重试", "warning");
          return;
        }
        if (Date.now() - L > 120000) {
          w();
          toast("等待 GitHub 授权超过 2 分钟，登录未完成，请重试", "error");
          return;
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        w();
        toast(
          describeRequestError(error, "GitHub 登录", {
            read: true,
            overrides: {
              network: "无法连接主控，GitHub 登录未开始",
            },
          }).message,
          "error",
        );
      }
    }
  })();
  return g;
}
function fromBase64Url(challenge) {
  const a = challenge
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(challenge.length / 4) * 4, "=");
  const o = atob(a);
  const u = new Uint8Array(o.length);
  for (let d = 0; d < o.length; d += 1) {
    u[d] = o.charCodeAt(d);
  }
  return u.buffer;
}
function toBase64Url(e) {
  let a = "";
  for (const o of new Uint8Array(e)) {
    a += String.fromCharCode(o);
  }
  return btoa(a).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function passkeyAllowed(passkeyHosts) {
  if (
    !passkeyHosts?.length ||
    !window.isSecureContext ||
    typeof window.PublicKeyCredential !== "function" ||
    !crypto.subtle
  ) {
    return false;
  }
  const a = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(location.origin.toLowerCase()),
  );
  const o = Array.from(new Uint8Array(a), (u) =>
    u.toString(16).padStart(2, "0"),
  ).join("");
  return passkeyHosts.includes(o);
}
async function getPasskey(e, signal) {
  const o = await navigator.credentials.get({
    signal,
    publicKey: {
      challenge: fromBase64Url(e.challenge),
      timeout: e.timeout,
      userVerification: e.userVerification || "required",
    },
  });
  if (!o) {
    throw new DOMException("no credential", "NotAllowedError");
  }
  const o_response = o.response;
  return {
    id: o.id,
    rawId: toBase64Url(o.rawId),
    type: o.type,
    response: {
      clientDataJSON: toBase64Url(o_response.clientDataJSON),
      authenticatorData: toBase64Url(o_response.authenticatorData),
      signature: toBase64Url(o_response.signature),
      ...(o_response.userHandle
        ? {
            userHandle: toBase64Url(o_response.userHandle),
          }
        : {}),
    },
    clientExtensionResults: o.getClientExtensionResults(),
    ...(o.authenticatorAttachment
      ? {
          authenticatorAttachment: o.authenticatorAttachment,
        }
      : {}),
  };
}
function passkeyError(e) {
  if ((e instanceof DOMException ? e.name : "") === "SecurityError") {
    return "当前域名不能使用通行密钥，请用密码登录";
  }
  return "未完成通行密钥验证：已取消，或这台设备没有本面板的通行密钥。可重试或用密码登录";
}
const POLL_MS = 2000;
const MAX_POLLS = 10;
const TWO_FACTOR_TTL = 300 * 1000;
function useTwoFactor(e, tempToken, forceChangePassword, target) {
  const d = (e.methods || []).filter((w) => TWO_FACTOR_ORDER.includes(w));
  const methods = d.length ? d : ["totp"];
  const h = [e.autoChannel, e.primaryMethod].find((w) => methods.includes(w));
  const autoChannels = e.autoChannels || [e.autoChannel];
  return {
    tempToken,
    rememberDevice: e.rememberDevice === true,
    forceChangePassword,
    target,
    methods,
    method: h || methods[0] || "totp",
    expiresAt: Date.parse(e.expiresAt || "") || Date.now() + TWO_FACTOR_TTL,
    newDevice: e.loginPolicy === "new_device",
    preferPasskey: e.preferredMethod === "passkey",
    telegram:
      autoChannels.includes("telegram")
        ? {
            status: "sending",
            auto: true,
          }
        : {
            status: "idle",
          },
    email:
      autoChannels.includes("email")
        ? {
            status: "sending",
            auto: true,
          }
        : {
            status: "idle",
          },
    resultLost: false,
  };
}
const CHANNEL_NAMES = {
  telegram: "Telegram",
  email: "邮件",
};
const channelList = (channels) =>
  channels.map((a) => CHANNEL_NAMES[a] || a).join("、");
function useLoginFlow(e) {
  useEffect(() => {
    consumeServerLogout();
  }, []);
  const [busy, o] = useState(null);
  const [u, d] = useState(null);
  const [s, h] = useState(null);
  const [g, w] = useState(null);
  const [passwordUpdated, k] = useState(false);
  const b = useRef(null);
  const poll = useRef(null); // 后台查 Telegram 确认结果的请求，不能挡住用户自己点的操作
  const y = useRef(null);
  const f = useRef(false);
  const S = useRef(e);
  S.current = e;
  useEffect(
    () => () => {
      poll.current?.abort();
      poll.current = null;
      b.current?.abort();
      b.current = null;
      y.current?.();
      y.current = null;
    },
    [],
  );
  const L = (n) => {
    if (b.current || y.current || f.current) {
      return null;
    }
    poll.current?.abort();
    poll.current = null;
    const abortController = new AbortController();
    b.current = abortController;
    o(n);
    return abortController.signal;
  };
  const I = (n) => {
    if (!n.aborted && !f.current) {
      b.current = null;
      o(null);
    }
  };
  const H = () => {
    h(null);
    f.current = false;
  };
  const cancelTwoFactor = () => {
    if (!f.current) {
      b.current?.abort();
      b.current = null;
      H();
      S.current(); // 人机验证的凭证只能用一次，重新登录要换新的
      o(null);
      toast("已取消登录", "info");
    }
  };
  async function _(n, l, c, m, v) {
    f.current = true;
    o("confirm");
    if (await pollSession(n)) {
      n.throwIfAborted();
      if (m) {
        f.current = false;
        h(null);
        w(m);
        return true;
      }
      toast("登录成功", "success");
      location.assign(l);
      return true;
    }
    f.current = false;
    if (c) {
      H();
    }
    S.current();
    toast(v || cookieHint(location.protocol), "error");
    return false;
  }
  async function passwordLogin(originalPassword, l, c, captchaToken, v = "") {
    if (s || g) {
      return;
    }
    if (!originalPassword) {
      toast("输入密码", "warning");
      return;
    }
    // v 是验证组件出的问题：加载不出来、报错时也交上去，设了「跳过验证」的由面板自己确认连不上后放行
    if (c && !captchaToken && !v) {
      toast("请先完成人机验证", "warning");
      return;
    }
    const x = L("password");
    if (x) {
      try {
        const N = await postAuth("/login", x, {
          originalPassword,
          rememberDevice: l,
          ...(c && captchaToken
            ? {
                captchaToken,
              }
            : {}),
        });
        const C = dataOf(N);
        if (!N.status && N.errorCode === "CAPTCHA_REQUIRED" && v) {
          toast(v, "error");
          return;
        }
        if (!N.status && N.errorCode === "CAPTCHA_REQUIRED") {
          toast(messageOf(N, "请先完成人机验证"), "warning");
          await delay(1200, x);
          location.reload();
          return;
        }
        if (!N.status && N.errorCode === "FIRST_LOGIN_REQUIRED") {
          toast(messageOf(N, "首次登录需使用登录码"), "warning");
          await delay(1200, x);
          location.reload();
          return;
        }
        if (!N.status) {
          toast(messageOf(N, "登录失败"), "error");
          S.current();
          return;
        }
        const T = safeReturnTo(location.search, location.origin);
        if (C?.requireTwoFactor && C.tempToken) {
          h(useTwoFactor(C, C.tempToken, !!C.forceChangePassword, T));
        } else if (C?.accessToken) {
          await _(
            x,
            T,
            false,
            C.forceChangePassword
              ? {
                  target: T,
                  rememberDevice: l,
                }
              : undefined,
          );
        } else {
          toast("登录状态异常，请重试", "error");
        }
      } catch {
        if (!x.aborted) {
          f.current = false;
          toast("未收到登录结果，请重试", "warning");
          S.current();
        }
      } finally {
        I(x);
      }
    }
  }
  async function firstLogin(n, l) {
    if (g) {
      return;
    }
    if (!n.trim()) {
      toast("输入登录码", "warning");
      return;
    }
    const c = L("first-login");
    if (c) {
      try {
        const m = await postAuth("/login/first-code", c, {
          code: n.trim(),
          rememberDevice: l,
        });
        const v = dataOf(m);
        if (!m.status) {
          toast(messageOf(m, "登录失败"), "error");
          if (m.errorCode === "FIRST_LOGIN_CLOSED") {
            await delay(1200, c);
            location.reload();
          }
          return;
        }
        const x = safeReturnTo(location.search, location.origin);
        if (v?.accessToken) {
          await _(c, x, false, {
            target: x,
            rememberDevice: l,
            viaCode: true,
          });
        } else {
          toast("登录状态异常，请重试", "error");
        }
      } catch {
        if (!c.aborted) {
          f.current = false;
          toast("未收到登录结果，请重试", "warning");
        }
      } finally {
        I(c);
      }
    }
  }
  async function passkeyLogin(n) {
    if (g) {
      return;
    }
    const l = L("passkey");
    if (l) {
      try {
        const c = await postAuth(
          "/api/admin/v1/auth/passkey-login/options",
          l,
          {},
        );
        const m = dataOf(c)?.options;
        if (!c.status || !m) {
          toast(
            messageOf(c, "暂时无法使用通行密钥登录，请用密码登录"),
            "error",
          );
          return;
        }
        let response;
        try {
          response = await getPasskey(m, l);
        } catch (error) {
          if (!l.aborted) {
            toast(passkeyError(error), "warning");
          }
          return;
        }
        const x = await postAuth("/api/admin/v1/auth/passkey-login/verify", l, {
          response,
          rememberDevice: n,
        });
        const N = dataOf(x);
        if (!x.status) {
          toast(messageOf(x, "通行密钥登录失败"), "error");
          return;
        }
        const C = safeReturnTo(location.search, location.origin);
        if (N?.accessToken) {
          await _(
            l,
            C,
            !!s,
            N.forceChangePassword
              ? {
                  target: C,
                  rememberDevice: n,
                }
              : undefined,
          );
        } else {
          toast("登录状态异常，请重试", "error");
        }
      } catch {
        if (!l.aborted) {
          f.current = false;
          toast("未收到登录结果，请重试", "warning");
        }
      } finally {
        I(l);
      }
    }
  }
  async function verify(n, useBackupCode) {
    if (!s) {
      return false;
    }
    if (!n.trim()) {
      toast("输入验证码", "warning");
      return false;
    }
    const c = L("verify");
    if (!c) {
      return false;
    }
    try {
      const m = await postAuth("/verify-2fa", c, {
        tempToken: s.tempToken,
        code: n.trim(),
        useBackupCode,
        rememberDevice: s.rememberDevice,
      });
      if (m.status) {
        await _(
          c,
          s.target,
          true,
          (dataOf(m)?.forceChangePassword ?? s.forceChangePassword)
            ? {
                target: s.target,
                rememberDevice: s.rememberDevice,
              }
            : undefined,
        );
      } else {
        const v = messageOf(m, "验证失败");
        toast(v, "error");
        if (v.includes("重新登录") || v.includes("过期")) {
          await delay(2000, c);
          H();
          S.current();
        }
      }
    } catch {
      if (!c.aborted) {
        f.current = false;
        toast(
          "未收到验证结果，验证码可能已使用。再次验证提示已失效时，请重新登录",
          "warning",
        );
        h((m) => {
          if (m && m.tempToken === s.tempToken) {
            return {
              ...m,
              resultLost: true,
            };
          }
          return m;
        });
      }
    } finally {
      if (!c.aborted && !f.current) {
        await delay(500, c).catch(() => {});
      }
      I(c);
    }
    return !c.aborted && !f.current;
  }
  const V = (n, channel, c) =>
    h((m) => {
      if (m && m.tempToken === n) {
        return {
          ...m,
          [channel]: c,
        };
      }
      return m;
    });
  const oe = s?.tempToken;
  // 开了 Telegram 的，不管停在哪种验证方式，在 Telegram 里点「是我」都要能登录进去
  const ee =
    s &&
    (s.methods.includes("telegram") ||
      (s.email.auto && s.email.status === "sending"))
      ? "poll"
      : "";
  useEffect(() => {
    if (!s || !ee) {
      return;
    }
    const n = s;
    let l = false;
    let c = 0;
    const m = async () => {
      if (
        l ||
        document.hidden ||
        b.current ||
        poll.current ||
        y.current ||
        f.current
      ) {
        return;
      }
      const abortController = new AbortController();
      poll.current = abortController;
      let N = false;
      try {
        const C = await postAuth("/verify-2fa/status", abortController.signal, {
          tempToken: n.tempToken,
          rememberDevice: n.rememberDevice,
        });
        const T = dataOf(C);
        if (l || poll.current !== abortController) {
          return;
        }
        if (C.status && T?.accessToken) {
          N = true;
          b.current = abortController;
          await _(
            abortController.signal,
            n.target,
            true,
            (T.forceChangePassword ?? n.forceChangePassword)
              ? {
                  target: n.target,
                  rememberDevice: n.rememberDevice,
                }
              : undefined,
          );
        } else if (T?.state === "denied" || T?.state === "expired") {
          toast(
            T.state === "denied"
              ? "已在 Telegram 中拒绝本次登录"
              : "登录确认已过期，需重新登录",
            "error",
          );
          H();
          S.current();
        } else {
          c += 1;
          for (const p of ["telegram", "email"]) {
            const R = T?.[p];
            h(($) => {
              if (!$ || $.tempToken !== n.tempToken) {
                return $;
              }
              const G = $[p];
              if (!G.auto && G.status !== "failed" && G.status !== "unknown") {
                return $;
              }
              let B = G;
              if (R?.sent) {
                B = {
                  status: "sent",
                };
              } else if (R?.error && !G.message) {
                B = {
                  status: "failed",
                  code: R.error,
                };
              } else if (G.auto && G.status === "sending" && c >= MAX_POLLS) {
                B = {
                  status: "unknown",
                  auto: false,
                };
              }
              if (B === G || (B.status === G.status && B.code === G.code)) {
                return $;
              }
              return {
                ...$,
                [p]: B,
              };
            });
          }
        }
      } catch {
      } finally {
        if (poll.current === abortController) {
          poll.current = null;
        }
        if (N && !f.current) {
          b.current = null;
          o(null);
        }
      }
    };
    const v = setInterval(() => {
      m();
    }, POLL_MS);
    return () => {
      l = true;
      clearInterval(v);
    };
  }, [oe, ee]);
  async function sendCode(channel) {
    if (!s) {
      return;
    }
    const s_tempToken = s.tempToken;
    const c = s[channel];
    V(s_tempToken, channel, {
      status: "sending",
    });
    try {
      const m = await postAuth(
        "/verify-2fa/send",
        new AbortController().signal,
        {
          tempToken: s_tempToken,
          channel,
        },
      );
      if (m.status) {
        V(s_tempToken, channel, {
          status: "sent",
        });
        toast(
          channel === "email" ? "验证码已发送到通知邮箱" : "确认消息已重新发送",
          "success",
        );
      } else {
        const message = messageOf(
          m,
          channel === "email" ? "验证码发送失败" : "确认消息发送失败",
        );
        V(
          s_tempToken,
          channel,
          c.status === "sent"
            ? c
            : {
                status: "failed",
                message,
              },
        );
        toast(message, "error");
      }
    } catch {
      V(
        s_tempToken,
        channel,
        c.status === "sent"
          ? c
          : {
              status: "unknown",
            },
      );
      toast(
        `未收到发送结果，${channel === "email" ? "验证码" : "确认消息"}可能已发出，请先查看${channel === "email" ? "邮箱" : " Telegram"}，再决定是否重新发送`,
        "warning",
      );
    }
  }
  function switchMethod(method) {
    if (!(!s || f.current || method === s.method)) {
      h({
        ...s,
        method,
      });
      if (
        method === "email" &&
        (s.email.status === "idle" || s.email.status === "failed")
      ) {
        sendCode("email");
      }
    }
  }
  function restart() {
    if (!f.current) {
      b.current?.abort();
      b.current = null;
      H();
      o(null);
      S.current();
    }
  }
  function oauth(n) {
    if (!(b.current || y.current || f.current || s || g)) {
      o("github");
      y.current = useOAuthLogin(n, () => {
        y.current = null;
        o(null);
      });
    }
  }
  async function sendPath() {
    const n = L("send");
    if (n) {
      try {
        const l = await postAuth("/send-login-path", n, {});
        const c = l.status === 1;
        toast(
          messageOf(l, c ? "登录入口已发送到通知渠道" : "登录入口发送失败"),
          c ? (l.partial ? "warning" : "success") : "error",
        );
      } catch {
        if (!n.aborted) {
          toast(
            "未收到结果，登录入口可能已发送到通知渠道，请先查看通知，未收到再重试",
            "warning",
          );
        }
      } finally {
        I(n);
      }
    }
  }
  async function setInitialPassword(n, l) {
    if (!g) {
      return;
    }
    if (n.length < 8) {
      toast("新密码至少 8 个字符", "warning");
      return;
    }
    if (n !== l) {
      toast("两次输入的密码不一致", "error");
      return;
    }
    const c = L("setup");
    if (!c) {
      return;
    }
    let m = false;
    const v = "密码已更新，请用新密码登录";
    try {
      const x = await postAuth("/admin/change-password", c, {
        newPassword: n,
      });
      if (!x.status) {
        toast(messageOf(x, "密码修改失败"), "error");
        return;
      }
      m = true;
      k(true);
      const N = await postAuth("/login", c, {
        originalPassword: n,
        rememberDevice: g.rememberDevice,
      });
      const C = dataOf(N);
      if (!N.status || !C?.accessToken || C.forceChangePassword) {
        throw new Error("automatic_login_failed");
      }
      const T = g.target === "/" ? "/admin/dashboard" : g.target;
      if (!(await _(c, T, false, undefined, v))) {
        w(null);
      }
    } catch {
      if (!c.aborted) {
        f.current = false;
        w(null);
        S.current();
        const x = g.viaCode ? "不成功再用登录码" : "不成功再用原密码";
        toast(
          m ? v : `未收到改密结果，密码可能已修改。请先用新密码登录，${x}`,
          m ? "error" : "warning",
        );
        if (m && g.viaCode) {
          setTimeout(() => location.reload(), 1500);
        }
      }
    } finally {
      I(c);
    }
  }
  async function requestReset() {
    if (s || g) {
      return;
    }
    const n = L("reset-request");
    if (n) {
      try {
        const l = await postAuth("/login/forgot-password", n, {
          entry: location.pathname,
        });
        if (!l.status) {
          toast(messageOf(l, "重置码生成失败"), "error");
          if (l.errorCode === "FIRST_LOGIN_REQUIRED") {
            await delay(1200, n);
            location.reload();
          }
          return;
        }
        const c = dataOf(l);
        const channels = Array.isArray(c?.channels) ? c.channels : [];
        d({
          channels,
          fromLink: false,
        });
        if (c?.resent === false) {
          toast("重置码 1 分钟内只发一次，请使用刚才收到的重置码", "info");
        } else {
          toast(
            channels.length
              ? `重置链接已发送到 ${channelList(channels)}`
              : "重置码已写入面板日志",
            "success",
          );
        }
      } catch {
        if (!n.aborted) {
          toast(
            "未收到结果，重置链接可能已发出，请先查看通知或面板日志",
            "warning",
          );
        }
      } finally {
        I(n);
      }
    }
  }
  function openReset() {
    if (!s && !g) {
      d({
        channels: [],
        fromLink: true,
      });
    }
  }
  function cancelReset() {
    if (!b.current) {
      d(null);
    }
  }
  async function resetPassword(n, l, c) {
    if (!u) {
      return;
    }
    if (!n.trim()) {
      toast("输入重置码", "warning");
      return;
    }
    if (l.length < 8) {
      toast("新密码至少 8 个字符", "warning");
      return;
    }
    if (l !== c) {
      toast("两次输入的密码不一致", "error");
      return;
    }
    const m = L("reset");
    if (!m) {
      return;
    }
    let v = false;
    try {
      const x = await postAuth("/login/reset-password", m, {
        code: n.trim(),
        newPassword: l,
      });
      if (!x.status) {
        toast(messageOf(x, "重设密码失败"), "error");
        return;
      }
      v = true;
      const N = await postAuth("/login", m, {
        originalPassword: l,
        rememberDevice: false,
      });
      const C = dataOf(N);
      const T = safeReturnTo(location.search, location.origin);
      if (N.status && C?.requireTwoFactor && C.tempToken) {
        d(null);
        toast("密码已重设，完成两步验证后登录", "success");
        h(useTwoFactor(C, C.tempToken, !!C.forceChangePassword, T));
      } else if (N.status && C?.accessToken) {
        d(null);
        await _(m, T, false, undefined, "密码已重设，请用新密码登录");
      } else {
        throw new Error("automatic_login_failed");
      }
    } catch {
      if (!m.aborted) {
        f.current = false;
        if (v) {
          d(null);
          S.current();
          toast("密码已重设，请用新密码登录", "success");
        } else {
          toast(
            "未收到结果，密码可能已重设。请先用新密码登录，不成功再重新获取重置码",
            "warning",
          );
        }
      }
    } finally {
      I(m);
    }
  }
  async function logout() {
    const n = L("logout");
    if (n) {
      try {
        const l = await postAuth("/logout", n, {});
        if (!l.status && !l.code) {
          toast(messageOf(l, "退出登录失败"), "error");
          return;
        }
        broadcastLogout("login-logout");
        f.current = true;
        location.assign(location.pathname);
      } catch (error) {
        if (!n.aborted) {
          const { kind, message } = describeRequestError(error, "退出登录");
          toast(message, kind === "unknown" ? "warning" : "error");
        }
      } finally {
        I(n);
      }
    }
  }
  return {
    busy,
    twoFactor: s,
    passwordSetup: g,
    passwordUpdated,
    resetStep: u,
    passwordLogin,
    firstLogin,
    passkeyLogin,
    setInitialPassword,
    logout,
    verify,
    cancelTwoFactor,
    restart,
    oauth,
    sendPath,
    switchMethod,
    sendCode,
    requestReset,
    openReset,
    cancelReset,
    resetPassword,
  };
}
const METHOD_LABELS = {
  telegram: "Telegram 确认",
  totp: "动态码 App",
  email: "邮件验证码",
  backup: "备用码",
};
const METHOD_HINTS = {
  telegram: {
    label: "或输入消息中的 6 位验证码",
    placeholder: "000000",
  },
  totp: {
    label: "6 位动态码",
    placeholder: "000000",
  },
  email: {
    label: "邮件验证码",
    placeholder: "000000",
  },
  backup: {
    label: "备用码",
    placeholder: "XXXX-XXXX",
  },
};
function deliveryHint(e, telegram, email) {
  switch (e) {
    case "telegram":
      if (telegram.status === "sent") {
        return "已向 Telegram 私聊发送确认消息，点击「是我」后自动登录";
      }
      return "在 Telegram 私聊中点击「是我」确认登录，或输入消息中的验证码";
    case "email":
      if (email.status === "sent") {
        return "已向通知邮箱发送 6 位验证码";
      }
      return "输入发送到通知邮箱的 6 位验证码";
    case "totp":
      return "输入动态码 App 中的 6 位动态码";
    default:
      return "输入备用码，每个备用码仅可使用一次";
  }
}
const TELEGRAM_PAUSE = {
  channel_changed: "Telegram 机器人设置已变更，确认消息已暂停",
  rate_limited: "短时间内发送过多，确认消息暂未发出",
  send_failed: "未能确认 Telegram 确认消息已送达",
  unavailable: "Telegram 机器人未运行，确认消息未能发出",
};
const EMAIL_PAUSE = {
  channel_changed: "发信设置已变更，验证码邮件已暂停",
  rate_limited: "短时间内发送过多，验证码邮件暂未发出",
  send_failed: "未能确认验证码邮件已送达",
  unavailable: "邮件发送未就绪，验证码邮件未能发出",
};
function deliveryState(e, a) {
  const o =
    e === "telegram"
      ? {
          sending: "正在发送确认消息",
          fallback: "确认消息未能发出",
          errors: TELEGRAM_PAUSE,
          where: " Telegram",
        }
      : {
          sending: "正在发送验证码",
          fallback: "验证码邮件未能发出",
          errors: EMAIL_PAUSE,
          where: "邮箱",
        };
  if (a.status === "sending") {
    return {
      tone: "info",
      text: o.sending,
    };
  }
  if (a.status === "unknown") {
    return {
      tone: "error",
      text: `未能确认${e === "telegram" ? "确认消息" : "验证码"}是否已发出，请先查看${o.where}，再决定是否重新发送`,
    };
  }
  if (a.status === "failed") {
    return {
      tone: "error",
      text: a.message || (a.code && o.errors[a.code]) || o.fallback,
    };
  }
  return null;
}
function formatCountdown(e) {
  const a = Math.max(0, Math.round(e / 1000));
  if (a >= 60) {
    return `${Math.floor(a / 60)} 分 ${a % 60} 秒`;
  }
  return `${a} 秒`;
}
function CopyCommand({ command, label }) {
  const o = useRef(null);
  const u = async () => {
    const d = await copyText(command, o.current);
    toast(d ? "已复制" : "复制失败，手动选中命令复制", d ? "success" : "error");
  };
  return (
    <div className="login-command flex items-center gap-2 rounded-lg px-3 py-2">
      <code ref={o} className="min-w-0 flex-1 text-sm break-all">
        {command}
      </code>
      <button
        type="button"
        className="login-toggle shrink-0 text-theme-secondary"
        aria-label={`复制${label}`}
        data-tooltip="复制"
        onClick={() => void u()}
      >
        <Icon name="copy" />
      </button>
    </div>
  );
}
function readOAuthCode() {
  try {
    const e = new URL(location.href);
    const a = e.searchParams.get("code") || "";
    if (a) {
      e.searchParams.delete("code");
      history.replaceState(history.state, "", e.pathname + e.search + e.hash);
    }
    return a;
  } catch {
    return "";
  }
}
function NewPasswordFields({
  value,
  onChange,
  repeated,
  onRepeatedChange,
  inputRef,
  disabled,
}) {
  const [h, g] = useState(false);
  const [w, U] = useState(false);
  return (
    <>
      <div>
        <label
          htmlFor="new-password"
          className="block text-sm text-theme-secondary mb-2"
        >
          新密码
        </label>
        <div className="relative">
          <input
            ref={inputRef}
            id="new-password"
            type={h ? "text" : "password"}
            aria-describedby="new-password-rule"
            autoComplete="new-password"
            className="login-input w-full px-4 py-3 pr-12 rounded-lg text-base"
            value={value}
            onChange={(k) => onChange(k.target.value)}
            disabled={disabled}
          />
          <button
            type="button"
            className="login-toggle absolute right-3 top-1/2 -translate-y-1/2 text-theme-secondary"
            aria-label={h ? "隐藏新密码" : "显示新密码"}
            data-tooltip={h ? "隐藏新密码" : "显示新密码"}
            aria-pressed={h}
            onClick={() => g((k) => !k)}
          >
            <Icon name={h ? "hide-password" : "show-password"} />
          </button>
        </div>
        <p id="new-password-rule" className="mt-1 text-xs text-theme-secondary">
          至少 8 个字符
        </p>
      </div>
      <div>
        <label
          htmlFor="repeat-password"
          className="block text-sm text-theme-secondary mb-2"
        >
          再次输入新密码
        </label>
        <div className="relative">
          <input
            id="repeat-password"
            type={w ? "text" : "password"}
            autoComplete="new-password"
            className="login-input w-full px-4 py-3 pr-12 rounded-lg text-base"
            value={repeated}
            onChange={(k) => onRepeatedChange(k.target.value)}
            disabled={disabled}
          />
          <button
            type="button"
            className="login-toggle absolute right-3 top-1/2 -translate-y-1/2 text-theme-secondary"
            aria-label={w ? "隐藏再次输入的新密码" : "显示再次输入的新密码"}
            data-tooltip={w ? "隐藏再次输入的新密码" : "显示再次输入的新密码"}
            aria-pressed={w}
            onClick={() => U((k) => !k)}
          >
            <Icon name={w ? "hide-password" : "show-password"} />
          </button>
        </div>
      </div>
    </>
  );
}
function readResetToken() {
  try {
    const e = /(?:^#|&)reset=([^&]+)/.exec(location.hash || "");
    if (e) {
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search,
      );
      return decodeURIComponent(e[1]);
    }
    return "";
  } catch {
    return "";
  }
}
export function LoginContent({ view }) {
  const [a, o] = useState("");
  const [u, d] = useState(false);
  const [s, h] = useState(false);
  const [g, w] = useState("");
  const [U, k] = useState(() => Date.now());
  const [b, y] = useState("");
  const [f, S] = useState("");
  const [L, I] = useState(false);
  const [H, ue] = useState(false);
  const _ = view.mode === "first-login";
  const [W, de] = useState(() => {
    if (_) {
      return readOAuthCode();
    }
    return "";
  });
  const [Q, se] = useState(() => {
    if (view.mode === "form" && view.forgotPassword) {
      return readResetToken();
    }
    return "";
  });
  const V = useRef(false);
  const oe = useRef(null);
  const ee = useRef(null);
  const inputRef = useRef(null);
  const J = useRef(null);
  const te = useRef(undefined);
  const ie = useRef(() => {});
  const r = useLoginFlow(() => ie.current());
  const r_resetStep = r.resetStep;
  const noPassword = !!view.passwordLoginDisabled;
  const q = !(L && !!view.preferPasskey) || (H && !noPassword);
  const me = useMemo(() => {
    if (view.mode === "form" && !r.passwordSetup && q && !noPassword) {
      return view.captcha;
    }
    return {
      enabled: false,
    };
  }, [view.mode, view.captcha, r.passwordSetup, q, noPassword]);
  const z = useCaptcha(me);
  ie.current = z.reset;
  useEffect(() => {
    if (!(!_ || V.current)) {
      V.current = true;
      if (W) {
        r.firstLogin(W, s);
      } else {
        oe.current?.focus();
      }
    }
  }, [_]);
  const le = useRef(false);
  useEffect(() => {
    if (!(le.current || !Q)) {
      le.current = true;
      r.openReset();
    }
  }, [Q]);
  useLayoutEffect(() => {
    if (r_resetStep) {
      inputRef.current?.focus();
    }
  }, [r_resetStep]);
  useEffect(() => {
    let p = false;
    passkeyAllowed(view.passkeyHosts).then(
      (R) => {
        if (!p) {
          I(R);
        }
      },
      () => {},
    );
    return () => {
      p = true;
    };
  }, [view.passkeyHosts]);
  useLayoutEffect(() => {
    if (H && !r.passwordSetup && !r.twoFactor) {
      ee.current?.focus();
    }
  }, [H, r.passwordSetup, r.twoFactor]);
  const n = r.twoFactor?.method;
  const l = n === "backup";
  const c = L && !!r.twoFactor?.preferPasskey;
  useLayoutEffect(() => {
    if (!r.twoFactor) {
      te.current = undefined;
      return;
    }
    const p = te.current === undefined;
    te.current = n;
    if (!(p && c)) {
      J.current?.focus();
    }
  }, [n, r.twoFactor, c]);
  useEffect(() => {
    if (n !== "telegram") {
      return;
    }
    const p = setInterval(() => k(Date.now()), 1000);
    return () => clearInterval(p);
  }, [n]);
  useLayoutEffect(() => {
    if (r.passwordSetup) {
      o("");
      inputRef.current?.focus();
    } else if (!r.resetStep) {
      y("");
      S("");
    }
  }, [r.passwordSetup, r.resetStep]);
  const onSubmit = (p) => {
    p.preventDefault();
    if (noPassword) {
      return;
    }
    w("");
    r.passwordLogin(a, s, view.captcha.enabled, z.token(), z.problem());
    z.reload();
  };
  const v = async (p) => {
    p.preventDefault();
    if (!g.trim()) {
      J.current?.focus();
    }
    if (await r.verify(g, l)) {
      w("");
      J.current?.focus();
    }
  };
  const x = () => {
    r.cancelTwoFactor();
    w("");
  };
  const N = (p) => {
    w("");
    r.switchMethod(p);
  };
  const children = view.showGitHubButton ? (
    <button
      type="button"
      className="login-button login-github w-full rounded-lg px-4 py-2 text-sm flex items-center justify-center gap-2"
      disabled={!!r.busy}
      onClick={() => r.oauth(s)}
    >
      <Icon
        name={r.busy === "github" ? "loading" : "brand-github"}
        spin={r.busy === "github"}
      />
      {r.busy === "github" ? "正在跳转" : "使用 GitHub 登录"}
    </button>
  ) : null;
  const T = L ? (
    <button
      type="button"
      className="login-button login-secondary w-full rounded-lg px-4 py-2 text-sm flex items-center justify-center gap-2"
      disabled={!!r.busy || !!r.twoFactor}
      onClick={() => void r.passkeyLogin(s)}
    >
      <Icon
        name={r.busy === "passkey" ? "loading" : "passkey"}
        spin={r.busy === "passkey"}
      />
      {r.busy === "passkey" ? "正在验证通行密钥" : "使用通行密钥登录"}
    </button>
  ) : null;
  return (
    <>
      <section
        className="login-page flex items-center justify-center"
        aria-labelledby="login-title"
      >
        <div className="login-card surface-block w-full max-w-md p-6">
          <header className="mb-6 text-center">
            <Icon
              name="shield-lock"
              tone={view.mode === "hint" ? "warning" : "accent"}
              className="login-icon mb-4"
            />
            <h1
              id="login-title"
              className="text-2xl font-medium text-theme-main"
            >
              {r.passwordSetup
                ? "设置管理员密码"
                : r_resetStep
                  ? "重置密码"
                  : _
                    ? "首次登录"
                    : "管理员登录"}
            </h1>
            <p className="text-sm text-theme-secondary">
              {r.passwordSetup
                ? r.passwordSetup.viaCode
                  ? "首次登录需先设置管理员密码，设置后登录码失效"
                  : "首次登录需先设置新密码，设置后默认密码失效"
                : r_resetStep
                  ? r_resetStep.fromLink
                    ? "设置新的管理员密码，设置后原密码失效"
                    : r_resetStep.channels.length
                      ? `重置链接和重置码已发送到 ${channelList(r_resetStep.channels)}，点链接或在下方填入重置码`
                      : view.forgotPassword?.guide ||
                        "在面板所在的服务器上执行以下命令，查看重置码"
                  : _
                    ? view.firstLoginGuide ||
                      "在面板所在的服务器上执行以下命令，获取首次登录链接或登录码"
                    : view.mode === "form"
                      ? "Admin Login"
                      : "Admin Access Required"}
            </p>
          </header>
          {r.passwordSetup ? (
            <form
              className="space-y-4"
              aria-label="设置管理员密码"
              aria-busy={!!r.busy}
              onSubmit={(p) => {
                p.preventDefault();
                r.setInitialPassword(b, f);
              }}
            >
              <NewPasswordFields
                value={b}
                onChange={y}
                repeated={f}
                onRepeatedChange={S}
                inputRef={inputRef}
                disabled={!!r.busy}
              />
              <button
                type="submit"
                disabled={!!r.busy}
                className="login-button login-primary w-full rounded-lg px-4 py-3 text-sm font-medium"
              >
                设置并进入后台
              </button>
              <p className="text-xs text-theme-secondary text-center">
                {"不设置新密码无法使用后台。 "}
                <button
                  type="button"
                  className="text-link"
                  disabled={!!r.busy}
                  onClick={() => void r.logout()}
                >
                  退出登录
                </button>
              </p>
            </form>
          ) : null}
          {_ && !r.passwordSetup ? (
            <form
              className="space-y-4"
              aria-label="首次登录"
              aria-busy={!!r.busy}
              onSubmit={(p) => {
                p.preventDefault();
                r.firstLogin(W, s);
              }}
            >
              {view.firstLoginGuide ? null : (
                <CopyCommand
                  command={view.firstLoginCommand || "nlx login"}
                  label="命令"
                />
              )}
              <div>
                <label
                  htmlFor="first-login-code"
                  className="block text-sm text-theme-secondary mb-2"
                >
                  登录码
                </label>
                <input
                  ref={oe}
                  id="first-login-code"
                  type="text"
                  autoComplete="one-time-code"
                  spellCheck={false}
                  placeholder="7K2M-9QXP"
                  className="login-input w-full px-4 py-3 rounded-lg text-base"
                  value={W}
                  onChange={(p) => de(p.target.value)}
                  disabled={!!r.busy}
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-theme-secondary cursor-pointer">
                <input
                  type="checkbox"
                  className="login-checkbox"
                  checked={s}
                  onChange={(p) => h(p.target.checked)}
                />
                <span>在此设备保持登录 30 天</span>
              </label>
              <button
                type="submit"
                disabled={!!r.busy}
                className="ds-button w-full"
                data-variant="primary"
              >
                {r.busy === "confirm"
                  ? "正在确认登录状态"
                  : r.busy === "first-login"
                    ? "正在验证"
                    : "继续"}
              </button>
            </form>
          ) : null}
          {view.mode === "form" ? (
            <>
              {view.demoEntry && !r.passwordSetup ? (
                <div className="mb-6 space-y-3">
                  <p className="text-sm text-theme-secondary">
                    这里是演示站，后台可以随便看，修改不会保存。
                  </p>
                  <a
                    href={view.demoEntry}
                    className="login-button login-primary block w-full rounded-lg px-4 py-3 text-center text-sm font-medium"
                  >
                    直接进入演示后台
                  </a>
                  <div className="login-divider text-xs" role="separator">
                    <span>管理员登录</span>
                  </div>
                </div>
              ) : null}
              {view.degradedMessage && !r.passwordSetup ? (
                <div className="login-warning mb-4 p-3 rounded-lg text-sm">
                  {view.degradedMessage}
                </div>
              ) : null}
              {r_resetStep && !r.passwordSetup ? (
                <form
                  className="space-y-4"
                  aria-label="重置密码"
                  aria-busy={!!r.busy}
                  onSubmit={(p) => {
                    p.preventDefault();
                    r.resetPassword(Q, b, f);
                  }}
                >
                  {!r_resetStep.fromLink &&
                  r_resetStep.channels.length &&
                  view.forgotPassword?.guide ? (
                    <p className="text-xs text-theme-secondary">
                      没收到消息时，{view.forgotPassword.guide}
                    </p>
                  ) : null}
                  {!r_resetStep.fromLink &&
                  !view.forgotPassword?.guide &&
                  view.forgotPassword?.command ? (
                    <div className="space-y-2">
                      {r_resetStep.channels.length ? (
                        <p className="text-xs text-theme-secondary">
                          没收到消息时，在面板所在的服务器上执行以下命令查看重置码
                        </p>
                      ) : null}
                      <CopyCommand
                        command={view.forgotPassword.command}
                        label="命令"
                      />
                    </div>
                  ) : null}
                  <div>
                    <label
                      htmlFor="reset-code"
                      className="block text-sm text-theme-secondary mb-2"
                    >
                      重置码
                    </label>
                    <input
                      id="reset-code"
                      type="text"
                      autoComplete="one-time-code"
                      spellCheck={false}
                      placeholder="7K2M-9QXP"
                      className="login-input w-full px-4 py-3 rounded-lg text-base"
                      value={Q}
                      onChange={(p) => se(p.target.value)}
                      disabled={!!r.busy}
                    />
                  </div>
                  <NewPasswordFields
                    value={b}
                    onChange={y}
                    repeated={f}
                    onRepeatedChange={S}
                    inputRef={inputRef}
                    disabled={!!r.busy}
                  />
                  <button
                    type="submit"
                    disabled={!!r.busy}
                    className="ds-button w-full"
                    data-variant="primary"
                  >
                    {r.busy === "confirm"
                      ? "正在确认登录状态"
                      : r.busy === "reset"
                        ? "正在重设"
                        : "重设密码并登录"}
                  </button>
                  <p className="text-xs text-theme-secondary text-center">
                    <button
                      type="button"
                      className="text-link"
                      disabled={!!r.busy}
                      onClick={() => void r.requestReset()}
                    >
                      {r.busy === "reset-request" ? "正在获取" : "重新获取"}
                    </button>
                    {" · "}
                    <button
                      type="button"
                      className="text-link"
                      disabled={!!r.busy}
                      onClick={() => {
                        se("");
                        r.cancelReset();
                      }}
                    >
                      返回登录
                    </button>
                  </p>
                </form>
              ) : null}
              {!r.passwordSetup && !r_resetStep && !q ? (
                <div
                  className="space-y-4"
                  aria-busy={r.busy === "passkey" || r.busy === "confirm"}
                >
                  <button
                    type="button"
                    className="ds-button w-full"
                    data-variant="primary"
                    disabled={!!r.busy || !!r.twoFactor}
                    onClick={() => void r.passkeyLogin(s)}
                  >
                    <Icon
                      name={
                        r.busy === "passkey" || r.busy === "confirm"
                          ? "loading"
                          : "passkey"
                      }
                      spin={r.busy === "passkey" || r.busy === "confirm"}
                    />
                    {r.busy === "confirm"
                      ? "正在确认登录状态"
                      : r.busy === "passkey"
                        ? "正在验证通行密钥"
                        : "使用通行密钥登录"}
                  </button>
                  <label className="flex items-center gap-2 text-sm text-theme-secondary cursor-pointer">
                    <input
                      type="checkbox"
                      className="login-checkbox"
                      checked={s}
                      onChange={(p) => h(p.target.checked)}
                    />
                    <span>在此设备保持登录 30 天</span>
                  </label>
                  {noPassword && !children ? null : (
                    <div className="login-divider text-xs" role="separator">
                      <span>或</span>
                    </div>
                  )}
                  {noPassword ? null : (
                    <button
                      type="button"
                      className="ds-button w-full"
                      disabled={!!r.busy || !!r.twoFactor}
                      onClick={() => ue(true)}
                    >
                      <Icon name="password" />
                      使用密码登录
                    </button>
                  )}
                  {children}
                </div>
              ) : null}
              <form
                hidden={!!r.passwordSetup || !!r_resetStep || !q}
                className="space-y-4"
                onSubmit={onSubmit}
                aria-busy={
                  r.busy === "password" ||
                  r.busy === "passkey" ||
                  r.busy === "confirm"
                }
              >
                {noPassword ? (
                  <p className="text-sm text-theme-secondary">
                    密码登录已关闭，请用下面的方式登录
                  </p>
                ) : null}
                <div hidden={noPassword}>
                  <label
                    htmlFor="username"
                    className="block text-sm text-theme-secondary mb-2"
                  >
                    用户名
                  </label>
                  <input
                    id="username"
                    type="text"
                    value="admin"
                    readOnly
                    autoComplete="username"
                    className="login-input w-full px-4 py-3 rounded-lg text-base cursor-not-allowed"
                  />
                  <p className="mt-1 text-xs text-theme-secondary">
                    系统当前仅支持管理员账号：admin
                  </p>
                </div>
                <div hidden={noPassword}>
                  <label
                    htmlFor="password"
                    className="block text-sm text-theme-secondary mb-2"
                  >
                    密码
                  </label>
                  <div className="relative">
                    <input
                      ref={ee}
                      id="password"
                      type={u ? "text" : "password"}
                      placeholder="输入管理员密码"
                      autoComplete="current-password"
                      className="login-input w-full px-4 py-3 pr-12 rounded-lg text-base"
                      value={a}
                      onChange={(p) => o(p.target.value)}
                    />
                    <button
                      type="button"
                      className="login-toggle absolute right-3 top-1/2 -translate-y-1/2 text-theme-secondary"
                      aria-label={u ? "隐藏密码" : "显示密码"}
                      data-tooltip={u ? "隐藏密码" : "显示密码"}
                      aria-pressed={u}
                      onClick={() => d((p) => !p)}
                    >
                      <Icon name={u ? "hide-password" : "show-password"} />
                    </button>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm text-theme-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    className="login-checkbox"
                    checked={s}
                    onChange={(p) => h(p.target.checked)}
                  />
                  <span>在此设备保持登录 30 天</span>
                </label>
                {view.captcha.enabled && !noPassword ? (
                  <div ref={z.container} className="login-captcha" />
                ) : null}
                {noPassword ? null : (
                  <button
                    type="submit"
                    disabled={!!r.busy || !!r.twoFactor}
                    className="login-button login-primary w-full rounded-lg px-4 py-3 text-sm font-medium"
                  >
                    {r.busy === "confirm" ? "正在确认登录状态" : "登录"}
                  </button>
                )}
                {T}
                {children}
              </form>
              {view.forgotPassword && !r.passwordSetup && !r_resetStep && q ? (
                <p className="mt-4 text-center text-sm">
                  <button
                    type="button"
                    className="text-link"
                    disabled={!!r.busy || !!r.twoFactor}
                    onClick={() => void r.requestReset()}
                  >
                    {r.busy === "reset-request" ? "正在发送重置码" : "忘记密码"}
                  </button>
                </p>
              ) : view.resetPasswordCommand &&
                !view.forgotPassword &&
                !r.passwordSetup &&
                q ? (
                <div className="mt-6 space-y-2">
                  <p className="text-xs text-theme-secondary">
                    忘记密码：在面板所在的服务器上执行
                  </p>
                  <CopyCommand
                    command={view.resetPasswordCommand}
                    label="重置密码命令"
                  />
                </div>
              ) : null}
            </>
          ) : view.mode === "first-login" ? null : (
            <>
              <div className="login-warning mb-6 p-4 rounded-lg flex items-start gap-3">
                <Icon name="warning" className="mt-0.5 shrink-0" />
                <div>
                  <h3 className="text-sm font-medium mb-1">访问受限</h3>
                  <p className="text-sm">
                    {view.message || "使用正确的管理员登录入口访问系统"}
                  </p>
                  {view.degradedMessage ? (
                    <p className="text-sm mt-2">{view.degradedMessage}</p>
                  ) : null}
                </div>
              </div>
              {view.showSendButton ? (
                <div className="space-y-3">
                  <button
                    type="button"
                    className="login-button login-primary w-full px-4 py-2 rounded-lg text-sm flex items-center justify-center gap-2"
                    disabled={!!r.busy}
                    onClick={() => void r.sendPath()}
                  >
                    <Icon
                      name={r.busy === "send" ? "loading" : "send"}
                      spin={r.busy === "send"}
                    />
                    {r.busy === "send" ? "正在发送" : "获取登录入口"}
                  </button>
                  <p className="text-xs text-theme-secondary text-center">
                    登录入口将通过已配置的通知渠道发送
                  </p>
                </div>
              ) : null}
              {children ? <div className="mt-3">{children}</div> : null}
              <div className="mt-6 pt-4 border-t border-theme-light">
                <details className="group">
                  <summary className="flex items-center justify-between cursor-pointer text-sm text-theme-secondary">
                    <span>登录入口说明</span>
                    <Icon name="expand" className="group-open:rotate-180" />
                  </summary>
                  <div className="mt-3 text-sm text-theme-secondary space-y-2">
                    <p>已启用动态登录入口保护，管理员登录地址会定期变更</p>
                    <p>只有通过正确的登录入口才能访问管理界面</p>
                  </div>
                </details>
              </div>
              <div className="mt-4 text-center">
                <a href="/" className="text-sm text-theme-accent">
                  <Icon name="back" />
                  {" 返回首页"}
                </a>
              </div>
            </>
          )}
        </div>
      </section>
      {r.twoFactor && n ? (
        <Dialog
          title={r.twoFactor.newDevice ? "确认新设备登录" : "2FA（两步验证）"}
          description={
            c
              ? "使用通行密钥直接完成登录，或通过下方方式验证"
              : deliveryHint(n, r.twoFactor.telegram, r.twoFactor.email)
          }
          onClose={x}
          busy={r.busy === "confirm"}
        >
          <form
            className="space-y-4"
            onSubmit={(p) => void v(p)}
            aria-busy={!!r.busy}
          >
            {c ? (
              <>
                <button
                  type="button"
                  data-dialog-autofocus
                  className="ds-button w-full"
                  data-variant="primary"
                  disabled={!!r.busy}
                  onClick={() =>
                    void r.passkeyLogin(r.twoFactor.rememberDevice)
                  }
                >
                  <Icon
                    name={r.busy === "passkey" ? "loading" : "passkey"}
                    spin={r.busy === "passkey"}
                  />
                  {r.busy === "passkey"
                    ? "正在验证通行密钥"
                    : "使用通行密钥登录"}
                </button>
                <div className="login-divider text-xs" role="separator">
                  <span>或使用{METHOD_LABELS[n]}</span>
                </div>
                <p className="text-xs text-theme-secondary">
                  {deliveryHint(n, r.twoFactor.telegram, r.twoFactor.email)}
                </p>
              </>
            ) : null}
            {n === "telegram" ? (
              <div className="space-y-2" aria-live="polite">
                <div className="login-progress">
                  <span
                    style={{
                      width: `${Math.max(0, Math.min(100, ((r.twoFactor.expiresAt - U) / 300000) * 100))}%`,
                    }}
                  />
                </div>
                {(() => {
                  const p = deliveryState("telegram", r.twoFactor.telegram);
                  if (p) {
                    return (
                      <p
                        className={
                          p.tone === "error"
                            ? "text-xs text-theme-error"
                            : "text-xs text-theme-secondary"
                        }
                      >
                        {p.text}
                        {p.tone === "error" ? (
                          <>
                            ，换一种方式或
                            <button
                              type="button"
                              className="text-link"
                              disabled={!!r.busy}
                              onClick={() => void r.sendCode("telegram")}
                            >
                              重新发送
                            </button>
                          </>
                        ) : null}
                      </p>
                    );
                  }
                  return (
                    <p className="text-xs text-theme-secondary">
                      {r.twoFactor.expiresAt > U
                        ? `等待确认，${formatCountdown(r.twoFactor.expiresAt - U)}内有效`
                        : "确认已过期，需重新登录"}
                    </p>
                  );
                })()}
              </div>
            ) : null}
            <div className="space-y-2">
              <label
                htmlFor="two-factor-code"
                className="block text-sm text-theme-main"
              >
                {METHOD_HINTS[n].label}
              </label>
              <input
                ref={J}
                id="two-factor-code"
                type="text"
                data-dialog-autofocus={!c || undefined}
                autoComplete={l ? "off" : "one-time-code"}
                inputMode={l ? "text" : "numeric"}
                maxLength={l ? undefined : 6}
                placeholder={METHOD_HINTS[n].placeholder}
                value={g}
                onChange={(p) => w(p.target.value)}
                className="login-input w-full px-4 py-2 rounded-lg text-base"
                disabled={r.busy === "confirm"}
                key={n}
              />
              {n === "email"
                ? (() => {
                    const p = deliveryState("email", r.twoFactor.email);
                    return (
                      <p
                        className={
                          p?.tone === "error"
                            ? "text-xs text-theme-error"
                            : "text-xs text-theme-secondary"
                        }
                        aria-live="polite"
                      >
                        {p ? `${p.text}。` : "未收到验证码？"}
                        <button
                          type="button"
                          className="text-link"
                          disabled={
                            !!r.busy || r.twoFactor.email.status === "sending"
                          }
                          onClick={() => void r.sendCode("email")}
                        >
                          重新发送
                        </button>
                      </p>
                    );
                  })()
                : null}
              {r.twoFactor.resultLost ? (
                <p className="text-xs text-theme-error">
                  未收到上次验证的结果，验证码可能已使用。再次验证提示已失效时，
                  <button
                    type="button"
                    className="text-link"
                    disabled={!!r.busy}
                    onClick={() => {
                      w("");
                      r.restart();
                    }}
                  >
                    重新登录
                  </button>
                </p>
              ) : null}
            </div>
            <p className="text-sm text-theme-secondary">
              其他验证方式：
              {(() => {
                const p = [...new Set([...r.twoFactor.methods, "backup"])]
                  .filter((R) => R !== n)
                  .map((R) => ({
                    key: R,
                    label: METHOD_LABELS[R],
                    onClick: () => N(R),
                  }));
                if (L && !r.twoFactor.preferPasskey) {
                  p.push({
                    key: "passkey",
                    label:
                      r.busy === "passkey" ? "正在验证通行密钥…" : "通行密钥",
                    onClick: () =>
                      void r.passkeyLogin(r.twoFactor.rememberDevice),
                  });
                }
                return p.map((R, $) => (
                  <span key={R.key}>
                    {$ > 0 ? " · " : null}
                    <button
                      type="button"
                      className="text-link"
                      disabled={!!r.busy}
                      onClick={R.onClick}
                    >
                      {R.label}
                    </button>
                  </span>
                ));
              })()}
            </p>
            <div className="flex gap-3 pt-2">
              <button
                type="submit"
                className="ds-button flex-1"
                data-variant={c ? undefined : "primary"}
                disabled={!!r.busy}
              >
                {r.busy === "confirm"
                  ? "正在确认登录状态"
                  : r.busy === "verify"
                    ? "正在验证"
                    : "验证"}
              </button>
              <button
                type="button"
                className="ds-button flex-1"
                disabled={r.busy === "confirm"}
                onClick={x}
              >
                取消
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}
    </>
  );
}
function LoginPage() {
  usePageTitle("管理员登录");
  const [e] = useState(() => usePageData());
  if (e) {
    return <LoginContent view={e} />;
  }
  return (
    <p role="alert" className="text-sm text-theme-error">
      页面加载失败，刷新页面重试
    </p>
  );
}
export { LoginPage as default };
