// Group health and dental plan math (2026-12-12), shared by the server (budget lines) and the
// Benefits Management page. The company pays employee_share_pct of the employee's own premium (the
// "just you" rate) and dependent_share_pct of the rest of the tier's premium (spouse, children).
// Matches the 2027 plan guides to the cent, e.g. medical you + 1: 65% x 557.63 + 50% x 557.63 = 641.27.

export type MedicalTier = 'employee' | 'two' | 'children' | 'family'
export type DentalTier = 'employee' | 'two' | 'children' | 'family'

export const MEDICAL_TIERS: MedicalTier[] = ['employee', 'two', 'children', 'family']
export const DENTAL_TIERS: DentalTier[] = ['employee', 'two', 'children', 'family']
export const TIER_LABELS: Record<MedicalTier | DentalTier, string> = {
  employee: 'Just you', two: 'You + 1', children: 'You + children', family: 'Family'
}

export type GroupPlan = {
  year: number
  medicalName: string | null
  dentalName: string | null
  medical: Record<MedicalTier, number>
  dental: Record<DentalTier, number>
  employeeSharePct: number
  dependentSharePct: number
  monthlyFee: number // the broker's service fee, a flat amount on each month's bill (budgeted with medical)
}

export type BenefitElection = {
  employeeGuid: string
  medicalTier: MedicalTier | null
  dentalTier: DentalTier | null
  fromMonth: number // 1-12: first month covered in the plan's own year
}

const round2 = (v: number) => Math.round(v * 100) / 100

// The company's monthly share of one premium, rounded to the cent like the carrier's bill.
export function companyShare(rates: Record<string, number>, tier: string | null, plan: GroupPlan): number {
  if (!tier) return 0
  const own = rates.employee ?? 0
  const total = rates[tier] ?? 0
  return round2(own * plan.employeeSharePct / 100 + Math.max(0, total - own) * plan.dependentSharePct / 100)
}

export function electionMonthly(plan: GroupPlan, e: Pick<BenefitElection, 'medicalTier' | 'dentalTier'>): { medical: number, dental: number } {
  return {
    medical: companyShare(plan.medical, e.medicalTier, plan),
    dental: companyShare(plan.dental, e.dentalTier, plan)
  }
}

// Company cost of each month's COVERAGE in `year` (index 0 = January), including the service fee in
// any month with someone covered. A person's start month applies only in the plan's own year; later
// years carry the same people and rates for all twelve months. Premiums are paid a month ahead, so the
// budget books coverage month m in month m - 1 (server/utils/group-benefits.ts).
export function planMonthlyTotals(plan: GroupPlan, elections: Pick<BenefitElection, 'medicalTier' | 'dentalTier' | 'fromMonth'>[], year: number): { medical: number[], dental: number[] } {
  const medical = Array(12).fill(0) as number[]
  const dental = Array(12).fill(0) as number[]
  for (const e of elections) {
    const m = electionMonthly(plan, e)
    const from = year === plan.year ? Math.min(12, Math.max(1, e.fromMonth)) : 1
    for (let i = from - 1; i < 12; i++) {
      medical[i] = (medical[i] ?? 0) + m.medical
      dental[i] = (dental[i] ?? 0) + m.dental
    }
  }
  for (let i = 0; i < 12; i++) {
    const anyone = elections.some(e => (e.medicalTier || e.dentalTier) && (year !== plan.year || e.fromMonth <= i + 1))
    if (anyone) medical[i] = (medical[i] ?? 0) + (plan.monthlyFee ?? 0)
  }
  return { medical: medical.map(round2), dental: dental.map(round2) }
}
