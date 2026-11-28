/**
 * Шаблоны заголовка и описания метаданных.
 * Меняйте текст здесь — UI и XMP берут значения из этих функций.
 */

export function buildDefaultTitle(service: string, location: string): string {
  return `${service.trim()} — ${location.trim()}`
}

export function buildDefaultDescription(
  service: string,
  location: string,
  clinicName?: string,
): string {
  const servicePart = `Стоматологическая услуга „${service.trim()}“.`
  const locationPart = `Локация клиники — ${location.trim()}`

  if (clinicName?.trim()) {
    return `${servicePart} Клиника — ${clinicName.trim()}. ${locationPart}`
  }

  return `${servicePart} ${locationPart}`
}

export function buildKeywords(
  service: string,
  location: string,
  clinicName?: string,
): string[] {
  const items = [service.trim(), location.trim(), 'стоматология']
  if (clinicName?.trim()) items.push(clinicName.trim())

  const seen = new Set<string>()
  const unique: string[] = []
  for (const item of items) {
    const key = item.toLowerCase()
    if (!item || seen.has(key)) continue
    seen.add(key)
    unique.push(item)
  }
  return unique
}
