import { paceStatus } from '~/composables/useBudgetData'

// Actual vs. plan on Covers & Spend (2026-12-10, Kit): a chip that says it in words ("8 below plan",
// "$2.12 above plan") so someone who doesn't know the colours can read it, with a mark beside the
// colour (✓ at or above plan, ▼ below, ⚠ more than 25% below). Same four steps as every pace card.
export type PlanKind = 'covers' | 'money'

export const PLAN_KEY = [
  { status: 'good', text: '✓ At or above plan' },
  { status: 'warning', text: '▼ Up to 10% below' },
  { status: 'serious', text: '▼ 10–25% below' },
  { status: 'critical', text: '⚠ More than 25% below' }
] as const

export function fmtPlanValue(n: number | null | undefined, kind: PlanKind): string {
  if (n == null) return '—'
  if (kind === 'money') return `$${n.toFixed(2)}`
  return Math.abs(n) >= 30 ? Math.round(n).toLocaleString() : (Math.round(n * 10) / 10).toLocaleString()
}

// `short` drops the word "plan" (for a column already headed "vs. plan").
export function vsPlan(actual: number | null | undefined, planned: number | null | undefined, kind: PlanKind, short = false) {
  if (actual == null || planned == null || planned === 0) return null
  const status = paceStatus((actual / planned) * 100, 100, 'higher-is-better')
  const mark = status === 'good' ? '✓' : status === 'critical' ? '⚠' : '▼'
  const delta = actual - planned
  const size = kind === 'money'
    ? `$${Math.abs(delta).toFixed(2)}`
    : (Math.abs(delta) >= 10 ? Math.round(Math.abs(delta)) : Math.round(Math.abs(delta) * 10) / 10).toLocaleString()
  if (size === '0' || size === '$0.00') return { status, text: `${mark} On plan` }
  return { status, text: `${mark} ${size} ${delta >= 0 ? 'above' : 'below'}${short ? '' : ' plan'}` }
}

// Display names for capacity_areas (stored lowercase).
export function areaLabel(name: string): string {
  if (/^chef/i.test(name)) return 'Chef\'s Counter'
  return name.replace(/\b\w/g, c => c.toUpperCase())
}
