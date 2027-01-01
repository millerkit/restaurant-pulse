import { currentYear, isYearClosing, resultsYears } from '#shared/utils/business-year'

// Which year a results page (Cash & Loans, Budget Check, Profit & Loss, Daily Results, Covers & Spend) is
// showing, kept in the URL as ?year=2026 (ResultsYearToggle.vue). This year is the default and leaves the
// URL clean. app.vue keys these pages on it, so a switch remounts the page and its setup() can treat the
// year as a constant.
export const RESULTS_YEAR_PATHS = ['/cashflow', '/budget', '/pl', '/pl/revenue-calendar', '/capacity']

export function resultsYearFromQuery(q: unknown): number {
  const y = Number(q)
  return resultsYears().includes(y) ? y : currentYear()
}

export function useResultsYear() {
  const route = useRoute()
  const router = useRouter()
  const year = resultsYearFromQuery(route.query.year)
  const isPast = year < currentYear()
  // Last year's December is still being closed in QuickBooks (through January 31).
  const isClosing = isYearClosing(year)
  function setYear(y: number) {
    return router.push({ query: { ...route.query, year: y === currentYear() ? undefined : String(y) } })
  }
  return { year, isPast, isClosing, setYear }
}
