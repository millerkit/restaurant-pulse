// Loads what the shared month-end projection needs for the in-progress month and runs it
// (app/utils/monthProjection.ts). Budget Check uses this; the Budget page has its own copy of
// the same fetches (it needs the raw refs elsewhere) but calls the same projectCurrentMonth.
import { projectCurrentMonth, type MonthProjection, type ToastFeesContext } from '~/utils/monthProjection'
import type { NightlyProjectionSummary } from '~/utils/revenueProjection'
import { isMonthCurrent, type MonthData } from '~/composables/useBudgetData'

type ActualsByAccountResponse = {
  accounts: { accountId: number, amount: number }[]
  laborLatestDate: string | null
  latestSyncedDate: string | null
  weekdayWeights: Record<number, number> | null
  toastFees?: ToastFeesContext | null
}

export function useCurrentMonthProjection(year: number, month: number, monthData: Ref<MonthData | undefined>) {
  const actuals = ref<Record<number, number> | null>(null)
  const laborLatestDate = ref<string | null>(null)
  const latestSynced = ref<string | null>(null)
  const weekdayWeights = ref<Record<number, number> | null>(null)
  const nightly = ref<NightlyProjectionSummary | null>(null)
  const toastFees = ref<ToastFeesContext | null>(null)

  async function load() {
    if (!isMonthCurrent(year, month)) return
    const [actualsResult, nightlyResult] = await Promise.all([
      $fetch<ActualsByAccountResponse>('/api/budget/actuals-by-account', { query: { year, month } }).catch(() => null),
      $fetch<NightlyProjectionSummary>('/api/revenue-projection', { query: { year, month } }).catch(() => null)
    ])
    nightly.value = nightlyResult
    if (!actualsResult) return
    const map: Record<number, number> = {}
    for (const a of actualsResult.accounts) map[a.accountId] = a.amount
    laborLatestDate.value = actualsResult.laborLatestDate
    latestSynced.value = actualsResult.latestSyncedDate
    weekdayWeights.value = actualsResult.weekdayWeights
    toastFees.value = actualsResult.toastFees ?? null
    actuals.value = map
  }
  onMounted(load)

  // null until the month's account actuals and budget have loaded (callers hide the projection).
  const projection = computed<MonthProjection | null>(() => {
    const accounts = monthData.value?.accounts
    const map = actuals.value
    if (!accounts || !map) return null
    return projectCurrentMonth(accounts, {
      year,
      month,
      actualOf: id => map[id] || 0,
      latestSynced: latestSynced.value,
      laborLatestDate: laborLatestDate.value,
      weekdayWeights: weekdayWeights.value,
      nightly: nightly.value,
      toastFees: toastFees.value
    })
  })
  // The month's actuals so far by account (null until loaded), for callers that need projected − actual.
  return { projection, actuals, reload: load }
}
