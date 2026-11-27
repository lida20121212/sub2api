import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import PaymentStatusPanel from '../PaymentStatusPanel.vue'
import QRCode from 'qrcode'
import type { CryptoPayment, PaymentOrder } from '@/types/payment'

const mocks = vi.hoisted(() => ({ poll: vi.fn(), verify: vi.fn(), cancel: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/stores/payment', () => ({ usePaymentStore: () => ({ pollOrderStatus: mocks.poll }) }))
vi.mock('@/stores', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))
vi.mock('@/api/payment', () => ({ paymentAPI: { verifyOrder: mocks.verify, cancelOrder: mocks.cancel } }))
vi.mock('qrcode', () => ({ default: { toCanvas: vi.fn().mockResolvedValue(undefined) } }))
enableAutoUnmount(afterEach)
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-26T12:00:00Z')); mocks.poll.mockReset(); mocks.verify.mockReset(); mocks.cancel.mockReset(); mocks.cancel.mockResolvedValue({}) })
afterEach(() => vi.useRealTimers())
function crypto(expiresAt = new Date(Date.now() + 120000).toISOString()): CryptoPayment {
  return { network:'TRC20',asset:'USDT',address:'TUoHaVjx7n5xz8LwPRDckgFrDWhMhuSuJM',exact_amount:'1.003217',credit_amount:'1.00',expires_at:expiresAt }
}
function order(status: PaymentOrder['status'], payment: CryptoPayment): PaymentOrder {
  return {id:1,user_id:1,amount:1,pay_amount:1,fee_rate:0,payment_type:'usdt_trc20',out_trade_no:'test-only',status,order_type:'balance',created_at:new Date().toISOString(),expires_at:payment.expires_at,refund_amount:0,crypto_payment:payment}
}
function open(payment: CryptoPayment) {
  return mount(PaymentStatusPanel,{props:{orderId:1,amount:1,payAmount:1,qrCode:payment.address,expiresAt:payment.expires_at,paymentType:'usdt_trc20',outTradeNo:'test-only',cryptoPayment:payment},global:{stubs:{Icon:true}}})
}
describe('TRC20 confirmation UI', () => {
  it('returns from native checkout without cancelling, while fiat cancellation still calls the API', async () => {
    const native=open(crypto())
    const back=native.findAll('button').find(button=>button.text()==='payment.result.backToRecharge')
    expect(back).toBeDefined()
    await back!.trigger('click')
    expect(mocks.cancel).not.toHaveBeenCalled()
    expect(native.emitted('done')).toHaveLength(1)
    const fiat=mount(PaymentStatusPanel,{props:{orderId:2,qrCode:'test-only',expiresAt:new Date(Date.now()+120000).toISOString(),paymentType:'alipay'},global:{stubs:{Icon:true}}})
    const cancel=fiat.findAll('button').find(button=>button.text()==='payment.qr.cancelOrder')
    await cancel!.trigger('click'); await flushPromises()
    expect(mocks.cancel).toHaveBeenCalledWith(2)
    expect(fiat.emitted('settled')?.[0]).toEqual(['cancelled'])
  })
  it('generates the QR locally from the order receiving address, even if the generic QR field differs', async () => {
    const payment=crypto()
    mocks.poll.mockResolvedValue(null)
    const wrapper=mount(PaymentStatusPanel,{props:{orderId:1,amount:1,payAmount:1,qrCode:'https://not-a-wallet.invalid/order/1',expiresAt:payment.expires_at,paymentType:'usdt_trc20',cryptoPayment:payment},global:{stubs:{Icon:true}}})
    await flushPromises()
    expect(QRCode.toCanvas).toHaveBeenCalledWith(expect.any(HTMLCanvasElement),payment.address,expect.objectContaining({width:220}))
    expect(wrapper.text()).toContain(payment.address)
    expect(wrapper.text()).not.toContain('https://not-a-wallet.invalid/order/1')
  })
  it('does not claim balance credit for PAID or RECHARGING and completes only on COMPLETED', async () => {
    const payment=crypto()
    mocks.poll.mockResolvedValueOnce(order('PAID',payment)).mockResolvedValueOnce(order('RECHARGING',payment)).mockResolvedValueOnce(order('COMPLETED',payment))
    const wrapper=open(payment)
    await vi.advanceTimersByTimeAsync(3000); await flushPromises()
    expect(wrapper.emitted('success')).toBeUndefined()
    expect(wrapper.text()).toContain('payment.crypto.crediting')
    expect(wrapper.text()).not.toContain('payment.qr.expiresIn')
    expect(wrapper.text().split('payment.crypto.crediting')).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(3000); await flushPromises()
    expect(wrapper.emitted('success')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(3000); await flushPromises()
    expect(wrapper.emitted('success')).toHaveLength(1)
    expect(wrapper.find('a[href="/keys"]').exists()).toBe(true)
  })
  it('keeps a short expired confirmation window, hides payment controls, and permits a manual recheck later', async () => {
    const payment=crypto(new Date(Date.now()-60_000).toISOString())
    mocks.poll.mockResolvedValue(order('EXPIRED',payment))
    const wrapper=open(payment)
    await vi.advanceTimersByTimeAsync(3000); await flushPromises()
    expect(wrapper.find('[data-test="copy-crypto-address"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('payment.crypto.expiredHint')
    expect(wrapper.emitted('settled')).toBeUndefined()
    vi.setSystemTime(Date.now()+31*60_000)
    await vi.advanceTimersByTimeAsync(3000)
    mocks.verify.mockResolvedValue({data:order('COMPLETED',payment)})
    await wrapper.get('[data-test="verify-crypto"]').trigger('click'); await flushPromises()
    expect(mocks.verify).toHaveBeenCalledWith('test-only')
    expect(wrapper.emitted('success')).toHaveLength(1)
  })
})
