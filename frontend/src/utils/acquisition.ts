/** First-touch handoff for ordinary email registration. Never log this token. */
const STORAGE_KEY = 'sub2api_acquisition'
export const ATTRIBUTION_TTL_MS = 30 * 24 * 60 * 60 * 1000
interface AcquisitionRecord { token: string; expiresAt: number }
let memoryFallback: AcquisitionRecord | null = null

export function isAcquisitionToken(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}
function acquisitionEnabled(): boolean {
  const dnt = navigator.doNotTrack || (window as Window & { doNotTrack?: string }).doNotTrack
  return dnt !== '1' && dnt !== 'yes'
}
function validRecord(value: unknown): value is AcquisitionRecord {
  if (!value || typeof value !== 'object') return false
  const record = value as Partial<AcquisitionRecord>
  return isAcquisitionToken(record.token) && typeof record.expiresAt === 'number' && Number.isFinite(record.expiresAt) && record.expiresAt > Date.now() && record.expiresAt <= Date.now() + ATTRIBUTION_TTL_MS
}
export function clearAcquisitionToken(): void {
  memoryFallback = null
  try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* Registration still works without storage. */ }
}
function readRecord(): AcquisitionRecord | null {
  if (!acquisitionEnabled()) { clearAcquisitionToken(); return null }
  let raw: string | null
  try { raw = sessionStorage.getItem(STORAGE_KEY) } catch {
    return validRecord(memoryFallback) ? memoryFallback : null
  }
  try {
    const record: unknown = raw ? JSON.parse(raw) : null
    if (validRecord(record)) return record
  } catch { /* Corrupt storage is ignored and removed. */ }
  clearAcquisitionToken()
  return null
}
function saveRecord(record: AcquisitionRecord): void {
  memoryFallback = record
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(record)) } catch { /* Best-effort handoff. */ }
}
export function captureAcquisitionToken(value: unknown): void {
  if (!acquisitionEnabled() || !isAcquisitionToken(value) || readRecord()) return
  saveRecord({ token: value, expiresAt: Date.now() + ATTRIBUTION_TTL_MS })
}
export function restoreAcquisitionToken(token: unknown, expiresAt: unknown): void {
  const record = { token, expiresAt }
  if (acquisitionEnabled() && !readRecord() && validRecord(record)) saveRecord(record)
}
export function acquisitionRegistrationPayload(): { attribution_token?: string } {
  const record = readRecord()
  return record ? { attribution_token: record.token } : {}
}
export function acquisitionPendingData(): { attribution_token?: string; attribution_expires_at?: number } {
  const record = readRecord()
  return record ? { attribution_token: record.token, attribution_expires_at: record.expiresAt } : {}
}