export type GeoCoords = {
  latitude: number
  longitude: number
}

export function isValidCoords(coords: GeoCoords | null | undefined): coords is GeoCoords {
  if (!coords) return false
  const { latitude, longitude } = coords
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  )
}

export function parseCoordPair(raw: string): GeoCoords | null {
  const cleaned = raw.trim().replace(/\s+/g, '')
  const m = cleaned.match(/^(-?\d+(?:\.\d+)?)[,;](-?\d+(?:\.\d+)?)$/)
  if (!m) return null
  const a = Number(m[1])
  const b = Number(m[2])
  // Яндекс обычно даёт lon,lat; если первое похоже на широту РФ — тоже принимаем как lat,lon
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180 && Math.abs(a) > 20 && Math.abs(b) > 20) {
    // Оба в «пересечении» диапазонов: для Яндекса предпочитаем lon,lat
    const asLonLat = { latitude: b, longitude: a }
    if (isValidCoords(asLonLat)) return asLonLat
  }
  if (Math.abs(a) <= 180 && Math.abs(b) <= 90) {
    // lon,lat
    const lonLat = { latitude: b, longitude: a }
    if (isValidCoords(lonLat)) return lonLat
  }
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) {
    const latLon = { latitude: a, longitude: b }
    if (isValidCoords(latLon)) return latLon
  }
  return null
}

/** Извлекает координаты из полной ссылки Яндекс Карт (ll / pt / sll / фрагмент пути). */
export function extractCoordsFromYandexUrl(url: URL): GeoCoords | null {
  for (const key of ['ll', 'pt', 'sll']) {
    const value = url.searchParams.get(key)
    if (value) {
      const parsed = parseCoordPair(safeDecode(value))
      if (parsed) return parsed
    }
  }

  const hash = url.hash.replace(/^#/, '')
  if (hash) {
    const params = new URLSearchParams(hash)
    for (const key of ['ll', 'pt', 'sll', 'map']) {
      const value = params.get(key)
      if (value) {
        const parsed = parseCoordPair(safeDecode(value))
        if (parsed) return parsed
      }
    }
  }

  // /maps/.../37.617635,55.755814/...
  for (const segment of url.pathname.split('/')) {
    if (segment.includes(',') && /-?\d/.test(segment)) {
      const parsed = parseCoordPair(safeDecode(segment))
      if (parsed) return parsed
    }
  }

  return null
}

export function formatCoords(coords: GeoCoords): string {
  return `${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}`
}

export function coordsToExifRational(coords: GeoCoords): {
  latRef: 'N' | 'S'
  lonRef: 'E' | 'W'
  lat: [number, number, number]
  lon: [number, number, number]
} {
  const latRef = coords.latitude >= 0 ? 'N' : 'S'
  const lonRef = coords.longitude >= 0 ? 'E' : 'W'
  return {
    latRef,
    lonRef,
    lat: decimalToDms(Math.abs(coords.latitude)),
    lon: decimalToDms(Math.abs(coords.longitude)),
  }
}

function decimalToDms(decimal: number): [number, number, number] {
  const deg = Math.floor(decimal)
  const minFloat = (decimal - deg) * 60
  const min = Math.floor(minFloat)
  const sec = (minFloat - min) * 60
  return [deg, min, Number(sec.toFixed(4))]
}

/** XMP-строки в формате EXIF GPS. */
export function coordsToXmpStrings(coords: GeoCoords): { latitude: string; longitude: string } {
  const { latRef, lonRef, lat, lon } = coordsToExifRational(coords)
  const fmt = (dms: [number, number, number], ref: string) =>
    `${dms[0]},${dms[1]},${dms[2].toFixed(4)}${ref}`
  return {
    latitude: fmt(lat, latRef),
    longitude: fmt(lon, lonRef),
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '))
  } catch {
    return value
  }
}
