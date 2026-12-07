// One-time backfill for Sales › Top Sellers: pulls Toast's orders (ordersBulk, one business date at a time)
// and writes one row per menu item into daily_toast_item_sales. Not part of the nightly sync (which only moves
// forward): run by hand so the page has history on day one:
//
//   npm run db:backfill-toast-item-sales -- [--since=YYYY-MM-DD] [--until=YYYY-MM-DD] [--delay-ms=300]
//
// Defaults: --until = yesterday (restaurant-local), --since = 89 days before that. --since=2026-06-16 covers
// everything since the move to Cambridge St. Idempotent: each day's rows are replaced wholesale, so an
// interrupted run can be re-invoked.
//
// Needs migration 0032 (node scripts/migrate.mjs) and the TOAST_* credential's orders:read and config:read scopes
// (the nightly sync already uses both). The per-order rules are shared with the sync via
// server/utils/toast-item-sales.mjs; the auth below is a small, deliberate duplicate of server/utils/toast.ts.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { aggregateItemSales } from '../server/utils/toast-item-sales.mjs'

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)))
const dbPath = join(rootDir, 'data', 'restaurant.sqlite')
if (!existsSync(dbPath)) {
  console.error(`Database not found at ${dbPath} — run "npm run db:init" first.`)
  process.exit(1)
}

const { TOAST_API_HOSTNAME: HOST, TOAST_CLIENT_ID, TOAST_CLIENT_SECRET, TOAST_RESTAURANT_GUID } = process.env
if (!HOST || !TOAST_CLIENT_ID || !TOAST_CLIENT_SECRET || !TOAST_RESTAURANT_GUID) {
  console.error('Missing one of TOAST_API_HOSTNAME / TOAST_CLIENT_ID / TOAST_CLIENT_SECRET / TOAST_RESTAURANT_GUID (run via: npm run db:backfill-toast-item-sales).')
  process.exit(1)
}

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const [key, value] = a.replace(/^--/, '').split('=')
  return [key, value ?? true]
}))

const RESTAURANT_TIME_ZONE = 'America/New_York'
function localToday() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: RESTAURANT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const get = type => parts.find(p => p.type === type).value
  return `${get('year')}-${get('month')}-${get('day')}`
}
function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

const until = args.until || addDays(localToday(), -1)
const since = args.since || addDays(until, -89)
const delayMs = args['delay-ms'] ? Number(args['delay-ms']) : 300
if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !/^\d{4}-\d{2}-\d{2}$/.test(until) || since > until) {
  console.error(`--since/--until must be YYYY-MM-DD with since <= until. Got since=${since} until=${until}`)
  process.exit(1)
}

let cachedToken = null
async function login() {
  const res = await fetch(`${HOST}/authentication/v1/authentication/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: TOAST_CLIENT_ID, clientSecret: TOAST_CLIENT_SECRET, userAccessType: 'TOAST_MACHINE_CLIENT' })
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`Toast login failed: ${res.status}`)
  cachedToken = body.token.accessToken
  return cachedToken
}

async function toastGet(path, retries = 2) {
  let res
  for (let attempt = 0; ; attempt++) {
    const token = cachedToken ?? await login()
    res = await fetch(`${HOST}${path}`, { headers: { Authorization: `Bearer ${token}`, 'Toast-Restaurant-External-ID': TOAST_RESTAURANT_GUID } })
    if (res.status === 401) {
      cachedToken = null
      if (attempt < retries) continue
    }
    if (!res.ok && res.status >= 500 && attempt < retries) {
      await new Promise(r => setTimeout(r, 300 * 2 ** attempt))
      continue
    }
    break
  }
  if (!res.ok) throw new Error(`${path} failed: ${res.status} ${await res.text()}`)
  return res.json()
}

async function fetchOrders(isoDay) {
  const businessDate = isoDay.replace(/-/g, '')
  const results = []
  for (let page = 1; ; page++) {
    const body = await toastGet(`/orders/v2/ordersBulk?businessDate=${businessDate}&page=${page}&pageSize=100`)
    if (!Array.isArray(body) || body.length === 0) break
    results.push(...body)
    if (body.length < 100) break
  }
  return results
}

const nameMap = async path => new Map((await toastGet(path)).map(r => [r.guid, r.name]))
const names = { categories: await nameMap('/config/v2/salesCategories'), groups: await nameMap('/config/v2/menuGroups') }
console.log(`Loaded ${names.categories.size} sales categories and ${names.groups.size} menu groups.`)

const db = new Database(dbPath)
if (!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'daily_toast_item_sales'`).get()) {
  console.error('Table daily_toast_item_sales is missing — run: node scripts/migrate.mjs')
  process.exit(1)
}
const clearDay = db.prepare('DELETE FROM daily_toast_item_sales WHERE date = ?')
const insert = db.prepare(`
  INSERT INTO daily_toast_item_sales (date, item_key, name, menu_group, sales_category, quantity, net_sales, gross_sales, synced_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`)

const days = []
for (let d = since; d <= until; d = addDays(d, 1)) days.push(d)
console.log(`Backfilling item sales for ${days.length} day(s), ${since} to ${until}...`)

let daysWithSales = 0
for (const isoDay of days) {
  let orders
  try {
    orders = await fetchOrders(isoDay)
  } catch (err) {
    console.error(`${isoDay}: FAILED — ${err.message}`)
    console.error('Stopping here — re-run with the same --since to resume (each day is replaced wholesale, so re-running is safe).')
    process.exit(1)
  }
  const rows = aggregateItemSales(orders, names)
  const syncedAt = new Date().toISOString()
  db.transaction(() => {
    clearDay.run(isoDay)
    for (const r of rows) insert.run(isoDay, r.itemKey, r.name, r.menuGroup, r.salesCategory, r.quantity, r.netSales, r.grossSales, syncedAt)
  })()
  if (rows.length) daysWithSales++
  console.log(`${isoDay}: ${rows.length} item(s), $${rows.reduce((s, r) => s + r.netSales, 0).toFixed(2)}`)
  if (delayMs > 0) await new Promise(r => setTimeout(r, delayMs))
}
console.log(`Done: ${daysWithSales} of ${days.length} day(s) had sales.`)
db.close()
