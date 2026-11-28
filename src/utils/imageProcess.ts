import { injectXmpIntoJpeg, type XmpFields } from './xmp'
import {
  DEFAULT_COLOR,
  isNeutralColor,
  renderCorrectedCanvas,
  type ColorCorrection,
} from './colorCorrect'

export const MAX_OUTPUT_BYTES = 1_000_000

const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export type ProcessProgress = {
  stage: string
}

export type ProcessOptions = {
  square: boolean
  color: ColorCorrection
}

export type ProcessResult = {
  blob: Blob
  width: number
  height: number
  bytes: number
  quality: number
  scale: number
}

export function isAcceptedImageFile(file: File): boolean {
  if (ACCEPTED_TYPES.has(file.type)) return true
  const name = file.name.toLowerCase()
  return /\.(jpe?g|png|webp)$/.test(name)
}

export async function loadBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, {
      imageOrientation: 'from-image',
    })
  } catch {
    const url = URL.createObjectURL(file)
    try {
      const img = await loadHtmlImage(url)
      return await createImageBitmap(img)
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Не удалось прочитать изображение. Выберите другой файл.'))
    img.src = url
  })
}

/** Базовый кадр: ориентация учтена, прозрачность на белом, опционально центр-квадрат. */
export function drawBaseCanvas(
  source: ImageBitmap | HTMLImageElement,
  square: boolean,
): HTMLCanvasElement {
  const srcW = 'width' in source ? source.width : (source as HTMLImageElement).naturalWidth
  const srcH = 'height' in source ? source.height : (source as HTMLImageElement).naturalHeight

  let sx = 0
  let sy = 0
  let sw = srcW
  let sh = srcH

  if (square) {
    const side = Math.min(srcW, srcH)
    sx = Math.floor((srcW - side) / 2)
    sy = Math.floor((srcH - side) / 2)
    sw = side
    sh = side
  }

  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!ctx) throw new Error('Canvas не поддерживается в этом браузере')

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, sw, sh)
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh)
  return canvas
}

function scaleCanvas(source: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('Canvas не поддерживается')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(source, 0, 0, width, height)
  return canvas
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Не удалось закодировать JPEG'))
          return
        }
        resolve(blob)
      },
      'image/jpeg',
      quality,
    )
  })
}

async function blobToUint8(blob: Blob): Promise<Uint8Array> {
  const buffer = await blob.arrayBuffer()
  return new Uint8Array(buffer)
}

/**
 * Кодирует изображение в JPEG ≤ 1 МБ с XMP (+ EXIF GPS).
 * Сначала квадрат/кадр → цветокоррекция → сжатие.
 */
export async function processPhotoToJpeg(
  file: File,
  xmp: XmpFields,
  options: ProcessOptions = { square: false, color: DEFAULT_COLOR },
  onProgress?: (p: ProcessProgress) => void,
): Promise<ProcessResult> {
  onProgress?.({ stage: 'Загрузка изображения…' })

  let bitmap: ImageBitmap
  try {
    bitmap = await loadBitmap(file)
  } catch {
    throw new Error(
      'Не удалось открыть фото. Файл повреждён или разрешение слишком велико для браузера. Выберите другой файл.',
    )
  }

  try {
    onProgress?.({ stage: options.square ? 'Квадратный кадр…' : 'Подготовка кадра…' })
    const base = drawBaseCanvas(bitmap, options.square)
    const srcW = base.width
    const srcH = base.height
    if (srcW < 1 || srcH < 1) {
      throw new Error('Изображение пустое или повреждено. Выберите другой файл.')
    }

    onProgress?.({
      stage: isNeutralColor(options.color) ? 'Без цветокоррекции…' : 'Цветокоррекция…',
    })
    const corrected = renderCorrectedCanvas(base, options.color)

    const scaleSteps = buildScaleSteps(srcW, srcH)
    const qualitySteps = [0.92, 0.88, 0.84, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5, 0.45, 0.4]

    for (const scale of scaleSteps) {
      const width = Math.max(1, Math.round(srcW * scale))
      const height = Math.max(1, Math.round(srcH * scale))

      onProgress?.({
        stage:
          scale === 1
            ? 'Кодирование в исходном разрешении…'
            : `Уменьшение до ${width}×${height} и сжатие…`,
      })

      let canvas: HTMLCanvasElement
      try {
        canvas = scale === 1 ? corrected : scaleCanvas(corrected, width, height)
      } catch {
        continue
      }

      for (const quality of qualitySteps) {
        const jpegBlob = await canvasToJpegBlob(canvas, quality)
        const jpegBytes = await blobToUint8(jpegBlob)

        let withMeta: Uint8Array
        try {
          withMeta = injectXmpIntoJpeg(jpegBytes, xmp)
        } catch (err) {
          throw err instanceof Error ? err : new Error('Ошибка записи метаданных')
        }

        if (withMeta.byteLength <= MAX_OUTPUT_BYTES) {
          const outBlob = new Blob([withMeta], { type: 'image/jpeg' })
          if (outBlob.size > MAX_OUTPUT_BYTES) continue

          return {
            blob: outBlob,
            width,
            height,
            bytes: outBlob.size,
            quality,
            scale,
          }
        }
      }
    }

    throw new Error(
      'Не удалось уложиться в 1 МБ даже после сжатия. Попробуйте другое фото меньшего размера.',
    )
  } finally {
    bitmap.close()
  }
}

function buildScaleSteps(width: number, height: number): number[] {
  const maxSide = Math.max(width, height)
  const startScale = maxSide > 6000 ? 6000 / maxSide : 1
  const steps: number[] = []
  for (let s = startScale; s >= 0.2; s *= 0.85) {
    steps.push(Number(s.toFixed(4)))
    if (Math.round(width * s) < 320 && Math.round(height * s) < 320) break
  }
  const unique = [...new Set(steps)]
  if (!unique.includes(0.35)) unique.push(0.35)
  if (!unique.includes(0.25)) unique.push(0.25)
  return unique.sort((a, b) => b - a)
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
