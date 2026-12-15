<script setup lang="ts">
// Month-by-month operating cash runway (Cash & Loans, Kit 2026-12-15). Math in app/utils/cashRunway.ts;
// inputs (balance, one-off items, gift card history) from /api/cashflow/runway.
import { BUDGET_YEARS, MONTH_NAMES, useBudgetYear, type MonthData, type Category } from '~/composables/useBudgetData'
import { useCurrentMonthProjection } from '~/composables/useCurrentMonthProjection'
import { buildCashRunway, monthKey, type RunwayMonthInput } from '~/utils/cashRunway'
import { paydaysInMonth } from '#shared/utils/labor-model'

const props = defineProps<{
  // This year's budget, already loaded by the page (one MonthData per month).
  thisYearBudget: MonthData[]
  thisYear: number
  weeklyTransfer: number
  // December gift card estimate from /api/cashflow (null outside Nov 1 – Dec 30).
  decEstimate: { remainingNet: number, decemberSoldSoFar: number, decemberRedeemedSoFar: number } | null
}>()

type RunwayInputs = {
  balance: { asOf: string, amount: number, updatedAt: string } | null
  items: { id: number, month: string, label: string, amount: number }[]
  giftCardNetByMonth: Record<string, number>
  giftCardThrough: string | null
}
const inputs = ref<RunwayInputs | null>(null)
const loadError = ref<string | null>(null)
async function load() {
  loadError.value = null
  try {
    inputs.value = await $fetch<RunwayInputs>('/api/cashflow/runway')
  } catch (err: any) {
    loadError.value = err?.data?.statusMessage || err?.message || 'Failed to load the cash runway'
  }
}
onMounted(load)

// Next year's budget, when the app plans one.
const nextYear = props.thisYear + 1
const hasNextYear = BUDGET_YEARS.includes(nextYear)
const { monthlyData: nextYearBudget } = hasNextYear ? useBudgetYear(nextYear) : { monthlyData: ref<MonthData[]>([]) }

const now = new Date()
const curYear = now.getFullYear()
const curMonth = now.getMonth() + 1
const todayIso = `${monthKey(curYear, curMonth)}-${String(now.getDate()).padStart(2, '0')}`
function budgetFor(year: number, month: number): MonthData | undefined {
  if (year === props.thisYear) return props.thisYearBudget[month - 1]
  if (year === nextYear) return nextYearBudget.value[month - 1]
  return undefined
}
const currentMonthData = computed(() => budgetFor(curYear, curMonth))
const { projection, actuals } = useCurrentMonthProjection(curYear, curMonth, currentMonthData)

const SIGN: Record<Category, number> = { revenue: 1, cogs: -1, labor: -1, opex: -1, other_income: 1, other_expense: -1 }
function leafAccounts(md: MonthData) {
  const parents = new Set(md.accounts.map(a => a.parentAccountId).filter(id => id !== null))
  return md.accounts.filter(a => !parents.has(a.accountId))
}
const isInterest = (n: string | null) => n === '7020'

// Every month from this one through the last budgeted December. null while loading.
const monthInputs = computed<RunwayMonthInput[] | null>(() => {
  const inp = inputs.value
  const asOf = inp?.balance?.asOf
  if (!inp || !asOf) return null
  const cur = currentMonthData.value
  const proj = projection.value
  const act = actuals.value
  if (!cur || !proj || !act) return null
  const lastYear = hasNextYear ? nextYear : props.thisYear
  const out: RunwayMonthInput[] = []
  for (let i = 0; ; i++) {
    const y = curYear + Math.floor((curMonth - 1 + i) / 12)
    const m = ((curMonth - 1 + i) % 12) + 1
    if (y > lastYear) break
    const md = budgetFor(y, m)
    if (!md || !md.accounts.length) break
    const leaves = leafAccounts(md)
    let profit = 0
    let interest = 0
    if (y === curYear && m === curMonth) {
      // What is still to come this month: projected month end − actual so far.
      for (const a of leaves) {
        const rest = (proj.byAccount.get(a.accountId) ?? 0) - (act[a.accountId] ?? 0)
        profit += SIGN[a.category] * rest
        if (isInterest(a.accountNumber)) interest += Math.max(0, rest)
      }
    } else {
      for (const a of leaves) {
        profit += SIGN[a.category] * (a.amount ?? 0)
        if (isInterest(a.accountNumber)) interest += a.amount ?? 0
      }
    }
    out.push({ year: y, month: m, profit, interest, ...giftCardsFor(y, m, asOf, inp) })
  }
  return out
})

// Gift card cash: December's own estimate while it runs; otherwise the same month last year (a closed month
// of history only), pro-rated for the part of the current month still to come.
function giftCardsFor(y: number, m: number, asOf: string, inp: RunwayInputs): Pick<RunwayMonthInput, 'giftCards' | 'giftCardSource'> {
  const dec = props.decEstimate
  const isCurrent = y === curYear && m === curMonth
  if (isCurrent && m === 12 && dec) return { giftCards: dec.remainingNet, giftCardSource: 'estimate' }
  const ly = monthKey(y - 1, m)
  const lyEnd = `${ly}-${String(new Date(y - 1, m, 0).getDate()).padStart(2, '0')}`
  let net: number | null = null
  if (inp.giftCardThrough && inp.giftCardThrough >= lyEnd) net = inp.giftCardNetByMonth[ly] ?? 0
  else if (m === 12 && y - 1 === curYear && curMonth === 12 && dec) net = dec.decemberSoldSoFar - dec.decemberRedeemedSoFar + dec.remainingNet
  if (net === null) return { giftCards: 0, giftCardSource: 'none' }
  if (isCurrent) {
    const days = new Date(y, m, 0).getDate()
    const asOfDay = asOf.startsWith(monthKey(y, m)) ? Number(asOf.slice(8, 10)) : 0
    net *= Math.max(0, days - asOfDay) / days
  }
  return { giftCards: net, giftCardSource: 'last-year' }
}

const balanceIsCurrent = computed(() => {
  const asOf = inputs.value?.balance?.asOf
  return !!asOf && asOf >= `${monthKey(curYear, curMonth)}-01` && asOf <= todayIso
})
const runway = computed(() => {
  const bal = inputs.value?.balance
  if (!bal || !balanceIsCurrent.value || !monthInputs.value) return null
  return buildCashRunway({ startIso: bal.asOf, startBalance: bal.amount, months: monthInputs.value, weeklyTransfer: props.weeklyTransfer, items: inputs.value!.items })
})

// One payroll: this month's budgeted labor (wages, taxes, benefits) ÷ its paychecks.
const onePayroll = computed(() => {
  const md = currentMonthData.value
  const n = paydaysInMonth(curYear, curMonth)
  if (!md || n === 0) return null
  const labor = leafAccounts(md).filter(a => a.category === 'labor').reduce((s, a) => s + (a.amount ?? 0), 0)
  return labor > 0 ? labor / n : null
})
type Tone = 'good' | 'warning' | 'critical'
function tone(balance: number): Tone {
  if (balance < 0) return 'critical'
  if (onePayroll.value !== null && balance < onePayroll.value) return 'warning'
  return 'good'
}
const MARK: Record<Tone, string> = { good: '✓', warning: '▲', critical: '⚠' }
const LABEL: Record<Tone, string> = { good: 'covers a payroll', warning: 'under one payroll', critical: 'overdrawn' }

function fmt(n: number) {
  return `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString()}`
}
function fmtSigned(n: number) {
  const r = Math.round(n)
  return r === 0 ? '$0' : `${r > 0 ? '+' : '−'}$${Math.abs(r).toLocaleString()}`
}
const monthName = (key: string) => {
  const [y, m] = key.split('-').map(Number) as [number, number]
  return `${MONTH_NAMES[m - 1]} ${y}`
}
function fmtDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

// ---- Balance form ----
const balanceForm = ref<{ asOf: string, amount: number | null }>({ asOf: todayIso, amount: null })
const editingBalance = ref(false)
const saving = ref(false)
const formError = ref<string | null>(null)
// Open the balance form only when none has ever been entered.
watch(inputs, (v) => {
  if (v && !v.balance) editingBalance.value = true
}, { immediate: true })
function startEditBalance() {
  const b = inputs.value?.balance
  balanceForm.value = { asOf: todayIso, amount: b ? Math.round(b.amount) : null }
  editingBalance.value = true
}
async function saveBalance() {
  formError.value = null
  const amount = balanceForm.value.amount
  if (amount === null || !Number.isFinite(amount)) { formError.value = 'Enter the balance'; return }
  saving.value = true
  try {
    await $fetch('/api/cashflow/runway-balance', { method: 'POST', body: { asOf: balanceForm.value.asOf, amount } })
    editingBalance.value = false
    await load()
  } catch (err: any) {
    formError.value = err?.data?.statusMessage || err?.message || 'Failed to save the balance'
  } finally {
    saving.value = false
  }
}

// ---- One-off items ----
const monthOptions = computed(() => (runway.value?.rows ?? []).map(r => r.key))
const itemForm = ref<{ month: string, label: string, amount: number | null, direction: 'in' | 'out' }>({ month: '', label: '', amount: null, direction: 'in' })
async function addItem() {
  formError.value = null
  const f = itemForm.value
  if (!f.month) { formError.value = 'Pick a month'; return }
  if (!f.label.trim()) { formError.value = 'Name the item'; return }
  if (!f.amount || !Number.isFinite(f.amount)) { formError.value = 'Enter an amount'; return }
  saving.value = true
  try {
    await $fetch('/api/cashflow/runway-item', { method: 'POST', body: { month: f.month, label: f.label, amount: f.direction === 'in' ? Math.abs(f.amount) : -Math.abs(f.amount) } })
    itemForm.value = { month: f.month, label: '', amount: null, direction: 'in' }
    await load()
  } catch (err: any) {
    formError.value = err?.data?.statusMessage || err?.message || 'Failed to add the item'
  } finally {
    saving.value = false
  }
}
async function removeItem(item: { id: number, label: string, amount: number }) {
  if (!confirm(`Remove "${item.label}" (${fmtSigned(item.amount)})?`)) return
  try {
    await $fetch('/api/cashflow/runway-item', { method: 'DELETE', query: { id: item.id } })
    await load()
  } catch (err: any) {
    formError.value = err?.data?.statusMessage || err?.message || 'Failed to remove the item'
  }
}
</script>

<template>
  <section class="runway">
    <div class="section-head">
      <div class="section-label">Cash Runway</div>
      <div class="section-note">Operating account, month-end balances</div>
    </div>
    <div v-if="loadError" class="section-note neg">{{ loadError }}</div>
    <div v-else-if="!inputs" class="section-note">Loading…</div>
    <div v-else class="drill-card">
      <!-- Starting balance -->
      <div v-if="inputs.balance && !editingBalance" class="balance-line">
        <span>Starting from <strong>{{ fmt(inputs.balance.amount) }}</strong> in checking on {{ fmtDate(inputs.balance.asOf) }}</span>
        <span v-if="!balanceIsCurrent" class="chip warning">▲ From an earlier month: enter this month's</span>
        <button type="button" class="link-btn" @click="startEditBalance">Update balance</button>
      </div>
      <form v-else class="runway-form" @submit.prevent="saveBalance">
        <span class="form-lead">Operating checking balance</span>
        <label>on <input v-model="balanceForm.asOf" type="date" :max="todayIso" required></label>
        <label>$ <input v-model.number="balanceForm.amount" type="number" step="1" placeholder="e.g. 40000" aria-label="Balance" required></label>
        <button type="submit" :disabled="saving">Save</button>
        <button v-if="inputs.balance" type="button" class="link-btn" @click="editingBalance = false">Cancel</button>
      </form>

      <template v-if="runway">
        <div class="stats">
          <div v-if="runway.lowest" :class="['stat', tone(runway.lowest.balance) === 'good' ? 'good' : 'concern']">
            <span class="stat-label">Lowest month end</span>
            <span class="stat-value">{{ fmt(runway.lowest.balance) }}</span>
            <span class="stat-note"><span class="stat-mark">{{ MARK[tone(runway.lowest.balance)] }}</span>{{ monthName(runway.lowest.key) }}, {{ LABEL[tone(runway.lowest.balance)] }}</span>
          </div>
          <div :class="['stat', tone(runway.endBalance) === 'good' ? 'good' : 'concern']">
            <span class="stat-label">{{ monthName(runway.rows[runway.rows.length - 1]!.key) }}</span>
            <span class="stat-value">{{ fmt(runway.endBalance) }}</span>
            <span class="stat-note"><span class="stat-mark">{{ MARK[tone(runway.endBalance)] }}</span>{{ LABEL[tone(runway.endBalance)] }}</span>
          </div>
          <div v-if="onePayroll !== null" class="stat">
            <span class="stat-label">One payroll</span>
            <span class="stat-value">{{ fmt(onePayroll) }}</span>
            <span class="stat-note">the cushion each month is judged by</span>
          </div>
        </div>

        <div class="table-wrap">
          <table class="runway-table">
            <thead>
              <tr>
                <th>Month</th>
                <th class="num">Profit</th>
                <th class="num">+ Loan interest</th>
                <th class="num">− To reserve</th>
                <th class="num">Gift cards</th>
                <th class="num">One-off</th>
                <th class="num">Month end</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in runway.rows" :key="r.key" :class="['tone-' + tone(r.endBalance)]">
                <td>{{ monthName(r.key) }}<span v-if="r.year === curYear && r.month === curMonth" class="sub"> rest of month</span></td>
                <td class="num">{{ fmtSigned(r.profit) }}</td>
                <td class="num">{{ fmtSigned(r.interest) }}</td>
                <td class="num" :title="`${r.transferCount} Monday transfer${r.transferCount === 1 ? '' : 's'}`">{{ fmtSigned(-r.transfers) }}</td>
                <td class="num" :title="r.giftCardSource === 'estimate' ? 'December estimate' : r.giftCardSource === 'last-year' ? 'Same month last year' : 'No history'">{{ r.giftCardSource === 'none' ? '—' : fmtSigned(r.giftCards) }}</td>
                <td class="num" :title="r.items.map(i => `${i.label} ${fmtSigned(i.amount)}`).join(', ')">{{ r.items.length ? fmtSigned(r.itemsTotal) : '—' }}</td>
                <td class="num strong">{{ fmt(r.endBalance) }}</td>
                <td><span :class="['chip', tone(r.endBalance)]">{{ MARK[tone(r.endBalance)] }} {{ LABEL[tone(r.endBalance)] }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="section-note">Later months are the budget (no buyouts or retail, few events). A payroll week can dip below a month end.</div>

        <!-- One-off items -->
        <div class="items">
          <div class="items-head">One-off cash</div>
          <ul v-if="inputs.items.length" class="item-list">
            <li v-for="i in inputs.items" :key="i.id">
              <span>{{ monthName(i.month) }} · {{ i.label }}</span>
              <span :class="i.amount >= 0 ? 'pos' : 'neg'">{{ fmtSigned(i.amount) }}</span>
              <button type="button" class="link-btn" @click="removeItem(i)">Remove</button>
            </li>
          </ul>
          <form class="runway-form" @submit.prevent="addItem">
            <select v-model="itemForm.month" aria-label="Month">
              <option value="" disabled>Month</option>
              <option v-for="k in monthOptions" :key="k" :value="k">{{ monthName(k) }}</option>
            </select>
            <input v-model="itemForm.label" type="text" maxlength="80" placeholder="e.g. Mass Ave sale" aria-label="What it is">
            <select v-model="itemForm.direction" aria-label="In or out">
              <option value="in">Money in</option>
              <option value="out">Money out</option>
            </select>
            <label>$ <input v-model.number="itemForm.amount" type="number" min="0" step="1" aria-label="Amount"></label>
            <button type="submit" :disabled="saving">Add</button>
          </form>
        </div>
      </template>
      <div v-else-if="inputs.balance && balanceIsCurrent" class="section-note">Loading this month's projection…</div>
      <div v-if="formError" class="section-note neg">{{ formError }}</div>
    </div>
  </section>
</template>

<style scoped>
.drill-card {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 18px;
  box-shadow: var(--card-shadow); padding: 16px 18px 18px; display: flex; flex-direction: column; gap: 12px;
}
.stats { margin-bottom: 0; }
.balance-line { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 14px; }
.runway-form { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; }
.runway-form input, .runway-form select { font: inherit; padding: 5px 8px; border: 1px solid var(--hair); border-radius: 8px; background: var(--surface); color: var(--ink); }
.runway-form input[type="number"] { width: 120px; }
.runway-form button[type="submit"] { font: inherit; font-weight: 600; padding: 5px 12px; border-radius: 8px; border: 1px solid var(--hair); background: var(--surface); color: var(--ink); cursor: pointer; }
.form-lead { font-weight: 600; }
.link-btn { background: none; border: none; padding: 0; font: inherit; font-size: 12px; font-weight: 600; color: var(--accent-text); cursor: pointer; }
.table-wrap { overflow-x: auto; }
.runway-table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
.runway-table th { text-align: left; font-size: 11.5px; font-weight: 600; color: var(--ink-3); padding: 4px 8px; border-bottom: 1px solid var(--hair); white-space: nowrap; }
.runway-table td { padding: 6px 8px; border-bottom: 1px solid var(--hair); white-space: nowrap; }
.runway-table .num { text-align: right; }
.runway-table .strong { font-weight: 700; }
.runway-table .sub { color: var(--ink-3); font-size: 11.5px; }
.runway-table tr.tone-critical td { background: var(--critical-wash); }
.runway-table tr.tone-warning td { background: var(--warning-wash); }
.items { border-top: 1px dashed var(--hair); padding-top: 8px; display: flex; flex-direction: column; gap: 8px; }
.items-head { font-size: 12px; font-weight: 600; color: var(--ink-3); }
.item-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
.item-list li { display: flex; gap: 12px; align-items: center; }
.pos { color: var(--good-text); }
.neg { color: var(--critical-text); }
</style>
