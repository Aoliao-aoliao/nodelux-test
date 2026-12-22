// 读取后端注入到页面里的数据：#ds-bootstrap（站点配置）、#ds-page-data（当前页数据）、#ds-snapshot（首页快照）
function readJSON<T>(id: string): T | null {
  const el = document.getElementById(id)
  if (!el?.textContent) return null
  try {
    return JSON.parse(el.textContent) as T
  } catch {
    return null
  }
}

export type Bootstrap = Record<string, any>

export const bootstrap: Bootstrap = readJSON<Bootstrap>('ds-bootstrap') ?? {}
export const pageData = readJSON<{ path?: string; page?: string; data?: any }>('ds-page-data')
export const snapshot = readJSON<any>('ds-snapshot')
