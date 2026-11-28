# Подготовка фото для стоматологии

Локальный веб-инструмент для маркетолога стоматологической клиники: загружаете фото, указываете услугу и локацию — получаете JPEG до 1 МБ с русскими XMP-метаданными и именем вида `usluga-lokatsiya.jpg`.

Обработка полностью в браузере. Сервер, регистрация и API-ключи не нужны.

## Запуск

```bash
npm install
npm run dev
```

Откройте адрес из терминала (обычно http://localhost:5173).

Сборка и просмотр production-версии:

```bash
npm run build
npm run preview
```

## Проверки

```bash
npm run test:verify   # транслит, шаблоны, Яндекс-ссылки, XMP
npm run test:e2e      # полный сценарий в Chromium (нужен playwright)
```

## Где менять шаблоны заголовка и описания

Файл [`src/utils/templates.ts`](src/utils/templates.ts):

- `buildDefaultTitle` — шаблон `dc:title`
- `buildDefaultDescription` — шаблон `dc:description` (с учётом названия клиники)
- `buildKeywords` — ключевые слова `dc:subject`
