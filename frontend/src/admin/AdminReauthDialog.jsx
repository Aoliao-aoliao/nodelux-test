import { useState, useRef, useEffect, useCallback, Fragment } from "react";
import { describeRequestError as d_2, resolveRequestError as c_1 } from "../app/http";
import { Dialog as D_1 } from "../app/ui-core";
import { Icon as I } from "../app/Icon";
import { StateLines as CA } from "../app/State";
import {
  apiGet,
  getReauthMethods,
  getReauthStatus,
  Banner,
  FormField,
  Input,
  Button,
  getPasskeyReauthOptions,
  submitPasskeyReauth,
  submitReauth,
  startReauth,
  isReauthError,
} from "./admin-core";
import { navigate } from "./admin-router";
function base64UrlToBytes(e) {
  const r = String(e).replace(/-/g, "+").replace(/_/g, "/");
  const s = r.padEnd(Math.ceil(r.length / 4) * 4, "=");
  const o = atob(s);
  const w = new Uint8Array(o.length);
  for (let n = 0; n < o.length; n += 1) {
    w[n] = o.charCodeAt(n);
  }
  return w.buffer;
}
function bytesToBase64Url(e) {
  let r = "";
  for (const s of new Uint8Array(e)) {
    r += String.fromCharCode(s);
  }
  return btoa(r).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function isPasskeySupported() {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext === true &&
    typeof window.PublicKeyCredential === "function" &&
    !!(navigator && navigator.credentials)
  );
}
function $(e) {
  const e_authenticatorAttachment = e.authenticatorAttachment;
  return {
    id: e.id,
    rawId: bytesToBase64Url(e.rawId),
    type: e.type,
    clientExtensionResults:
      typeof e.getClientExtensionResults === "function" ? e.getClientExtensionResults() : {},
    ...(e_authenticatorAttachment
      ? {
          authenticatorAttachment: e_authenticatorAttachment,
        }
      : {}),
  };
}
async function createPasskey(e) {
  const r = await navigator.credentials.create({
    publicKey: {
      ...e,
      challenge: base64UrlToBytes(e.challenge),
      user: {
        ...e.user,
        id: base64UrlToBytes(e.user.id),
      },
      excludeCredentials: (e.excludeCredentials ?? []).map((o) => ({
        ...o,
        id: base64UrlToBytes(o.id),
      })),
    },
  });
  if (!r) {
    throw new DOMException("no credential", "NotAllowedError");
  }
  const r_response = r.response;
  return {
    ...$(r),
    response: {
      clientDataJSON: bytesToBase64Url(r_response.clientDataJSON),
      attestationObject: bytesToBase64Url(r_response.attestationObject),
      transports: typeof r_response.getTransports === "function" ? r_response.getTransports() : [],
    },
  };
}
async function getPasskeyAssertion(e) {
  const r = await navigator.credentials.get({
    publicKey: {
      challenge: base64UrlToBytes(e.challenge),
      timeout: e.timeout,
      rpId: e.rpId,
      userVerification: e.userVerification || "required",
      allowCredentials: (e.allowCredentials ?? []).map((o) => ({
        ...o,
        id: base64UrlToBytes(o.id),
      })),
    },
  });
  if (!r) {
    throw new DOMException("no credential", "NotAllowedError");
  }
  const r_response = r.response;
  return {
    ...$(r),
    response: {
      clientDataJSON: bytesToBase64Url(r_response.clientDataJSON),
      authenticatorData: bytesToBase64Url(r_response.authenticatorData),
      signature: bytesToBase64Url(r_response.signature),
      ...(r_response.userHandle
        ? {
            userHandle: bytesToBase64Url(r_response.userHandle),
          }
        : {}),
    },
  };
}
const METHOD_LABELS = {
  password: "管理员密码",
  telegram: "Telegram 确认",
  code: "动态码 App",
  email: "邮件验证码",
  backup: "备用码",
  passkey: "通行密钥",
};
const isTwoFactorMethod = (method) => method !== "password" && method !== "passkey";
function ReauthDialogBody({ request }) {
  const [r, s] = useState(false);
  const [o, w] = useState([]);
  const [n, v] = useState("password");
  const [m, d] = useState("");
  const [f, l] = useState("");
  const [k, M] = useState(false);
  const [L, A] = useState("");
  const [F, K] = useState(0);
  const [P, U] = useState(0);
  const [noTwoFactor, setNoTwoFactor] = useState(false);
  const D = useRef({
    telegram: false,
    email: false,
  });
  const b = useRef(false);
  const u = useCallback(
    (t) => {
      if (!(b.current || !request)) {
        b.current = true;
        request.resolve(t);
      }
    },
    [request],
  );
  useEffect(() => {
    if (!request) {
      return;
    }
    b.current = false;
    D.current = {
      telegram: false,
      email: false,
    };
    d("");
    l("");
    A("");
    K(0);
    M(false);
    setNoTwoFactor(false);
    let t = true;
    (async () => {
      s(true);
      try {
        let i = request.methods && request.methods.length ? request.methods : null;
        if (!i) {
          const R = await getReauthMethods();
          if (!t) {
            return;
          }
          if (R.fresh) {
            u(true);
            return;
          }
          i = R.methods;
        }
        const p = isPasskeySupported();
        const g = i.filter((R) => R !== "passkey" || p);
        const z = g.length ? g : ["password"];
        w(z);
        v(z[0]);
        if (!z.some(isTwoFactorMethod)) {
          // 只开了 Telegram 或邮件两步验证的，这里也只有密码能用，要问过面板才能说没开；没问到、面板自己也没读出来的就不提
          apiGet("/api/admin/v1/auth/reauth").then(
            (R) => t && setNoTwoFactor(R?.twoFactor === false),
            () => {},
          );
        }
      } catch (error) {
        if (!t) {
          return;
        }
        const p = d_2(error, "获取验证方式", {
          read: true,
          method: "GET",
        });
        l(p.message || "获取验证方式失败");
        w(["password"]);
        v("password");
      } finally {
        if (t) {
          s(false);
        }
      }
    })();
    return () => {
      t = false;
    };
  }, [request, u]);
  const E = useCallback(async (t) => {
    l("");
    A(t === "email" ? "正在发送邮件验证码" : "正在发送 Telegram 确认");
    try {
      const c = await startReauth(t);
      D.current[t] = true;
      K(Date.parse(c.expiresAt) || Date.now() + 300 * 1000);
      A(t === "email" ? "验证码已发送到通知邮箱" : "在 Telegram 私聊中点击「是我」后自动继续");
    } catch (error) {
      const i = d_2(error, "发送验证消息", {
        method: "POST",
      });
      l(i.message || "发送验证消息失败");
      A("");
    }
  }, []);
  useEffect(() => {
    if (!(!request || r)) {
      if (n === "telegram" && !D.current.telegram) {
        E("telegram");
      } else if (n === "email" && !D.current.email) {
        E("email");
      }
    }
  }, [request, r, n, E]);
  useEffect(() => {
    if (!request || r || n !== "telegram") {
      return;
    }
    let t = true;
    const c = async () => {
      if (!(!t || document.hidden || b.current)) {
        try {
          const g = await getReauthStatus();
          if (!t || b.current) {
            return;
          }
          if (g.state === "approved") {
            u(true);
          } else if (g.state === "denied") {
            l("已在 Telegram 中拒绝，本次操作已取消");
          } else if (g.state === "expired") {
            l("确认已过期，关闭后重新发起");
          }
        } catch {}
      }
    };
    const i = window.setInterval(() => void c(), 2000);
    const p = () => {
      if (!document.hidden) {
        c();
      }
    };
    document.addEventListener("visibilitychange", p);
    return () => {
      t = false;
      window.clearInterval(i);
      document.removeEventListener("visibilitychange", p);
    };
  }, [request, r, n, u]);
  useEffect(() => {
    if (!F || !request) {
      U(0);
      return;
    }
    const t = () => U(Math.max(0, Math.round((F - Date.now()) / 1000)));
    t();
    const c = window.setInterval(t, 1000);
    return () => window.clearInterval(c);
  }, [F, request]);
  const H = async () => {
    if (!request || k) {
      return;
    }
    l("");
    M(true);
    const t = async (c) => {
      const i = await c_1(c, "验证身份", {
        method: "POST",
        readBack: async () => (await getReauthMethods()).fresh,
        overrides: {
          unknown: "未收到验证结果，验证可能已完成，请再次点击验证",
        },
      });
      if (!b.current) {
        if (i.kind === "done") {
          u(true);
          return;
        }
        l(i.message || "验证未通过");
      }
    };
    try {
      if (n === "passkey") {
        const i = await getPasskeyReauthOptions();
        let p;
        try {
          p = await getPasskeyAssertion(i);
        } catch {
          l("未完成通行密钥验证，可重试或改用其他方式");
          return;
        }
        try {
          await submitPasskeyReauth(p);
          u(true);
        } catch (error) {
          await t(error);
        }
        return;
      }
      const c = m.trim();
      if (!c && n === "telegram") {
        if ((await getReauthStatus()).state === "approved") {
          u(true);
          return;
        }
        l("尚未收到 Telegram 确认，点击「是我」或输入消息中的验证码");
        return;
      }
      if (!c) {
        l(n === "password" ? "输入管理员密码" : "输入验证码");
        return;
      }
      try {
        await submitReauth(c);
        u(true);
      } catch (error) {
        await t(error);
      }
    } catch (error) {
      const i = d_2(error, "验证身份", {
        method: "POST",
      });
      l(i.message || "验证未通过");
    } finally {
      M(false);
    }
  };
  if (!request) {
    return null;
  }
  const J = o.some(isTwoFactorMethod);
  const V = (J ? Array.from(new Set([...o, "backup"])) : o.length > 1 ? o : []).filter((t) => t !== n);
  const onKeyDown = (t) => {
    if (t.key === "Enter") {
      t.preventDefault();
      H();
    }
  };
  return (
    <D_1
      title="验证管理员身份"
      description={`${request.reason} · 通过后 10 分钟内免重复验证`}
      busy={k}
      onClose={() => u(false)}
      footer={
        <div className="admin-dialog-actions">
          <Button disabled={k} onClick={() => u(false)}>
            取消
          </Button>
          <Button variant="primary" disabled={k || r} loading={k} onClick={() => void H()}>
            {k ? "验证中" : "验证"}
          </Button>
        </div>
      }
    >
      {r ? (
        <CA count={2} />
      ) : (
        <div className="admin-form-stack">
          {n === "passkey" ? (
            <div className="admin-reauth-passkey">
              <I name="passkey" size="lg" tone="accent" />
              <div className="admin-reauth-passkey-text">
                <div className="admin-reauth-passkey-title">通行密钥验证</div>
                <div className="admin-reauth-meta">点击验证后按设备提示确认指纹、面容或锁屏密码</div>
              </div>
            </div>
          ) : null}
          {n === "password" ? (
            <>
              {J || !noTwoFactor ? null : (
                <Banner tone="warning">
                  未开启 2FA（两步验证）。
                  <a
                    href="/admin/security-settings#totp"
                    className="text-link"
                    onClick={(t) => {
                      t.preventDefault();
                      u(false);
                      navigate("/admin/security-settings#totp");
                    }}
                  >
                    开启 2FA
                  </a>
                </Banner>
              )}
              <FormField label="管理员密码" htmlFor="admin-reauth-password" error={f || undefined}>
                <Input
                  id="admin-reauth-password"
                  type="password"
                  autoComplete="current-password"
                  value={m}
                  data-dialog-autofocus
                  onChange={(t) => {
                    d(t.target.value);
                    l("");
                  }}
                  onKeyDown={onKeyDown}
                />
              </FormField>
            </>
          ) : null}
          {n === "code" ? (
            <FormField label="6 位动态码" htmlFor="admin-reauth-code" error={f || undefined}>
              <Input
                id="admin-reauth-code"
                inputMode="numeric"
                maxLength={6}
                autoComplete="one-time-code"
                placeholder="000000"
                mono
                value={m}
                data-dialog-autofocus
                onChange={(t) => {
                  d(t.target.value);
                  l("");
                }}
                onKeyDown={onKeyDown}
              />
            </FormField>
          ) : null}
          {n === "backup" ? (
            <FormField
              label="备用码"
              htmlFor="admin-reauth-backup"
              hint="每个备用码仅可使用一次"
              error={f || undefined}
            >
              <Input
                id="admin-reauth-backup"
                autoComplete="off"
                placeholder="XXXX-XXXX"
                mono
                value={m}
                data-dialog-autofocus
                onChange={(t) => {
                  d(t.target.value);
                  l("");
                }}
                onKeyDown={onKeyDown}
              />
            </FormField>
          ) : null}
          {n === "telegram" || n === "email" ? (
            <div className="admin-form-stack">
              {L ? (
                <div className="admin-reauth-channel">
                  <span>{L}</span>
                  {P > 0 ? (
                    <span className="admin-mono">
                      （{Math.floor(P / 60)}:{String(P % 60).padStart(2, "0")}）
                    </span>
                  ) : null}
                  {n === "email" ? (
                    <Button variant="ghost" size="sm" onClick={() => void E("email")}>
                      重新发送
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <FormField
                label={n === "telegram" ? "或输入消息中的 6 位验证码" : "邮件 6 位验证码"}
                htmlFor="admin-reauth-channel-code"
                error={f || undefined}
              >
                <Input
                  id="admin-reauth-channel-code"
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  placeholder="000000"
                  mono
                  value={m}
                  data-dialog-autofocus
                  onChange={(t) => {
                    d(t.target.value);
                    l("");
                  }}
                  onKeyDown={onKeyDown}
                />
              </FormField>
            </div>
          ) : null}
          {n === "passkey" && f ? (
            <p className="admin-field-error" role="alert">
              {f}
            </p>
          ) : null}
          {V.length > 0 ? (
            <div className="admin-reauth-switcher">
              <span className="admin-reauth-meta">切换验证方式：</span>
              <div className="admin-reauth-methods">
                {V.map((t) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      v(t);
                      d("");
                      l("");
                    }}
                    key={t}
                  >
                    {METHOD_LABELS[t]}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </D_1>
  );
}
function useReauthDialog() {
  const [e, r] = useState(null);
  const s = useRef(null);
  s.current = e;
  useEffect(
    () => () => {
      s.current?.resolve(false);
    },
    [],
  );
  const reauth = useCallback(
    (reason, m) =>
      new Promise((resolve) => {
        if (s.current) {
          s.current.resolve(false);
        }
        r({
          reason,
          methods: m ?? null,
          resolve: (f) => {
            r(null);
            resolve(f);
          },
        });
      }),
    [],
  );
  const withReauth = useCallback(
    async (v, m) => {
      try {
        return {
          ok: true,
          value: await m(),
        };
      } catch (error) {
        if (!isReauthError(error)) {
          throw error;
        }
        if (await reauth(v, error.methods)) {
          return {
            ok: true,
            value: await m(),
          };
        }
        return {
          ok: false,
          cancelled: true,
        };
      }
    },
    [reauth],
  );
  return {
    request: e,
    setRequest: r,
    reauth,
    withReauth,
    dialog: <ReauthDialogBody request={e} />,
  };
}
export { createPasskey, getPasskeyAssertion, isPasskeySupported, useReauthDialog };
