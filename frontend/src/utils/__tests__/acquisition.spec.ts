import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acquisitionPendingData, acquisitionRegistrationPayload, ATTRIBUTION_TTL_MS, captureAcquisitionToken, clearAcquisitionToken, restoreAcquisitionToken } from '@/utils/acquisition'

describe('registration acquisition handoff', () => {
  beforeEach(() => { clearAcquisitionToken(); sessionStorage.clear(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-30T12:00:00Z')) })
  afterEach(() => { vi.restoreAllMocks(); clearAcquisitionToken(); vi.useRealTimers() })
  it('keeps the first valid token through refresh without extending its deadline', async () => {
    captureAcquisitionToken('a'.repeat(64))
    const pending = acquisitionPendingData()
    expect(pending.attribution_expires_at).toBe(Date.now() + ATTRIBUTION_TTL_MS)
    vi.advanceTimersByTime(1000)
    captureAcquisitionToken('b'.repeat(64))
    expect(acquisitionPendingData()).toEqual(pending)
    vi.resetModules()
    const refreshed = await import('@/utils/acquisition')
    expect(refreshed.acquisitionRegistrationPayload()).toEqual({ attribution_token: 'a'.repeat(64) })
    vi.advanceTimersByTime(ATTRIBUTION_TTL_MS)
    expect(acquisitionRegistrationPayload()).toEqual({})
  })
  it.each(['bad', 'A'.repeat(64), 'a'.repeat(63), ['a'.repeat(64)], null])('ignores malformed URL tokens: %j', token => {
    captureAcquisitionToken(token)
    expect(acquisitionPendingData()).toEqual({})
  })
  it('restores valid verification-page metadata but rejects stale or forged expiry', () => {
    restoreAcquisitionToken('c'.repeat(64), Date.now() - 1)
    expect(acquisitionRegistrationPayload()).toEqual({})
    restoreAcquisitionToken('c'.repeat(64), Date.now() + ATTRIBUTION_TTL_MS + 1)
    expect(acquisitionRegistrationPayload()).toEqual({})
    restoreAcquisitionToken('c'.repeat(64), Date.now() + 60000)
    expect(acquisitionRegistrationPayload()).toEqual({ attribution_token: 'c'.repeat(64) })
    clearAcquisitionToken()
    expect(acquisitionRegistrationPayload()).toEqual({})
  })
  it('does not prevent registration when browser storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(() => captureAcquisitionToken('d'.repeat(64))).not.toThrow()
    expect(acquisitionRegistrationPayload()).toEqual({ attribution_token: 'd'.repeat(64) })
  })
  it('drops corrupted storage without sending its contents', () => {
    sessionStorage.setItem('sub2api_acquisition', '{invalid')
    expect(acquisitionRegistrationPayload()).toEqual({})
    expect(sessionStorage.getItem('sub2api_acquisition')).toBeNull()
  })
  it('honors Do Not Track instead of attaching a saved visit to registration', () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'doNotTrack')
    captureAcquisitionToken('e'.repeat(64))
    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '1' })
    try {
      expect(acquisitionRegistrationPayload()).toEqual({})
      captureAcquisitionToken('f'.repeat(64))
      expect(sessionStorage.getItem('sub2api_acquisition')).toBeNull()
    } finally {
      if (original) Object.defineProperty(navigator, 'doNotTrack', original)
      else Reflect.deleteProperty(navigator, 'doNotTrack')
    }
  })

})