import { apiClient } from '../client'

export type AcquisitionSource = 'google_organic' | 'other_search' | 'referral' | 'direct'
export interface AcquisitionMetric {
  visits: number
  register_click_visits: number
  registrations: number
  registered_visits: number
  paying_users: number
  paying_visits: number
  completed_orders: number
  credited_balance_usd: number
}
export interface AcquisitionRow extends AcquisitionMetric { source: AcquisitionSource; landing_page: string }
export interface AcquisitionStats {
  start_date: string
  end_date: string
  timezone: string
  attribution_days: number
  cohort: 'first_visit'
  totals: AcquisitionMetric
  rows: AcquisitionRow[]
  unattributed_registrations: number
}
export interface AcquisitionQuery { start_date: string; end_date: string; timezone: string }
export async function getAcquisitionStats(params: AcquisitionQuery, signal?: AbortSignal): Promise<AcquisitionStats> {
  const { data } = await apiClient.get<AcquisitionStats>('/admin/acquisition/stats', { params, signal })
  return data
}