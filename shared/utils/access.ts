// Who can see what (phase 2 of the 2026-11 UI cleanup). One definition shared by
// the server (server/middleware/auth.ts enforces it on every page and API request)
// and the app (nav filtering, client route guard) so the two can't drift apart.
//
// Roles:
//   owner   - everything, including Settings and every write.
//   all     - Home › Summary (/, /api/home-summary): its text is built per role from only the facts
//             that role may see (server/utils/home-summary.ts). The owners' note on it is owner-only.
//   gm      - read-only: This Week (with cost pace and budget runway), Daily Results (sales and
//             profit views), Covers & Spend, Seasonal Trends, Budget Check, Kitchen Hours & Cost
//             with dollars. Owner compensation is withheld server-side (see the redactions).
//   floor   - the Floor Manager (2026-11-17): exactly what kitchen sees (Summary), except FOH Hours (/foh-hours) in place of Kitchen Hours & Cost. FOH Hours includes
//             sales per server (Toast's Employee productivity figures): Kit decided the GM and the Floor
//             Manager both see those dollars. Not allowed on /api/dashboard, /api/kitchen-labor or
//             anything with pay.
//   beverage - the Beverage Director (Katie, 2026-12-07): Summary and the Sales pages below.
//   Sales pages (2026-12-07, Kit): every role sees Covers & Spend, Seasonal Trends and the sales
//             view of Daily Results (SALES_PAGES / SALES_API), and Top Sellers (added the same day). Daily Results' profit view
//             (/api/nightly-margin: an average wage rate and fixed labor) stays owner/GM only.
//   kitchen - read-only: Summary and Kitchen Hours & Cost, percentages and hours only (forced
//             server-side, see server/api/kitchen-labor.get.ts). Not allowed on /api/dashboard (budgets,
//             cost pace).
//   The Nights pages (/this-week, /kitchen-week) were merged into Summary on 2026-12-08; their
//   addresses redirect to / (nuxt.config.ts routeRules).
// Default deny: anything not listed here is owner-only.

export type Role = 'owner' | 'gm' | 'kitchen' | 'floor' | 'beverage'
export const ROLES: Role[] = ['owner', 'gm', 'kitchen', 'floor', 'beverage']
export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner (everything)',
  gm: 'General Manager',
  kitchen: 'Kitchen (Sous Chef)',
  floor: 'Floor Manager',
  beverage: 'Beverage Director'
}

const SALES_PAGES = ['/capacity', '/pl/revenue-calendar', '/historical', '/top-sellers']
const PAGES: Record<Exclude<Role, 'owner'>, string[]> = {
  gm: ['/', ...SALES_PAGES, '/kitchen-labor', '/foh-hours', '/budget'],
  kitchen: ['/', ...SALES_PAGES, '/kitchen-labor'],
  floor: ['/', ...SALES_PAGES, '/foh-hours'],
  beverage: ['/', ...SALES_PAGES]
}

// Read-only API prefixes (matched exactly or as a path prefix). Anything with a
// method other than GET/HEAD is denied unless listed in API_WRITES.
const COMMON_GET = ['/api/me', '/api/sync-status', '/api/home-summary']
// Covers & Spend (/api/capacity and its sub-routes; the edit tab's POST stays owner-only), Seasonal
// Trends (/api/capacity/history) and Daily Results' sales view (/api/pl, which blanks P&L totals and
// cost targets for non-owners), and Top Sellers (/api/item-sales: item sales only, 2026-12-07).
const SALES_API = ['/api/pl', '/api/capacity', '/api/item-sales']
const API_GET: Record<Exclude<Role, 'owner'>, string[]> = {
  gm: [
    ...COMMON_GET,
    ...SALES_API, '/api/dashboard',
    '/api/kitchen-labor', '/api/foh-hours', '/api/nightly-margin',
    // Budget Check
    '/api/budget/targets', '/api/budget/actuals', '/api/budget/overspending-detail'
  ],
  kitchen: [...COMMON_GET, ...SALES_API, '/api/kitchen-labor'],
  floor: [...COMMON_GET, ...SALES_API, '/api/foh-hours'],
  beverage: [...COMMON_GET, ...SALES_API]
}
// Writes a non-owner may make: the "Sync now" button in the page header (not for the Sous Chef,
// 2026-11-09), and /api/view-as, whose handler itself only honors a real owner.
const API_WRITES: Record<Exclude<Role, 'owner'>, string[]> = {
  gm: ['/api/qbo/sync', '/api/view-as'],
  kitchen: ['/api/view-as'],
  floor: ['/api/view-as'],
  beverage: ['/api/view-as']
}

function norm(p: string) {
  return p.length > 1 ? p.replace(/\/+$/, '') : p
}
function matches(path: string, list: string[]) {
  return list.some(x => path === x || path.startsWith(`${x}/`))
}

export function roleCanViewPage(role: Role, path: string, tab?: string | null): boolean {
  if (role === 'owner') return true
  const p = norm(path)
  // The Planning > Capacity entry is the same route with ?tab=edit.
  if (p === '/capacity' && tab === 'edit') return false
  return PAGES[role].includes(p)
}

export function roleCanCallApi(role: Role, path: string, method: string): boolean {
  if (role === 'owner') return true
  const p = norm(path)
  const m = method.toUpperCase()
  if (m === 'GET' || m === 'HEAD') return matches(p, API_GET[role])
  return m === 'POST' && API_WRITES[role].includes(p)
}

// Every role lands on Home › Summary (2026-11-17).
export function roleHome(_role: Role): string {
  return '/'
}
