import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AcquisitionStats } from '@/api/admin/acquisition'
const { getStats } = vi.hoisted(() => ({ getStats: vi.fn() }))
vi.mock('@/api/admin/acquisition', () => ({ getAcquisitionStats: getStats }))
vi.mock('@/components/layout/AppLayout.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
import AcquisitionView from '@/views/admin/AcquisitionView.vue'

function fixture(visits = 10): AcquisitionStats {
  return { start_date: '2026-11-01', end_date: '2026-11-30', timezone: 'UTC', attribution_days: 30, cohort: 'first_visit', totals: { visits, register_click_visits: 6, registrations: 8, registered_visits: 2, paying_users: 3, paying_visits: 1, completed_orders: 4, credited_balance_usd: 12 }, rows: [], unattributed_registrations: 9 }
}
describe('AcquisitionView', () => {
  beforeEach(() => getStats.mockReset())
  it('uses backend converting visits, not account/user counts, and only reads statistics', async () => {
    getStats.mockResolvedValue(fixture())
    const wrapper = mount(AcquisitionView)
    await flushPromises()
    expect(wrapper.get('[data-testid="registration-rate"]').text()).toBe('20.0%')
    expect(wrapper.get('[data-testid="paying-rate"]').text()).toBe('10.0%')
    expect(wrapper.text()).toContain('$12.00')
    expect(wrapper.text()).toContain('admin.acquisition.empty')
    expect(getStats.mock.calls[0][0]).toHaveProperty('timezone')
    wrapper.unmount()
  })
  it('shows an em dash for an empty cohort and keeps unattributed users separate', async () => {
    const data = fixture(0)
    getStats.mockResolvedValue(data)
    const wrapper = mount(AcquisitionView)
    await flushPromises()
    expect(wrapper.get('[data-testid="registration-rate"]').text()).toBe('—')
    expect(wrapper.get('[data-testid="paying-rate"]').text()).toBe('—')
    expect(wrapper.get('[data-testid="unattributed"]').text()).toBe('admin.acquisition.unattributed')
    wrapper.unmount()
  })
  it('aborts old requests and refuses a stale response after a newer query', async () => {
    let first!: (data: AcquisitionStats) => void
    let second!: (data: AcquisitionStats) => void
    getStats.mockImplementationOnce(() => new Promise(resolve => { first = resolve }))
    getStats.mockImplementationOnce(() => new Promise(resolve => { second = resolve }))
    const wrapper = mount(AcquisitionView)
    await wrapper.get('form').trigger('submit')
    expect(getStats.mock.calls[0][1].aborted).toBe(true)
    second(fixture(20))
    await flushPromises()
    expect(wrapper.get('[data-testid="registration-rate"]').text()).toBe('10.0%')
    first(fixture(100))
    await flushPromises()
    expect(wrapper.get('[data-testid="registration-rate"]').text()).toBe('10.0%')
    wrapper.unmount()
  })
  it('shows a retryable error and never queries an inverted date range', async () => {
    getStats.mockRejectedValueOnce(new Error('unavailable'))
    const wrapper = mount(AcquisitionView)
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('admin.acquisition.loadError')
    await wrapper.get('[data-testid="start-date"]').setValue('2026-11-30')
    await wrapper.get('[data-testid="end-date"]').setValue('2026-11-01')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('admin.acquisition.invalidRange')
    expect(getStats).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})