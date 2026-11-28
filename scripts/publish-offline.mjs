import { copyFileSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const candidates = [
  join(root, 'dist', 'index.html'),
  join(root, 'dist', 'index.dev.html'),
]
const built = candidates.find((path) => existsSync(path))
if (!built) {
  throw new Error('Не найден собранный HTML в dist/')
}

const target = join(root, 'index.html')
let html = readFileSync(built, 'utf8')

try {
  const svg = readFileSync(join(root, 'public', 'favicon.svg'), 'utf8')
  const dataUri = `data:image/svg+xml,${encodeURIComponent(svg)}`
  if (/<link rel="icon"/i.test(html)) {
    html = html.replace(
      /<link rel="icon"[^>]*>/i,
      `<link rel="icon" href="${dataUri}" type="image/svg+xml" />`,
    )
  } else {
    html = html.replace(
      '</head>',
      `<link rel="icon" href="${dataUri}" type="image/svg+xml" />\n  </head>`,
    )
  }
} catch {
  // favicon необязателен
}

writeFileSync(target, html)
writeFileSync(join(root, 'dist', 'index.html'), html)

const kb = (statSync(target).size / 1024).toFixed(1)
console.log(`index.html готов к открытию без сервера (${kb} КБ)`)
