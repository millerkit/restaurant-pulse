// The group health plan card on Benefits Management (2026-12-12): the plan years, each person's
// coverage for the plan shown, and what the ICHRA it replaces costs today (owner-only, default deny).
import { GROUP_PREMIUM_ACCOUNT, ICHRA_ACCOUNTS, SHAREHOLDER_PREMIUM_ACCOUNT, loadGroupPlans } from '../../utils/group-benefits'
import { restaurantToday } from '../../utils/capacity-forecast'

export default defineEventHandler(() => {
  const db = useDb()
  const thisYear = Number(restaurantToday(useRuntimeConfig().qbo?.syncTimeZone).slice(0, 4))
  const plans = loadGroupPlans(db)
  // The plan to show: the first one this year or later, else the latest.
  const plan = plans.find(p => p.year >= thisYear) ?? plans[plans.length - 1] ?? null
  if (!plan) return { plan: null, elections: [], ichraMonthly: 0, thisYear }

  const elections = (db.prepare(`
    SELECT b.employee_guid AS guid, b.medical_tier AS medicalTier, b.dental_tier AS dentalTier, b.from_month AS fromMonth, b.waived AS waived, b.company_paid AS companyPaid,
           e.first_name AS firstName, e.last_name AS lastName, e.chosen_name AS chosenName, e.deleted AS deleted
    FROM benefit_elections b LEFT JOIN toast_employees e ON e.guid = b.employee_guid
    WHERE b.year = ?
  `).all(plan.year) as any[]).map(r => ({
    guid: r.guid as string,
    name: [(r.chosenName || r.firstName || '').trim(), (r.lastName ?? '').trim()].filter(Boolean).join(' ') || `Unknown (${String(r.guid).slice(0, 8)})`,
    left: r.deleted === 1,
    medicalTier: r.medicalTier, dentalTier: r.dentalTier, fromMonth: r.fromMonth as number, companyPaid: r.companyPaid === 1,
    waived: r.waived === 1 && !r.medicalTier && !r.dentalTier
  }))

  // Today's ICHRA cost, as the Staffing Plan has it (the flat monthly amounts on 6068 + 6066).
  const ichraMonthly = (db.prepare(`
    SELECT COALESCE(SUM(s.flat_amount), 0) AS v FROM labor_position_settings s JOIN accounts a ON a.id = s.account_id
    WHERE a.account_number IN (${ICHRA_ACCOUNTS.map(() => '?').join(', ')})
  `).get(...ICHRA_ACCOUNTS) as { v: number }).v

  return {
    plan, elections, ichraMonthly, thisYear,
    accounts: { premium: GROUP_PREMIUM_ACCOUNT, shareholder: SHAREHOLDER_PREMIUM_ACCOUNT, ichra: ICHRA_ACCOUNTS }
  }
})
