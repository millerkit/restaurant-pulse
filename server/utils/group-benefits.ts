// Group health and dental plan (2026-12-12, migration 0034): loads the plan in force for a budget
// year and turns each person's coverage into the budget's benefit lines. Used by loadLaborAccounts,
// so the Staffing Plan, the automatic labor forecast and "Build next year's budget" all see it.
// A plan year applies to its own year and every later year until a newer plan is entered.
// Premiums are billed a month ahead (Kit, 2026-12-12: January's is paid in December), so a budget
// month carries the NEXT month's coverage: December 2026 holds January 2027's premium.
import type Database from 'better-sqlite3'
import { planMonthlyTotals, type BenefitElection, type DentalTier, type GroupPlan, type MedicalTier } from '../../shared/utils/group-benefits'

type Db = Database.Database

// QBO account numbers (match by number, never raw ids: they differ between environments).
export const GROUP_MEDICAL_ACCOUNT = '6062' // Employer Group Health Insurance Expense
export const GROUP_DENTAL_ACCOUNT = '6061' // Employer Group Dental Insurance Expense
// The ICHRA the group plan replaces: $0 in any year a plan covers.
export const ICHRA_ACCOUNTS = ['6068', '6066'] // ICHRA software / administration fees, Employer ICHRA Expense

function hasTables(db: Db): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'benefit_group_plans'").get()
}

function toPlan(r: any): GroupPlan {
  return {
    year: r.year,
    medicalName: r.medical_name,
    dentalName: r.dental_name,
    medical: { employee: r.medical_employee, two: r.medical_two, children: r.medical_children, family: r.medical_family },
    dental: { employee: r.dental_employee, two: r.dental_two, children: r.dental_children, family: r.dental_family },
    employeeSharePct: r.employee_share_pct,
    dependentSharePct: r.dependent_share_pct,
    monthlyFee: r.monthly_fee ?? 0
  }
}

export function loadGroupPlans(db: Db): GroupPlan[] {
  if (!hasTables(db)) return []
  return (db.prepare('SELECT * FROM benefit_group_plans ORDER BY year').all() as any[]).map(toPlan)
}

// The plan in force for a budget year: the latest plan year on or before it.
export function groupPlanFor(db: Db, year: number): GroupPlan | null {
  if (!hasTables(db)) return null
  const r = db.prepare('SELECT * FROM benefit_group_plans WHERE year <= ? ORDER BY year DESC LIMIT 1').get(year)
  return r ? toPlan(r) : null
}

export function loadElections(db: Db, planYear: number): BenefitElection[] {
  if (!hasTables(db)) return []
  return (db.prepare(`
    SELECT employee_guid AS employeeGuid, medical_tier AS medicalTier, dental_tier AS dentalTier, from_month AS fromMonth
    FROM benefit_elections WHERE year = ? AND (medical_tier IS NOT NULL OR dental_tier IS NOT NULL)
  `).all(planYear) as { employeeGuid: string, medicalTier: MedicalTier | null, dentalTier: DentalTier | null, fromMonth: number }[])
}

// Company cost of a year's coverage by month, or null when no plan covers that year.
function coverageFor(db: Db, year: number): { medical: number[], dental: number[] } | null {
  const plan = groupPlanFor(db, year)
  return plan ? planMonthlyTotals(plan, loadElections(db, plan.year), year) : null
}

// What each month of budget year `year` pays, by account number (index 0 = January), or null when no
// plan touches the year. Month m pays coverage month m + 1 (December pays next January). A null entry
// = no plan yet for that coverage month (the account's own flat amount applies). The ICHRA lines are
// $0 for a year the plan covers.
export function groupBenefitAmounts(db: Db, year: number): Map<string, (number | null)[]> | null {
  const thisYear = coverageFor(db, year)
  const nextYear = coverageFor(db, year + 1)
  if (!thisYear && !nextYear) return null
  const shift = (key: 'medical' | 'dental') => Array.from({ length: 12 }, (_, i) =>
    i < 11 ? (thisYear ? thisYear[key][i + 1]! : null) : (nextYear ? nextYear[key][0]! : null))
  const out = new Map<string, (number | null)[]>([
    [GROUP_MEDICAL_ACCOUNT, shift('medical')],
    [GROUP_DENTAL_ACCOUNT, shift('dental')]
  ])
  if (thisYear) for (const n of ICHRA_ACCOUNTS) out.set(n, Array(12).fill(0))
  return out
}
