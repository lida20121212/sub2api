<template>
  <AppLayout>
    <div class="space-y-6">
      <header>
        <h1 class="text-2xl font-semibold text-gray-900 dark:text-white">{{ t('admin.acquisition.title') }}</h1>
        <p class="mt-2 text-sm text-gray-500 dark:text-gray-400">{{ t('admin.acquisition.description') }}</p>
      </header>

      <form class="card flex flex-wrap items-end gap-4 p-4" @submit.prevent="loadStats">
        <label class="space-y-1 text-sm text-gray-700 dark:text-gray-300">
          <span class="block">{{ t('admin.acquisition.startDate') }}</span>
          <input v-model="startDate" type="date" required class="input" data-testid="start-date" />
        </label>
        <label class="space-y-1 text-sm text-gray-700 dark:text-gray-300">
          <span class="block">{{ t('admin.acquisition.endDate') }}</span>
          <input v-model="endDate" type="date" required class="input" data-testid="end-date" />
        </label>
        <button type="submit" class="btn btn-primary">{{ t('admin.acquisition.apply') }}</button>
        <p class="pb-2 text-sm text-gray-500 dark:text-gray-400">{{ t('admin.acquisition.timezone') }}: {{ timezone }}</p>
      </form>

      <div v-if="loading" role="status" class="flex items-center justify-center gap-3 py-12"><LoadingSpinner /><span class="text-sm text-gray-500">{{ t('common.loading') }}</span></div>
      <div v-else-if="error" role="alert" class="card space-y-3 p-5"><p class="text-red-600 dark:text-red-400">{{ error }}</p><button type="button" class="btn btn-secondary" @click="loadStats">{{ t('common.tryAgain') }}</button></div>
      <template v-else-if="stats">
        <p class="text-sm text-gray-500 dark:text-gray-400" data-testid="applied-range">{{ stats.start_date }} — {{ stats.end_date }} · {{ stats.timezone }}</p>
        <div class="grid grid-cols-2 gap-4 xl:grid-cols-3">
          <div v-for="item in summary" :key="item.label" class="card p-5"><p class="text-sm text-gray-500 dark:text-gray-400">{{ item.label }}</p><p class="mt-2 text-2xl font-semibold text-gray-900 dark:text-white">{{ item.value }}</p></div>
        </div>
        <div class="card grid gap-5 p-5 sm:grid-cols-2">
          <div><p class="text-sm text-gray-500 dark:text-gray-400">{{ t('admin.acquisition.registrationRate') }}</p><p class="mt-1 text-xl font-semibold text-primary-600" data-testid="registration-rate">{{ acquisitionConversion(stats.totals.registered_visits, stats.totals.visits) }}</p><p class="mt-1 text-sm text-gray-500">{{ t('admin.acquisition.registrationFormula') }}</p></div>
          <div><p class="text-sm text-gray-500 dark:text-gray-400">{{ t('admin.acquisition.payingRate') }}</p><p class="mt-1 text-xl font-semibold text-primary-600" data-testid="paying-rate">{{ acquisitionConversion(stats.totals.paying_visits, stats.totals.visits) }}</p><p class="mt-1 text-sm text-gray-500">{{ t('admin.acquisition.payingFormula') }}</p></div>
        </div>

        <section class="card overflow-hidden" :aria-label="t('admin.acquisition.breakdown')">
          <h2 class="border-b border-gray-100 px-5 py-4 font-semibold dark:border-dark-700">{{ t('admin.acquisition.breakdown') }}</h2>
          <p v-if="!stats.rows.length" class="p-10 text-center text-gray-500 dark:text-gray-400">{{ t('admin.acquisition.empty') }}</p>
          <div v-else class="overflow-x-auto">
            <table class="w-full whitespace-nowrap text-left text-sm">
              <thead class="bg-gray-50 text-gray-500 dark:bg-dark-800 dark:text-gray-400"><tr><th v-for="label in columns" :key="label" class="px-4 py-3 font-medium">{{ label }}</th></tr></thead>
              <tbody class="divide-y divide-gray-100 dark:divide-dark-700">
                <tr v-for="row in stats.rows" :key="`${row.source}:${row.landing_page}`" class="text-gray-700 dark:text-gray-300">
                  <td class="px-4 py-4">{{ sourceName(row.source) }}</td><td class="max-w-xs px-4 py-4"><code>{{ row.landing_page }}</code></td>
                  <td class="px-4 py-4">{{ row.visits }}</td><td class="px-4 py-4">{{ row.register_click_visits }}</td><td class="px-4 py-4">{{ row.registrations }}</td><td class="px-4 py-4">{{ row.paying_users }}</td><td class="px-4 py-4">{{ row.completed_orders }}</td><td class="px-4 py-4">{{ usd(row.credited_balance_usd) }}</td><td class="px-4 py-4">{{ acquisitionConversion(row.registered_visits, row.visits) }}</td><td class="px-4 py-4">{{ acquisitionConversion(row.paying_visits, row.visits) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <aside class="card space-y-3 p-5 text-sm text-gray-600 dark:text-gray-300">
          <p data-testid="unattributed">{{ t('admin.acquisition.unattributed', { count: stats.unattributed_registrations }) }}</p>
          <p>{{ t('admin.acquisition.unattributedNote') }}</p>
          <p>{{ t('admin.acquisition.cohortNote', { days: stats.attribution_days }) }}</p>
          <p>{{ t('admin.acquisition.amountNote') }}</p>
          <p>{{ t('admin.acquisition.coverageNote') }}</p>
        </aside>
      </template>
    </div>
  </AppLayout>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppLayout from '@/components/layout/AppLayout.vue'
import LoadingSpinner from '@/components/common/LoadingSpinner.vue'
import { getAcquisitionStats, type AcquisitionStats } from '@/api/admin/acquisition'
import { acquisitionConversion, browserAcquisitionTimezone, defaultAcquisitionRange } from '@/utils/acquisitionStats'

const { t } = useI18n()
const initial = defaultAcquisitionRange()
const startDate = ref(initial.start_date)
const endDate = ref(initial.end_date)
const timezone = browserAcquisitionTimezone()
const stats = ref<AcquisitionStats | null>(null)
const loading = ref(false)
const error = ref('')
let sequence = 0
let controller: AbortController | null = null
const usd = (amount: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(amount)
const sourceName = (source: string) => ['google_organic', 'other_search', 'referral', 'direct'].includes(source) ? t(`admin.acquisition.sources.${source}`) : source
const columns = computed(() => ['source', 'landing', 'visits', 'registerClicks', 'registrations', 'payingUsers', 'completedOrders', 'creditedBalance', 'registrationRate', 'payingRate'].map(key => t(`admin.acquisition.${key}`)))
const summary = computed(() => stats.value ? [
  { label: t('admin.acquisition.visits'), value: stats.value.totals.visits },
  { label: t('admin.acquisition.registerClicks'), value: stats.value.totals.register_click_visits },
  { label: t('admin.acquisition.completedOrders'), value: stats.value.totals.completed_orders },
  { label: t('admin.acquisition.registrations'), value: stats.value.totals.registrations },
  { label: t('admin.acquisition.payingUsers'), value: stats.value.totals.paying_users },
  { label: t('admin.acquisition.creditedBalance'), value: usd(stats.value.totals.credited_balance_usd) }
] : [])

async function loadStats() {
  const request = ++sequence
  controller?.abort()
  if (!startDate.value || !endDate.value || startDate.value > endDate.value) {
    loading.value = false
    error.value = t('admin.acquisition.invalidRange')
    return
  }
  const current = new AbortController()
  controller = current
  loading.value = true
  error.value = ''
  try {
    const data = await getAcquisitionStats({ start_date: startDate.value, end_date: endDate.value, timezone }, current.signal)
    if (request === sequence && !current.signal.aborted) stats.value = data
  } catch {
    if (request === sequence && !current.signal.aborted) error.value = t('admin.acquisition.loadError')
  } finally {
    if (request === sequence) loading.value = false
  }
}
onMounted(loadStats)
onUnmounted(() => { sequence++; controller?.abort() })
</script>