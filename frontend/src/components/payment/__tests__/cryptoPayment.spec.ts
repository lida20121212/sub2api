import { describe, expect, it } from 'vitest'
import { normalizeCryptoPayment } from '../cryptoPayment'
import { decidePaymentLaunch, readPaymentRecoverySnapshot } from '../paymentFlow'
import type { CryptoPayment, CreateOrderResult } from '@/types/payment'

const crypto: CryptoPayment = {
  network: 'TRC20', asset: 'USDT', address: 'TUoHaVjx7n5xz8LwPRDckgFrDWhMhuSuJM',
  exact_amount: '1.003217', credit_amount: '1.00', expires_at: '2099-01-01T00:00:00Z',
}
const result: CreateOrderResult = { order_id: 1, amount: 1, pay_amount: 1, fee_rate: 0, expires_at: crypto.expires_at, crypto_payment: crypto }

describe('native TRC20 payment flow', () => {
  it('preserves exact units and ignores redirect/QR values in favour of the server address', () => {
    const decision = decidePaymentLaunch({ ...result, qr_code: 'different', pay_url: 'https://other.invalid' }, { visibleMethod: 'usdt_trc20', orderType: 'balance', isMobile: true })
    expect(decision.kind).toBe('qr_waiting')
    expect(decision.paymentState.cryptoPayment?.exact_amount).toBe('1.003217')
    expect(decision.paymentState.qrCode).toBe(crypto.address)
    expect(decision.paymentState.payUrl).toBe('')
    const restored = readPaymentRecoverySnapshot(JSON.stringify(decision.recovery))
    expect(restored?.cryptoPayment).toEqual(crypto)
    expect(restored?.cryptoPayment?.credit_amount).toBe('1.00')
  })
  it('does not launch native payments for subscriptions or malformed metadata', () => {
    expect(decidePaymentLaunch(result, { visibleMethod: 'usdt_trc20', orderType: 'subscription', isMobile: false }).kind).toBe('unhandled')
    expect(decidePaymentLaunch({ ...result, crypto_payment: { ...crypto, exact_amount: 1.003217 as unknown as string } }, { visibleMethod: 'usdt_trc20', orderType: 'balance', isMobile: false }).kind).toBe('unhandled')
    expect(normalizeCryptoPayment({ ...crypto, network: 'ERC20' })).toBeUndefined()
    expect(normalizeCryptoPayment({ ...crypto, exact_amount: '1.0032' })).toBeUndefined()
  })
  it('retains expired native orders briefly for late chain confirmation but never ordinary expired orders', () => {
    const decision = decidePaymentLaunch(result, { visibleMethod: 'usdt_trc20', orderType: 'balance', isMobile: false })
    const expiredAt = '2026-11-26T00:00:00Z'
    const snapshot = { ...decision.recovery, expiresAt: expiredAt, cryptoPayment: { ...crypto, expires_at: expiredAt } }
    expect(readPaymentRecoverySnapshot(JSON.stringify(snapshot), { now: Date.parse(expiredAt) + 60_000 })).not.toBeNull()
    expect(readPaymentRecoverySnapshot(JSON.stringify(snapshot), { now: Date.parse(expiredAt) + 31 * 60_000 })).toBeNull()
    expect(readPaymentRecoverySnapshot(JSON.stringify({ ...snapshot, cryptoPayment: undefined }), { now: Date.parse(expiredAt) + 60_000 })).toBeNull()
  })
  it('leaves custom EasyPay methods without native metadata in their original redirect flow', () => {
    const decision = decidePaymentLaunch({ ...result, crypto_payment: undefined, pay_url: 'https://gateway.invalid/pay', payment_mode: 'popup' }, { visibleMethod: 'usdt_trc20', orderType: 'balance', isMobile: false })
    expect(decision.kind).toBe('redirect_waiting')
    expect(decision.paymentState.payUrl).toBe('https://gateway.invalid/pay')
  })
})
