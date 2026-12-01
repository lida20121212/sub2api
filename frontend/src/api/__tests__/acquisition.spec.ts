import { beforeEach, describe, expect, it, vi } from 'vitest'
const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }))
vi.mock('@/api/client', () => ({ apiClient: { post, get } }))
import { register } from '@/api/auth'
import { getAcquisitionStats } from '@/api/admin/acquisition'
import { captureAcquisitionToken, clearAcquisitionToken } from '@/utils/acquisition'

describe('acquisition API boundaries', () => {
  beforeEach(() => { post.mockReset(); get.mockReset(); clearAcquisitionToken(); localStorage.clear() })
  it('sends valid attribution only with registration, retains affiliate/promo fields and clears after success', async () => {
    captureAcquisitionToken('a'.repeat(64))
    post.mockResolvedValue({ data: { access_token: 'test-access', user: { id: 1 } } })
    await register({ email: 'a@example.com', password: 'password', aff_code: 'AFF', promo_code: 'PROMO' })
    expect(post).toHaveBeenCalledWith('/auth/register', expect.objectContaining({ attribution_token: 'a'.repeat(64), aff_code: 'AFF', promo_code: 'PROMO' }))
    post.mockClear()
    await register({ email: 'b@example.com', password: 'password', attribution_token: 'invalid' })
    expect(post.mock.calls[0][1]).not.toHaveProperty('attribution_token')
  })
  it('keeps the valid handoff after a failed registration for retry', async () => {
    captureAcquisitionToken('b'.repeat(64)); post.mockRejectedValue(new Error('retry'))
    await expect(register({ email: 'a@example.com', password: 'password' })).rejects.toThrow('retry')
    post.mockResolvedValue({ data: { access_token: 'test-access', user: { id: 1 } } })
    await register({ email: 'a@example.com', password: 'password' })
    expect(post.mock.calls[1][1].attribution_token).toBe('b'.repeat(64))
  })
  it('reads backend statistics without emitting client-side payment events', async () => {
    const totals = { visits: 10, register_click_visits: 3, registrations: 3, registered_visits: 2, paying_users: 2, paying_visits: 1, completed_orders: 2, credited_balance_usd: 12 }
    const response = { start_date: '2026-11-01', end_date: '2026-11-30', timezone: 'UTC', attribution_days: 30, cohort: 'first_visit', totals, rows: [], unattributed_registrations: 1 }
    get.mockResolvedValue({ data: response })
    const signal = new AbortController().signal
    expect(await getAcquisitionStats({ start_date: response.start_date, end_date: response.end_date, timezone: 'UTC' }, signal)).toEqual(response)
    expect(get).toHaveBeenCalledWith('/admin/acquisition/stats', { params: { start_date: response.start_date, end_date: response.end_date, timezone: 'UTC' }, signal })
    expect(post).not.toHaveBeenCalled()
  })
})