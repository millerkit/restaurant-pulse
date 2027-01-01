// The restaurant's calendar: which year is "now", and which years each part of the app offers.
// Always today's date in New York, worked out when asked (never a constant, and never the server's UTC
// clock, which is already on January 1 at 7 PM on December 31). See CLAUDE.md "Year rollover".

const NY_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })

// First year with results in the app (Settings, budgets and the covenant all start in 2026).
export const FIRST_RESULTS_YEAR = 2026
// Next year joins the budget toggle on October 1.
export const NEXT_YEAR_FROM_MONTH = 10
// December's books are treated as still closing through January 31.
export const YEAR_CLOSES_THROUGH = '01-31'

// Today in New York, YYYY-MM-DD.
export function businessToday(now: Date = new Date()): string {
  return NY_DATE.format(now)
}

export function businessDateParts(today: string = businessToday()): { year: number, month: number, day: number } {
  const [year, month, day] = today.split('-').map(Number) as [number, number, number]
  return { year, month, day }
}

export function currentYear(today: string = businessToday()): number {
  return Number(today.slice(0, 4))
}

// Years the Budget page offers: last year, this year, and next year from October 1.
export function budgetYears(today: string = businessToday()): number[] {
  const { year, month } = businessDateParts(today)
  const years = [year - 1, year]
  if (month >= NEXT_YEAR_FROM_MONTH) years.push(year + 1)
  return years.filter(y => y >= FIRST_RESULTS_YEAR)
}

// Years the forward-looking planning pages offer (Sales Plan, Staffing Plan, Breakeven, Sales Strategy): a finished
// year has nothing left to plan.
export function planningYears(today: string = businessToday()): number[] {
  return budgetYears(today).filter(y => y >= currentYear(today))
}

// Years the results pages can show, newest first.
export function resultsYears(today: string = businessToday()): number[] {
  const out: number[] = []
  for (let y = currentYear(today); y >= FIRST_RESULTS_YEAR; y--) out.push(y)
  return out
}

// Last year, while its December is still being closed in QuickBooks.
export function isYearClosing(year: number, today: string = businessToday()): boolean {
  return year === currentYear(today) - 1 && today.slice(5) <= YEAR_CLOSES_THROUGH
}

// The first month of `year` that isn't finished: months before it read as actuals, it and later ones as
// budget. 13 for a finished year, 1 for one that hasn't started.
export function firstOpenMonth(year: number, today: string = businessToday()): number {
  const now = businessDateParts(today)
  if (year < now.year) return 13
  if (year > now.year) return 1
  return now.month
}
