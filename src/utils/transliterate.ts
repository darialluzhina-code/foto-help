/** Единая таблица транслитерации кириллицы → латиница. */
const CYRILLIC_MAP: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
}

/**
 * Преобразует произвольный текст в slug для имени файла:
 * нижний регистр, цифры, одиночные дефисы между словами.
 * Убирает кавычки, скобки, знаки препинания, повторные и крайние дефисы.
 */
export function toFilenameSlug(text: string): string {
  let result = ''

  for (const char of text.normalize('NFC')) {
    const lower = char.toLowerCase()
    if (Object.prototype.hasOwnProperty.call(CYRILLIC_MAP, lower)) {
      result += CYRILLIC_MAP[lower]
    } else if (/[a-z0-9]/i.test(char)) {
      result += lower
    } else {
      result += '-'
    }
  }

  return result.replace(/-+/g, '-').replace(/^-|-$/g, '')
}

export function buildOutputFilename(service: string, location: string): string {
  const serviceSlug = toFilenameSlug(service.trim())
  const locationSlug = toFilenameSlug(location.trim())
  if (!serviceSlug || !locationSlug) return ''
  return `${serviceSlug}-${locationSlug}.jpg`
}
