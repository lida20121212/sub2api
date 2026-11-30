import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSupportStore } from '../support'
const get = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ apiClient: { get } }))

beforeEach(() => { setActivePinia(createPinia()); get.mockReset(); localStorage.clear() })

describe('private support contact', () => {
  it('requires a server eligibility response and ignores public/client cached grants', async () => {
    localStorage.setItem('auth_user', JSON.stringify({ id: 1, balance: 1000, contact_info: 'cached-contact' }))
    const store = useSupportStore()
    expect(store.contactInfo).toBe('')
    get.mockResolvedValue({ data: { eligible: false, contact_info: 'must-not-display' } })
    await store.refresh('token', 1)
    expect(store.contactInfo).toBe('')
    get.mockResolvedValue({ data: { eligible: true, contact_info: 'private-test-contact' } })
    await store.refresh('token', 1)
    expect(get).toHaveBeenCalledWith('/user/support-contact')
    expect(store.contactInfo).toBe('private-test-contact')
    expect(localStorage.getItem('support_contact')).toBeNull()
    get.mockRejectedValue({ status: 401 })
    await store.refresh('token', 1)
    expect(store.contactInfo).toBe('')
    expect(store.eligible).toBe(false)
  })

  it('discards a late response after logout', async () => {
    let resolve!: (value: unknown) => void
    get.mockReturnValue(new Promise(r => { resolve = r }))
    const store = useSupportStore()
    const request = store.refresh('old-token', 1)
    store.clear()
    resolve({ data: { eligible: true, contact_info: 'old-user-contact' } })
    await request
    expect(store.contactInfo).toBe('')
  })

  it('clears on account change and discards the old account response', async () => {
    let resolve!: (value: unknown) => void
    get.mockResolvedValueOnce({ data: { eligible: true, contact_info: 'first-account' } })
    const store = useSupportStore()
    await store.refresh('token-1', 1)
    get.mockReturnValueOnce(new Promise(r => { resolve = r }))
    const oldRequest = store.refresh('token-1', 1)
    get.mockResolvedValueOnce({ data: { eligible: false, contact_info: '' } })
    await store.refresh('token-2', 2)
    expect(store.contactInfo).toBe('')
    resolve({ data: { eligible: true, contact_info: 'first-account' } })
    await oldRequest
    expect(store.contactInfo).toBe('')
  })
})
