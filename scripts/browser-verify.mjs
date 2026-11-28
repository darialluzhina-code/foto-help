/**
 * E2E-проверка в Chromium: загрузка фото → форма → подготовка → скачивание → XMP.
 */
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs'
import { join, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..')
const dist = join(root, 'dist')
const outDir = join(root, 'tmp-verify')
mkdirSync(outDir, { recursive: true })

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

function serveDist() {
  const server = createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
    const filePath = join(dist, urlPath === '/' ? 'index.html' : urlPath)
    try {
      const data = readFileSync(filePath)
      res.writeHead(200, { 'Content-Type': mime[extname(filePath)] || 'application/octet-stream' })
      res.end(data)
    } catch {
      res.writeHead(404)
      res.end('Not found')
    }
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ server, base: `http://127.0.0.1:${port}` })
    })
  })
}

async function makeImageFile(page, outPath, { width, height, alpha = false, color = '#2a9d8f' }) {
  const bytes = await page.evaluate(
    async ({ width, height, alpha, color }) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!alpha) {
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, width, height)
      } else {
        ctx.clearRect(0, 0, width, height)
      }
      ctx.fillStyle = color
      if (alpha) ctx.globalAlpha = 0.55
      ctx.beginPath()
      ctx.arc(width / 2, height / 2, Math.min(width, height) * 0.35, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.fillStyle = alpha ? 'rgba(20,80,70,0.9)' : '#14262a'
      ctx.font = `${Math.max(14, Math.floor(width / 18))}px sans-serif`
      ctx.fillText(alpha ? 'PNG alpha' : `${width}x${height}`, 20, 40)
      const mimeType = alpha ? 'image/png' : 'image/jpeg'
      const quality = alpha ? undefined : 0.92
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality))
      const buf = await blob.arrayBuffer()
      return Array.from(new Uint8Array(buf))
    },
    { width, height, alpha, color },
  )
  writeFileSync(outPath, Buffer.from(bytes))
  return outPath
}

async function fillForm(page, form) {
  await page.fill('#service', form.service)
  await page.fill('#maps', form.maps)
  await page.fill('#location', form.location)
  if (form.clinic) {
    await page.fill('#clinic', form.clinic)
  }
  await page.waitForTimeout(200)
  if (form.title) await page.fill('#title', form.title)
  if (form.description) await page.fill('#description', form.description)
}

async function prepareAndDownload(page, expectedName) {
  const prepareBtn = page.getByRole('button', { name: 'Подготовить фото' })
  await prepareBtn.waitFor({ state: 'visible' })
  if (await prepareBtn.isDisabled()) {
    const err = (await page.locator('.error-text').allTextContents()).join(' | ')
    throw new Error(`Кнопка недоступна. Ошибки: ${err || 'нет'}`)
  }
  await prepareBtn.click()

  const downloadBtn = page.getByRole('button', { name: 'Скачать JPEG' })
  await downloadBtn.waitFor({ state: 'visible', timeout: 90000 })

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    downloadBtn.click(),
  ])

  const suggested = download.suggestedFilename()
  const target = join(outDir, suggested || expectedName)
  await download.saveAs(target)
  return { path: target, suggested }
}

function readXmpFromFile(filePath) {
  const jpeg = new Uint8Array(readFileSync(filePath))
  let offset = 2
  const ns = 'http://ns.adobe.com/xap/1.0/'
  while (offset + 4 < jpeg.length) {
    if (jpeg[offset] !== 0xff) break
    const marker = jpeg[offset + 1]
    if (marker === 0xda || marker === 0xd9) break
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      offset += 2
      continue
    }
    const length = (jpeg[offset + 2] << 8) | jpeg[offset + 3]
    const end = offset + 2 + length
    if (length < 2 || end > jpeg.length) break
    if (marker === 0xe1) {
      const text = new TextDecoder('utf-8').decode(jpeg.subarray(offset + 4, end))
      if (text.startsWith(ns)) {
        const packet = text.slice(ns.length + 1)
        const title = packet.match(/<dc:title>\s*<rdf:Alt>\s*<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i)?.[1]
        const description = packet.match(
          /<dc:description>\s*<rdf:Alt>\s*<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i,
        )?.[1]
        const relation = packet.match(
          /<dc:relation>\s*<rdf:Bag>\s*<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i,
        )?.[1]
        const unescape = (v) =>
          v
            ?.replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .replace(/&amp;/g, '&')
        return {
          title: unescape(title),
          description: unescape(description),
          relation: unescape(relation),
          size: jpeg.byteLength,
        }
      }
    }
    offset = end
  }
  return null
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
  console.log('OK:', msg)
}

const { server, base } = await serveDist()
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage()
await page.goto(base)
await page.waitForSelector('h1')

// --- 1) Большой JPEG + короткая ссылка + клиника с & ---
{
  console.log('\n=== Большой JPEG ===')
  const src = join(outDir, 'source-large.jpg')
  await makeImageFile(page, src, { width: 3200, height: 2400 })
  await page.setInputFiles('input[type="file"]', src)
  await fillForm(page, {
    service: 'Лечение кариеса',
    maps: 'https://yandex.ru/maps/-/CDq~eH~n',
    location: 'Коммунарка',
    clinic: 'Клиника Demo & Co',
  })
  const dl = await prepareAndDownload(page, 'lechenie-kariesa-kommunarka.jpg')
  assert(dl.suggested === 'lechenie-kariesa-kommunarka.jpg', `имя файла ${dl.suggested}`)
  const xmp = readXmpFromFile(dl.path)
  assert(!!xmp, 'XMP прочитан из скачанного файла')
  assert(xmp.size <= 1_000_000, `вес ${xmp.size} ≤ 1000000`)
  assert(xmp.title === 'Лечение кариеса — Коммунарка', `title=${xmp.title}`)
  assert(
    xmp.description.includes('Лечение кариеса') &&
      xmp.description.includes('Коммунарка') &&
      xmp.description.includes('Demo & Co'),
    `description ok`,
  )
  assert(xmp.relation === 'https://yandex.ru/maps/-/CDq~eH~n', `relation сохранён`)
}

// --- 2) Маленькое изображение ---
{
  console.log('\n=== Маленькое изображение ===')
  await page.goto(base)
  const src = join(outDir, 'source-tiny.jpg')
  await makeImageFile(page, src, { width: 120, height: 90, color: '#e76f51' })
  await page.setInputFiles('input[type="file"]', src)
  await fillForm(page, {
    service: 'Гигиена',
    maps: 'https://yandex.ru/maps/-/CDq~eH~n',
    location: 'Коммунарка',
  })
  const dl = await prepareAndDownload(page, 'gigiena-kommunarka.jpg')
  const size = statSync(dl.path).size
  assert(size <= 1_000_000, `маленький файл ${size} байт`)
  const xmp = readXmpFromFile(dl.path)
  assert(xmp?.title === 'Гигиена — Коммунарка', `title маленького: ${xmp?.title}`)
}

// --- 3) Прозрачный PNG ---
{
  console.log('\n=== Прозрачный PNG ===')
  await page.goto(base)
  const src = join(outDir, 'source-alpha.png')
  await makeImageFile(page, src, { width: 800, height: 600, alpha: true })
  await page.setInputFiles('input[type="file"]', src)
  await fillForm(page, {
    service: 'Имплантация',
    maps: 'https://maps.yandex.ru/-/CDq~eH~n',
    location: 'Долгопрудный',
    clinic: 'A & B Dental',
  })
  const dl = await prepareAndDownload(page, 'implantatsiya-dolgoprudnyy.jpg')
  assert(dl.suggested === 'implantatsiya-dolgoprudnyy.jpg', `имя PNG→JPEG ${dl.suggested}`)
  const xmp = readXmpFromFile(dl.path)
  assert(xmp?.description?.includes('A & B Dental'), 'клиника с & в XMP')
  assert(xmp.size <= 1_000_000, `PNG-кейс вес ${xmp.size}`)
}

// --- 4) Отказ чужой ссылки ---
{
  console.log('\n=== Валидация ссылки ===')
  await page.goto(base)
  await page.fill('#maps', 'https://example.com/maps/foo')
  await page.waitForTimeout(150)
  const err = await page.locator('.error-text').textContent()
  assert(err && /не ссылка|Яндекс/i.test(err), `ошибка чужой ссылки: ${err}`)
}

await browser.close()
server.close()
console.log('\nВсе браузерные проверки пройдены.')
