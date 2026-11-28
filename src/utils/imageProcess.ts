import { injectXmpIntoJpeg, type XmpFields } from './xmp'

export const MAX_OUTPUT_BYTES = 1_000_000

const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export type ProcessProgress = {
  stage: string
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

async function loadBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, {
      imageOrientation: 'from-image',
    })
  } catch {
    // fallback через HTMLImageElement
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

function drawToCanvas(
  source: ImageBitmap | HTMLImageElement,
  width: number,
  height: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('Canvas не поддерживается в этом браузере')

  // Белый фон для прозрачных PNG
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
 * Кодирует изображение в JPEG ≤ 1 МБ с XMP.
 * 1) исходное разрешение, высокое качество
 * 2) подбор качества
 * 3) уменьшение разрешения и повтор
 */
export async function processPhotoToJpeg(
  file: File,
  xmp: XmpFields,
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

  const srcW = bitmap.width
  const srcH = bitmap.height
  if (srcW < 1 || srcH < 1) {
    bitmap.close()
    throw new Error('Изображение пустое или повреждено. Выберите другой файл.')
  }

  // Не увеличиваем маленькие фото; масштабы только ≤ 1
  const scaleSteps = buildScaleSteps(srcW, srcH)
  const qualitySteps = [0.92, 0.88, 0.84, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5, 0.45, 0.4]

  try {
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
        canvas = drawToCanvas(bitmap, width, height)
      } catch {
        // Слишком большое для canvas — пробуем меньший масштаб
        continue
      }

      for (const quality of qualitySteps) {
        // При уменьшенном разрешении не начинаем с чрезмерно низкого качества сразу:
        // идём по всему списку, но для scale < 1 можно стартовать чуть выше — уже ок.
        const jpegBlob = await canvasToJpegBlob(canvas, quality)
        const jpegBytes = await blobToUint8(jpegBlob)

        let withXmp: Uint8Array
        try {
          withXmp = injectXmpIntoJpeg(jpegBytes, xmp)
        } catch (err) {
          throw err instanceof Error ? err : new Error('Ошибка записи метаданных')
        }

        if (withXmp.byteLength <= MAX_OUTPUT_BYTES) {
          const outBlob = new Blob([withXmp], { type: 'image/jpeg' })
          // Повторная проверка именно того Blob, который скачает пользователь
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
  } finally {
    bitmap.close()
  }

  throw new Error(
    'Не удалось уложиться в 1 МБ даже после сжатия. Попробуйте другое фото меньшего размера.',
  )
}

function buildScaleSteps(width: number, height: number): number[] {
  const maxSide = Math.max(width, height)
  // Ограничиваем стартовый размер для очень больших снимков (лимит canvas ~16k, но память раньше)
  const startScale = maxSide > 6000 ? 6000 / maxSide : 1
  const steps: number[] = []
  for (let s = startScale; s >= 0.2; s *= 0.85) {
    steps.push(Number(s.toFixed(4)))
    if (s === startScale && startScale < 1) {
      // уже добавили
    }
    if (Math.round(width * s) < 320 && Math.round(height * s) < 320) break
  }
  // гарантируем уникальность и наличие финальных шагов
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
