<script setup lang="ts">
import site from '~/config/site.json'
import { YEAR, useBudgetYear, useActualsYear, hybridYearTotalsPastActual, monthCategoryBudget, netIncome, currentAsOfMonth } from '~/composables/useBudgetData'
import { yearOutlook } from '~/utils/yearOutlook'
import { projectMonthRevenue, type NightlyProjectionSummary } from '~/utils/revenueProjection'

useHead({ title: `${site.restaurantName} — Cash & Loans` })

type Payment = { loanKey: string, lender: string, date: string, type: 'catch_up' | 'regular', interest: number, principal: number, total: number }
type PeriodFigures = {
  debtService: { principal: number, interest: number, catchUpInterest: number, totalCashOut: number, payments: Payment[] }
  freeCashFlow: { hasData: boolean, netIncome: number, depreciation: number, actualLoanInterest: number, preOpeningNonCashAddBack: number, nonCashAdjustments: { label: string, amount: number }[], reserveTransfers: number, principal: number, catchUpInterest: number, reserveFundedPrincipal: number, reserveFundedCatchUpInterest: number, freeCashFlow: number, totals: Record<string, number> }
}
type ReserveTransfer = { id: number, date: string, amount: number, note: string | null, balance: number, source?: 'manual' | 'bank' }
type ReservePlan = { year: number, need: number, banked: number, stillToTransfer: number, weeks: number, avgWeeklyNeeded: number | null, nextPayment: { date: string, total: number, lenders: string[] } | null }
type ReserveSustainability = {
  sustainYear: number
  totalDraws: number
  breakEvenWeeklyRate: number
  recommendedWeeklyRate: number
  bufferNeededForRecommendedRate: number
  projectedYearEndBalance: number | null
  surplusVsNeeded: number | null
  lowestBalanceBeforeYearEnd: number | null
  onTrack: boolean | null
  suggestedRemainderOfYearRate: number | null
  operatingCashFreedPerWeek: number | null
  operatingCashFreedTotal: number | null
  throughYear: { rate: number, breakEven: number, lowestBalance: number, endBalance: number, endDate: string, weeks: number }
}
type YearProjection = { principal: number, catchUpInterest: number, reserveFundedPrincipal: number, reserveFundedCatchUpInterest: number, depreciation: number, reserveTransfers: number, preOpeningNonCashAddBack: number, loanCashNeeded: number, remainingLoanCashNeeded: number, remainingSbaPrincipal: number, remainingTransfers: number, remainingTransferCount: number, minimumWeeklyTransfer: number | null, minimumDepositsBeforeCatchUp: number | null, yearEndBufferNeeded: number | null, weeksBeforeCatchUp: number | null, plannedRemainingTransfers: number, weeklyTransferAmount: number, breakevenNetIncome: number, giftCardCushion: number, giftCardWeeklyRate: number | null, giftCards: GiftCards | null, giftCardDecemberEstimate?: GiftCardDecemberEstimate | null }
type GiftCards = { startDate: string, throughDate: string, syncedAt: string, sold: number, comped: number, redeemed: number, net: number }
// server/utils/gift-card-estimate.ts
type GiftCardDecemberEstimate = { year: number, windowStart: string, windowEnd: string, soldThisYear: number, soldLastYear: number, growth: number, growthClamped: boolean, growthEstimate: number, paceEstimate: number | null, lastYearShare: number | null, paceWeight: number, lastDecemberSold: number, decemberBeforeSold: number | null, estimatedSold: number, estimatedRedeemed: number, decemberSoldSoFar: number, decemberRedeemedSoFar: number, decemberDaysLeft: number, remainingSold: number, remainingRedeemed: number, remainingNet: number, lowRemainingNet: number }
type Covenant = {
  minimumRatio: number
  testYear: number
  debtScopeAssumption: string
  annualDebtService: { principal: number, interest: number, catchUpInterest: number, total: number }
  fullYearProjectionInputs: { loanInterestExpenseForYear: number, budgetedDepreciationForYear: number }
  paychecks?: { inYear: number, extra: number, extraLabor: number }
}
type CashFlowResponse = {
  year: number
  thisYear: PeriodFigures
  yearProjection: YearProjection
  covenant: Covenant
  covenantScoped: Covenant
  reserve: {
    plan: ReservePlan
    target: number, saved: number, remaining: number, currentWeeklyAmount: number | null, complete: boolean
    catchUpDate: string | null, projectedBalanceAtCatchUp: number | null, onPaceForCatchUp: boolean | null, catchUpShortfall: number | null
    transfers: ReserveTransfer[]
    bankSync: { throughDate: string, endingBalance: number, importedAt: string } | null
    sustainability: ReserveSustainability | null
  }
  upcomingPayments: Payment[]
}

const data = ref<CashFlowResponse | null>(null)
const loadError = ref<string | null>(null)
async function load() {
  loadError.value = null
  try {
    data.value = await $fetch<CashFlowResponse>('/api/cashflow', { query: { year: YEAR } })
  } catch (err: any) {
    loadError.value = err?.data?.statusMessage || err?.message || 'Failed to load cash flow data'
  }
}
onMounted(load)

// Projected full-year Net Income — real actuals for any already-closed,
// already-synced month, this month's and every future month's budget
// (hybridYearTotalsPastActual). Matches Edit Budget's Total tab exactly
// (app/pages/budget/edit.vue's yearDisplayNetIncome uses the same
// function), so a past month's stale/inaccurate budget doesn't get carried
// into "will we cover the loans this year" once the real number is known —
// same reasoning, and same user request (2026-09-24), as that page's Total
// tab. Deliberately NOT hybridYearTotals (the budget-first version Budget
// Pace's year view and this page's own debt-service targets still use) —
// this is a "what will actually happen" projection, not a pacing target.
const { monthlyData: budgetMonthlyData } = useBudgetYear()
const { monthlyActuals } = useActualsYear()
const baselineYearTotals = computed(() => {
  if (!budgetMonthlyData.value.length) return null
  return hybridYearTotalsPastActual(
    (m, cat) => monthCategoryBudget(budgetMonthlyData.value[m - 1], cat),
    monthlyActuals.value,
    currentAsOfMonth()
  )
})
const projectedNetIncomeForYear = computed<number | null>(() => baselineYearTotals.value ? netIncome(baselineYearTotals.value) : null)

// ---- Year-end outlook (2026-11-05) -----------------------------------------
// Two scenarios for full-year Net Income: budget, and budget with this month's night-by-night
// revenue (simplified 2026-11-12; later months' budgets already follow the live forecast). The math
// is in app/utils/yearOutlook.ts. The current month's revenue comes from the same projection the
// Sales Plan uses.
const outlookNightly = ref<NightlyProjectionSummary | null>(null)
const outlookMonthActuals = ref<Record<number, number>>({})
async function loadOutlookInputs() {
  try {
    const month = currentAsOfMonth()
    const [nightly, actuals] = await Promise.all([
      $fetch<NightlyProjectionSummary>('/api/revenue-projection', { query: { year: YEAR, month } }),
      $fetch<{ accounts: { accountId: number, amount: number }[] }>('/api/budget/actuals-by-account', { query: { year: YEAR, month } })
    ])
    const map: Record<number, number> = {}
    for (const a of actuals.accounts) map[a.accountId] = a.amount
    outlookNightly.value = nightly
    outlookMonthActuals.value = map
  } catch {
    outlookNightly.value = null
    outlookMonthActuals.value = {}
  }
}
onMounted(loadOutlookInputs)
const outlook = computed(() => {
  const baseline = baselineYearTotals.value
  if (!baseline) return null
  const asOfMonth = currentAsOfMonth()
  const currentMonthRevenueProjection = projectMonthRevenue(
    budgetMonthlyData.value[asOfMonth - 1]?.accounts ?? [],
    id => outlookMonthActuals.value[id] ?? 0,
    outlookNightly.value
  )
  return yearOutlook({
    asOfMonth,
    monthBudget: (m, cat) => monthCategoryBudget(budgetMonthlyData.value[m - 1], cat),
    baselineTotals: baseline,
    currentMonthRevenueProjection
  })
})
const OUTLOOK_TITLE: Record<string, string> = { budget: 'Budget', forecast: 'Latest forecast' }
const OUTLOOK_KIND: Record<string, string> = {
  budget: 'If the rest of the year hits budget',
  forecast: 'With this month forecast night by night'
}
// TEMPORARY (Kit, 2026-12-08; delete after Dec 31, 2026): the latest forecast as if the Jan 1, 2027
// paycheck (paid Dec 31) were not in 2026, i.e. the 52-paycheck view, in cash terms. Same
// one-paycheck labor figure as the covenant's 52-paycheck line.
const noDec31 = computed(() => {
  const pc = data.value?.covenantScoped.paychecks
  const fc = outlook.value?.scenarios.find(s => s.key === 'forecast')
  if (!pc || pc.extra <= 0 || !fc || !data.value) return null
  const yp = data.value.yearProjection
  const netIncome = fc.netIncome + pc.extraLabor
  const cash = netIncome - yp.breakevenNetIncome
  const withGift = cash + (yp.giftCards ? yp.giftCardCushion : 0)
  const withDec = withGift + (decEstimate.value?.remainingNet ?? 0)
  return { paycheck: pc.extraLabor, netIncome, revenue: fc.totals.revenue, cash, withGift, withDec, short: yp.breakevenNetIncome - netIncome }
})
const projectedFreeCashFlowForYear = computed<number | null>(() => {
  if (projectedNetIncomeForYear.value === null || !data.value) return null
  return projectedNetIncomeForYear.value - data.value.yearProjection.breakevenNetIncome
})

// Gift card cash is a pure cushion: shown beside the outlook, never part of
// the breakeven, Net Income or Free Cash Flow.
const decEstimate = computed(() => data.value?.yearProjection?.giftCardDecemberEstimate ?? null)
const giftCardRunwayWeeks = computed<number | null>(() => {
  const yp = data.value?.yearProjection
  if (!yp || yp.giftCardCushion <= 0 || !yp.giftCardWeeklyRate) return null
  return yp.giftCardCushion / yp.giftCardWeeklyRate
})

// ---- Eastern Bank DSCR covenant (informational only) -------------------
// EBITDA = projected full-year Net Income (the same actual-for-elapsed-
// months + budget-for-the-rest projection used above) + the year's loan
// interest expense on the P&L (account 7020, projected the same way) +
// budgeted Depreciation for the year — a standard EBITDA. See
// server/api/cashflow.get.ts's loanInterestExpenseForYear.
// Deliberately NOT adjusted for the pre-opening reclass entries (see the
// Free Cash Flow breakdown above) — the user's own call 2026-09-28, since
// EBITDA's own definition (Interest/Depreciation/Amortization only)
// doesn't add those back automatically and Eastern Bank hasn't agreed to
// treat them as non-recurring, so a reclass-adjusted ratio isn't relevant
// to what the bank will actually see.
const projectedEbitdaScoped = computed<number | null>(() => {
  if (projectedNetIncomeForYear.value === null || !data.value) return null
  const { loanInterestExpenseForYear, budgetedDepreciationForYear } = data.value.covenantScoped.fullYearProjectionInputs
  return projectedNetIncomeForYear.value + loanInterestExpenseForYear + budgetedDepreciationForYear
})
const dscrScoped = computed<number | null>(() => {
  if (projectedEbitdaScoped.value === null || !data.value) return null
  const denom = data.value.covenantScoped.annualDebtService.total
  return denom > 0 ? projectedEbitdaScoped.value / denom : null
})
// The same ratio with a 53rd paycheck taken out (a cash-basis timing item; see cashflow.get.ts).
const dscrScoped52 = computed<number | null>(() => {
  const pc = data.value?.covenantScoped.paychecks
  if (!pc || pc.extra <= 0 || projectedEbitdaScoped.value === null || !data.value) return null
  const denom = data.value.covenantScoped.annualDebtService.total
  return denom > 0 ? (projectedEbitdaScoped.value + pc.extraLabor) / denom : null
})
const fcfEarned = computed(() => {
  const f = data.value?.thisYear.freeCashFlow
  return f ? f.netIncome + f.depreciation + f.preOpeningNonCashAddBack : 0
})
const fcfTowardLoans = computed(() => {
  const f = data.value?.thisYear.freeCashFlow
  return f ? f.principal + f.reserveTransfers : 0
})

function fmtRatio(n: number) {
  return `${n.toFixed(2)}x`
}

function fmt(n: number) {
  return `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString()}`
}
function fmtDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

const reservePct = computed(() => data.value && data.value.reserve.plan.need > 0 ? Math.min(100, (data.value.reserve.plan.banked / data.value.reserve.plan.need) * 100) : 0)

// ---- Record a transfer -------------------------------------------------
function todayIso() { return new Date().toISOString().slice(0, 10) }
const transferForm = ref({ date: todayIso(), amount: null as number | null, note: '', isReversal: false })
const transferSubmitting = ref(false)
const transferError = ref<string | null>(null)
const showTransferHistory = ref(false)
// The transfer table shows the last 3 months; "Show all" opens the full history. Balances are running sums
// from the server, so a row's balance is right even with earlier rows hidden.
const showAllTransfers = ref(false)
const transferCutoff = computed(() => {
  const d = new Date()
  d.setMonth(d.getMonth() - 3)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
})
const visibleTransfers = computed(() => {
  const all = data.value?.reserve.transfers ?? []
  return showAllTransfers.value ? all : all.filter(t => t.date >= transferCutoff.value)
})
const hiddenTransferCount = computed(() => (data.value?.reserve.transfers.length ?? 0) - visibleTransfers.value.length)
const balanceBeforeVisible = computed(() => {
  const all = data.value?.reserve.transfers ?? []
  const first = all.length - visibleTransfers.value.length
  return first > 0 ? all[first - 1]!.balance : null
})

async function submitTransfer() {
  transferError.value = null
  const rawAmount = transferForm.value.amount
  if (rawAmount === null || !Number.isFinite(rawAmount) || rawAmount === 0) {
    transferError.value = 'Enter a non-zero amount'
    return
  }
  const amount = transferForm.value.isReversal ? -Math.abs(rawAmount) : Math.abs(rawAmount)
  transferSubmitting.value = true
  try {
    await $fetch('/api/cashflow/reserve-transfer', {
      method: 'POST',
      body: { date: transferForm.value.date, amount, note: transferForm.value.note || undefined }
    })
    transferForm.value = { date: todayIso(), amount: null, note: '', isReversal: false }
    await load()
  } catch (err: any) {
    transferError.value = err?.data?.statusMessage || err?.message || 'Failed to record transfer'
  } finally {
    transferSubmitting.value = false
  }
}

async function deleteTransfer(t: ReserveTransfer) {
  if (!confirm(`Delete the ${fmtDate(t.date)} transfer of ${fmt(t.amount)}?`)) return
  transferError.value = null
  try {
    await $fetch('/api/cashflow/reserve-transfer', { method: 'DELETE', query: { id: t.id } })
    await load()
  } catch (err: any) {
    transferError.value = err?.data?.statusMessage || err?.message || 'Failed to delete transfer'
  }
}

// ---- Gift card cash (synced nightly from QBO 2440) ----------------------
function fmtShort(iso: string) {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}
function fmtSigned(n: number) {
  return `${n < 0 ? '−' : '+'}$${Math.abs(Math.round(n)).toLocaleString()}`
}

// ---- Set planned weekly amount -----------------------------------------
const planAmount = ref<number | null>(null)
watch(() => data.value?.reserve.currentWeeklyAmount ?? null, (v) => { if (planAmount.value === null) planAmount.value = v }, { immediate: true })
const planSubmitting = ref(false)
const planError = ref<string | null>(null)
const planSaved = ref(false)

async function submitPlan() {
  planError.value = null
  planSaved.value = false
  if (planAmount.value === null || !Number.isFinite(planAmount.value) || planAmount.value <= 0) {
    planError.value = 'Enter a positive weekly amount'
    return
  }
  planSubmitting.value = true
  try {
    await $fetch('/api/cashflow/reserve-plan', { method: 'POST', body: { weeklyAmount: planAmount.value } })
    planSaved.value = true
    await load()
  } catch (err: any) {
    planError.value = err?.data?.statusMessage || err?.message || 'Failed to save plan'
  } finally {
    planSubmitting.value = false
  }
}
</script>

<template>
  <div>
    <header>
      <div>
        <h1>Cash &amp; Loans</h1>
        <div class="sub">Are we covering the loans, principal included?</div>
      </div>
    </header>

    <div v-if="loadError" class="drill-card">
      <span class="chip critical">Couldn't load cash flow data</span>
      <span class="quiet-note">{{ loadError }}</span>
    </div>

    <template v-else-if="data">
      <section>
        <div class="section-head">
          <div class="section-label">Cash Left After Loans (Free Cash Flow)</div>
        </div>

        <div class="hero-row">
          <div class="hero-card anchor">
            <div class="hero-top">
              <span class="period">{{ YEAR }} year-to-date: loans funded vs. cash earned</span>
              <span :class="['chip', data.thisYear.freeCashFlow.freeCashFlow >= 0 ? 'good' : 'critical']">
                {{ data.thisYear.freeCashFlow.freeCashFlow >= 0 ? 'Covered' : 'Short' }}
              </span>
            </div>
            <div class="figure">{{ fmt(data.thisYear.freeCashFlow.freeCashFlow) }}</div>
            <div class="caption">{{ data.thisYear.freeCashFlow.freeCashFlow >= 0 ? 'The business has earned more cash than has gone toward the loans.' : 'More has gone toward the loans than the business has earned in cash.' }}</div>
            <div v-if="!data.thisYear.freeCashFlow.hasData" class="caption">No synced actuals for this period yet — Net Income is $0 below.</div>
          </div>
        </div>

        <div class="fcf-breakdown">
          <div class="fcf-row"><span>Cash the business earned</span><span>{{ fmt(fcfEarned) }}</span></div>
          <div class="fcf-row"><span>Put toward loans (SBA + loan reserve)</span><span>{{ fmt(-fcfTowardLoans) }}</span></div>
          <div class="fcf-row total"><span>{{ data.thisYear.freeCashFlow.freeCashFlow >= 0 ? 'Left over after the loans' : 'Short of covering the loans so far' }}</span><span>{{ fmt(data.thisYear.freeCashFlow.freeCashFlow) }}</span></div>
        </div>
        <details class="fcf-details">
          <summary>Show the math</summary>
          <div class="fcf-breakdown">
            <div class="fcf-row"><span>Net Income (from QBO P&amp;L)</span><span>{{ fmt(data.thisYear.freeCashFlow.netIncome) }}</span></div>
            <div v-if="data.thisYear.freeCashFlow.depreciation !== 0" class="fcf-row"><span>+ Depreciation</span><span>{{ fmt(data.thisYear.freeCashFlow.depreciation) }}</span></div>
            <div v-for="adj in data.thisYear.freeCashFlow.nonCashAdjustments.filter(a => a.amount !== 0)" :key="adj.label" class="fcf-row"><span>+ {{ adj.label }} (already paid with loan proceeds)</span><span>{{ fmt(adj.amount) }}</span></div>
            <div class="fcf-row"><span>= Cash the business earned</span><span>{{ fmt(fcfEarned) }}</span></div>
            <div class="fcf-row"><span>− SBA principal paid directly (through Oct 12)</span><span>{{ fmt(-data.thisYear.freeCashFlow.principal) }}</span></div>
            <div class="fcf-row"><span>− Transfers into the loan reserve</span><span>{{ fmt(-data.thisYear.freeCashFlow.reserveTransfers) }}</span></div>
          </div>
        </details>
      </section>

      <!-- Year-end projection — how much profit is needed to actually
           service the loans (not just interest, which is already inside Net
           Income) vs. how much profit the year is on track for: real
           actuals for already-elapsed months, budget for the rest. -->
      <section v-if="data.yearProjection">
        <div class="section-head">
          <div class="section-label">Year-End Projection</div>
          <div class="section-note">{{ YEAR }} full year</div>
        </div>
        <div class="hero-row two-up">
          <div class="hero-card">
            <div class="hero-top">
              <span class="period">Cash still needed for the loans</span>
            </div>
            <div class="figure">{{ fmt(data.yearProjection.remainingLoanCashNeeded) }}</div>
            <div class="caption">From now to Dec 31, including a safe buffer for {{ YEAR + 1 }}. Your {{ fmt(data.yearProjection.weeklyTransferAmount) }}/week plan moves {{ fmt(data.yearProjection.plannedRemainingTransfers) }}.</div>
          </div>
          <div class="hero-card">
            <div class="hero-top">
              <span class="period">Profit needed to cover the loans</span>
            </div>
            <div class="figure">{{ fmt(data.yearProjection.breakevenNetIncome) }}</div>
            <div class="caption">Full-year Net Income at which cash left after loans is $0.</div>
          </div>
        </div>
        <div v-if="outlook" class="outlook">
          <div class="section-head">
            <div class="section-label">Year-End Outlook</div>
            <div class="section-note">Where {{ YEAR }} is headed, with this month's latest forecast</div>
          </div>
          <div class="hero-row two-up">
            <div v-for="sc in outlook.scenarios" :key="sc.key" :class="['hero-card', sc.key === 'budget' && 'anchor']">
              <div class="hero-top">
                <span class="period">{{ OUTLOOK_TITLE[sc.key] }}</span>
                <span :class="['chip', sc.netIncome >= data.yearProjection.breakevenNetIncome ? 'good' : 'critical']">
                  {{ sc.netIncome >= data.yearProjection.breakevenNetIncome ? `✓ ${fmt(sc.netIncome - data.yearProjection.breakevenNetIncome)} above needed` : `▲ ${fmt(data.yearProjection.breakevenNetIncome - sc.netIncome)} short` }}
                </span>
              </div>
              <div class="outlook-kind">{{ OUTLOOK_KIND[sc.key] }}</div>
              <div class="figure">{{ fmt(sc.netIncome) }}</div>
              <div class="caption">Net Income · {{ fmt(sc.totals.revenue) }} revenue<template v-if="sc.key !== 'budget'">
                · {{ fmt(sc.netIncome - outlook.scenarios[0]!.netIncome) }} vs. budget</template></div>
              <div class="outlook-fcf">
                <div class="outlook-fcf-row">
                  <span>Projected year-end cash left after loans</span>
                  <strong :class="sc.netIncome - data.yearProjection.breakevenNetIncome >= 0 ? 'pos' : 'neg'">{{ fmt(sc.netIncome - data.yearProjection.breakevenNetIncome) }}</strong>
                </div>
                <template v-if="data.yearProjection.giftCards">
                  <div class="outlook-fcf-row sub">
                    <span>Gift card cash since {{ fmtShort(data.yearProjection.giftCards.startDate) }}</span>
                    <span>{{ fmtSigned(data.yearProjection.giftCardCushion) }}</span>
                  </div>
                  <div class="outlook-fcf-row with-gift">
                    <span>With gift card cash</span>
                    <strong :class="sc.netIncome - data.yearProjection.breakevenNetIncome + data.yearProjection.giftCardCushion >= 0 ? 'pos' : 'neg'">{{ fmt(sc.netIncome - data.yearProjection.breakevenNetIncome + data.yearProjection.giftCardCushion) }}</strong>
                  </div>
                  <template v-if="decEstimate">
                    <div class="outlook-fcf-row sub">
                      <span>December gift cards still to come (estimate)</span>
                      <span>{{ fmtSigned(decEstimate.remainingNet) }}</span>
                    </div>
                    <div class="outlook-fcf-row with-gift">
                      <span>With December's expected gift cards</span>
                      <strong :class="sc.netIncome - data.yearProjection.breakevenNetIncome + data.yearProjection.giftCardCushion + decEstimate.remainingNet >= 0 ? 'pos' : 'neg'">{{ fmt(sc.netIncome - data.yearProjection.breakevenNetIncome + data.yearProjection.giftCardCushion + decEstimate.remainingNet) }}</strong>
                    </div>
                  </template>
                </template>
              </div>
            </div>
          </div>
          <div v-if="noDec31" class="hero-row two-up">
            <div class="hero-card">
              <div class="hero-top">
                <span class="period">Latest forecast, without the Dec 31 payroll</span>
                <span :class="['chip', noDec31.short <= 0 ? 'good' : 'critical']">
                  {{ noDec31.short <= 0 ? `✓ ${fmt(-noDec31.short)} above needed` : `▲ ${fmt(noDec31.short)} short` }}
                </span>
              </div>
              <div class="outlook-kind">If the Jan 1 paycheck were not paid in {{ YEAR }} (temporary)</div>
              <div class="figure">{{ fmt(noDec31.netIncome) }}</div>
              <div class="caption">Net Income · {{ fmt(noDec31.revenue) }} revenue · {{ fmt(noDec31.paycheck) }} paycheck left out</div>
              <div class="outlook-fcf">
                <div class="outlook-fcf-row">
                  <span>Projected year-end cash left after loans</span>
                  <strong :class="noDec31.cash >= 0 ? 'pos' : 'neg'">{{ fmt(noDec31.cash) }}</strong>
                </div>
                <template v-if="data.yearProjection.giftCards">
                  <div class="outlook-fcf-row with-gift">
                    <span>With gift card cash</span>
                    <strong :class="noDec31.withGift >= 0 ? 'pos' : 'neg'">{{ fmt(noDec31.withGift) }}</strong>
                  </div>
                  <div v-if="decEstimate" class="outlook-fcf-row with-gift">
                    <span>With December's expected gift cards</span>
                    <strong :class="noDec31.withDec >= 0 ? 'pos' : 'neg'">{{ fmt(noDec31.withDec) }}</strong>
                  </div>
                </template>
              </div>
            </div>
          </div>
          <div class="quiet-note small">
            <template v-if="outlook.scenarios.some(s => s.key === 'forecast')">Closed months are actuals; the two cards differ only in this month's sales.</template>
            <template v-else>The latest-forecast card appears once this month's sales projection is available.</template>
          </div>
        </div>

        <!-- Fallback when the outlook can't be built (no year totals yet): the plain budget projection. -->
        <div v-else-if="projectedNetIncomeForYear !== null" class="hero-row two-up">
          <div class="hero-card anchor">
            <div class="hero-top">
              <span class="period">Profit projected this year</span>
              <span :class="['chip', projectedNetIncomeForYear >= (data.yearProjection.breakevenNetIncome ?? data.yearProjection.breakevenNetIncome) ? 'good' : 'critical']">
                {{ projectedNetIncomeForYear >= (data.yearProjection.breakevenNetIncome ?? data.yearProjection.breakevenNetIncome) ? 'On pace to cover it' : 'Short of covering it' }}
              </span>
            </div>
            <div class="figure">{{ fmt(projectedNetIncomeForYear) }}</div>
            <div class="caption">Actuals for closed months, budget for the rest.</div>
          </div>
        </div>
        <div v-if="!outlook && projectedFreeCashFlowForYear !== null" class="section-note">
          At budget, projected year-end cash left after loans: <strong>{{ fmt(projectedFreeCashFlowForYear) }}</strong>
        </div>
        <div class="gift-cards">
          <div class="section-label">Holiday Gift Cards</div>
          <template v-if="data.yearProjection.giftCards">
            <div class="gift-figures">
              <div><span class="gift-label">Sold</span><strong>{{ fmt(data.yearProjection.giftCards.sold) }}</strong></div>
              <div><span class="gift-label">Redeemed</span><strong>{{ fmt(data.yearProjection.giftCards.redeemed) }}</strong></div>
              <div><span class="gift-label">Net cash added</span><strong :class="data.yearProjection.giftCards.net >= 0 ? 'pos' : 'neg'">{{ fmtSigned(data.yearProjection.giftCards.net) }}</strong></div>
              <div v-if="giftCardRunwayWeeks !== null"><span class="gift-label">Covers loan payments for</span><strong>{{ giftCardRunwayWeeks.toFixed(1) }} weeks</strong></div>
            </div>
            <div class="section-note">{{ fmtShort(data.yearProjection.giftCards.startDate) }} – {{ fmtShort(data.yearProjection.giftCards.throughDate) }} · net = sold − redeemed, the cash gift cards actually added.<template v-if="data.yearProjection.giftCards.comped > 0"> Left out: {{ fmt(data.yearProjection.giftCards.comped) }} of comped cards.</template></div>
            <div v-if="decEstimate" class="gift-estimate">
              <div class="gift-figures">
                <div><span class="gift-label">December sales, estimate</span><strong>{{ fmt(decEstimate.estimatedSold) }}</strong></div>
                <div v-if="decEstimate.decemberSoldSoFar > 0"><span class="gift-label">Sold so far in December</span><strong>{{ fmt(decEstimate.decemberSoldSoFar) }}</strong></div>
                <div><span class="gift-label">Still to come, net of redemptions</span><strong>{{ fmtSigned(decEstimate.remainingNet) }}</strong></div>
                <div><span class="gift-label">If December only matches last year</span><strong>{{ fmtSigned(decEstimate.lowRemainingNet) }}</strong></div>
              </div>
              <div class="section-note">
                <template v-if="decEstimate.paceEstimate !== null && decEstimate.lastYearShare !== null">
                  Pace: {{ Math.round(decEstimate.lastYearShare * 100) }}% of last December's {{ fmt(decEstimate.lastDecemberSold) }} was sold by now, so this December is on track for {{ fmt(decEstimate.paceEstimate) }}. Blended {{ Math.round(decEstimate.paceWeight * 100) }}% pace, rest the fall-growth estimate of {{ fmt(decEstimate.growthEstimate) }}, less expected redemptions.
                </template>
                <template v-else>
                  Last December's {{ fmt(decEstimate.lastDecemberSold) }} × {{ decEstimate.growth.toFixed(2) }} (this fall's sales vs. last fall), less expected redemptions.
                </template>
              </div>
            </div>
          </template>
          <div v-else class="section-note">Not synced yet: gift card sales since Nov 1 come in with the next nightly sync (or Sync now).</div>
          <div class="section-note">A cushion only: never counted in Net Income or the covenant, and it shrinks as cards are redeemed.</div>
        </div>
      </section>

      <!-- Month-by-month operating cash runway from an entered checking balance (Kit, 2026-12-15). -->
      <CashRunway
        :this-year-budget="budgetMonthlyData"
        :this-year="YEAR"
        :weekly-transfer="data.yearProjection.weeklyTransferAmount"
        :dec-estimate="decEstimate"
      />

      <!-- Eastern Bank's Debt Service Coverage Ratio covenant (Loan
           Agreement §5.24) — informational tracking only, not a live
           covenant test. First tested at FY{{ data.covenantScoped.testYear }}
           year-end, not quarterly, despite Eastern Bank's periodic
           financial requests. Scoped to the SBA + 5 original investor
           loans only (the all-10-loans version was removed 2026-10-26). -->
      <section v-if="data.covenantScoped">
        <div class="section-head">
          <div class="section-label">Loan Coverage Ratio, DSCR (SBA + 5 investor loans)</div>
          <div class="section-note">{{ data.covenantScoped.minimumRatio.toFixed(2) }}x minimum, first tested at FY{{ data.covenantScoped.testYear }} year-end</div>
        </div>
        <div class="hero-row">
          <div class="hero-card">
            <div class="hero-top">
              <span class="period">Projected FY{{ data.covenantScoped.testYear }} coverage ratio</span>
              <span v-if="dscrScoped !== null" :class="['chip', dscrScoped >= data.covenantScoped.minimumRatio ? 'good' : 'critical']">
                {{ dscrScoped >= data.covenantScoped.minimumRatio ? 'Meets covenant' : 'Below covenant' }}
              </span>
            </div>
            <div class="figure">{{ dscrScoped !== null ? fmtRatio(dscrScoped) : '—' }}</div>
            <div class="caption">EBITDA ÷ a year of payments on the SBA, Chen, Savage, Schaefer, Gilreath and Mis loans.</div>
            <div v-if="dscrScoped52 !== null && data.covenantScoped.paychecks" class="adjusted-52">
              <span>{{ fmtRatio(dscrScoped52) }} adjusted to 52 paychecks</span>
              <span :class="['chip', dscrScoped52 >= data.covenantScoped.minimumRatio ? 'good' : 'critical']">
                {{ dscrScoped52 >= data.covenantScoped.minimumRatio ? '✓ Meets' : '▼ Below' }}
              </span>
              <div class="caption">FY{{ data.covenantScoped.testYear }} has {{ data.covenantScoped.paychecks.inYear }} paychecks; this adds back {{ fmt(data.covenantScoped.paychecks.extraLabor) }}. Not the official reading unless the bank agrees.</div>
            </div>
          </div>
        </div>
        <div class="fcf-breakdown">
          <div class="fcf-row"><span>Net Income (projected, full year)</span><span>{{ projectedNetIncomeForYear !== null ? fmt(projectedNetIncomeForYear) : '—' }}</span></div>
          <div class="fcf-row"><span>+ Loan interest expense (account 7020, full year)</span><span>{{ fmt(data.covenantScoped.fullYearProjectionInputs.loanInterestExpenseForYear) }}</span></div>
          <div class="fcf-row"><span>+ Depreciation (budgeted, full year)</span><span>{{ fmt(data.covenantScoped.fullYearProjectionInputs.budgetedDepreciationForYear) }}</span></div>
          <div class="fcf-row total"><span>= EBITDA (operating profit before interest &amp; depreciation)</span><span>{{ projectedEbitdaScoped !== null ? fmt(projectedEbitdaScoped) : '—' }}</span></div>
          <div class="fcf-row"><span>Annual debt service (principal + interest + catch-up)</span><span>{{ fmt(data.covenantScoped.annualDebtService.total) }}</span></div>
        </div>
      </section>

      <!-- P&L view vs Cash Flow view, per the source brief's Section 7 -->
      <section>
        <div class="section-head">
          <div class="section-label">P&amp;L View vs. Cash Paid to Date</div>
          <div class="section-note">{{ YEAR }} year-to-date</div>
        </div>
        <div class="cf-table-card">
          <table class="cf-table">
            <thead>
              <tr><th></th><th>P&amp;L View</th><th>Cash Paid to Date</th></tr>
            </thead>
            <tbody>
              <tr>
                <th>Loan interest</th>
                <td>{{ fmt(data.thisYear.freeCashFlow.actualLoanInterest) }} (acct 7020, actual)</td>
                <td>{{ fmt(data.thisYear.debtService.interest) }} (per amortization schedule)</td>
              </tr>
              <tr>
                <th>Principal</th>
                <td>—</td>
                <td>{{ fmt(data.thisYear.debtService.principal) }}</td>
              </tr>
              <tr>
                <th>Catch-up interest</th>
                <td>—</td>
                <td>{{ data.thisYear.debtService.catchUpInterest > 0 ? fmt(data.thisYear.debtService.catchUpInterest) + ' (one-time)' : '—' }}</td>
              </tr>
              <tr>
                <th>Reserve transfers</th>
                <td>—</td>
                <td>{{ data.thisYear.freeCashFlow.reserveTransfers > 0 ? fmt(data.thisYear.freeCashFlow.reserveTransfers) : '—' }}</td>
              </tr>
              <tr class="total">
                <th>Bottom line</th>
                <td>Net Income: {{ fmt(data.thisYear.freeCashFlow.netIncome) }}</td>
                <td>Cash left after loans: {{ fmt(data.thisYear.freeCashFlow.freeCashFlow) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="section-note">
          Only interest is on the P&amp;L; principal, catch-up interest and reserve transfers are cash only.
        </div>
      </section>

      <!-- Debt service payment calendar -->
      <section>
        <div class="section-head">
          <div class="section-label">Upcoming Loan Payments</div>
          <div class="section-note">Next 45 days</div>
        </div>
        <div class="cf-table-card">
          <table class="cf-table upcoming">
            <thead>
              <tr><th>Date</th><th>Payee</th><th>Interest</th><th>Principal</th><th>Total</th></tr>
            </thead>
            <tbody>
              <tr v-for="p in data.upcomingPayments" :key="p.loanKey + p.date + p.type">
                <td>{{ fmtDate(p.date) }}</td>
                <td>{{ p.lender }}<span v-if="p.type === 'catch_up'" class="flag serious">catch-up</span></td>
                <td>{{ fmt(p.interest) }}</td>
                <td>{{ fmt(p.principal) }}</td>
                <td>{{ fmt(p.total) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- Loan reserve savings plan -->
      <section>
        <div class="section-head">
          <div class="section-label">Loan Reserve Savings Plan</div>
          <div class="section-note">Real transfers only</div>
        </div>
        <div class="drill-card">
          <div class="runway-head">
            <span class="name">Reserve (QBO 1002 Loan Reserve)</span>
            <span class="nums">{{ fmt(data.reserve.saved) }} in the reserve now</span>
          </div>
          <div class="runway-track">
            <div :class="['runway-fill', reservePct >= 100 ? 'good' : 'warning']" :style="{ width: reservePct + '%' }"></div>
          </div>
          <div class="runway-foot">
            <span>{{ fmt(data.reserve.plan.banked) }} banked for {{ data.reserve.plan.year }}'s {{ fmt(data.reserve.plan.need) }} of loan payments</span>
            <span v-if="data.reserve.currentWeeklyAmount">Current pace: {{ fmt(data.reserve.currentWeeklyAmount) }}/week</span>
          </div>
          <div class="runway-foot">
            <span>
              Still to transfer for {{ data.reserve.plan.year }}: <strong>{{ fmt(data.reserve.plan.stillToTransfer) }}</strong>
              <template v-if="data.reserve.plan.avgWeeklyNeeded !== null"> (about {{ fmt(data.reserve.plan.avgWeeklyNeeded) }}/week over {{ data.reserve.plan.weeks }} Mondays)</template>
            </span>
            <span v-if="data.reserve.plan.nextPayment">Next payment: {{ fmt(data.reserve.plan.nextPayment.total) }} on {{ fmtShort(data.reserve.plan.nextPayment.date) }} ({{ data.reserve.plan.nextPayment.lenders.join(', ') }})</span>
          </div>

          <div v-if="data.reserve.catchUpDate && data.reserve.projectedBalanceAtCatchUp !== null" class="catchup-projection">
            <div class="runway-head">
              <span class="name">Projected balance on {{ fmtDate(data.reserve.catchUpDate) }}</span>
              <span :class="['chip', data.reserve.onPaceForCatchUp ? 'good' : 'critical']">
                {{ data.reserve.onPaceForCatchUp ? 'On pace' : 'Behind pace' }}
              </span>
            </div>
            <div class="section-note">
              <strong>{{ fmt(data.reserve.projectedBalanceAtCatchUp) }}</strong> vs. {{ fmt(data.reserve.target) }} needed, at the planned weekly amount.
              <template v-if="!data.reserve.onPaceForCatchUp && data.reserve.catchUpShortfall">
                Short by <strong>{{ fmt(data.reserve.catchUpShortfall) }}</strong> at the current pace.
              </template>
            </div>
          </div>

          <div v-if="data.reserve.sustainability" class="catchup-projection">
            <div class="runway-head">
              <span class="name">Sustaining {{ data.reserve.sustainability.sustainYear }}'s ongoing payments</span>
              <span v-if="data.reserve.sustainability.onTrack !== null" :class="['chip', data.reserve.sustainability.onTrack ? 'good' : 'critical']">
                {{ data.reserve.sustainability.onTrack ? 'On track' : 'Behind' }}
              </span>
            </div>
            <div class="stats" style="grid-template-columns: 1fr">
              <div class="stat">
                <div class="stat-label">Recommended weekly transfer</div>
                <div class="stat-value">{{ fmt(data.reserve.sustainability.throughYear.rate) }}</div>
                <div class="stat-note">
                  every Monday through Dec {{ data.reserve.sustainability.sustainYear }} ({{ data.reserve.sustainability.throughYear.weeks }} weeks).
                  Lowest balance {{ fmt(data.reserve.sustainability.throughYear.lowestBalance) }}, {{ fmt(data.reserve.sustainability.throughYear.endBalance) }} left at year end.
                  Bare minimum {{ fmt(data.reserve.sustainability.throughYear.breakEven) }}, rounded up to $500.
                </div>
              </div>
            </div>
            <div class="section-note">
              {{ data.reserve.sustainability.sustainYear }} pace: <strong>{{ fmt(data.reserve.sustainability.recommendedWeeklyRate) }}/week</strong>,
              with {{ fmt(data.reserve.sustainability.bufferNeededForRecommendedRate) }} banked by Jan 1.
              <template v-if="data.reserve.sustainability.projectedYearEndBalance !== null && (data.reserve.sustainability.lowestBalanceBeforeYearEnd ?? 0) < 0">
                At the current pace it dips <strong>{{ fmt(Math.abs(data.reserve.sustainability.lowestBalanceBeforeYearEnd!)) }}</strong> below zero after the {{ fmtShort(data.reserve.catchUpDate!) }} payment.
              </template>
              <template v-else-if="data.reserve.sustainability.projectedYearEndBalance !== null">
                At the current pace it carries <strong>{{ fmt(data.reserve.sustainability.projectedYearEndBalance) }}</strong> into {{ data.reserve.sustainability.sustainYear }}.
              </template>
              <template v-if="data.reserve.sustainability.suggestedRemainderOfYearRate !== null && data.reserve.currentWeeklyAmount && data.reserve.sustainability.operatingCashFreedPerWeek !== null">
                <template v-if="data.reserve.sustainability.operatingCashFreedPerWeek > 0">
                  {{ fmt(data.reserve.sustainability.suggestedRemainderOfYearRate) }}/week for the rest of {{ YEAR }} would do, freeing {{ fmt(data.reserve.sustainability.operatingCashFreedTotal!) }}.
                </template>
                <template v-else-if="Math.round(data.reserve.currentWeeklyAmount) < Math.round(data.reserve.sustainability.suggestedRemainderOfYearRate)">
                  Needs at least {{ fmt(data.reserve.sustainability.suggestedRemainderOfYearRate) }}/week for the rest of {{ YEAR }}.
                </template>
              </template>
            </div>
          </div>

          <div class="transfer-history">
            <span class="toggle-link" @click="showTransferHistory = !showTransferHistory">
              {{ showTransferHistory ? 'Hide' : 'Show' }} recent transfers ({{ data.reserve.transfers.length }} recorded)
            </span>
            <table v-if="showTransferHistory" class="cf-table transfers">
              <thead><tr><th>Date</th><th>Amount</th><th>Balance</th><th>Note</th><th></th></tr></thead>
              <tbody>
                <tr v-if="balanceBeforeVisible !== null" class="balance-before">
                  <td colspan="2">{{ visibleTransfers.length ? `Balance before ${fmtDate(visibleTransfers[0]!.date)}` : 'Balance (no transfers in the last 3 months)' }}</td>
                  <td :class="balanceBeforeVisible < 0 ? 'negative' : ''">{{ fmt(balanceBeforeVisible) }}</td>
                  <td colspan="2"></td>
                </tr>
                <tr v-for="t in visibleTransfers" :key="t.id">
                  <td>{{ fmtDate(t.date) }}</td>
                  <td :class="t.amount < 0 ? 'negative' : ''">{{ fmt(t.amount) }}</td>
                  <td :class="t.balance < 0 ? 'negative' : ''">{{ fmt(t.balance) }}</td>
                  <td class="note">{{ t.note || '—' }}<span v-if="t.source === 'bank'" class="chip neutral bank-tag">bank</span></td>
                  <td class="delete-cell">
                    <button v-if="t.id === data.reserve.transfers[data.reserve.transfers.length - 1]?.id" type="button" class="delete-link" @click="deleteTransfer(t)">Delete</button>
                  </td>
                </tr>
              </tbody>
            </table>
            <span v-if="showTransferHistory && (hiddenTransferCount > 0 || showAllTransfers)" class="toggle-link" @click="showAllTransfers = !showAllTransfers">
              {{ showAllTransfers ? 'Show last 3 months only' : `Show all ${data.reserve.transfers.length} transfers` }}
            </span>
          </div>

          <BankRegisterImport :bank-sync="data.reserve.bankSync" @imported="load" />

          <form class="transfer-form" @submit.prevent="submitTransfer">
            <div class="transfer-form-row">
              <label>Date<input type="date" v-model="transferForm.date" required /></label>
              <label>Amount<input type="number" step="0.01" min="0.01" v-model.number="transferForm.amount" :placeholder="(data.reserve.currentWeeklyAmount ?? 0).toFixed(2)" required /></label>
              <label class="reversal"><input type="checkbox" v-model="transferForm.isReversal" /> Reversal / withdrawal</label>
            </div>
            <input type="text" v-model="transferForm.note" placeholder="Note (optional)" class="transfer-note" />
            <div class="transfer-form-row">
              <button type="submit" :disabled="transferSubmitting">{{ transferSubmitting ? 'Recording…' : 'Record transfer' }}</button>
              <span v-if="transferError" class="chip critical">{{ transferError }}</span>
            </div>
          </form>

          <form class="transfer-form plan-form" @submit.prevent="submitPlan">
            <div class="transfer-form-row">
              <label>Planned weekly amount<input type="number" step="0.01" min="0.01" v-model.number="planAmount" required /></label>
              <button type="submit" :disabled="planSubmitting">{{ planSubmitting ? 'Saving…' : 'Update plan' }}</button>
              <span v-if="planError" class="chip critical">{{ planError }}</span>
              <span v-else-if="planSaved" class="chip good">Plan updated</span>
            </div>
            <div class="section-note">Used for the projections above.</div>
          </form>
        </div>
      </section>
    </template>

    <div class="legend">
      <span class="chip good">Positive / on track</span>
      <span class="chip warning">In progress</span>
      <span class="chip critical">Negative</span>
    </div>

    <footer>
      <span>Debt service: real amortization schedule imported from Urban Hearth's loan documents &middot; Net Income/Depreciation: real data synced nightly from QuickBooks</span>
    </footer>
  </div>
</template>

<style scoped>
.outlook { margin: 18px 0 4px; }
.outlook .section-head { margin-bottom: 14px; }
.outlook .hero-card .figure { font-size: 30px; }
.outlook .outlook-kind { font-size: 12px; font-weight: 600; color: var(--ink-2); line-height: 1.35; }
.hero-row { display: grid; grid-template-columns: 1fr; gap: 14px; margin-bottom: 1rem; }
.hero-row.two-up { grid-template-columns: 1fr 1fr; }
.hero-row.three-up { grid-template-columns: 1fr 1fr 1fr; }
.hero-card {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 18px;
  box-shadow: var(--card-shadow); padding: 18px 20px; display: flex; flex-direction: column; gap: 10px;
}
.hero-card.anchor { background: var(--accent-wash); border-color: transparent; }
.hero-card .hero-top { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 8px; }
.hero-card .period { font-size: 13px; font-weight: 600; color: var(--ink-2); }
.hero-card .figure { font-size: 34px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; color: var(--ink); }
.hero-card .caption { font-size: 12px; color: var(--ink-3); }
.adjusted-52 { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-top: 10px; border-top: 1px solid var(--hair); font-weight: 600; }
.adjusted-52 .caption { flex-basis: 100%; font-weight: 400; }

.fcf-breakdown {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 18px;
  box-shadow: var(--card-shadow); padding: 14px 18px;
}
.fcf-row {
  display: flex; justify-content: space-between; gap: 12px; padding: 7px 0;
  font-size: 13px; border-bottom: 1px solid var(--hair); font-variant-numeric: tabular-nums;
}
.fcf-row:last-child { border-bottom: none; }
.outlook-fcf { margin-top: auto; border-top: 1px solid var(--hair); padding-top: 10px; display: flex; flex-direction: column; gap: 4px; font-variant-numeric: tabular-nums; }
.outlook-fcf-row { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; color: var(--ink); }
.outlook-fcf-row strong { font-size: 15px; }
.outlook-fcf-row.sub { font-size: 12px; color: var(--ink-3); }
.outlook-fcf-row.with-gift { border-top: 1px dashed var(--hair); padding-top: 4px; }
.gift-cards { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--hair); display: flex; flex-direction: column; gap: 6px; }
.gift-figures { display: flex; flex-wrap: wrap; gap: 8px 28px; font-variant-numeric: tabular-nums; }
.gift-figures > div { display: flex; flex-direction: column; gap: 2px; }
.gift-label { font-size: 12px; color: var(--ink-3); }
.gift-figures strong { font-size: 18px; color: var(--ink); }
.gift-estimate { margin-top: 12px; }
.fcf-details { margin-top: 10px; }
.fcf-details summary { cursor: pointer; font-size: 13px; color: var(--ink-3); padding: 4px 0; }
.fcf-details .fcf-breakdown { margin-top: 8px; }
.fcf-row.total { font-weight: 700; padding-top: 10px; border-top: 1px solid var(--hair); }

.cf-table-card {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 18px;
  box-shadow: var(--card-shadow); padding: 6px 4px; overflow-x: auto;
}
table.cf-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.cf-table th, .cf-table td { text-align: left; padding: 10px 14px; white-space: nowrap; }
.cf-table thead th { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ink-3); }
.cf-table tbody th { font-weight: 600; }
.cf-table tbody tr { border-bottom: 1px solid var(--hair); }
.cf-table tbody tr:last-child { border-bottom: none; }
.cf-table tbody tr.total th, .cf-table tbody tr.total td { border-top: 1px solid var(--hair); font-weight: 700; }
.cf-table.upcoming td, .cf-table.upcoming th { font-variant-numeric: tabular-nums; }
.cf-table .flag { display: inline-block; margin-left: 8px; font-size: 10px; font-weight: 700; color: var(--serious-text); background: var(--serious-wash); border-radius: 100px; padding: 2px 7px; }

.drill-card {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 18px;
  box-shadow: var(--card-shadow); padding: 16px 18px 18px; display: flex; flex-direction: column; gap: 10px;
}
.quiet-note { font-size: 12.5px; color: var(--ink-2); }
.runway-head { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 6px 14px; }
.runway-head .name { font-size: 14px; font-weight: 700; }
.runway-head .nums { font-size: 12px; color: var(--ink-2); font-variant-numeric: tabular-nums; }
.runway-track { position: relative; height: 22px; margin-top: 4px; border-radius: 8px; background: var(--surface-alt); overflow: hidden; }
.runway-fill { position: absolute; top: 0; bottom: 0; left: 0; border-radius: 8px; }
.runway-fill.good { background: var(--good); }
.runway-fill.warning { background: var(--warning); }
.runway-foot { display: flex; justify-content: space-between; font-size: 11px; color: var(--ink-3); }

.catchup-projection { border-top: 1px solid var(--hair); padding-top: 10px; display: flex; flex-direction: column; gap: 6px; }
.catchup-projection .section-note { line-height: 1.5; }
.bank-tag { margin-left: 6px; font-size: 10px; }
.transfer-history { border-top: 1px dashed var(--hair); padding-top: 8px; }
.toggle-link { font-size: 12px; font-weight: 600; color: var(--accent-text); cursor: pointer; user-select: none; }
.cf-table.transfers { margin-top: 8px; }
.cf-table.transfers th, .cf-table.transfers td { padding: 6px 10px; font-size: 12px; white-space: normal; }
.cf-table.transfers td.negative { color: var(--critical-text); }
.cf-table.transfers tr.balance-before td { color: var(--ink-3); font-style: italic; }
.cf-table.transfers td.note { color: var(--ink-3); }
.cf-table.transfers .delete-link { background: none; border: 0; padding: 0; font-size: 12px; font-weight: 600; color: var(--critical-text); cursor: pointer; }

.transfer-form {
  display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--hair); padding-top: 12px;
}
.transfer-form-row { display: flex; flex-wrap: wrap; align-items: end; gap: 12px; }
.transfer-form label {
  display: flex; flex-direction: column; gap: 3px; font-size: 11px; font-weight: 600; color: var(--ink-3);
}
.transfer-form label.reversal { flex-direction: row; align-items: center; gap: 6px; font-weight: 500; }
.transfer-form input[type="date"], .transfer-form input[type="number"] {
  font-size: 13px; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--hair);
  background: var(--surface); color: var(--ink); width: 150px;
}
.transfer-form input.transfer-note {
  font-size: 13px; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--hair);
  background: var(--surface); color: var(--ink); width: 100%;
}
.transfer-form button {
  font-size: 12px; font-weight: 700; padding: 7px 14px; border-radius: 100px; border: none;
  background: var(--accent); color: white; cursor: pointer;
}
.transfer-form button:disabled { opacity: 0.6; cursor: default; }

@media (max-width: 760px) {
  .cf-table th, .cf-table td { padding: 8px 10px; }
  .hero-row.two-up, .hero-row.three-up { grid-template-columns: 1fr; }
}
</style>
