import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import './App.css'
import {
  formatBytes,
  isAcceptedImageFile,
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

type PreparedState = ProcessResult & {
  filename: string
  title: string
  description: string
}

export default function App() {
  const fileInputId = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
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

  const [suggestedLocation, setSuggestedLocation] = useState<string | null>(null)
  const [mapsError, setMapsError] = useState<string | null>(null)
  const [validatedMapsUrl, setValidatedMapsUrl] = useState<string | null>(null)

  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [processError, setProcessError] = useState<string | null>(null)
  const [prepared, setPrepared] = useState<PreparedState | null>(null)
  const [stale, setStale] = useState(false)

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  useEffect(() => {
    if (!service.trim() || !location.trim()) {
      if (!metaTouched.title) setTitle('')
      if (!metaTouched.description) setDescription('')
      return
    }
    if (!metaTouched.title) {
      setTitle(buildDefaultTitle(service, location))
    }
    if (!metaTouched.description) {
      setDescription(buildDefaultDescription(service, location, clinicName))
    }
  }, [service, location, clinicName, metaTouched])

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
  }, [mapsUrl, locationTouched, location])

  const filename = useMemo(() => {
    if (!service.trim() || !location.trim()) return ''
    return buildOutputFilename(service, location)
  }, [service, location])

  const markDirty = () => {
    if (prepared) setStale(true)
  }

  const assignFile = (next: File | null) => {
    setFileError(null)
    setProcessError(null)
    if (!next) {
      setFile(null)
      markDirty()
      return
    }
    if (!isAcceptedImageFile(next)) {
      setFileError('Поддерживаются только JPEG, PNG и WebP')
      return
    }
    setFile(next)
    setPrepared(null)
    setStale(false)
    setProcessError(null)
  }

  const onFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const next = e.target.files?.[0] ?? null
    assignFile(next)
    e.target.value = ''
  }

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragActive(false)
    const next = e.dataTransfer.files?.[0] ?? null
    assignFile(next)
  }

  const canSubmit =
    !!file &&
    service.trim().length > 0 &&
    location.trim().length > 0 &&
    !!validatedMapsUrl &&
    !mapsError &&
    title.trim().length > 0 &&
    description.trim().length > 0 &&
    !!filename &&
    !busy

  const handlePrepare = async () => {
    if (!file || !validatedMapsUrl || !filename) return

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
        },
        (p) => setProgress(p.stage),
      )

      setPrepared({
        ...result,
        filename,
        title: title.trim(),
        description: description.trim(),
      })
      setStale(false)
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

  return (
    <div className="app">
      <header className="hero">
        <h1>Подготовка фото для стоматологии</h1>
        <p>
          Загрузите снимок, укажите услугу и локацию клиники — получите JPEG до 1&nbsp;МБ
          с русскими метаданными и понятным именем файла.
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
            {!suggestedLocation && validatedMapsUrl && !location.trim() && (
              <p className="hint">
                В ссылке нет явного названия локации — введите его вручную (короткие ссылки
                работают без сети).
              </p>
            )}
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
              Файл готов к скачиванию.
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
              <button type="button" className="btn btn-primary" onClick={handleDownload}>
                Скачать JPEG
              </button>
            </div>
          )}

          {prepared && stale && (
            <div className="notice notice-warning">
              Данные изменились. Подготовьте фото заново, чтобы не скачать предыдущую версию.
            </div>
          )}
        </section>

        <aside className="panel panel-preview" aria-label="Предпросмотр">
          <h2>Предпросмотр</h2>
          <div className="preview-frame">
            {previewUrl ? (
              <img src={previewUrl} alt="Предпросмотр загруженного фото" />
            ) : (
              <div className="preview-placeholder">Здесь появится загруженное фото</div>
            )}
          </div>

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
