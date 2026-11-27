import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import CryptoPaymentDetails from '../CryptoPaymentDetails.vue'
import type { CryptoPayment } from '@/types/payment'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
enableAutoUnmount(afterEach)
const payment: CryptoPayment = { network: 'TRC20', asset: 'USDT', address: 'TUoHaVjx7n5xz8LwPRDckgFrDWhMhuSuJM', exact_amount: '1.003217', credit_amount: '1.00', expires_at: '2099-01-01T00:00:00Z' }
describe('CryptoPaymentDetails', () => {
  it('copies all six amount decimals and the address separately, while showing face-value credit', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = mount(CryptoPaymentDetails, { props: { payment } })
    expect(wrapper.text()).toContain('1.003217 USDT')
    expect(wrapper.text()).toContain('1.00 USD')
    expect(wrapper.text()).toContain('payment.crypto.suffixNotice')
    await wrapper.get('[data-test="copy-crypto-amount"]').trigger('click')
    await wrapper.get('[data-test="copy-crypto-address"]').trigger('click')
    expect(writeText.mock.calls).toEqual([['1.003217'], [payment.address]])
  })
  it('removes transfer controls after expiry or when credit is being processed', () => {
    const expired = mount(CryptoPaymentDetails, { props: { payment, expired: true } })
    expect(expired.find('[data-test="copy-crypto-address"]').exists()).toBe(false)
    expect(expired.text()).toContain('payment.crypto.expiredHint')
    const settling = mount(CryptoPaymentDetails, { props: { payment, settling: true } })
    expect(settling.find('[data-test="copy-crypto-amount"]').exists()).toBe(false)
    expect(settling.text()).toContain('payment.crypto.crediting')
  })
})
