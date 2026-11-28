export type ColorCorrection = {
  /** Яркость: −50…50, 0 = без изменений */
  brightness: number
  /** Контраст: −50…50, 0 = без изменений */
  contrast: number
  /** Теплота: −50…50 (холоднее ← 0 → теплее) */
  warmth: number
}

export const DEFAULT_COLOR: ColorCorrection = {
  brightness: 0,
  contrast: 0,
  warmth: 0,
}

export function isNeutralColor(c: ColorCorrection): boolean {
  return c.brightness === 0 && c.contrast === 0 && c.warmth === 0
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v
}

/**
 * Применяет коррекцию к ImageData поверх копии пикселей оригинала.
 * Не накапливает изменения — всегда считайте от исходного кадра.
 */
export function applyColorCorrectionToImageData(
  source: ImageData,
  correction: ColorCorrection,
): ImageData {
  if (isNeutralColor(correction)) {
    return new ImageData(new Uint8ClampedArray(source.data), source.width, source.height)
  }

  const out = new Uint8ClampedArray(source.data.length)
  const src = source.data

  const bShift = correction.brightness * 2.55 // −50…50 → ≈ −127.5…127.5
  const cMapped = correction.contrast * 2.55
  const factor = (259 * (cMapped + 255)) / (255 * (259 - cMapped) || 1)
  const warmth = correction.warmth * 1.8

  for (let i = 0; i < src.length; i += 4) {
    let r = src[i]
    let g = src[i + 1]
    let b = src[i + 2]

    // Контраст
    r = factor * (r - 128) + 128
    g = factor * (g - 128) + 128
    b = factor * (b - 128) + 128

    // Яркость
    r += bShift
    g += bShift
    b += bShift

    // Теплота: больше красного/жёлтого или синего
    r += warmth
    g += warmth * 0.35
    b -= warmth

    out[i] = clampByte(r)
    out[i + 1] = clampByte(g)
    out[i + 2] = clampByte(b)
    out[i + 3] = src[i + 3]
  }

  return new ImageData(out, source.width, source.height)
}

/** Рисует source на canvas с корректным размером и применяет коррекцию. */
export function renderCorrectedCanvas(
  sourceCanvas: HTMLCanvasElement,
  correction: ColorCorrection,
): HTMLCanvasElement {
  const out = document.createElement('canvas')
  out.width = sourceCanvas.width
  out.height = sourceCanvas.height
  const ctx = out.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas не поддерживается')

  if (isNeutralColor(correction)) {
    ctx.drawImage(sourceCanvas, 0, 0)
    return out
  }

  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true })
  if (!srcCtx) throw new Error('Canvas не поддерживается')
  const imageData = srcCtx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height)
  const corrected = applyColorCorrectionToImageData(imageData, correction)
  ctx.putImageData(corrected, 0, 0)
  return out
}
