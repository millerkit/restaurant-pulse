// (Lives in shared/ so both the Staffing Plan page and the server's automatic labor forecast
// use it; app/utils/laborModel.ts re-exports it.)
// The Labor tab's payroll model, pulled out of app/pages/budget/labor.vue so the same math
// can price a month in any year: the Labor tab itself uses it for the year it's showing, and
// the Budget tab's "Build next year's budget" action uses it to carry the Labor tab's
// rates/hours/salaries into every month of the following year.
//
// Payroll posts every Friday, so a person's monthly cost is weekly $ x the number of Fridays
// in that month — months with five Fridays cost more than months with four. That is the only
// calendar-dependent part (paydaysInMonth(year, month)); everything else is a function of the
// saved rates/hours/salaries, the seasonal-demand scaling, and the tax rates.

// Payroll runs every Friday (see CLAUDE.md's Labor tab section) — this is the shared
// definition of "how many payroll cycles land in this month," used by both Edit Budget's
// labor payroll-cycle projection and the Labor tab's weekly-$-to-monthly-$ conversion.
// (Moved here from app/composables/useBudgetData.ts 2026-11-12 so the server's automatic
// labor forecast prices months with the same code; useBudgetData re-exports them.)
//
// Holiday paydays (2026-12-06, Kit): when a payroll Friday is a bank holiday, the paycheck
// goes out (and its journal entry is dated) the Thursday before. Only Jan 1 can push a
// paycheck into the previous month and year (Jan 1, 2027 → Dec 31, 2026); Jun 19, Jul 4,
// Nov 11 and Dec 25 move a day within their month, which only shifts when it lands. The
// Federal Reserve does not observe a Saturday holiday on the Friday before, so only these
// fixed dates themselves count; Monday holidays never touch a Friday payday.
const FRIDAY_BANK_HOLIDAYS = new Set(['01-01', '06-19', '07-04', '11-11', '12-25'])
const pad2 = (n: number) => String(n).padStart(2, '0')
const dayKey = (d: Date) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()

export function isPayrollHoliday(d: Date): boolean {
  return FRIDAY_BANK_HOLIDAYS.has(`${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`)
}
// The date a payroll Friday's paycheck actually lands: the Friday itself, or the Thursday
// before when that Friday is a bank holiday.
export function paydayForFriday(friday: Date): Date {
  const p = new Date(friday.getFullYear(), friday.getMonth(), friday.getDate())
  if (isPayrollHoliday(p)) p.setDate(p.getDate() - 1)
  return p
}
// Paychecks landing in [start, end] (both inclusive, compared by local calendar day).
// A Friday just after `end` counts when its holiday-moved payday falls inside the range.
export function countPaydays(start: Date, end: Date): number {
  const startKey = dayKey(start)
  const endKey = dayKey(end)
  let count = 0
  const d = new Date(start.getFullYear(), start.getMonth(), start.getDate())
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1)
  while (d <= last) {
    if (d.getDay() === 5) { // Date#getDay(): 5 = Friday
      const k = dayKey(paydayForFriday(d))
      if (k >= startKey && k <= endKey) count++
    }
    d.setDate(d.getDate() + 1)
  }
  return count
}
export function paydaysInMonth(year: number, month: number): number {
  return countPaydays(new Date(year, month - 1, 1), new Date(year, month, 0))
}
// Share of a month's payrolls that have landed by the end of `throughDay` (1-based).
// The Budget Check pace uses this for labor: payroll is a lump on each payday, so a
// calendar-day or operating-day fraction judges the month by timing, not by spending.
export function payrollFractionThrough(year: number, month: number, throughDay: number): number {
  const total = paydaysInMonth(year, month)
  if (total === 0) return 0
  const day = Math.max(0, Math.min(throughDay, new Date(year, month, 0).getDate()))
  if (day < 1) return 0
  return countPaydays(new Date(year, month - 1, 1), new Date(year, month - 1, day)) / total
}

export type PayType = 'hourly' | 'salary' | 'overtime' | 'flat' | 'tax'
export type RoleClass = 'direct' | 'supervision' | 'overhead' | 'growth'
export type GroupKey = 'boh' | 'foh' | 'management' | 'benefits' | 'tax' | 'other'
export type LaborSlot = { id: number | null, slotIndex: number, employeeName: string, hourlyRate: number, weeklyHours: number, weeklySalary: number, firstPaycheckDate: string, toastEmployeeGuid?: string | null }
export type LaborAccount = {
  accountId: number, accountNumber: string | null, name: string, groupKey: GroupKey, payType: PayType,
  scalesWithSeasonality: boolean, otHours: number, otBaseGroup: 'boh' | 'foh' | null, flatAmount: number,
  taxKey: 'medicare' | 'social_security' | 'futa' | 'suta_ma' | 'pfml_ma' | null, isHidden: boolean, roleClass: RoleClass | null, slots: LaborSlot[]
  // Set for a flat account priced elsewhere for this budget year (index 0 = January): the group
  // health plan's benefit lines (server/utils/group-benefits.ts) and the Commission line
  // (shared/utils/commission.ts). Wins over flatAmount.
  monthlyAmounts?: (number | null)[] | null
  managedBy?: 'group_plan' | 'commission' | null
}
// taxableTipsPct: tips reported through payroll as a share of dine-in sales, typed by hand (pinned);
// null = follow the trailing actuals (server/utils/taxable-tips.ts). See taxableTipsFor below.
export type LaborTaxRates = { medicareRate: number, socialSecurityRate: number, futaRate: number, sutaMaRate: number, pfmlMaRate: number, taxableTipsPct: number | null }

// Per-person yearly wage caps (2026-12-12, Kit). FUTA stops at the first $7,000 each person is
// paid in a calendar year; Massachusetts unemployment (SUTA, incl. EMAC) at $15,000. Both reset
// on Jan 1, so these taxes land mostly in the first months of the year. Medicare has no cap;
// Social Security's (~$185K) and PFML's (the same) are above anyone's pay here, so not modeled.
export const FUTA_WAGE_BASE = 7000
const SUTA_MA_WAGE_BASE: Record<number, number> = { 2026: 15000, 2027: 15000 }
export function sutaMaWageBase(year: number): number {
  return SUTA_MA_WAGE_BASE[year] ?? 15000
}

// A month's tips reported through payroll: the tips share of dine-in sales (the typed % if pinned,
// else the trailing actual) x that month's budgeted dine-in sales (index 0 = January).
export function taxableTipsFor(rates: LaborTaxRates | null, autoPct: number | null, dineInSales: number[]): (month: number) => number {
  const pct = rates?.taxableTipsPct ?? autoPct ?? 0
  return month => pct * (dineInSales[month - 1] ?? 0)
}
export type MonthlyIndexEntry = { month: number, indexPct: number | null, years: number[] }

// The raw seasonal index is built from a single prior year of Toast covers, so its effect on
// hours is capped to a band around 100% (see labor.vue's history for why).
export const SEASONALITY_CAP_PCT = 15

export function seasonalityInfoFrom(monthlyIndex: MonthlyIndexEntry[], month: number): { raw: number | null, capped: number, years: number[], wasCapped: boolean } {
  const entry = monthlyIndex.find(m => m.month === month)
  const raw = entry?.indexPct ?? null
  const years = entry?.years ?? []
  if (raw === null) return { raw: null, capped: 100, years, wasCapped: false }
  const capped = Math.min(100 + SEASONALITY_CAP_PCT, Math.max(100 - SEASONALITY_CAP_PCT, raw))
  return { raw, capped, years, wasCapped: Math.round(capped) !== Math.round(raw) }
}

export type LaborModelContext = {
  year: number
  accounts: () => LaborAccount[]
  taxRates: () => LaborTaxRates
  // Capped demand index for a month as a percent (100 = no adjustment).
  seasonalPct: (month: number) => number
  // Tips reported through payroll in a month, in dollars (taxableTipsFor). Omitted = none.
  taxableTips?: (month: number) => number
}

export function createLaborModel(ctx: LaborModelContext) {
  const { year } = ctx

  function effectiveHours(account: LaborAccount, typicalHours: number, month: number): number {
    return account.scalesWithSeasonality ? typicalHours * (ctx.seasonalPct(month) / 100) : typicalHours
  }

  // $/hr blended across every slot in a BOH/FOH group's hourly accounts, weighted by each
  // slot's typical (pre-seasonality) hours — the base rate BOH/FOH OT is computed against.
  function blendedRate(group: 'boh' | 'foh'): number {
    let weightedSum = 0
    let totalHours = 0
    for (const acc of ctx.accounts()) {
      if (acc.groupKey !== group || acc.payType !== 'hourly') continue
      for (const s of acc.slots) {
        weightedSum += s.hourlyRate * s.weeklyHours
        totalHours += s.weeklyHours
      }
    }
    return totalHours > 0 ? weightedSum / totalHours : 0
  }

  function slotWeeklyDollars(account: LaborAccount, slot: LaborSlot, month: number): number {
    return account.payType === 'hourly' ? slot.hourlyRate * effectiveHours(account, slot.weeklyHours, month) : 0
  }
  // Payroll Fridays in a month that this person is actually paid: all of them, or only those
  // on/after their first paycheck date when one is set (a mid-month hire). Compared as local
  // y/m/d components, never through a UTC-parsed Date, to avoid timezone drift.
  function slotFridays(slot: LaborSlot, month: number): number {
    const total = paydaysInMonth(year, month)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(slot.firstPaycheckDate)) return total
    const [fy, fm, fd] = slot.firstPaycheckDate.split('-').map(Number)
    const monthStart = new Date(year, month - 1, 1)
    const monthEnd = new Date(year, month, 0)
    const from = new Date(fy!, fm! - 1, fd!)
    if (from <= monthStart) return total
    if (from > monthEnd) return 0
    return countPaydays(from, monthEnd)
  }
  function slotMonthlyDollars(account: LaborAccount, slot: LaborSlot, month: number): number {
    return slotWeeklyDollars(account, slot, month) * slotFridays(slot, month)
  }
  function slotSalaryMonthlyDollars(slot: LaborSlot, month: number): number {
    return slot.weeklySalary * slotFridays(slot, month)
  }
  // Total scaled hrs/wk across every person on an hourly role.
  function accountEffectiveHours(account: LaborAccount, month: number): number {
    return account.slots.reduce((sum, s) => sum + effectiveHours(account, s.weeklyHours, month), 0)
  }

  function accountWeeklyDollars(account: LaborAccount, month: number): number {
    if (account.payType === 'hourly') {
      return account.slots.reduce((sum, s) => sum + slotWeeklyDollars(account, s, month), 0)
    }
    if (account.payType === 'salary') {
      return account.slots.reduce((sum, s) => sum + s.weeklySalary, 0)
    }
    if (account.payType === 'overtime' && account.otBaseGroup) {
      return 1.5 * blendedRate(account.otBaseGroup) * effectiveHours(account, account.otHours, month)
    }
    return 0
  }

  function wageSubjectTotal(month: number): number {
    let total = 0
    for (const acc of ctx.accounts()) {
      if (acc.payType === 'tax' || acc.groupKey === 'benefits') continue
      total += accountMonthlyDollars(acc, month)
    }
    return total
  }

  function tipsIn(month: number): number {
    return ctx.taxableTips ? Math.max(0, ctx.taxableTips(month)) : 0
  }

  // Each person's taxable pay (wages + their share of reported tips) per month, January first,
  // for the yearly-capped taxes. A person is a Toast employee (or a name) across every role they
  // hold, else one slot. Tips are shared across Front of House hourly people by hours (like a
  // pool). Pay no person carries (OT, Other Labor) is taxed at the month's uncapped share of the
  // people's pay, so it follows the same front-loaded curve.
  function personPayByMonth(): { people: number[][], unattributed: number[] } {
    const byKey = new Map<string, number[]>()
    const unattributed = Array(12).fill(0) as number[]
    for (let m = 1; m <= 12; m++) {
      let attributed = 0
      const foh: { key: string, hours: number }[] = []
      for (const acc of ctx.accounts()) {
        if (acc.payType !== 'hourly' && acc.payType !== 'salary') continue
        for (const s of acc.slots) {
          const key = s.toastEmployeeGuid ? `g:${s.toastEmployeeGuid}` : s.employeeName?.trim() ? `n:${s.employeeName.trim().toLowerCase()}` : `s:${acc.accountId}:${s.slotIndex}`
          const pay = acc.payType === 'hourly' ? slotMonthlyDollars(acc, s, m) : slotSalaryMonthlyDollars(s, m)
          let row = byKey.get(key)
          if (!row) { row = Array(12).fill(0) as number[]; byKey.set(key, row) }
          row[m - 1]! += pay
          attributed += pay
          if (acc.groupKey === 'foh' && acc.payType === 'hourly') {
            const hours = effectiveHours(acc, s.weeklyHours, m) * slotFridays(s, m)
            if (hours > 0) foh.push({ key, hours })
          }
        }
      }
      const tips = tipsIn(m)
      const fohHours = foh.reduce((sum, f) => sum + f.hours, 0)
      if (fohHours > 0) for (const f of foh) byKey.get(f.key)![m - 1]! += tips * f.hours / fohHours
      unattributed[m - 1] = (wageSubjectTotal(m) - attributed) + (fohHours > 0 ? 0 : tips)
    }
    return { people: [...byKey.values()], unattributed }
  }

  // Taxable base for a capped tax in one month: each person's pay up to the cap for the year so far.
  function cappedBase(month: number, cap: number): number {
    const { people, unattributed } = personPayByMonth()
    let pay = 0
    let taxable = 0
    for (const row of people) {
      let before = 0
      for (let m = 1; m < month; m++) before += row[m - 1]!
      const now = row[month - 1]!
      pay += now
      taxable += Math.max(0, Math.min(cap, before + now) - Math.min(cap, before))
    }
    const extra = Math.max(0, unattributed[month - 1]!)
    return taxable + (pay > 0 ? extra * taxable / pay : extra)
  }

  // Medicare, Social Security and PFML apply to wages plus reported tips with no cap that binds
  // here; FUTA and SUTA (wages plus tips too) stop at each person's yearly cap.
  function taxBaseFor(key: NonNullable<LaborAccount['taxKey']>, month: number): number {
    if (key === 'futa') return cappedBase(month, FUTA_WAGE_BASE)
    if (key === 'suta_ma') return cappedBase(month, sutaMaWageBase(year))
    return wageSubjectTotal(month) + tipsIn(month)
  }
  function taxRateFor(key: NonNullable<LaborAccount['taxKey']>): number {
    const t = ctx.taxRates()
    return { medicare: t.medicareRate, social_security: t.socialSecurityRate, futa: t.futaRate, suta_ma: t.sutaMaRate, pfml_ma: t.pfmlMaRate }[key]
  }

  function accountMonthlyDollars(account: LaborAccount, month: number): number {
    if (account.payType === 'flat') return account.monthlyAmounts?.[month - 1] ?? account.flatAmount
    if (account.payType === 'tax') return account.taxKey ? taxRateFor(account.taxKey) * taxBaseFor(account.taxKey, month) : 0
    if (account.payType === 'hourly') return account.slots.reduce((sum, s) => sum + slotMonthlyDollars(account, s, month), 0)
    if (account.payType === 'salary') return account.slots.reduce((sum, s) => sum + slotSalaryMonthlyDollars(s, month), 0)
    return accountWeeklyDollars(account, month) * paydaysInMonth(year, month)
  }

  return {
    effectiveHours, blendedRate, slotWeeklyDollars, slotFridays, slotMonthlyDollars, slotSalaryMonthlyDollars,
    accountEffectiveHours, accountWeeklyDollars, wageSubjectTotal, taxBaseFor, taxRateFor, accountMonthlyDollars, tipsIn
  }
}
