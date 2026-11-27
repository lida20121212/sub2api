import type { CryptoPayment } from '@/types/payment'

/** Read a chain amount as a string throughout the UI; never round through Number. */
export function normalizeCryptoPayment(value: unknown): CryptoPayment | undefined {
  if (!value || typeof value !== 'object') return undefined
  const item = value as Partial<CryptoPayment>
  if (item.network !== 'TRC20' || item.asset !== 'USDT'
    || typeof item.address !== 'string' || !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(item.address)
    || typeof item.exact_amount !== 'string' || !/^\d+\.\d{6}$/.test(item.exact_amount)
    || typeof item.credit_amount !== 'string' || !/^\d+\.\d{2}$/.test(item.credit_amount)
    || typeof item.expires_at !== 'string' || !Number.isFinite(Date.parse(item.expires_at))
    || (item.transaction_id != null && !/^[a-fA-F0-9]{64}$/.test(item.transaction_id))) return undefined
  return {
    network: 'TRC20', asset: 'USDT', address: item.address,
    exact_amount: item.exact_amount, credit_amount: item.credit_amount,
    expires_at: item.expires_at, ...(item.transaction_id ? { transaction_id: item.transaction_id } : {}),
  }
}

export const CRYPTO_CONFIRMATION_POLL_WINDOW_MS = 30 * 60 * 1000

export function cryptoPaymentIsComplete(status: string | undefined): boolean {
  return status === 'COMPLETED'
}
