<script setup lang="ts">
// The group health plan on Benefits Management (2026-12-12): each person's medical and dental
// coverage for the plan year and what the company pays. Saving re-prices the budget's benefit
// lines (6062 medical, 6061 dental; the ICHRA lines 6065/6066 go to $0), see
// server/utils/group-benefits.ts. Rates and the company's share are edited at the bottom.
import { DENTAL_TIERS, MEDICAL_TIERS, TIER_LABELS, electionMonthly, planMonthlyTotals, type DentalTier, type GroupPlan, type MedicalTier } from '#shared/utils/group-benefits'

type Person = { guid: string, name: string, basis: string, eligibleOn?: string | null }
const props = defineProps<{ eligible: Person[], upcoming: Person[] }>()

type Election = { guid: string, name: string, left: boolean, medicalTier: MedicalTier | null, dentalTier: DentalTier | null, fromMonth: number }
type PlanData = { plan: GroupPlan | null, elections: Election[], ichraMonthly: number, thisYear: number, accounts?: { medical: string, dental: string, ichra: string[] } }

const { data, refresh } = await useFetch<PlanData>('/api/benefits/group-plan', { lazy: true })

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const fmt = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const fmtCents = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })

const byGuid = computed(() => new Map((data.value?.elections ?? []).map(e => [e.guid, e])))

// Everyone eligible or about to be, plus anyone with coverage saved who no longer is.
const rows = computed(() => {
  const seen = new Set<string>()
  const out: (Person & { note: string | null, election: Election | null })[] = []
  const add = (p: Person, note: string | null) => {
    if (seen.has(p.guid)) return
    seen.add(p.guid)
    out.push({ ...p, note, election: byGuid.value.get(p.guid) ?? null })
  }
  for (const p of props.eligible) add(p, null)
  for (const p of props.upcoming) add(p, p.eligibleOn ? `Eligible ${formatDate(p.eligibleOn)}` : 'Waiting period')
  for (const e of data.value?.elections ?? []) {
    add({ guid: e.guid, name: e.name, basis: '' }, e.left ? '⚠ No longer in Toast' : '⚠ Not eligible on hours now')
  }
  const covered = (r: typeof out[number]) => !!(r.election?.medicalTier || r.election?.dentalTier)
  return out.sort((a, b) => Number(covered(b)) - Number(covered(a)) || a.name.localeCompare(b.name))
})

function formatDate(s: string) {
  return new Date(`${s}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

function costOf(e: Election | null) {
  const plan = data.value?.plan
  if (!plan || !e) return { medical: 0, dental: 0 }
  return electionMonthly(plan, e)
}

const totals = computed(() => {
  const plan = data.value?.plan
  if (!plan) return null
  const t = planMonthlyTotals(plan, data.value!.elections, plan.year)
  const year = t.medical.reduce((s, v) => s + v, 0) + t.dental.reduce((s, v) => s + v, 0)
  const people = data.value!.elections.length
  const fee = people ? plan.monthlyFee : 0
  const medical = data.value!.elections.reduce((s, e) => s + electionMonthly(plan, e).medical, 0) + fee
  const full = medical + data.value!.elections.reduce((s, e) => s + electionMonthly(plan, e).dental, 0)
  return { year, full, medical, dental: full - medical, people, fee, partYear: Math.abs(year - full * 12) > 0.5 }
})

const saving = ref(false)
const error = ref('')
async function saveElection(guid: string, patch: Partial<Pick<Election, 'medicalTier' | 'dentalTier' | 'fromMonth'>>) {
  const plan = data.value?.plan
  if (!plan) return
  const cur = byGuid.value.get(guid)
  const body = {
    year: plan.year, guid,
    medicalTier: cur?.medicalTier ?? null, dentalTier: cur?.dentalTier ?? null, fromMonth: cur?.fromMonth ?? 1,
    ...patch
  }
  saving.value = true
  error.value = ''
  try {
    await $fetch('/api/benefits/election', { method: 'POST', body })
  } catch (err: any) {
    error.value = err?.data?.statusMessage || err?.message || "Couldn't save"
  } finally {
    await refresh().catch(() => {})
    saving.value = false
  }
}
const tierValue = (ev: Event) => ((ev.target as HTMLSelectElement).value || null) as any

// Rates editor: a draft copy of the plan's premiums and shares.
const draft = ref<GroupPlan | null>(null)
watch(() => data.value?.plan, (p) => { draft.value = p ? JSON.parse(JSON.stringify(p)) : null }, { immediate: true })
const ratesChanged = computed(() => !!draft.value && JSON.stringify(draft.value) !== JSON.stringify(data.value?.plan))
async function saveRates() {
  const d = draft.value
  if (!d) return
  saving.value = true
  error.value = ''
  try {
    await $fetch('/api/benefits/group-plan', { method: 'POST', body: { year: d.year, medical: d.medical, dental: d.dental, employeeSharePct: d.employeeSharePct, dependentSharePct: d.dependentSharePct, monthlyFee: d.monthlyFee } })
  } catch (err: any) {
    error.value = err?.data?.statusMessage || err?.message || "Couldn't save the rates"
  } finally {
    await refresh().catch(() => {})
    saving.value = false
  }
}
</script>

<template>
  <section v-if="data?.plan && totals">
    <div class="section-head">
      <div class="section-label">{{ data.plan.year }} Group Plan · What the Company Pays</div>
      <div class="section-note">{{ data.plan.medicalName }} and {{ data.plan.dentalName }}. Feeds the {{ data.plan.year }} budget's Employer Group Health and Dental Insurance lines ({{ data.accounts?.medical }}, {{ data.accounts?.dental }}); the ICHRA lines go to $0.</div>
    </div>

    <div v-if="error" class="drill-card" role="alert">
      <span class="chip critical">✕ Not saved</span>
      <span class="quiet-note">{{ error }}</span>
    </div>

    <div class="stats">
      <div class="stat">
        <span class="stat-label">Company pays a month</span>
        <span class="stat-value">{{ fmt(totals.full) }}</span>
        <span class="stat-note">{{ totals.people }} {{ totals.people === 1 ? 'person' : 'people' }} · medical {{ fmt(totals.medical) }}, dental {{ fmt(totals.dental) }}</span>
      </div>
      <div class="stat">
        <span class="stat-label">For {{ data.plan.year }}</span>
        <span class="stat-value">{{ fmt(totals.year) }}</span>
        <span class="stat-note">{{ totals.partYear ? 'Some people start after January' : 'Twelve months' }} · each paid the month before</span>
      </div>
      <div class="stat">
        <span class="stat-label">ICHRA today</span>
        <span class="stat-value">{{ fmt(data.ichraMonthly) }}</span>
        <span class="stat-note">a month with PeopleKeep · {{ totals.full >= data.ichraMonthly ? '▲' : '▼' }} {{ fmt(Math.abs(totals.full - data.ichraMonthly)) }} a month on the group plan</span>
      </div>
    </div>

    <div class="pl-table-card">
      <table class="pl-table">
        <caption>Group plan coverage by person</caption>
        <thead>
          <tr>
            <th scope="col">Employee</th>
            <th scope="col" class="text-cell">Medical</th>
            <th scope="col" class="text-cell">Dental</th>
            <th scope="col" class="text-cell">Starts</th>
            <th scope="col">Company pays /mo</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.guid" :class="{ off: !(r.election?.medicalTier || r.election?.dentalTier) }">
            <th scope="row">
              {{ r.name }}
              <span v-if="r.note || r.basis" class="hint">{{ r.note ?? r.basis }}</span>
            </th>
            <td class="text-cell">
              <select class="tier-select" :disabled="saving" :aria-label="`Medical coverage for ${r.name}`" @change="saveElection(r.guid, { medicalTier: tierValue($event) })">
                <option value="" :selected="!r.election?.medicalTier">None</option>
                <option v-for="t in MEDICAL_TIERS" :key="t" :value="t" :selected="r.election?.medicalTier === t">{{ TIER_LABELS[t] }}</option>
              </select>
            </td>
            <td class="text-cell">
              <select class="tier-select" :disabled="saving" :aria-label="`Dental coverage for ${r.name}`" @change="saveElection(r.guid, { dentalTier: tierValue($event) })">
                <option value="" :selected="!r.election?.dentalTier">None</option>
                <option v-for="t in DENTAL_TIERS" :key="t" :value="t" :selected="r.election?.dentalTier === t">{{ TIER_LABELS[t] }}</option>
              </select>
            </td>
            <td class="text-cell">
              <select v-if="r.election" class="tier-select" :disabled="saving" :aria-label="`First month covered for ${r.name}`" @change="saveElection(r.guid, { fromMonth: Number(($event.target as HTMLSelectElement).value) })">
                <option v-for="(m, i) in MONTHS" :key="m" :value="i + 1" :selected="r.election.fromMonth === i + 1">{{ m }}</option>
              </select>
              <span v-else class="muted">—</span>
            </td>
            <td class="amount">
              <template v-if="r.election">
                {{ fmtCents(costOf(r.election).medical + costOf(r.election).dental) }}
              </template>
              <span v-else class="muted">—</span>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr v-if="totals.fee">
            <th scope="row" class="fee-row">Broker service fee</th>
            <td class="text-cell" />
            <td class="text-cell" />
            <td class="text-cell" />
            <td class="fee-row">{{ fmtCents(totals.fee) }}</td>
          </tr>
          <tr>
            <th scope="row">Total</th>
            <td class="text-cell" />
            <td class="text-cell" />
            <td class="text-cell" />
            <td class="amount">{{ fmtCents(totals.full) }}</td>
          </tr>
        </tfoot>
      </table>
    </div>

    <details v-if="draft" class="rates">
      <summary>Plan rates and company share</summary>
      <div class="rates-body">
        <table class="pl-table rates-table">
          <caption>Monthly premiums by coverage</caption>
          <thead>
            <tr><th scope="col">Coverage</th><th scope="col">Medical premium</th><th scope="col">Dental premium</th></tr>
          </thead>
          <tbody>
            <tr v-for="t in DENTAL_TIERS" :key="t">
              <th scope="row">{{ TIER_LABELS[t] }}</th>
              <td><input v-model.number="draft.medical[t]" class="num" type="number" min="0" step="0.01" :aria-label="`Medical premium, ${TIER_LABELS[t]}`"></td>
              <td><input v-model.number="draft.dental[t]" class="num" type="number" min="0" step="0.01" :aria-label="`Dental premium, ${TIER_LABELS[t]}`"></td>
            </tr>
          </tbody>
        </table>
        <div class="shares">
          <label>Company pays for the employee <input v-model.number="draft.employeeSharePct" class="num pct" type="number" min="0" max="100" step="1">%</label>
          <label>for spouse and dependents <input v-model.number="draft.dependentSharePct" class="num pct" type="number" min="0" max="100" step="1">%</label>
          <label>Broker fee $<input v-model.number="draft.monthlyFee" class="num pct" type="number" min="0" step="0.01">/mo</label>
          <button type="button" class="action-btn primary" :disabled="saving || !ratesChanged" @click="saveRates">Save rates</button>
        </div>
        <p class="quiet-note small">The company pays its employee share of the "just you" premium and its dependent share of the rest. Employees' shares come out of their pay and aren't in the budget. Premiums are paid a month ahead, so the budget books each month's coverage in the month before (December pays January).</p>
      </div>
    </details>
  </section>
</template>

<style scoped>
.pl-table-card {
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 18px;
  box-shadow: var(--card-shadow);
  padding: 4px;
  overflow-x: auto;
}
table.pl-table { width: 100%; border-collapse: collapse; font-size: 13px; min-width: 560px; }
.pl-table caption { display: none; }
.pl-table th, .pl-table td { padding: 10px 16px; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.pl-table th:first-child, .pl-table td:first-child { text-align: left; white-space: normal; }
.pl-table .text-cell { text-align: left; }
.pl-table thead th { font-size: 11px; font-weight: 700; letter-spacing: 0.02em; color: var(--ink-3); border-bottom: 1px solid var(--hair); }
.pl-table tbody th { font-weight: 600; color: var(--ink); }
.pl-table tbody tr { border-bottom: 1px solid var(--hair); }
.pl-table tbody tr.off th { color: var(--ink-3); font-weight: 500; }
.pl-table tfoot th, .pl-table tfoot td { border-top: 2px solid var(--hair); font-weight: 750; }
.pl-table tfoot .fee-row { font-weight: 500; color: var(--ink-2); border-top: 1px solid var(--hair); }
.pl-table .amount { font-weight: 700; color: var(--ink); }
.pl-table .hint { display: block; margin-top: 2px; font-size: 11px; font-weight: 500; color: var(--ink-3); }
.muted { color: var(--ink-3); }
.tier-select, .num {
  font: inherit;
  font-size: 12px;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 8px;
  padding: 4px 8px;
}
.num { width: 90px; text-align: right; }
.num.pct { width: 56px; margin: 0 2px 0 6px; }
.rates { margin-top: 10px; }
.rates summary { cursor: pointer; font-size: 12.5px; font-weight: 600; color: var(--ink-2); padding: 4px 6px; }
.rates-body { display: flex; flex-direction: column; gap: 10px; padding: 8px 4px; }
.rates-table { max-width: 480px; min-width: 0; }
.shares { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; font-size: 12.5px; color: var(--ink-2); }
.drill-card { background: var(--surface); border: 1px solid var(--hair); border-radius: 18px; padding: 12px 16px; display: flex; gap: 10px; align-items: center; margin-bottom: 10px; }
.quiet-note { font-size: 12.5px; color: var(--ink-2); }
.small { font-size: 12px; margin: 0; }
</style>
