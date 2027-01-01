<script setup lang="ts">
import site from '~/config/site.json'
import { useBudgetYear, useActualsYear, hybridYearTotalsPastActual, monthCategoryBudget, netIncome, currentAsOfMonth, firstOpenMonth } from '~/composables/useBudgetData'
import { businessToday } from '#shared/utils/business-year'
import { yearOutlook } from '~/utils/yearOutlook'
import { salesGoal } from '~/utils/salesGoal'
import { projectMonthRevenue, type NightlyProjectionSummary } from '~/utils/revenueProjection'

useHead({ title: `${site.restaurantName} — Cash & Loans` })

// This year, or a finished one picked with the year switch (?year=2026). A finished year shows its result and
// its coverage ratio; the reserve plan, runway and upcoming payments are about now, so they stay on this year.
const { year: YEAR, isPast: finished, isClosing } = useResultsYear()

type Payment = { loanKey: string, lender: string, date: string, type: 'catch_up' | 'regular', interest: number, principal: number, total: number }
type PeriodFigures = {
  debtService: { principal: number, interest: number, catchUpInterest: number, totalCashOut: number, payments: Payment[] }
  freeCashFlow: { hasData: boolean, netIncome: number, depreciation: number, actualLoanInterest: number, preOpeningNonCashAddBack: number, nonCashAdjustments: { label: string, amount: number }[], reserveTransfers: number, reserveInterest: number, principal: number, catchUpInterest: number, reserveFundedPrincipal: number, reserveFundedCatchUpInterest: number, freeCashFlow: number, totals: Record<string, number> }
}
type ReserveTransfer = { id: number, date: string, amount: number, note: string | null, balance: number, source?: 'manual' | 'bank' }
type ReservePlan = { year: number, need: number, banked: number, stillToTransfer: number, weeks: number, avgWeeklyNeeded: number | null, nextPayment: { date: string, total: number, lenders: string[] } | null }
type ReserveSustainability = {
  sustainYear: number
  catchUpYearOver: boolean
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
type YearProjection = { principal: number, catchUpInterest: number, reserveFundedPrincipal: number, reserveFundedCatchUpInterest: number, depreciation: number, reserveTransfers: number, preOpeningNonCashAddBack: number, loanCashNeeded: number, remainingLoanCashNeeded: number, remainingSbaPrincipal: number, remainingTransfers: number, remainingTransferCount: number, minimumWeeklyTransfer: number | null, minimumDepositsBeforeCatchUp: number | null, yearEndBufferNeeded: number | null, weeksBeforeCatchUp: number | null, plannedRemainingTransfers: number, reservePaymentsLeft: number, weeklyTransferAmount: number, breakevenNetIncome: number, giftCardCushion: number, giftCards: GiftCards | null, giftCardDecemberEstimate?: GiftCardDecemberEstimate | null }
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
  // From 2027 every loan is paid from the reserve, so cash left after loans is a two-step sum.
  allFromReserve: boolean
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
const { monthlyData: budgetMonthlyData } = useBudgetYear(YEAR)
const { monthlyActuals } = useActualsYear(YEAR)
const baselineYearTotals = computed(() => {
  if (!budgetMonthlyData.value.length) return null
  return hybridYearTotalsPastActual(
    (m, cat) => monthCategoryBudget(budgetMonthlyData.value[m - 1], cat),
    monthlyActuals.value,
    firstOpenMonth(YEAR)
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
  if (finished) return
  try {
    const month = currentAsOfMonth(YEAR)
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
  if (!baseline || finished) return null
  const asOfMonth = currentAsOfMonth(YEAR)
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
const projectedFreeCashFlowForYear = computed<number | null>(() => {
  if (projectedNetIncomeForYear.value === null || !data.value) return null
  return projectedNetIncomeForYear.value - data.value.yearProjection.breakevenNetIncome
})

// The sales goal as a sum: what this year needs beside what is budgeted, from sales down to what is left after
// the loans. Both columns use the budget base (actuals for finished months, budget for the rest); this month's
// live forecast is on the Latest forecast card below. Loan interest and principal are the year's scheduled
// payments, so interest the P&L records but nobody is paid this year (Miller's, until July 2027) is in neither
// row, and depreciation is left out of expenses: that is what makes Budgeted end at Net Income − breakevenNetIncome.
const goal = computed(() => {
  const baseline = baselineYearTotals.value
  if (!baseline || !data.value) return null
  const sales = salesGoal(baseline, data.value.yearProjection.breakevenNetIncome)
  if (sales === null) return null
  const { loanInterestExpenseForYear, budgetedDepreciationForYear } = data.value.covenant.fullYearProjectionInputs
  const loans = data.value.covenant.annualDebtService
  const interest = loans.interest + loans.catchUpInterest
  const expenses = baseline.labor + baseline.opex + (baseline.other_expense ?? 0) - (baseline.other_income ?? 0)
    - loanInterestExpenseForYear - budgetedDepreciationForYear
  const neededCogs = sales * baseline.cogs / baseline.revenue
  const left = (revenue: number, cogs: number) => {
    const n = revenue - cogs - expenses - interest - loans.principal
    return Math.abs(n) < 0.5 ? 0 : n
  }
  return {
    rows: [
      { label: 'Sales', needed: sales, budgeted: baseline.revenue },
      { label: 'Food & drink cost', needed: -neededCogs, budgeted: -baseline.cogs },
      { label: 'Expenses, except loan interest', needed: -expenses, budgeted: -expenses },
      { label: 'Loan interest', needed: -interest, budgeted: -interest },
      { label: 'Loan principal', needed: -loans.principal, budgeted: -loans.principal }
    ],
    left: { needed: left(sales, neededCogs), budgeted: left(baseline.revenue, baseline.cogs) },
    salesGap: baseline.revenue - sales
  }
})

// Gift card cash is a pure cushion: shown beside the outlook, never part of
// the breakeven, Net Income or Free Cash Flow.
const decEstimate = computed(() => data.value?.yearProjection?.giftCardDecemberEstimate ?? null)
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
  return f ? f.principal + f.reserveTransfers - f.reserveInterest : 0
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
const todayIso = () => businessToday()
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
    <ResultsYearToggle closing-note />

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
              <span class="period">{{ finished ? `${YEAR}: left after the loans` : `${YEAR} so far: left after the loans` }}</span>
              <span v-if="data.thisYear.freeCashFlow.hasData" :class="['chip', data.thisYear.freeCashFlow.freeCashFlow >= 0 ? 'good' : 'critical']">
                {{ data.thisYear.freeCashFlow.freeCashFlow >= 0 ? 'Covered' : 'Short' }}
              </span>
            </div>
            <div class="figure">{{ fmt(data.thisYear.freeCashFlow.freeCashFlow) }}</div>
            <div v-if="data.thisYear.freeCashFlow.hasData" class="caption">{{ data.thisYear.freeCashFlow.freeCashFlow >= 0 ? 'Profit covered the money put toward the loans, with this much left over.' : 'Profit fell this much short of the money put toward the loans.' }} Gift cards count only when they're used.</div>
            <div v-else class="caption">Nothing synced from QuickBooks for {{ YEAR }} yet.</div>
          </div>
        </div>

        <!-- 2027 on: every loan is paid from the reserve, so the whole sum fits in one short list. -->
        <div v-if="data.allFromReserve" class="fcf-breakdown">
          <div class="fcf-row"><span>Net Income (profit, from QuickBooks)</span><span>{{ fmt(data.thisYear.freeCashFlow.netIncome) }}</span></div>
          <div v-if="data.thisYear.freeCashFlow.depreciation !== 0" class="fcf-row"><span>+ Depreciation (an expense with no cash paid)</span><span>{{ fmt(data.thisYear.freeCashFlow.depreciation) }}</span></div>
          <div class="fcf-row"><span>+ Loan interest (already taken out of profit, but the reserve pays it)</span><span>{{ fmt(data.thisYear.freeCashFlow.actualLoanInterest) }}</span></div>
          <div class="fcf-row"><span>− Moved into the loan reserve (covers principal and interest)</span><span>{{ fmt(-data.thisYear.freeCashFlow.reserveTransfers) }}</span></div>
          <div class="fcf-row total"><span>{{ data.thisYear.freeCashFlow.freeCashFlow >= 0 ? '= Left after the loans' : '= Short of covering the loans so far' }}</span><span>{{ fmt(data.thisYear.freeCashFlow.freeCashFlow) }}</span></div>
        </div>
        <template v-else>
        <div class="fcf-breakdown">
          <div class="fcf-row"><span>Profit, with non-cash costs added back</span><span>{{ fmt(fcfEarned) }}</span></div>
          <div class="fcf-row"><span>Put toward the loans (beyond the interest already in profit)</span><span>{{ fmt(-fcfTowardLoans) }}</span></div>
          <div class="fcf-row total"><span>{{ data.thisYear.freeCashFlow.freeCashFlow >= 0 ? 'Left after the loans' : 'Short of covering the loans' }}</span><span>{{ fmt(data.thisYear.freeCashFlow.freeCashFlow) }}</span></div>
        </div>
        <details class="fcf-details">
          <summary>Show the math</summary>
          <div class="fcf-breakdown">
            <div class="fcf-row"><span>Net Income (from QBO P&amp;L)</span><span>{{ fmt(data.thisYear.freeCashFlow.netIncome) }}</span></div>
            <div v-if="data.thisYear.freeCashFlow.depreciation !== 0" class="fcf-row"><span>+ Depreciation</span><span>{{ fmt(data.thisYear.freeCashFlow.depreciation) }}</span></div>
            <div v-for="adj in data.thisYear.freeCashFlow.nonCashAdjustments.filter(a => a.amount !== 0)" :key="adj.label" class="fcf-row"><span>+ {{ adj.label }} (already paid with loan proceeds)</span><span>{{ fmt(adj.amount) }}</span></div>
            <div class="fcf-row"><span>= Profit, with non-cash costs added back</span><span>{{ fmt(fcfEarned) }}</span></div>
            <div class="fcf-row"><span>− SBA principal paid directly (through Oct 12)</span><span>{{ fmt(-data.thisYear.freeCashFlow.principal) }}</span></div>
            <div class="fcf-row"><span>+ Interest on those loans (already taken out of 2026 profit)</span><span>{{ fmt(data.thisYear.freeCashFlow.reserveInterest) }}</span></div>
            <div class="fcf-row"><span>− Moved into the loan reserve (covers principal and interest)</span><span>{{ fmt(-data.thisYear.freeCashFlow.reserveTransfers) }}</span></div>
          </div>
        </details>
        </template>
      </section>

      <!-- Year-end projection — how much profit is needed to actually
           service the loans (not just interest, which is already inside Net
           Income) vs. how much profit the year is on track for: real
           actuals for already-elapsed months, budget for the rest. -->
      <section v-if="data.yearProjection">
        <div class="section-head">
          <div class="section-label">{{ finished ? 'Year-End Result' : 'Year-End Projection' }}</div>
          <div class="section-note">{{ YEAR }} full year</div>
        </div>
        <div v-if="finished" class="hero-row two-up">
          <div class="hero-card anchor">
            <div class="hero-top">
              <span class="period">Net Income (profit)</span>
              <span v-if="projectedNetIncomeForYear !== null" :class="['chip', projectedNetIncomeForYear >= data.yearProjection.breakevenNetIncome ? 'good' : 'critical']">
                {{ projectedNetIncomeForYear >= data.yearProjection.breakevenNetIncome ? `✓ ${fmt(projectedNetIncomeForYear - data.yearProjection.breakevenNetIncome)} above needed` : `▲ ${fmt(data.yearProjection.breakevenNetIncome - projectedNetIncomeForYear)} short` }}
              </span>
            </div>
            <div class="figure">{{ projectedNetIncomeForYear !== null ? fmt(projectedNetIncomeForYear) : '—' }}</div>
            <div v-if="data.yearProjection.giftCards && projectedFreeCashFlowForYear !== null" class="outlook-fcf">
              <div class="outlook-fcf-row sub"><span>Gift card cash, {{ fmtShort(data.yearProjection.giftCards.startDate) }} – {{ fmtShort(data.yearProjection.giftCards.throughDate) }}</span><span>{{ fmtSigned(data.yearProjection.giftCardCushion) }}</span></div>
              <div class="outlook-fcf-row with-gift"><span>Left after the loans, with gift card cash</span><strong :class="projectedFreeCashFlowForYear + data.yearProjection.giftCardCushion >= 0 ? 'pos' : 'neg'">{{ fmt(projectedFreeCashFlowForYear + data.yearProjection.giftCardCushion) }}</strong></div>
            </div>
          </div>
          <div class="hero-card">
            <div class="hero-top">
              <span class="period">Profit needed to cover the loans</span>
            </div>
            <div class="figure">{{ fmt(data.yearProjection.breakevenNetIncome) }}</div>
            <div class="caption">Full-year Net Income at which cash left after loans is $0.</div>
          </div>
        </div>
        <div v-if="!finished && goal" class="hero-row">
          <div class="hero-card anchor">
            <table class="goal-table">
              <thead>
                <tr><td></td><th scope="col">Needed</th><th scope="col">Budgeted</th></tr>
              </thead>
              <tbody>
                <tr v-for="(row, i) in goal.rows" :key="row.label" :class="{ 'goal-sales': i === 0 }">
                  <th scope="row">{{ row.label }}</th>
                  <td>{{ fmt(row.needed) }}</td>
                  <td>{{ fmt(row.budgeted) }}</td>
                </tr>
                <tr class="goal-total">
                  <th scope="row">Left after the loans</th>
                  <td>{{ fmt(goal.left.needed) }}</td>
                  <td>{{ fmt(goal.left.budgeted) }}</td>
                </tr>
              </tbody>
            </table>
            <div class="goal-gap">
              <span :class="['chip', goal.salesGap >= 0 ? 'good' : 'critical']">{{ goal.salesGap >= 0 ? `✓ Budgeted sales ${fmt(goal.salesGap)} above needed` : `▲ Budgeted sales ${fmt(-goal.salesGap)} short` }}</span>
            </div>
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
              <div class="figure">{{ fmt(sc.netIncome) }} <span class="figure-label">Net Income</span></div>
              <div class="caption">{{ fmt(sc.totals.revenue) }} revenue<template v-if="sc.key !== 'budget'">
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
          <div v-if="!outlook.scenarios.some(s => s.key === 'forecast')" class="quiet-note small">The latest-forecast card appears once this month's sales projection is available.</div>
        </div>

        <!-- Fallback when the outlook can't be built (no year totals yet): the plain budget projection. -->
        <div v-else-if="!finished && projectedNetIncomeForYear !== null" class="hero-row two-up">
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
        <div v-if="!finished && !outlook && projectedFreeCashFlowForYear !== null" class="section-note">
          At budget, projected year-end cash left after loans: <strong>{{ fmt(projectedFreeCashFlowForYear) }}</strong>
        </div>
      </section>

      <!-- Month-by-month operating cash runway from an entered checking balance (Kit, 2026-12-15). -->
      <CashRunway
        v-if="!finished"
        :this-year-budget="budgetMonthlyData"
        :this-year="YEAR"
        :weekly-transfer="data.yearProjection.weeklyTransferAmount"
        :dec-estimate="decEstimate"
      />

      <!-- Eastern Bank's Debt Service Coverage Ratio covenant (Loan
           Agreement §5.24) — informational tracking only, not a live
           covenant test. Tested at each year-end from FY2026, not quarterly, despite Eastern Bank's periodic
           financial requests. Scoped to the SBA + 5 original investor
           loans only (the all-10-loans version was removed 2026-10-26). -->
      <section v-if="data.covenantScoped">
        <div class="section-head">
          <div class="section-label">Loan Coverage Ratio, DSCR (SBA + 5 investor loans)</div>
          <div class="section-note">{{ data.covenantScoped.minimumRatio.toFixed(2) }}x minimum, tested each year-end from FY2026</div>
        </div>
        <div class="hero-row">
          <div class="hero-card">
            <div class="hero-top">
              <span class="period">{{ finished ? '' : 'Projected ' }}FY{{ data.covenantScoped.testYear }} coverage ratio{{ isClosing ? ', preliminary' : '' }}</span>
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
          <div class="fcf-row"><span>Net Income ({{ finished ? 'full year' : 'projected, full year' }})</span><span>{{ projectedNetIncomeForYear !== null ? fmt(projectedNetIncomeForYear) : '—' }}</span></div>
          <div class="fcf-row"><span>+ Loan interest expense (account 7020, full year)</span><span>{{ fmt(data.covenantScoped.fullYearProjectionInputs.loanInterestExpenseForYear) }}</span></div>
          <div class="fcf-row"><span>+ Depreciation ({{ finished ? 'posted' : 'budgeted' }}, full year)</span><span>{{ fmt(data.covenantScoped.fullYearProjectionInputs.budgetedDepreciationForYear) }}</span></div>
          <div class="fcf-row total"><span>= EBITDA (operating profit before interest &amp; depreciation)</span><span>{{ projectedEbitdaScoped !== null ? fmt(projectedEbitdaScoped) : '—' }}</span></div>
          <div class="fcf-row"><span>Annual debt service (principal + interest + catch-up)</span><span>{{ fmt(data.covenantScoped.annualDebtService.total) }}</span></div>
        </div>
      </section>

      <!-- P&L view vs Cash Flow view, per the source brief's Section 7 -->
      <section>
        <div class="section-head">
          <div class="section-label">P&amp;L View vs. Cash Paid to Date</div>
          <div class="section-note">{{ finished ? `${YEAR} full year` : `${YEAR} year-to-date` }}</div>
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
              <tr v-if="data.thisYear.debtService.catchUpInterest > 0">
                <th>Catch-up interest</th>
                <td>—</td>
                <td>{{ fmt(data.thisYear.debtService.catchUpInterest) }} (one-time)</td>
              </tr>
              <tr>
                <th>Moved into the reserve</th>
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
          Only interest is on the P&amp;L. The reserve's payments come out of the money moved into it, not on top of it.
        </div>
      </section>

      <!-- Debt service payment calendar -->
      <section v-if="!finished">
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
      <section v-if="!finished">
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
              <span class="name">{{ data.reserve.sustainability.catchUpYearOver ? 'Keeping up with' : 'Sustaining' }} {{ data.reserve.sustainability.sustainYear }}'s {{ data.reserve.sustainability.catchUpYearOver ? '' : 'ongoing ' }}payments</span>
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
            <div v-if="data.reserve.sustainability.catchUpYearOver" class="section-note">
              <template v-if="data.reserve.currentWeeklyAmount && data.reserve.sustainability.projectedYearEndBalance !== null">
                At {{ fmt(data.reserve.currentWeeklyAmount) }}/week it
                <template v-if="(data.reserve.sustainability.lowestBalanceBeforeYearEnd ?? 0) < 0">drops as much as <strong>{{ fmt(Math.abs(data.reserve.sustainability.lowestBalanceBeforeYearEnd!)) }}</strong> below zero along the way.</template>
                <template v-else>ends {{ data.reserve.sustainability.sustainYear }} with <strong>{{ fmt(data.reserve.sustainability.projectedYearEndBalance) }}</strong>.</template>
              </template>
            </div>
            <div v-else class="section-note">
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
.goal-table { width: 100%; max-width: 640px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.goal-table th, .goal-table td { padding: 7px 0 7px 16px; text-align: right; vertical-align: baseline; white-space: nowrap; }
.goal-table tr > :first-child { padding-left: 0; text-align: left; white-space: normal; }
.goal-table thead th { padding-top: 0; font-size: 13px; font-weight: 600; color: var(--ink-2); }
.goal-table tbody th { font-size: 14px; font-weight: 500; color: var(--ink-2); }
.goal-table tbody td { font-size: 16px; font-weight: 500; color: var(--ink); }
.goal-table tbody .goal-sales th, .goal-table tbody .goal-total th { font-weight: 700; color: var(--ink); }
.goal-table tbody .goal-sales td, .goal-table tbody .goal-total td { font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
.goal-table tbody tr + tr > * { border-top: 1px solid var(--hair); }
.goal-table tbody .goal-total > * { border-top: 2px solid var(--ink-3); }
.goal-gap { margin-top: 10px; }
.goal-gap .chip { white-space: normal; }
@media (max-width: 560px) {
  .goal-table th, .goal-table td { padding-left: 8px; }
  .goal-table tbody th { font-size: 13px; }
  .goal-table tbody td { font-size: 14px; }
  .goal-table tbody .goal-sales td, .goal-table tbody .goal-total td { font-size: 16px; }
}
.outlook { margin: 18px 0 4px; }
.outlook .section-head { margin-bottom: 14px; }
.outlook .hero-card .figure { font-size: 30px; }
.outlook .figure-label { font-size: 16px; font-weight: 700; letter-spacing: 0; white-space: nowrap; }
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
