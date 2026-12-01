import { describe, expect, it } from 'vitest'
import { acquisitionConversion, defaultAcquisitionRange } from '@/utils/acquisitionStats'

describe('acquisition metric semantics', () => {
  it('uses converting visit records as numerator and leaves zero denominators empty', () => {
    expect(acquisitionConversion(2, 10)).toBe('20.0%')
    expect(acquisitionConversion(1, 10)).toBe('10.0%')
    expect(acquisitionConversion(0, 0)).toBe('—')
    expect(acquisitionConversion(2, 0)).toBe('—')
  })
  it('defaults to 30 inclusive calendar dates without shifting to a UTC date', () => {
    const now = new Date(2026, 10, 30, 0, 10)
    expect(defaultAcquisitionRange(now)).toEqual({ start_date: '2026-11-01', end_date: '2026-11-30' })
    expect(now.getDate()).toBe(30)
  })
})