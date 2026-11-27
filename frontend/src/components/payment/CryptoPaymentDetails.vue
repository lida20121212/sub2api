<template>
  <div data-test="crypto-payment-details" class="w-full space-y-4 text-left">
    <p class="text-sm font-semibold text-gray-900 dark:text-white">USDT · TRON (TRC20)</p>
    <div class="rounded-xl bg-gray-50 p-4 dark:bg-dark-800">
      <p class="text-sm text-gray-500 dark:text-gray-400">{{ t('payment.crypto.transferAmount') }}</p>
      <div class="mt-1 flex flex-wrap items-center justify-between gap-2">
        <strong data-test="crypto-exact-amount" class="break-all font-mono text-2xl text-gray-900 dark:text-white">{{ payment.exact_amount }} USDT</strong>
        <button v-if="!expired && !settling" type="button" data-test="copy-crypto-amount" class="btn btn-secondary btn-sm" @click="copy(payment.exact_amount)">{{ t('payment.crypto.copyAmount') }}</button>
      </div>
      <p class="mt-3 text-sm text-gray-600 dark:text-gray-300">{{ t('payment.crypto.creditedAmount') }}: <strong>{{ payment.credit_amount }} USD</strong></p>
    </div>
    <div v-if="!expired && !settling" class="flex justify-center py-1"><slot /></div>
    <div>
      <p class="text-sm text-gray-500 dark:text-gray-400">{{ t('payment.crypto.address') }}</p>
      <p data-test="crypto-address" class="mt-1 break-all rounded-lg border border-gray-200 p-3 font-mono text-sm text-gray-900 dark:border-dark-600 dark:text-white">{{ payment.address }}</p>
      <button v-if="!expired && !settling" type="button" data-test="copy-crypto-address" class="btn btn-secondary btn-sm mt-2" @click="copy(payment.address)">{{ t('payment.crypto.copyAddress') }}</button>
    </div>
    <p class="text-sm leading-6 text-gray-600 dark:text-gray-300">{{ t('payment.crypto.suffixNotice') }}</p>
    <p v-if="expired" role="status" class="rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">{{ t('payment.crypto.expiredHint') }}</p>
    <p v-else-if="settling" role="status" class="text-sm leading-6 text-blue-700 dark:text-blue-300">{{ t('payment.crypto.crediting') }}</p>
    <p v-else class="text-sm leading-6 text-gray-500 dark:text-gray-400">{{ t('payment.crypto.scanHint') }}</p>
    <p v-if="payment.transaction_id" class="break-all text-xs text-gray-500">{{ t('payment.crypto.transaction') }}: {{ payment.transaction_id }}</p>
    <p class="min-h-5 text-sm text-primary-600 dark:text-primary-400" role="status" aria-live="polite">{{ copyStatus }}</p>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CryptoPayment } from '@/types/payment'

defineProps<{ payment: CryptoPayment; expired?: boolean; settling?: boolean }>()
const { t } = useI18n()
const copyStatus = ref('')
async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    copyStatus.value = t('payment.crypto.copied')
  } catch {
    copyStatus.value = t('payment.crypto.copyFailed')
  }
}
</script>
