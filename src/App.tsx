import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import './App.css'
import {
  drawBaseCanvas,
  formatBytes,
  isAcceptedImageFile,
  loadBitmap,
  processPhotoToJpeg,
  triggerDownload,
  type ProcessResult,
} from './utils/imageProcess'
import { buildOutputFilename } from './utils/transliterate'
import {
  buildDefaultDescription,
  buildDefaultTitle,
  buildKeywords,
} from './utils/templates'
import { validateYandexMapsUrl } from './utils/yandexMaps'
import {
  DEFAULT_COLOR,
  isNeutralColor,
  renderCorrectedCanvas,
  type ColorCorrection,
} from './utils/colorCorrect'
import { formatCoords, isValidCoords, type GeoCoords } from './utils/gps'

type PreparedState = ProcessResult & {
  filename: string
  title: string
  description: string
  previewUrl: string
}

const PREVIEW_MAX = 1200

export default function App() {
  const fileInputId = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const bitmapRef = useRef<ImageBitmap | null>(null)

  const [file, setFile] = useState<File | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)

  const [service, setService] = useState('')
  const [mapsUrl, setMapsUrl] = useState('')
  const [location, setLocation] = useState('')
  const [locationTouched, setLocationTouched] = useState(false)
  const [clinicName, setClinicName] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [metaTouched, setMetaTouched] = useState({ title: false, description: false })

  const [latStr, setLatStr] = useState('')
  const [lonStr, setLonStr] = useState('')
  const [gpsTouched, setGpsTouched] = useState(false)

  const [suggestedLocation, setSuggestedLocation] = useState<string | null>(null)
  const [mapsError, setMapsError] = useState<string | null>(null)
  const [validatedMapsUrl, setValidatedMapsUrl] = useState<string | null>(null)

  const [square, setSquare] = useState(false)
  const [color, setColor] = useState<ColorCorrection>(DEFAULT_COLOR)
  const [showOriginal, setShowOriginal] = useState(false)
  const [livePreviewUrl, setLivePreviewUrl] = useState<string | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)

  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [processError, setProcessError] = useState<string | null>(null)
  const [prepared, setPrepared] = useState<PreparedState | null>(null)
  const [stale, setStale] = useState(false)
  const [resultZoom, setResultZoom] = useState<'fit' | '100'>('fit')
  const [sessionReady, setSessionReady] = useState(false)

  const coords = useMemo((): GeoCoords | null => {
    const latitude = Number(latStr.replace(',', '.'))
    const longitude = Number(lonStr.replace(',', '.'))
    const value = { latitude, longitude }
    return isValidCoords(value) ? value : null
  }, [latStr, lonStr])

  const filename = useMemo(() => {
    if (!service.trim() || !location.trim()) return ''
    return buildOutputFilename(service, location)
  }, [service, location])

  const markDirty = useCallback(() => {
    setStale(true)
  }, [])

  // Метаданные title/description
  useEffect(() => {
    if (!service.trim() || !location.trim()) {
      if (!metaTouched.title) setTitle('')
      if (!metaTouched.description) setDescription('')
      return
    }
    if (!metaTouched.title) setTitle(buildDefaultTitle(service, location))
    if (!metaTouched.description) {
      setDescription(buildDefaultDescription(service, location, clinicName))
    }
  }, [service, location, clinicName, metaTouched])

  // Яндекс Карты → локация + GPS
  useEffect(() => {
    if (!mapsUrl.trim()) {
      setMapsError(null)
      setValidatedMapsUrl(null)
      setSuggestedLocation(null)
      return
    }

    const result = validateYandexMapsUrl(mapsUrl)
    if (!result.ok) {
      setMapsError(result.error)
      setValidatedMapsUrl(null)
      setSuggestedLocation(null)
      return
    }

    setMapsError(null)
    setValidatedMapsUrl(result.url)
    setSuggestedLocation(result.suggestedLocation)

    if (result.suggestedLocation && !locationTouched && !location.trim()) {
      setLocation(result.suggestedLocation)
    }

    if (result.coords && !gpsTouched) {
      setLatStr(result.coords.latitude.toFixed(6))
      setLonStr(result.coords.longitude.toFixed(6))
    }
  }, [mapsUrl, locationTouched, location, gpsTouched])

  // Живой предпросмотр от оригинала
  useEffect(() => {
    let cancelled = false
    let objectUrl: string | null = null

    async function rebuild() {
      const bitmap = bitmapRef.current
      if (!bitmap) {
        setLivePreviewUrl(null)
        return
      }
      setPreviewBusy(true)
      try {
        const base = drawBaseCanvas(bitmap, square)
        const maxSide = Math.max(base.width, base.height)
        let working = base
        if (maxSide > PREVIEW_MAX) {
          const scale = PREVIEW_MAX / maxSide
          const c = document.createElement('canvas')
          c.width = Math.max(1, Math.round(base.width * scale))
          c.height = Math.max(1, Math.round(base.height * scale))
          const ctx = c.getContext('2d')
          if (!ctx) throw new Error('canvas')
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, c.width, c.height)
          ctx.drawImage(base, 0, 0, c.width, c.height)
          working = c
        }

        const frame = showOriginal ? working : renderCorrectedCanvas(working, color)
        const blob = await new Promise<Blob | null>((resolve) =>
          frame.toBlob(resolve, 'image/jpeg', 0.85),
        )
        if (!blob || cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setLivePreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev)
          return objectUrl
        })
      } catch {
        if (!cancelled) setLivePreviewUrl(null)
      } finally {
        if (!cancelled) setPreviewBusy(false)
      }
    }

    void rebuild()
    return () => {
      cancelled = true
    }
  }, [file, square, color, showOriginal])

  // Очистка prepared preview URL
  useEffect(() => {
    return () => {
      if (prepared?.previewUrl) URL.revokeObjectURL(prepared.previewUrl)
    }
  }, [prepared])

  const releaseBitmap = () => {
    bitmapRef.current?.close()
    bitmapRef.current = null
  }

  const assignFile = async (next: File | null) => {
    setFileError(null)
    setProcessError(null)
    releaseBitmap()
    if (!next) {
      setFile(null)
      setLivePreviewUrl(null)
      markDirty()
      return
    }
    if (!isAcceptedImageFile(next)) {
      setFileError('Поддерживаются только JPEG, PNG и WebP')
      return
    }
    try {
      const bitmap = await loadBitmap(next)
      bitmapRef.current = bitmap
      setFile(next)
      setColor(DEFAULT_COLOR)
      setSquare(false)
      setPrepared((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
        return null
      })
      setStale(false)
      setResultZoom('fit')
      setProcessError(null)
    } catch {
      setFileError(
        'Не удалось открыть фото. Файл повреждён или слишком большой. Выберите другой файл.',
      )
    }
  }

  const onFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const next = e.target.files?.[0] ?? null
    void assignFile(next)
    e.target.value = ''
  }

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragActive(false)
    const next = e.dataTransfer.files?.[0] ?? null
    void assignFile(next)
  }

  const updateColor = (key: keyof ColorCorrection, value: number) => {
    setColor((prev) => ({ ...prev, [key]: value }))
    markDirty()
  }

  const resetColor = () => {
    setColor(DEFAULT_COLOR)
    markDirty()
  }

  const gpsError =
    validatedMapsUrl && !coords
      ? 'Укажите координаты клиники (широту и долготу). Их можно взять из ссылки Яндекс Карт с параметром ll=…'
      : null

  const canSubmit =
    !!file &&
    service.trim().length > 0 &&
    location.trim().length > 0 &&
    !!validatedMapsUrl &&
    !mapsError &&
    !!coords &&
    title.trim().length > 0 &&
    description.trim().length > 0 &&
    !!filename &&
    !busy

  const handlePrepare = async () => {
    if (!file || !validatedMapsUrl || !filename || !coords) return

    setBusy(true)
    setProcessError(null)
    setProgress('Подготовка…')

    try {
      const keywords = buildKeywords(service, location, clinicName)
      const result = await processPhotoToJpeg(
        file,
        {
          title: title.trim(),
          description: description.trim(),
          subjects: keywords,
          language: 'ru-RU',
          relation: validatedMapsUrl,
          gps: coords,
        },
        { square, color },
        (p) => setProgress(p.stage),
      )

      const previewUrl = URL.createObjectURL(result.blob)
      setPrepared((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
        return {
          ...result,
          filename,
          title: title.trim(),
          description: description.trim(),
          previewUrl,
        }
      })
      setStale(false)
      setSessionReady(true)
      setResultZoom('fit')
      setProgress(null)
    } catch (err) {
      setPrepared(null)
      setProcessError(err instanceof Error ? err.message : 'Неизвестная ошибка обработки')
      setProgress(null)
    } finally {
      setBusy(false)
    }
  }

  const handleDownload = () => {
    if (!prepared || stale) return
    triggerDownload(prepared.blob, prepared.filename)
  }

  /** То же место / GPS / клиника — новое фото и услуга. */
  const handleNextPhoto = () => {
    releaseBitmap()
    setFile(null)
    setLivePreviewUrl(null)
    setService('')
    setTitle('')
    setDescription('')
    setMetaTouched({ title: false, description: false })
    setColor(DEFAULT_COLOR)
    setSquare(false)
    setPrepared((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
      return null
    })
    setStale(false)
    setProcessError(null)
    setProgress(null)
    setResultZoom('fit')
    setShowOriginal(false)
  }

  const displayPreview = prepared && !stale ? prepared.previewUrl : livePreviewUrl

  return (
    <div className="app">
      <header className="hero">
        <h1>Подготовка фото для стоматологии</h1>
        <p>
          Загрузите снимок, укажите услугу и локацию клиники — получите JPEG до 1&nbsp;МБ
          с русскими метаданными, GPS и понятным именем файла.
        </p>
      </header>

      <div className="layout">
        <section className="panel" aria-label="Форма подготовки">
          <h2>Данные</h2>

          <div className="field">
            <label htmlFor={fileInputId}>Фотография</label>
            <div
              className={`dropzone${dragActive ? ' is-active' : ''}${file ? ' has-file' : ''}`}
              onDragEnter={(e) => {
                e.preventDefault()
                setDragActive(true)
              }}
              onDragOver={(e) => {
                e.preventDefault()
                setDragActive(true)
              }}
              onDragLeave={(e) => {
                e.preventDefault()
                setDragActive(false)
              }}
              onDrop={onDrop}
            >
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                Выбрать фото
              </button>
              <p>или перетащите файл в эту область</p>
              <p className="formats">Форматы: JPEG, PNG, WebP</p>
              {file && <p className="file-name">{file.name}</p>}
              <input
                ref={fileInputRef}
                id={fileInputId}
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                hidden
                onChange={onFileInput}
              />
            </div>
            {fileError && <p className="error-text">{fileError}</p>}
          </div>

          <div className="field">
            <label htmlFor="service">Услуга</label>
            <input
              id="service"
              value={service}
              placeholder="Профессиональная гигиена зубов"
              required
              onChange={(e) => {
                setService(e.target.value)
                markDirty()
              }}
            />
          </div>

          <div className={`field${mapsError ? ' field-error' : ''}`}>
            <label htmlFor="maps">Ссылка на Яндекс Карты</label>
            <input
              id="maps"
              value={mapsUrl}
              placeholder="https://yandex.ru/maps/-/…"
              required
              inputMode="url"
              autoComplete="off"
              onChange={(e) => {
                setMapsUrl(e.target.value)
                markDirty()
              }}
            />
            <p className="hint">Полные и короткие ссылки Яндекс Карт</p>
            {mapsError && <p className="error-text">{mapsError}</p>}
          </div>

          <div className="field">
            <label htmlFor="location">Локация для имени файла</label>
            <input
              id="location"
              value={location}
              placeholder="Коммунарка"
              required
              onChange={(e) => {
                setLocation(e.target.value)
                setLocationTouched(true)
                markDirty()
              }}
            />
            <p className="hint">
              Как вы называете район, город или метро? Например, Коммунарка, Долгопрудный
              или метро Академическая
            </p>
            {suggestedLocation && suggestedLocation !== location && (
              <div className="suggestion">
                <span>В ссылке указано: «{suggestedLocation}»</span>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setLocation(suggestedLocation)
                    setLocationTouched(true)
                    markDirty()
                  }}
                >
                  Подставить
                </button>
              </div>
            )}
          </div>

          <div className={`field${gpsError ? ' field-error' : ''}`}>
            <span className="field-label">GPS координаты клиники</span>
            <div className="coords-row">
              <label className="sr-only" htmlFor="lat">
                Широта
              </label>
              <input
                id="lat"
                value={latStr}
                placeholder="Широта, напр. 55.755814"
                inputMode="decimal"
                onChange={(e) => {
                  setLatStr(e.target.value)
                  setGpsTouched(true)
                  markDirty()
                }}
              />
              <label className="sr-only" htmlFor="lon">
                Долгота
              </label>
              <input
                id="lon"
                value={lonStr}
                placeholder="Долгота, напр. 37.617635"
                inputMode="decimal"
                onChange={(e) => {
                  setLonStr(e.target.value)
                  setGpsTouched(true)
                  markDirty()
                }}
              />
            </div>
            <p className="hint">
              Подставляются из ссылки с параметром <code>ll=</code>. Для коротких ссылок введите
              вручную — сохраняются в EXIF и XMP итогового JPEG.
            </p>
            {coords && (
              <p className="hint ok-hint">Будет записано: {formatCoords(coords)}</p>
            )}
            {gpsError && <p className="error-text">{gpsError}</p>}
          </div>

          <div className="field">
            <label htmlFor="clinic">Название клиники (необязательно)</label>
            <input
              id="clinic"
              value={clinicName}
              placeholder="Стоматология Пример & Партнёры"
              onChange={(e) => {
                setClinicName(e.target.value)
                markDirty()
              }}
            />
          </div>

          <div className="field">
            <label className="check-label">
              <input
                type="checkbox"
                checked={square}
                onChange={(e) => {
                  setSquare(e.target.checked)
                  markDirty()
                }}
              />
              Сделать квадрат (обрезка по центру)
            </label>
          </div>

          {file && (
            <div className="color-block">
              <h3>Цветокоррекция</h3>
              <p className="hint">
                Необязательно. Все изменения локально в браузере, без авторетуши. При нуле —
                цвета оригинала.
              </p>

              <label className="slider-field">
                <span>
                  Яркость <strong>{color.brightness}</strong>
                </span>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={color.brightness}
                  onChange={(e) => updateColor('brightness', Number(e.target.value))}
                />
              </label>

              <label className="slider-field">
                <span>
                  Контраст <strong>{color.contrast}</strong>
                </span>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={color.contrast}
                  onChange={(e) => updateColor('contrast', Number(e.target.value))}
                />
              </label>

              <label className="slider-field">
                <span>
                  Теплота <strong>{color.warmth}</strong>
                </span>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={color.warmth}
                  onChange={(e) => updateColor('warmth', Number(e.target.value))}
                />
              </label>

              <div className="color-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onPointerDown={() => setShowOriginal(true)}
                  onPointerUp={() => setShowOriginal(false)}
                  onPointerLeave={() => setShowOriginal(false)}
                  onPointerCancel={() => setShowOriginal(false)}
                >
                  Удерживать для сравнения
                </button>
                <button type="button" className="btn btn-ghost" onClick={resetColor}>
                  Сбросить
                </button>
              </div>
              {!isNeutralColor(color) && (
                <p className="hint">Коррекция будет применена при подготовке файла.</p>
              )}
            </div>
          )}

          <div className="field">
            <label htmlFor="title">Заголовок в метаданных</label>
            <input
              id="title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                setMetaTouched((m) => ({ ...m, title: true }))
                markDirty()
              }}
            />
          </div>

          <div className="field">
            <label htmlFor="description">Описание в метаданных</label>
            <textarea
              id="description"
              value={description}
              onChange={(e) => {
                setDescription(e.target.value)
                setMetaTouched((m) => ({ ...m, description: true }))
                markDirty()
              }}
            />
          </div>

          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canSubmit}
              onClick={() => void handlePrepare()}
            >
              {busy ? 'Обработка…' : 'Подготовить фото'}
            </button>
          </div>

          {progress && <div className="notice notice-success">{progress}</div>}
          {processError && <div className="notice notice-error">{processError}</div>}

          {prepared && !stale && (
            <div className="notice notice-success">
              Файл готов. Ниже — итоговый сжатый JPEG (с метаданными).
              <div className="result-stats">
                <div>
                  <strong>
                    {prepared.width}×{prepared.height}
                  </strong>
                  <span>пиксели</span>
                </div>
                <div>
                  <strong>{formatBytes(prepared.bytes)}</strong>
                  <span>вес файла</span>
                </div>
                <div>
                  <strong>{Math.round(prepared.quality * 100)}%</strong>
                  <span>качество JPEG</span>
                </div>
              </div>
              <div className="actions">
                <button type="button" className="btn btn-primary" onClick={handleDownload}>
                  Скачать JPEG
                </button>
                <button type="button" className="btn btn-secondary" onClick={handleNextPhoto}>
                  Ещё фото для этой локации
                </button>
              </div>
            </div>
          )}

          {prepared && stale && (
            <div className="notice notice-warning">
              Данные или цветокоррекция изменились. Подготовьте фото заново, чтобы не скачать
              предыдущую версию.
            </div>
          )}

          {sessionReady && !file && (
            <div className="notice notice-success">
              Локация и GPS сохранены. Загрузите следующее фото и укажите услугу.
            </div>
          )}
        </section>

        <aside className="panel panel-preview" aria-label="Предпросмотр">
          <h2>{prepared && !stale ? 'Итоговый JPEG' : 'Предпросмотр'}</h2>

          {prepared && !stale && (
            <div className="zoom-toggle" role="group" aria-label="Масштаб">
              <button
                type="button"
                className={`btn btn-secondary${resultZoom === 'fit' ? ' is-active' : ''}`}
                onClick={() => setResultZoom('fit')}
              >
                Вписать
              </button>
              <button
                type="button"
                className={`btn btn-secondary${resultZoom === '100' ? ' is-active' : ''}`}
                onClick={() => setResultZoom('100')}
              >
                100%
              </button>
            </div>
          )}

          <div
            className={`preview-frame${prepared && !stale && resultZoom === '100' ? ' is-zoom' : ''}`}
          >
            {displayPreview ? (
              <img
                src={displayPreview}
                alt={prepared && !stale ? 'Итоговый JPEG' : 'Предпросмотр фото'}
                className={
                  prepared && !stale && resultZoom === '100' ? 'preview-100' : 'preview-fit'
                }
              />
            ) : (
              <div className="preview-placeholder">
                {previewBusy ? 'Обновление…' : 'Здесь появится загруженное фото'}
              </div>
            )}
          </div>

          {showOriginal && file && (
            <p className="hint center-hint">Показан оригинал без цветокоррекции</p>
          )}

          <div className="meta-box">
            <div className="meta-item">
              <span className="label">Имя файла</span>
              <div className="value">
                <code>{filename || 'usluga-lokatsiya.jpg'}</code>
              </div>
            </div>
            <div className="meta-item">
              <span className="label">Заголовок</span>
              <div className="value">{title || '—'}</div>
            </div>
            <div className="meta-item">
              <span className="label">Описание</span>
              <div className="value">{description || '—'}</div>
            </div>
            {coords && (
              <div className="meta-item">
                <span className="label">GPS</span>
                <div className="value">{formatCoords(coords)}</div>
              </div>
            )}
            {validatedMapsUrl && (
              <div className="meta-item">
                <span className="label">Ссылка в метаданных</span>
                <div className="value">{validatedMapsUrl}</div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}
