import type { GeoCoords } from './gps'
import { coordsToExifRational } from './gps'

/**
 * Минимальный EXIF APP1 только с GPS IFD (без данных устройства).
 * Формат: TIFF little-endian внутри APP1.
 */
export function createExifGpsApp1(coords: GeoCoords): Uint8Array {
  const { latRef, lonRef, lat, lon } = coordsToExifRational(coords)

  // Структура TIFF:
  // 0: "II" + 42 + offset to IFD0 (8)
  // IFD0: 1 entry → GPS IFD pointer (tag 0x8825)
  // GPS IFD: 4 entries (lat ref, lat, lon ref, lon) + next IFD = 0

  const encoder = new TextEncoder()
  const parts: number[] = []

  // --- Header ---
  // We'll build with known offsets:
  // 0x00: TIFF header (8 bytes)
  // 0x08: IFD0 (2 + 12 + 4 = 18 bytes) → ends 0x1A
  // 0x1A: GPS IFD
  // Then value payloads after GPS IFD entries

  const tiffHeaderSize = 8
  const ifd0Entries = 1
  const ifd0Size = 2 + ifd0Entries * 12 + 4 // 18
  const gpsIfdOffset = tiffHeaderSize + ifd0Size // 26 = 0x1A

  const gpsEntries = 4
  const gpsIfdSize = 2 + gpsEntries * 12 + 4 // 54
  const valuesOffset = gpsIfdOffset + gpsIfdSize // 80 = 0x50

  // Value payloads:
  // lat rational triple: 3 * 8 = 24 bytes
  // lon rational triple: 24 bytes
  // latRef ASCII 2 bytes (N\0), lonRef 2 bytes (E\0) — inline in entry if ≤4 bytes

  const latValuesAt = valuesOffset
  const lonValuesAt = latValuesAt + 24

  const buf = new ArrayBuffer(lonValuesAt + 24)
  const view = new DataView(buf)
  const bytes = new Uint8Array(buf)

  // TIFF header LE
  bytes[0] = 0x49 // I
  bytes[1] = 0x49 // I
  view.setUint16(2, 42, true)
  view.setUint32(4, 8, true) // IFD0 offset

  // IFD0
  let o = 8
  view.setUint16(o, 1, true) // entries
  o += 2
  // Tag GPS IFD Pointer (0x8825), type LONG (4), count 1, value = gpsIfdOffset
  view.setUint16(o, 0x8825, true)
  view.setUint16(o + 2, 4, true)
  view.setUint32(o + 4, 1, true)
  view.setUint32(o + 8, gpsIfdOffset, true)
  o += 12
  view.setUint32(o, 0, true) // next IFD
  o += 4

  // GPS IFD at gpsIfdOffset
  o = gpsIfdOffset
  view.setUint16(o, 4, true)
  o += 2

  // 0x0001 GPSLatitudeRef — ASCII, count 2, inline
  writeEntry(view, o, 0x0001, 2, 2, asciiInline(latRef))
  o += 12
  // 0x0002 GPSLatitude — RATIONAL, count 3, offset
  writeEntry(view, o, 0x0002, 5, 3, latValuesAt)
  o += 12
  // 0x0003 GPSLongitudeRef
  writeEntry(view, o, 0x0003, 2, 2, asciiInline(lonRef))
  o += 12
  // 0x0004 GPSLongitude
  writeEntry(view, o, 0x0004, 5, 3, lonValuesAt)
  o += 12
  view.setUint32(o, 0, true)

  writeRationalTriple(view, latValuesAt, lat)
  writeRationalTriple(view, lonValuesAt, lon)

  // APP1 wrapper: EXIF\0\0 + TIFF
  const exifHeader = encoder.encode('Exif\0\0')
  const payloadLen = exifHeader.length + bytes.length
  const segmentLen = payloadLen + 2
  const segment = new Uint8Array(2 + segmentLen)
  segment[0] = 0xff
  segment[1] = 0xe1
  segment[2] = (segmentLen >> 8) & 0xff
  segment[3] = segmentLen & 0xff
  segment.set(exifHeader, 4)
  segment.set(bytes, 4 + exifHeader.length)

  void parts
  return segment
}

function writeEntry(
  view: DataView,
  offset: number,
  tag: number,
  type: number,
  count: number,
  valueOrOffset: number,
): void {
  view.setUint16(offset, tag, true)
  view.setUint16(offset + 2, type, true)
  view.setUint32(offset + 4, count, true)
  view.setUint32(offset + 8, valueOrOffset, true)
}

function asciiInline(ch: string): number {
  // 2 bytes char + NUL in little-endian uint32
  return ch.charCodeAt(0) | (0 << 8)
}

function writeRationalTriple(view: DataView, offset: number, dms: [number, number, number]): void {
  // degrees as N/1, minutes as N/1, seconds as (N*10000)/10000
  for (let i = 0; i < 3; i++) {
    const value = dms[i]
    if (i < 2) {
      view.setUint32(offset + i * 8, Math.round(value), true)
      view.setUint32(offset + i * 8 + 4, 1, true)
    } else {
      const num = Math.round(value * 10000)
      view.setUint32(offset + i * 8, num, true)
      view.setUint32(offset + i * 8 + 4, 10000, true)
    }
  }
}

/** Читает GPS из EXIF APP1 (только наш упрощённый формат / стандартный LE TIFF). */
export function extractGpsFromJpeg(jpeg: Uint8Array): GeoCoords | null {
  let offset = 2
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
      if (
        payload.length > 8 &&
        payload[0] === 0x45 &&
        payload[1] === 0x78 &&
        payload[2] === 0x69 &&
        payload[3] === 0x66
      ) {
        const tiff = payload.subarray(6)
        const gps = parseGpsFromTiff(tiff)
        if (gps) return gps
      }
    }
    offset = end
  }
  return null
}

function parseGpsFromTiff(tiff: Uint8Array): GeoCoords | null {
  if (tiff.length < 8) return null
  const le = tiff[0] === 0x49 && tiff[1] === 0x49
  const be = tiff[0] === 0x4d && tiff[1] === 0x4d
  if (!le && !be) return null
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  const u16 = (o: number) => view.getUint16(o, le)
  const u32 = (o: number) => view.getUint32(o, le)

  const ifd0 = u32(4)
  if (ifd0 + 2 > tiff.length) return null
  const count0 = u16(ifd0)
  let gpsOffset = 0
  for (let i = 0; i < count0; i++) {
    const e = ifd0 + 2 + i * 12
    if (u16(e) === 0x8825) gpsOffset = u32(e + 8)
  }
  if (!gpsOffset || gpsOffset + 2 > tiff.length) return null

  const count = u16(gpsOffset)
  let latRef = 'N'
  let lonRef = 'E'
  let lat: number[] | null = null
  let lon: number[] | null = null

  for (let i = 0; i < count; i++) {
    const e = gpsOffset + 2 + i * 12
    const tag = u16(e)
    const type = u16(e + 2)
    const cnt = u32(e + 4)
    const val = u32(e + 8)
    if (tag === 0x0001 && type === 2) {
      latRef = String.fromCharCode(val & 0xff)
    } else if (tag === 0x0003 && type === 2) {
      lonRef = String.fromCharCode(val & 0xff)
    } else if (tag === 0x0002 && type === 5 && cnt === 3) {
      lat = readDms(view, val, le)
    } else if (tag === 0x0004 && type === 5 && cnt === 3) {
      lon = readDms(view, val, le)
    }
  }

  if (!lat || !lon) return null
  let latitude = lat[0] + lat[1] / 60 + lat[2] / 3600
  let longitude = lon[0] + lon[1] / 60 + lon[2] / 3600
  if (latRef === 'S') latitude = -latitude
  if (lonRef === 'W') longitude = -longitude
  return { latitude, longitude }
}

function readDms(view: DataView, offset: number, le: boolean): number[] {
  const out: number[] = []
  for (let i = 0; i < 3; i++) {
    const num = view.getUint32(offset + i * 8, le)
    const den = view.getUint32(offset + i * 8 + 4, le) || 1
    out.push(num / den)
  }
  return out
}
