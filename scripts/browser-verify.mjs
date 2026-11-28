/**
 * E2E: без цветокоррекции и с коррекцией; GPS; имя; вес; XMP.
 */
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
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
  const indexFile = existsSync(join(dist, 'index.html'))
    ? 'index.html'
    : 'index.dev.html'
  const server = createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
    const filePath = join(dist, urlPath === '/' ? indexFile : urlPath)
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
      ctx.fillStyle = '#14262a'
      ctx.font = `${Math.max(14, Math.floor(width / 18))}px sans-serif`
      ctx.fillText(`${width}x${height}`, 20, 40)
      const mimeType = alpha ? 'image/png' : 'image/jpeg'
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, mimeType, alpha ? undefined : 0.92),
      )
      return Array.from(new Uint8Array(await blob.arrayBuffer()))
    },
    { width, height, alpha, color },
  )
  writeFileSync(outPath, Buffer.from(bytes))
  return outPath
}

async function fillCommon(page, form) {
  await page.fill('#service', form.service)
  await page.fill('#maps', form.maps)
  await page.fill('#location', form.location)
  if (form.clinic) await page.fill('#clinic', form.clinic)
  await page.waitForTimeout(250)
  if (form.lat) await page.fill('#lat', form.lat)
  if (form.lon) await page.fill('#lon', form.lon)
  await page.waitForTimeout(100)
  if (form.title) await page.fill('#title', form.title)
  if (form.description) await page.fill('#description', form.description)
}

async function setSlider(page, labelText, value) {
  const slider = page.locator('.slider-field', { hasText: labelText }).locator('input[type=range]')
  await slider.fill(String(value))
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

function readMeta(filePath) {
  const jpeg = new Uint8Array(readFileSync(filePath))
  let offset = 2
  const xmpNs = 'http://ns.adobe.com/xap/1.0/'
  let packet = null
  let hasExif = false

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
      const payload = jpeg.subarray(offset + 4, end)
      const text = new TextDecoder('utf-8').decode(payload)
      if (text.startsWith(xmpNs)) packet = text.slice(xmpNs.length + 1)
      if (payload[0] === 0x45 && payload[1] === 0x78 && payload[2] === 0x69 && payload[3] === 0x66) {
        hasExif = true
      }
    }
    offset = end
  }

  const unescape = (v) =>
    v
      ?.replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&')

  return {
    size: jpeg.byteLength,
    hasExif,
    title: unescape(packet?.match(/<dc:title>\s*<rdf:Alt>\s*<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i)?.[1]),
    description: unescape(
      packet?.match(/<dc:description>\s*<rdf:Alt>\s*<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i)?.[1],
    ),
    relation: unescape(
      packet?.match(/<dc:relation>\s*<rdf:Bag>\s*<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i)?.[1],
    ),
    gpsLat: unescape(packet?.match(/exif:GPSLatitude="([^"]+)"/i)?.[1]),
    gpsLon: unescape(packet?.match(/exif:GPSLongitude="([^"]+)"/i)?.[1]),
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
  console.log('OK:', msg)
}

const MAPS_WITH_LL = 'https://yandex.ru/maps/?ll=37.617635,55.755814&z=14'
const SHORT_MAPS = 'https://yandex.ru/maps/-/CDq~eH~n'

const { server, base } = await serveDist()
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage()

// --- 1) Без цветокоррекции ---
{
  console.log('\n=== Без цветокоррекции ===')
  await page.goto(base)
  await page.waitForSelector('h1')
  const src = join(outDir, 'source-neutral.jpg')
  await makeImageFile(page, src, { width: 1600, height: 1200 })
  await page.setInputFiles('input[type="file"]', src)
  await fillCommon(page, {
    service: 'Лечение кариеса',
    maps: MAPS_WITH_LL,
    location: 'Коммунарка',
    clinic: 'Demo & Co',
  })
  // GPS должны подставиться из ll=
  await page.waitForTimeout(300)
  const lat = await page.inputValue('#lat')
  const lon = await page.inputValue('#lon')
  assert(lat.includes('55.75'), `широта из ll: ${lat}`)
  assert(lon.includes('37.61'), `долгота из ll: ${lon}`)

  const dl = await prepareAndDownload(page, 'lechenie-kariesa-kommunarka.jpg')
  assert(dl.suggested === 'lechenie-kariesa-kommunarka.jpg', `имя ${dl.suggested}`)
  const meta = readMeta(dl.path)
  assert(meta.size <= 1_000_000, `вес ${meta.size}`)
  assert(meta.title === 'Лечение кариеса — Коммунарка', `title ${meta.title}`)
  assert(meta.description?.includes('Demo & Co'), 'описание с клиникой')
  assert(meta.relation?.includes('yandex.ru/maps'), 'relation')
  assert(!!meta.gpsLat && !!meta.gpsLon, `XMP GPS ${meta.gpsLat} ${meta.gpsLon}`)
  assert(meta.hasExif, 'EXIF GPS сегмент присутствует')
}

// --- 2) С цветокоррекцией + короткая ссылка + ручной GPS + квадрат ---
{
  console.log('\n=== С цветокоррекцией ===')
  await page.goto(base)
  const src = join(outDir, 'source-color.jpg')
  await makeImageFile(page, src, { width: 1400, height: 1000, color: '#4a90a4' })
  await page.setInputFiles('input[type="file"]', src)
  await fillCommon(page, {
    service: 'Гигиена',
    maps: SHORT_MAPS,
    location: 'Коммунарка',
    lat: '55.755814',
    lon: '37.617635',
    clinic: 'A & B Dental',
  })
  await page.locator('.check-label input[type=checkbox]').check()
  await setSlider(page, 'Яркость', 12)
  await setSlider(page, 'Контраст', 8)
  await setSlider(page, 'Теплота', -10)

  const dl = await prepareAndDownload(page, 'gigiena-kommunarka.jpg')
  assert(dl.suggested === 'gigiena-kommunarka.jpg', `имя ${dl.suggested}`)
  const meta = readMeta(dl.path)
  assert(meta.size <= 1_000_000, `вес с коррекцией ${meta.size}`)
  assert(meta.title === 'Гигиена — Коммунарка', `title ${meta.title}`)
  assert(meta.description?.includes('A & B Dental'), 'клиника с &')
  assert(meta.hasExif && meta.gpsLat, 'GPS при ручном вводе')
  // квадрат → width == height в UI
  const dims = await page.locator('.result-stats strong').first().textContent()
  assert(/(\d+)×\1/.test(dims || ''), `квадрат ${dims}`)
}

// --- 3) Ещё фото для той же локации ---
{
  console.log('\n=== Ещё фото для локации ===')
  await page.getByRole('button', { name: 'Ещё фото для этой локации' }).click()
  await page.waitForTimeout(200)
  const mapsStill = await page.inputValue('#maps')
  const locStill = await page.inputValue('#location')
  const latStill = await page.inputValue('#lat')
  assert(mapsStill.includes('yandex.ru/maps/-/'), `maps сохранён: ${mapsStill}`)
  assert(locStill === 'Коммунарка', `локация сохранена: ${locStill}`)
  assert(latStill.includes('55.75'), `gps сохранён: ${latStill}`)
  const service = await page.inputValue('#service')
  assert(service === '', 'услуга сброшена')
}

await browser.close()
server.close()
console.log('\nВсе браузерные проверки пройдены.')
