// Nodelux 插件页面 SDK v1 类型声明（docs/开发/插件开发规范.md「界面贡献」）
export interface NodeluxPluginTheme {
  /** 稳定 token 名 → 当前值（已写到 :root） */
  tokens: Record<string, string>;
  dark: boolean;
  glass: boolean;
}

export interface NodeluxPluginApiResult<T = unknown> {
  status: number;
  json: T | null;
}

export interface NodeluxPluginConfirmOptions {
  title?: string;
  content?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

/**
 * 请求没拿到结果时 Promise 以 Error 拒绝，`code` 为 PLUGIN_UI_NETWORK / PLUGIN_UI_TIMEOUT / PLUGIN_UI_AUTH，`message` 是可直接显示的中文说明；
 * `details.kind`：unknown 写请求没收到结果、可能已执行（宜先刷新再提示），network 读请求没拿到数据，auth 登录失效、操作未执行。
 * 服务端明确的业务回应（含 4xx / 5xx）不拒绝，按 `{ status, json }` 返回。
 */
export interface NodeluxPluginSdk {
  readonly version: 1;
  ready(): Promise<NodeluxPluginTheme>;
  api<T = unknown>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, options?: { query?: Record<string, string | number | boolean> | null; body?: unknown; timeoutMs?: number }): Promise<NodeluxPluginApiResult<T>>;
  toast(text: string, tone?: "info" | "success" | "warning" | "error"): Promise<void>;
  confirm(options: NodeluxPluginConfirmOptions): Promise<boolean>;
  navigate(href: string): Promise<void>;
  theme(): NodeluxPluginTheme | null;
  onTheme(listener: (theme: NodeluxPluginTheme) => void): () => void;
  /** 不传：按内容重新量一次高度，返回量到的像素数。传 height：请外层把框设为这个高度，返回实际采用的高度（外层会限制上下限）。平时高度自动跟随内容，一般不用调 */
  resize(): Promise<number>;
  resize(height: number): Promise<{ height: number }>;
}

declare global {
  interface Window { NodeluxPlugin: NodeluxPluginSdk; }
  const NodeluxPlugin: NodeluxPluginSdk;
}

export {};
