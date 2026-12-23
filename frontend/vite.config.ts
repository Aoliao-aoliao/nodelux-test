import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// browser-check.js / first-paint.js / admin-first-paint.js 放在 public 里原样输出（要同步执行），地址后面加内容指纹，改了内容浏览器才会重新拿
function firstPaintVersion(): Plugin {
  return {
    name: 'first-paint-version',
    transformIndexHtml(html) {
      for (const f of ['browser-check.js', 'first-paint.js', 'admin-first-paint.js']) {
        const v = createHash('md5').update(readFileSync('public/' + f)).digest('hex').slice(0, 8)
        html = html.replace(`/_nlx/next/${f}"`, `/_nlx/next/${f}?v=${v}"`)
      }
      return html
    },
  }
}

// 打包到 web/dist/_nlx/next，由 Go 程序内嵌；地址前缀 /_nlx/next/
export default defineConfig({
  base: '/_nlx/next/',
  plugins: [react(), firstPaintVersion()],
  build: {
    outDir: '../web/dist/_nlx/next',
    emptyOutDir: true,
    assetsDir: '',
    chunkSizeWarningLimit: 1200,
    // 三个入口：前台 index.html、后台 admin.html、Orbit 大屏 orbit.html
    rollupOptions: { input: { index: 'index.html', admin: 'admin.html', orbit: 'orbit.html' } },
  },
  server: {
    // 本地开发时把接口转给正在运行的面板
    proxy: {
      '/api': 'http://127.0.0.1:8080',
      '/ws': { target: 'ws://127.0.0.1:8080', ws: true },
      '/stats': 'http://127.0.0.1:8080',
    },
  },
})
