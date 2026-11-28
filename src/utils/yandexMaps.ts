import { extractCoordsFromYandexUrl, type GeoCoords } from './gps'

const ALLOWED_HOST_SUFFIXES = [
  'yandex.ru',
  'yandex.com',
  'yandex.by',
  'yandex.kz',
  'yandex.uz',
  'yandex.com.tr',
  'ya.ru',
]

/** Домены коротких и полных ссылок Яндекс Карт / карточек организаций. */
function isAllowedYandexHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return ALLOWED_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  )
}

function isMapsRelatedPath(pathname: string, hostname: string): boolean {
  const path = pathname.toLowerCase()
  const host = hostname.toLowerCase()

  if (host.startsWith('maps.') || host.startsWith('n.maps.') || host.includes('maps.yandex')) {
    return true
  }

  return (
    path.startsWith('/maps') ||
    path.startsWith('/profile/') ||
    path.startsWith('/maps-reviews') ||
    path.includes('/org/') ||
    path.includes('/geo/')
  )
}

export type YandexMapsValidation =
  | { ok: true; url: string; suggestedLocation: string | null; coords: GeoCoords | null }
  | { ok: false; error: string }

/**
 * Проверяет ссылку на Яндекс Карты (полные и короткие).
 * Если в URL явно указано название локации (geo / читаемый сегмент), предлагает его.
 * Не угадывает район по названию клиники или координатам.
 */
export function validateYandexMapsUrl(raw: string): YandexMapsValidation {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, error: 'Укажите ссылку на Яндекс Карты' }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return {
      ok: false,
      error: 'Некорректный адрес. Вставьте полную или короткую ссылку Яндекс Карт',
    }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Ссылка должна начинаться с https://' }
  }

  if (!isAllowedYandexHost(parsed.hostname)) {
    return {
      ok: false,
      error:
        'Это не ссылка Яндекс Карт. Допустимы домены yandex.ru, ya.ru, maps.yandex.ru и аналоги',
    }
  }

  if (!isMapsRelatedPath(parsed.pathname, parsed.hostname)) {
    return {
      ok: false,
      error: 'Ссылка должна вести на карточку или страницу Яндекс Карт',
    }
  }

  return {
    ok: true,
    url: parsed.toString(),
    suggestedLocation: extractExplicitLocation(parsed),
    coords: extractCoordsFromYandexUrl(parsed),
  }
}

/**
 * Извлекает только явно названную локацию из пути URL.
 * Игнорирует org (название клиники) и координаты.
 */
function extractExplicitLocation(url: URL): string | null {
  const segments = url.pathname
    .split('/')
    .map((s) => safeDecode(s))
    .filter(Boolean)

  // /maps/<regionId>/<city>/geo/<slug>/... — slug после geo всегда явная локация
  const geoIndex = segments.findIndex((s) => s.toLowerCase() === 'geo')
  if (geoIndex >= 0 && segments[geoIndex + 1]) {
    const raw = segments[geoIndex + 1]
    if (!looksLikeOpaqueId(raw)) {
      const fromGeo = humanizeSlug(raw)
      if (fromGeo) return fromGeo
    }
  }

  // /maps/geo/<slug>
  // Короткие ссылки вида /maps/-/XXXX — без локации
  const mapsIndex = segments.findIndex((s) => s.toLowerCase() === 'maps')
  if (mapsIndex >= 0) {
    const afterMaps = segments.slice(mapsIndex + 1)

    // Пропускаем числовой region id и служебные сегменты
    const candidates = afterMaps.filter(
      (s) =>
        s !== '-' &&
        !/^\d+$/.test(s) &&
        !['org', 'geo', 'search', 'chain', 'category', 'filter', 'routes', 'transit'].includes(
          s.toLowerCase(),
        ) &&
        !looksLikeOpaqueId(s),
    )

    // Сегмент сразу после city slug иногда содержит читаемое название района в URL
    // Берём только сегменты с кириллицей и без признаков org-карточки
    for (const candidate of candidates) {
      if (afterMaps.includes('org') && afterMaps.indexOf(candidate) > afterMaps.indexOf('org')) {
        continue
      }
      // Не предлагаем slug города из path вида /maps/213/moscow/ — это не «локация для имени»
      // Предлагаем только если есть явный geo или текст с кириллицей в path (например район)
      if (/[а-яё]/i.test(candidate)) {
        const human = humanizeSlug(candidate)
        if (human && human.length >= 2) return human
      }
    }
  }

  // Query text= только если явно похоже на локацию (кириллица, без «стомат» и т.п.)
  const textParam = url.searchParams.get('text') || url.searchParams.get('ll')
  if (textParam && !url.searchParams.get('ll')) {
    const decoded = safeDecode(textParam).trim()
    if (/[а-яё]/i.test(decoded) && decoded.length < 60 && !/стомат|клиник|dental/i.test(decoded)) {
      return decoded
    }
  }

  return null
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '))
  } catch {
    return value
  }
}

function humanizeSlug(slug: string): string {
  return slug
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase())
}

/** Служебные/непрозрачные идентификаторы Яндекса, не названия локаций. */
function looksLikeOpaqueId(value: string): boolean {
  if (value.includes('~')) return true
  if (/^\d+$/.test(value)) return true
  // Хеши/токены: длинные строки с цифрами без кириллицы
  if (/[а-яё]/i.test(value) || /\s/.test(value)) return false
  if (/^[A-Za-z0-9_-]{16,}$/.test(value) && /\d/.test(value)) return true
  return false
}
