import { defineConfig, transformWithEsbuild, type Plugin } from 'vite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

// 主题 SDK（src/theme-sdk）单独打包到 web/dist/_nlx/sdk：
//   theme-sdk-<指纹>.js  运行期入口（面板把 /_theme-sdk/v1.js 跳到这里）
//   first-paint.js       首屏守护（面板内联进主题页面）
//   theme-contract-v1.d.ts  类型契约（/_theme-sdk/v1.d.ts）

const TABLER = 'virtual:tabler-icons/'

// 图标数据从 @tabler/icons 的 SVG 现生成：每个字母一个模块，内容是 { 图标名: SVG 内部的 path 等 }
function tablerIcons(): Plugin {
  const dir = path.resolve('node_modules/@tabler/icons/icons/outline')
  let byLetter: Map<string, Record<string, string>> | null = null
  const load = () => {
    if (byLetter) return byLetter
    byLetter = new Map()
    for (const file of readdirSync(dir).sort()) {
      if (!file.endsWith('.svg')) continue
      const name = file.slice(0, -4)
      const svg = readFileSync(path.join(dir, file), 'utf8')
      const inner = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>'))
      const parts = inner
        .split('\n')
        .map((s) => s.trim())
        .filter((s) => s && !s.startsWith('<path stroke="none"'))
      const letter = /^[a-z]/.test(name) ? name[0] : '0'
      if (!byLetter.has(letter)) byLetter.set(letter, {})
      byLetter.get(letter)![name] = parts.join(' ')
    }
    return byLetter
  }
  return {
    name: 'tabler-icons',
    resolveId(id) {
      if (id.startsWith(TABLER)) return '\0' + id
    },
    load(id) {
      if (!id.startsWith('\0' + TABLER)) return
      const letter = id.slice(TABLER.length + 1)
      return `export default ${JSON.stringify(load().get(letter) ?? {})};`
    },
  }
}

// 首屏守护和类型契约原样（守护脚本压缩一下）放进输出目录
function extraFiles(): Plugin {
  return {
    name: 'theme-sdk-extra-files',
    async generateBundle() {
      const fp = await transformWithEsbuild(readFileSync('src/theme-sdk/first-paint.js', 'utf8'), 'first-paint.js', {
        minify: true,
        target: 'es2020',
      })
      this.emitFile({ type: 'asset', fileName: 'first-paint.js', source: fp.code })
      this.emitFile({ type: 'asset', fileName: 'theme-contract-v1.d.ts', source: readFileSync('src/theme-sdk/contract.d.ts', 'utf8') })
    },
  }
}

export default defineConfig({
  publicDir: false,
  plugins: [tablerIcons(), extraFiles()],
  build: {
    outDir: '../web/dist/_nlx/sdk',
    emptyOutDir: true,
    target: 'es2020',
    modulePreload: false,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      input: { 'theme-sdk': 'src/theme-sdk/index.js' },
      preserveEntrySignatures: false,
      output: {
        entryFileNames: '[name]-[hash].js',
        chunkFileNames: (c) => (c.facadeModuleId?.includes('tabler-icons/') ? 'icons-[name]-[hash].js' : '[name]-[hash].js'),
      },
    },
  },
})
