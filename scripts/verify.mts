/**
 * Автопроверка ядра: транслит, шаблоны, Яндекс-ссылки, XMP round-trip.
 * Полный сценарий с canvas проверяется в браузере (см. scripts/browser-verify.mjs).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildOutputFilename, toFilenameSlug } from '../src/utils/transliterate.ts'
import {
  buildDefaultDescription,
  buildDefaultTitle,
  buildKeywords,
} from '../src/utils/templates.ts'
import { validateYandexMapsUrl } from '../src/utils/yandexMaps.ts'
import {
  injectXmpIntoJpeg,
  extractXmpPacket,
  parseXmpFields,
} from '../src/utils/xmp.ts'
import { extractGpsFromJpeg } from '../src/utils/exifGps.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
const outDir = join(__dirname, '..', 'tmp-verify')
mkdirSync(outDir, { recursive: true })

let failed = 0

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) {
    failed += 1
    console.error('FAIL:', message)
  } else {
    console.log('OK:', message)
  }
}

// 1. Имя файла — контрольный пример
{
  const name = buildOutputFilename('Лечение кариеса', 'Коммунарка')
  assert(name === 'lechenie-kariesa-kommunarka.jpg', `имя файла = ${name}`)
}

{
  assert(toFilenameSlug('Услуга (тест) «А» & B!') === 'usluga-test-a-b', 'очистка пунктуации')
}

// 2. Шаблоны
{
  const title = buildDefaultTitle('Лечение кариеса', 'Коммунарка')
  const desc = buildDefaultDescription('Лечение кариеса', 'Коммунарка')
  assert(title === 'Лечение кариеса — Коммунарка', `title = ${title}`)
  assert(
    desc ===
      'Стоматологическая услуга „Лечение кариеса“. Локация клиники — Коммунарка',
    `desc = ${desc}`,
  )

  const withClinic = buildDefaultDescription('Гигиена', 'Коммунарка', 'Клиника A & B')
  assert(withClinic.includes('Клиника A & B'), 'клиника с & в описании')
  assert(buildKeywords('Гигиена', 'Коммунарка', 'Гигиена').length === 3, 'дедуп ключевых слов')
}

// 3. Яндекс Карты
{
  const shortLink = validateYandexMapsUrl('https://yandex.ru/maps/-/CDq~eH~n')
  assert(shortLink.ok, 'короткая ссылка принимается')
  if (shortLink.ok) {
    assert(shortLink.suggestedLocation === null, 'короткая ссылка без автолокации')
  }

  const bad = validateYandexMapsUrl('https://google.com/maps/place/foo')
  assert(!bad.ok, 'чужой домен отклоняется')

  const geo = validateYandexMapsUrl(
    'https://yandex.ru/maps/213/moscow/geo/kommunarka/123/',
  )
  assert(geo.ok && geo.suggestedLocation !== null, 'geo-сегмент даёт подсказку локации')

  const withLl = validateYandexMapsUrl(
    'https://yandex.ru/maps/?ll=37.617635,55.755814&z=14',
  )
  assert(
    withLl.ok &&
      withLl.coords !== null &&
      Math.abs(withLl.coords.latitude - 55.755814) < 1e-6 &&
      Math.abs(withLl.coords.longitude - 37.617635) < 1e-6,
    'координаты из ll=',
  )
}

// 4. XMP: минимальный JPEG + inject + независимое чтение
{
  // Минимальный валидный JPEG 1x1
  const minimalJpeg = Uint8Array.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00,
    0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06,
    0x05, 0x08, 0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b,
    0x0c, 0x19, 0x12, 0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20,
    0x24, 0x2e, 0x27, 0x20, 0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29, 0x2c, 0x30, 0x31,
    0x34, 0x34, 0x34, 0x1f, 0x27, 0x39, 0x3d, 0x38, 0x32, 0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff,
    0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00,
    0x1f, 0x00, 0x00, 0x01, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b,
    0xff, 0xc4, 0x00, 0xb5, 0x10, 0x00, 0x02, 0x01, 0x03, 0x03, 0x02, 0x04, 0x03, 0x05, 0x05,
    0x04, 0x04, 0x00, 0x00, 0x01, 0x7d, 0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21,
    0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
    0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a,
    0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37,
    0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56,
    0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75,
    0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93,
    0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9,
    0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6,
    0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
    0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7,
    0xf8, 0xf9, 0xfa, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x7f, 0xff,
    0xd9,
  ])

  const maps = 'https://yandex.ru/maps/-/CDq~eH~n'
  const title = 'Лечение кариеса — Коммунарка'
  const description =
    'Стоматологическая услуга „Лечение кариеса“. Клиника — Demo & Co. Локация клиники — Коммунарка'

  const gps = { latitude: 55.755814, longitude: 37.617635 }
  const withXmp = injectXmpIntoJpeg(minimalJpeg, {
    title,
    description,
    subjects: ['Лечение кариеса', 'Коммунарка', 'стоматология', 'Demo & Co'],
    language: 'ru-RU',
    relation: maps,
    gps,
  })

  assert(withXmp.byteLength <= 1_000_000, `размер ${withXmp.byteLength} ≤ 1 МБ`)

  const outPath = join(outDir, 'lechenie-kariesa-kommunarka.jpg')
  writeFileSync(outPath, withXmp)

  // Независимое чтение с диска
  const fromDisk = new Uint8Array(readFileSync(outPath))
  const packet = extractXmpPacket(fromDisk)
  assert(!!packet, 'XMP-пакет найден в файле')
  const fields = parseXmpFields(packet!)
  assert(fields.title === title, `XMP title: ${fields.title}`)
  assert(fields.description === description, `XMP description: ${fields.description}`)
  assert(fields.relation === maps, `XMP relation: ${fields.relation}`)
  assert(fields.language === 'ru-RU', 'XMP language ru-RU')
  assert(fields.subjects?.includes('стоматология'), 'XMP subject содержит стоматология')
  assert(fields.description?.includes('Demo & Co'), 'амперсанд в XMP сохранён')
  assert(!!fields.gpsLatitude && !!fields.gpsLongitude, 'XMP GPS строки')

  const gpsRead = extractGpsFromJpeg(fromDisk)
  assert(!!gpsRead, 'EXIF GPS прочитан')
  assert(
    Math.abs(gpsRead!.latitude - gps.latitude) < 1e-4 &&
      Math.abs(gpsRead!.longitude - gps.longitude) < 1e-4,
    `EXIF GPS ≈ ${gpsRead!.latitude}, ${gpsRead!.longitude}`,
  )
}

if (failed > 0) {
  console.error(`\nПровалено проверок: ${failed}`)
  process.exit(1)
}

console.log('\nВсе проверки ядра пройдены.')
