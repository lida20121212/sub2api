export function acquisitionConversion(convertedVisits: number, visits: number): string {
  if (!Number.isFinite(visits) || visits <= 0 || !Number.isFinite(convertedVisits)) return '—'
  return `${((convertedVisits / visits) * 100).toFixed(1)}%`
}
export function defaultAcquisitionRange(now = new Date()): { start_date: string; end_date: string } {
  const date = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  const start = new Date(now)
  start.setDate(start.getDate() - 29)
  return { start_date: date(start), end_date: date(now) }
}
export function browserAcquisitionTimezone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' }
}