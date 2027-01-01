// The sales goal shared by Cash & Loans and the Budget page (2027-01-01): the year's sales at which
// profit covers the loan payments. Food & drink cost rises with sales at the totals' own cost %;
// labor, operating expenses and other income/expense stay as they are.
import type { Category } from '~/composables/useBudgetData'

export function salesGoal(t: Record<Category, number>, neededNetIncome: number): number | null {
  if (!t.revenue) return null
  const costPct = t.cogs / t.revenue
  if (costPct >= 1) return null
  const fixed = t.labor + t.opex + (t.other_expense ?? 0) - (t.other_income ?? 0)
  return (fixed + neededNetIncome) / (1 - costPct)
}
