/**
 * Встраивание XMP (UTF-8) и EXIF GPS в JPEG.
 * Существующие APP0/APP1 удаляются — GPS устройства не переносим.
 */

import type { GeoCoords } from './gps'
import { coordsToXmpStrings } from './gps'
import { createExifGpsApp1 } from './exifGps'

export interface XmpFields {
  title: string
  description: string
  subjects: string[]
  language: string
  relation: string
  gps?: GeoCoords | null
}

const XMP_NS = 'http://ns.adobe.com/xap/1.0/'

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function buildRdfBag(subjects: string[]): string {
  if (subjects.length === 0) return ''
  const items = subjects.map((s) => `<rdf:li>${escapeXml(s)}</rdf:li>`).join('')
  return `<dc:subject><rdf:Bag>${items}</rdf:Bag></dc:subject>`
}

export function buildXmpPacket(fields: XmpFields): string {
  const title = escapeXml(fields.title)
  const description = escapeXml(fields.description)
  const language = escapeXml(fields.language)
  const relation = escapeXml(fields.relation)
  const subjectBlock = buildRdfBag(fields.subjects)

  let gpsBlock = ''
  if (fields.gps) {
    const { latitude, longitude } = coordsToXmpStrings(fields.gps)
    gpsBlock =
      ` exif:GPSLatitude="${escapeXml(latitude)}"` +
      ` exif:GPSLongitude="${escapeXml(longitude)}"` +
      ` exif:GPSVersionID="2.3.0.0"`
  }

  return (
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description rdf:about=""' +
    ' xmlns:dc="http://purl.org/dc/elements/1.1/"' +
    ' xmlns:exif="http://ns.adobe.com/exif/1.0/"' +
    gpsBlock +
    '>' +
    `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${title}</rdf:li></rdf:Alt></dc:title>` +
    `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${description}</rdf:li></rdf:Alt></dc:description>` +
    subjectBlock +
    `<dc:language><rdf:Bag><rdf:li>${language}</rdf:li></rdf:Bag></dc:language>` +
    `<dc:relation><rdf:Bag><rdf:li>${relation}</rdf:li></rdf:Bag></dc:relation>` +
    '</rdf:Description>' +
    '</rdf:RDF>' +
    '</x:xmpmeta>' +
    '<?xpacket end="w"?>'
  )
}

function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

function createApp1XmpSegment(packet: string): Uint8Array {
  const ns = encodeUtf8(XMP_NS)
  const nul = new Uint8Array([0])
  const packetBytes = encodeUtf8(packet)
  const payloadLength = ns.length + 1 + packetBytes.length
  const segmentLength = payloadLength + 2

  if (segmentLength > 0xffff) {
    throw new Error('XMP-пакет слишком большой для одного APP1-сегмента JPEG')
  }

  const segment = new Uint8Array(2 + segmentLength)
  segment[0] = 0xff
  segment[1] = 0xe1
  segment[2] = (segmentLength >> 8) & 0xff
  segment[3] = segmentLength & 0xff
  segment.set(ns, 4)
  segment.set(nul, 4 + ns.length)
  segment.set(packetBytes, 4 + ns.length + 1)
  return segment
}

function concatUint8(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** Удаляет APP0 (JFIF) и APP1 (EXIF/XMP), чтобы не переносить GPS устройства. */
export function stripJpegMetadata(jpeg: Uint8Array): Uint8Array {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    throw new Error('Файл не является корректным JPEG')
  }

  const parts: Uint8Array[] = [jpeg.subarray(0, 2)]
  let offset = 2

  while (offset + 1 < jpeg.length) {
    if (jpeg[offset] !== 0xff) {
      parts.push(jpeg.subarray(offset))
      break
    }

    while (
      offset < jpeg.length &&
      jpeg[offset] === 0xff &&
      offset + 1 < jpeg.length &&
      jpeg[offset + 1] === 0xff
    ) {
      offset += 1
    }

    if (offset + 1 >= jpeg.length) break
    const marker = jpeg[offset + 1]

    if (marker === 0xda) {
      parts.push(jpeg.subarray(offset))
      break
    }

    if (marker === 0xd9) {
      parts.push(jpeg.subarray(offset, offset + 2))
      break
    }

    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      parts.push(jpeg.subarray(offset, offset + 2))
      offset += 2
      continue
    }

    if (offset + 3 >= jpeg.length) break
    const length = (jpeg[offset + 2] << 8) | jpeg[offset + 3]
    const segmentEnd = offset + 2 + length
    if (length < 2 || segmentEnd > jpeg.length) {
      throw new Error('Повреждённая структура JPEG')
    }

    const isApp0 = marker === 0xe0
    const isApp1 = marker === 0xe1
    if (!isApp0 && !isApp1) {
      parts.push(jpeg.subarray(offset, segmentEnd))
    }

    offset = segmentEnd
  }

  return concatUint8(parts)
}

export function injectXmpIntoJpeg(jpeg: Uint8Array, fields: XmpFields): Uint8Array {
  const cleaned = stripJpegMetadata(jpeg)
  const packet = buildXmpPacket(fields)
  const xmpSegment = createApp1XmpSegment(packet)
  const segments: Uint8Array[] = [cleaned.subarray(0, 2)]
  if (fields.gps) {
    segments.push(createExifGpsApp1(fields.gps))
  }
  segments.push(xmpSegment, cleaned.subarray(2))
  return concatUint8(segments)
}

export function extractXmpPacket(jpeg: Uint8Array): string | null {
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
    const segmentEnd = offset + 2 + length
    if (length < 2 || segmentEnd > jpeg.length) break

    if (marker === 0xe1) {
      const payload = jpeg.subarray(offset + 4, segmentEnd)
      const asText = new TextDecoder('utf-8').decode(payload)
      if (asText.startsWith(XMP_NS)) {
        return asText.slice(XMP_NS.length + 1)
      }
    }

    offset = segmentEnd
  }

  return null
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

export function parseXmpFields(packet: string): Partial<XmpFields> & {
  gpsLatitude?: string
  gpsLongitude?: string
} {
  const pickAlt = (tag: string): string | undefined => {
    const re = new RegExp(
      `<dc:${tag}>\\s*<rdf:Alt>\\s*<rdf:li[^>]*>([\\s\\S]*?)</rdf:li>`,
      'i',
    )
    const m = packet.match(re)
    return m ? unescapeXml(m[1]) : undefined
  }

  const pickBagFirst = (tag: string): string | undefined => {
    const re = new RegExp(
      `<dc:${tag}>\\s*<rdf:Bag>\\s*<rdf:li[^>]*>([\\s\\S]*?)</rdf:li>`,
      'i',
    )
    const m = packet.match(re)
    return m ? unescapeXml(m[1]) : undefined
  }

  const subjects: string[] = []
  const bag = packet.match(/<dc:subject>\s*<rdf:Bag>([\s\S]*?)<\/rdf:Bag>/i)
  if (bag) {
    const li = bag[1].matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/gi)
    for (const match of li) subjects.push(unescapeXml(match[1]))
  }

  const gpsLat = packet.match(/exif:GPSLatitude="([^"]+)"/i)?.[1]
  const gpsLon = packet.match(/exif:GPSLongitude="([^"]+)"/i)?.[1]

  return {
    title: pickAlt('title'),
    description: pickAlt('description'),
    language: pickBagFirst('language'),
    relation: pickBagFirst('relation'),
    subjects,
    gpsLatitude: gpsLat ? unescapeXml(gpsLat) : undefined,
    gpsLongitude: gpsLon ? unescapeXml(gpsLon) : undefined,
  }
}
