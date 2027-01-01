# Restaurant Pulse

A daily-use dashboard and planning tool for **Urban Hearth** (owners: Kit, the Business Manager, and Kit's wife, the Executive Chef), live
in production. It pulls the P&L from QuickBooks Online and covers/labor/orders from Toast, runs a nightly
sync, and is organized into five sections: Home, Sales, Team, Money, Planning.

## How this file is kept (standing rule)

- **CLAUDE.md holds current rules, decisions and open items only.** The full dated history (why things
  were built, incidents, verification details, superseded designs) lives in
  [`docs/claude-history.md`](docs/claude-history.md). When a rule below says "see history", look there.
- **When you finish work**: update the current-state text below (or add a short entry), and append the
  detailed dated write-up to the end of `docs/claude-history.md`, not here. A new section here should be a
  few lines; anything longer goes to the archive with a one-line pointer.
- **Keep this file lean on an ongoing basis**: when something here is superseded, resolved, or is only
  history, move it to the archive in the same change. Target well under ~500 lines.

## Terminology (screen wording vs. code)

The app's wording is plain; `schema.sql`, the code and the archive use older names:
COGS = "Food & drink cost"; Opex = "operating expenses"; benchmark = "target"; Free Cash Flow = "cash left
after loans"; Debt Service = "loan payments"; DSCR = "loan coverage ratio"; EBITDA = "operating profit
before interest & depreciation". Net Income and Prime cost are unchanged. Old page names: Weekly
Performance → This Week → Nights → merged into Summary (2026-12-08; `/this-week` and `/kitchen-week` redirect to `/`), Revenue/Margin Calendar → Daily Results, Budget Pace → Budget Check, Edit Budget →
Budget, Revenue → Sales Plan, Labor → Staffing Plan, Kitchen Labor → Kitchen Hours & Cost (tab "Kitchen" since 2026-12-11), FOH Hours → tab "Front of House" (heading "Front of House Hours & Productivity"; labels and notes keep "FOH", Kit 2026-12-11), Staff Hours →
Benefits Eligibility → Benefits Management (2026-12-12), Cash Flow → Cash & Loans, Historical → Seasonal Trends, Revenue Modeling → What-If.

## The business (facts the code depends on)

- **Location**: Cambridge St, opened **2026-06-20** (friends & family Jun 16–19). The old **Mass Ave**
  location closed 2026-05-30 and the business is being sold for **$85K** (Kit, 2026-12-15; hoped to close in
  January 2027, more likely February). The gain (8010) is not budgeted. There is **no sublet**: 8030 Mass Ave Sublet
  Income was zeroed for all of 2027 on 2026-12-15 (was $5K/mo). Mass Ave rent posts to **7920** (other expense), paid
  the month before; budgeted Jan 2027 only (the February rent), $0 from February on. Mass Ave electric $450/mo and gas $25/mo
  are folded into 6521/6522 for Jan–Feb 2027 only (bills are paid after the fact; out from March). Many calculations split
  history at the move (`NEW_LOCATION_START`, `LOCATION_MOVE_PERIODS`).
- **Closed Mondays** (Mass Ave was also closed Sundays). Service nights are Tue–Sun. Time zone
  America/New_York.
- **Payroll posts every Friday**, so 5-paycheck months carry ~25% more labor. A Friday bank holiday (Jan 1, Jun 19,
  Jul 4, Nov 11, Dec 25) moves that paycheck and its JE to the Thursday before (`paydayForFriday`,
  `shared/utils/labor-model.ts`): Jan 1, 2027's is paid Dec 31, 2026, so 2026 has 53 paychecks and 2027 has 52.
  Kit dates payroll JEs on payday (Toast Payroll withdraws the Wednesday before).
- **Owner pay**: Executive Chef and Business Manager accounts are `is_owner_compensation` (Settings ›
  Staff & Pay Rules); the GM is a hired market-rate role (not owner pay).
- **Areas** (`capacity_areas`): Dining Room (32 seats × 2.25 turns = 72 a night since 2026-12-07; busiest regular night 68), Bar, Salon, Chef's Counter (6 seats × 2 turns, max 12; $190
  prix fixe Tue–Sat; **closed Tuesdays from 2026-12-01**, 85% recapture; **never opens Sundays**, `shared/utils/area-hours.ts`, which also holds the closure-uplift math used by the server and the Capacity/Settings pages), Outdoor (closed Nov–Apr). One-off nights an area shouldn't count in the Covers & Spend trend go in `area_night_exclusions` (Settings › Restaurant Setup › Skipped nights).
  Toast table names map to areas: banquette 1–7 and 20s → Dining Room, 30s/40s → Salon, 50s → Outdoor,
  B# → Bar, C# → Chef's Counter.
- **Loans**: 10 loans in `loan_schedule` (Eastern Bank SBA, QBO account 2740, plus 9 investor notes; the
  Price note is 2702). **Every loan payment draws from the Loan Reserve bank account** (1002 in the QBO register export;
  older code comments say 1005): investor
  notes since 2026-08-15, SBA from 2026-11-01 (`SBA_VIA_RESERVE_FROM`). Dec 20, 2026 payment
  ($61,693.48 across the 7 original investor notes = reserve target): per lender a catch-up bill (interest from funding
  date through 12/20, 30/360, $50,562.50) plus installment #1 ($11,130.98); the notes require both on the first
  installment date (see history 2026-12-10). QBO bills and the accrual true-up are imported; Savage, Schaefer, Price and Reid ($28,501.18, matched by amount) paid Dec 18 with their bills backdated to Dec 18 (an unapplied payment otherwise shows as "Unapplied Cash Bill Payment Expense" on the cash-basis P&L), the rest Dec 21.
  **Reserve projection never double-counts a payment already wired out** (the SBA leaves the reserve ~3 days before the 12th; `rowsNotYetWithdrawn`, see history 2026-12-10); one withdrawal for the sum of a lender's rows on one date (one bill payment for catch-up + installment) settles them all (2026-12-18). An installment paid earlier than that sets `loan_schedule.withdrawn_on` (`scripts/mark-loan-prepaid.mjs`, migration 0037): Jones was paid twice on 2026-12-14 and the second payment covers the **Jan 15, 2027 installment** (Kit; skip January's transfer; in QBO it sits in a "Due from Jones" asset until Jan 15). **2027 schedule** (import files in `Documents/Work/Urban Hearth/Loans/Loan_Payment_Imports/`, one `2027-MM-DD - …` folder per import date,
  see history 2026-12-10): SBA $6,161.18 on the 12th (interest = balance × 7.45% × actual days ÷ 360); Jones $2,750.31 on the 15th;
  investor-7 $11,130.98 on the 20th (installments 2-13); Miller $2,913.91 on the 15th from Jul 15 only. $20,042.47 a month Jan-Jun,
  $22,956.38 Jul-Dec, $257,993.10 for 2027 (ties to the `loan_schedule` reserve draws). **Miller note deferred**: no
  payments Nov 15 2026 – Jun 15 2027, $3,645.80 interest capitalized, then 55 × $2,913.91 from Jul 15
  2027 (applied to production; amendment drafted; QBO needs a monthly interest accrual JE).
- **Bank covenant**: Eastern Bank DSCR ≥ 1.25x, tested annually from FY2026, EBITDA ÷ all annual P&I.
  The Cash & Loans card shows the scoped reading (SBA + Chen, Savage, Schaefer, Gilreath, Mis); EBITDA
  adds back account 7020 loan interest (actuals for closed months, budget after) and budgeted
  depreciation (currently $0). Open questions with the bank are under "Not yet done".
  A second line shows the ratio **adjusted to 52 paychecks** when the year has more (2026: 53): it adds back
  December's paycheck labor (non-`flat` labor accounts) ÷ December's paydays per extra paycheck. Not official
  unless the bank agrees.
- **Pre-opening non-cash reclasses** (rent 6505 $60K, insurance catch-up 6752 Jan–May, serviceware 6785 on
  2026-06-20) are added back in Free Cash Flow only (`PRE_OPENING_NONCASH_ADJUSTMENTS`), not in Net Income.
- **Gift cards** are a balance-sheet liability (QBO **2440** Gift Cards Outstanding; Toast's nightly JE credits it for
  cards sold, debits it for cards redeemed). Since 2026-11-15 the nightly sync re-pulls 2440's GeneralLedger from
  `GIFT_CARD_TRACKING_START` (2026-11-01) every run into `gift_card_activity` (`server/utils/qbo-gift-card-sync.ts`,
  non-fatal). Cash & Loans counts **net** (sold − redeemed: redemptions are revenue with no new cash)
  as a pure cushion (**comped cards left out**, 2026-12-11: Toast credits 2440 for free press/media cards too, offset by a 4910 debit whose memo says "Comped gift cards"; the sync totals those by memo into `gift_card_activity.comped` and the cushion uses sold − comped; the MarginEdge "GC: Comped" memo is "Comped gift cards (friends/press/media)" and must keep the words "comped" and "gift"): each outlook card adds a "With gift card cash" line under cash left after loans (the Holiday Gift Cards
  section with sold/redeemed/weeks of loan payments was removed 2027-01-01); never in Net Income, breakeven, Free Cash Flow or the covenant. The manual `gift_card_plan` input is retired.
  **December estimate** (2026-12-01, `server/utils/gift-card-estimate.ts`, shown Nov 1 – Dec 30): last December's sales × growth
  (cards sold Sep 1 → last synced day vs. the same days last year, clamped 0.5–3×), less redemptions at that window's daily
  average; only the part December hasn't synced yet is added, as a second "With December's expected gift cards" line; low case
  = last December's level. **Pace (2026-12-09)**: once December starts the estimate blends in last December's curve
  (December sold so far ÷ the share of last December sold by the same date), weighted by the square root of that share (ignored under 5%; 13% sold → 36% pace), never below
  what has sold; so it self-corrects daily and leans on pace late in the month. The sync now keeps 2440 history from Jan 1 two years back (`giftCardHistoryStart`); the cushion
  still sums only from `GIFT_CARD_TRACKING_START`.
- **Tasting Collective** (a dining group, January weeknights): at Cambridge St it takes the **whole restaurant** (Dining
  Room 26, Bar 13, Chef's Counter 12; two flat seatings, ~100 if sold out, no à la carte), $75 prix fixe + $55 wine pairing
  (~30%); the group calls the morning of with its count. Dated as **buyouts** on the Sales Plan (2027: Jan 5, 6, 7, 12, 13 at
  $8,510 = 93 guests), so they're left out of regular-night averages and next year's covers index. Ring one check per area
  per seating with the real guest count (≤ 50, or covers drop it). Mass Ave's 2025–26 nights stay undated (see history 2026-12-19).
  January 2027 BOH OT (6026) is pinned at $1,534 (was $3,068 automatic): no kitchen OT in the two Tasting Collective weeks.
- **Old-location assets**: catch-up depreciation JE imported 2025-12-31 via Retained Earnings; Section 179
  on the new location is undecided until 2026 tax prep (see history).

## Stack, running it, deploying

- **Stack**: Nuxt 4 + TypeScript + SQLite (`better-sqlite3`), on Fly (`restaurant-pulse`, one always-on
  machine, volume at `/app/data`). The user is fluent in Vue.
- **Local**: `npm install`, `npm run dev` (runs migrations first). Local dev is behind Basic Auth
  (`BASIC_AUTH_USER` / `BASIC_AUTH_PASS` in `.env.local`); in a browser pass them in the URL.
  `npm run db:init` destroys data (including the QBO token) — don't use it on a used database.
- **Migrations run automatically** before the app starts (`scripts/migrate.mjs`, Dockerfile `CMD`) and
  before `npm run dev`. Add `scripts/migrations/NNNN-name.mjs` exporting `up(db, log)`; it must be safe to
  re-run, and `schema.sql` must be updated too. It backs up first (`data/backups/`, newest 3 kept; copies
  contain QBO tokens). A failed migration logs and the app still starts; Settings › Database updates shows
  it. Toast/QBO data backfills are not migrations: run them by hand.
- **`fly deploy` builds from local disk, including uncommitted changes.** Commit (or know what you're
  shipping) before deploying. The "app is not listening on the expected address" deploy warning is benign.
- **Secrets**: any `runtimeConfig` value read from `process.env` needs both the plain and the
  `NUXT_`-prefixed Fly secret, or it silently reads as unset in production.
- **Typecheck**: `npx nuxi typecheck` has ~300 long-standing strict-null errors; compare counts before and
  after rather than expecting zero. `typescript` is pinned to 5.x for `vue-tsc`.

## Working against production

- **Reading production data**: disposable read-only `.cjs` scripts (`.cjs` because `/app/package.json` is
  ESM) uploaded with `fly ssh sftp shell` (`put local /app/name.cjs`; only cd/ls/get/put/chmod; leave with
  Ctrl+D), run with `fly ssh console -C "node /app/name.cjs"` using `/app/node_modules/better-sqlite3`,
  then deleted.
- **Writing to production** needs the user's explicit approval for that write. Back up first; the auto-mode
  safety check may block production commands, and the user then runs them. Don't route around a block.
  Backups on the volume contain QBO tokens: delete them once results are trusted.
- **Never key a script on raw `accounts.id` across environments** (local and production ids differ).
  Match by `account_number` or `qbo_account_id`, and refuse ambiguous matches.

## Auth and roles

- `pulse.urbanhearth.net` is behind **Cloudflare Access** (email one-time PIN); the app verifies the
  `Cf-Access-Jwt-Assertion` JWT, never just the Host header. **The raw `restaurant-pulse.fly.dev` address is
  off in production since 2026-12-07** (pages redirect to the custom domain, API calls get 403). Emergency only:
  `fly secrets set NUXT_BASIC_AUTH_BACKSTOP=true` turns the shared Basic Auth owner backstop back on there;
  `fly secrets unset NUXT_BASIC_AUTH_BACKSTOP` afterwards. Local dev always uses Basic Auth. Cloudflare's
  allow-list is edited in Cloudflare.
- **Roles** (`user_roles`, `shared/utils/access.ts`, default deny, enforced on pages and API routes):
  Everyone lands on Home › Summary (`/`, `roleHome`). `owner` = everything; `gm` = read-only Daily Results, Covers &
  Spend, Seasonal Trends, Budget Check, Kitchen Hours & Cost with dollars, FOH Hours, plus "Sync now"; `kitchen` =
  Summary and Kitchen Hours & Cost as percentages/hours only;
  `floor` (Floor Manager, 2026-11-17) = exactly the kitchen view (Summary) with FOH Hours
  (`/foh-hours`) in place of Kitchen Hours & Cost; no Sync now.
  `beverage` (Beverage Director, Katie, 2026-12-07, migration 0031) = Summary without FOH Hours; no Sync now.
  **Sales pages for everyone (Kit, 2026-12-07)**: kitchen, floor and beverage also see Covers & Spend, Seasonal Trends, Top Sellers and
  Daily Results' sales view (`SALES_PAGES`/`SALES_API`); its profit view (`/api/nightly-margin`, reveals an average wage
  rate) stays owner/GM only, and `/api/pl` still blanks P&L totals and cost targets for non-owners.
  Owner pay is merged or zeroed server-side for non-owners. Owners can "Preview as" GM/Sous Chef/Floor Manager/Beverage Director
  (downgrade-only cookie). An unknown verified email is refused until added in Settings › People & Access.

## Data sources and sync

**Nightly sync** (`runNightlySync`, `server/utils/qbo-sync-runner.ts`) at 8:00 AM New York, also "Sync
now". Refuses to run unless `QBO_ENVIRONMENT=production`: **local dev's QBO connection is Intuit's sandbox**
(unrelated demo company) and syncing it corrupted local accounts once. For a real chart of accounts locally,
`npm run db:pull-accounts`. Order: accounts → P&L → Toast → `refreshForecasts()`.

**QuickBooks** (`ProfitAndLoss`, `summarize_column_by=Days`, **cash basis**):
- Amounts keep QBO's sign (contra-revenue like 4910 Discounts is negative). A parent account's own direct
  postings (Section `Header.ColData`) are captured, never the `Summary` row. `AccountType` strings have
  spaces ("Cost of Goods Sold", "Other Income"). Categories: revenue, cogs, labor, opex, other_income,
  other_expense. Inactive QBO accounts are invisible to the account sync (their P&L rows drop).
- **The sync only moves forward** (catch-up from the last synced date, 30-day floor). A backdated entry
  or a recoded/deleted one is never revisited: run `node scripts/diff-qbo-pl.mjs --since=<date>` in
  production (`--fix` replaces differing accounts' rows; backs up first) or a targeted
  `scripts/backfill-qbo-pl.mjs --since --until --accounts=<qboAccountIds>`. As of 2026-11-09 all categories
  matched QBO to the cent.
- **A parent account's budget row is never counted** (budget entry is leaf-only; server sums skip parents).

**Toast** (`server/utils/toast.ts`, `toast-metrics-sync.ts`):
- Covers = sum of non-deleted orders' `numberOfGuests` for orders opened **at or after 5 PM**, ignoring
  any order over 50 guests. A day is "open" with ≥ 15 covers and positive core revenue.
- Labor hours use Toast's regular + overtime hours. Per-employee and per-job hours are stored for Benefits
  Eligibility and the BOH hours report (BOH = kitchen job titles; porters separate).
- Per-area revenue = `check.amount` (not `totalAmount`, which includes tax and tip). Chef's Counter:
  covers = prepaid + day-of selections not on a bulk Stripe-paid check; food = dollars on "Day Of" selections
  (incl. the bulk Stripe check); beverage = the rest.
- Revenue for averages comes from QBO **core dine-in** accounts (`CORE_REVENUE_ACCOUNT_NUMBERS`: 4000,
  4010, 4020, 4022–4028), excluding events (41xx), catering (42xx), retail (43xx). Nights whose spend per
  cover falls outside 0.6–1.4× the median are excluded and listed (`excludeSpendOutliers`). **Every spend per
  guest and per-night average is regular nights only** (2026-12-11): dated holidays and special nights other than
  catering are left out whatever their guest count (`leftOutNightDates` / `REGULAR_NIGHT_SQL` in
  `server/utils/regular-nights.ts`), since a buyout's price rings into dine-in while its guests mostly don't count. An "event night"
  (event sales, core under 25% of goal) gets its own treatment (`isEventNight`).

**OpenTable**: no API; CSV export uploaded on Settings/Reservations (`reservations` table, replace by
visit-date range, no guest PII stored). Booking pace (`computeBookingPace`, 7 nights by default, 14 on Summary's night cards)
compares the book with the same weekday's last 6 nights at the same days out; history is every past night whose
newest covering upload was made after it (not just the latest upload's range, fixed 2026-12-07). Bookings only
improve the covers estimate within ~3 days out. The book ahead comes from the **newest upload that reaches tonight or later**
(an export of past dates only can't hide it); stale after 2 days, on Summary and the Settings card alike ("▲ No nights ahead"
when the newest export had only past dates; 2026-12-08). Export from today out a few weeks, every couple of days.

**Bank register** for the loan reserve: QBO register export (`.xls/.xlsx`) uploaded on Cash & Loans;
it is the source of truth for `reserve_transfers` (replace through the file's last date; must tie to the
register's ending balance).

## The planning model (current design)

**Dynamic budgeting** (built 2026-11-11, steps 1–3; step 3 section below): the forecast updates itself; a
month's plan **freezes on the 1st**; anything typed by hand is **pinned** (↺ unpins). Refresh runs after
the nightly sync, after any input save, and lazily on page load (`refreshForecasts`,
`refreshForecastsAfterChange`, `ensureForecastsFresh` in `server/utils/capacity-forecast.ts`).
- **Capacity drivers** (Planning › Capacity): per-area **spend per guest** = the area's real Toast blend
  over the two most recently closed, fully synced months (≥ 30 covers), only nights the area was open (no
  Sunday or closed-Tuesday drinks-only guests at Chef's Counter; 2026-12-23), updated at month close. The Capacity page's
  Actual columns use the same function (`blendForRange`).
  **Expected covers per night** for every month that hasn't started = Cambridge St's de-seasonalized demand
  level (`coversPerNightLevel`, covers per regular night since the move, **full months only** (≥ 15 regular nights;
the June 2026 opening nights are out, 2026-11-19)) × that month's covers index, split
  across areas in proportion to capacity × each area's real fill rate (capped; demand, not seats: Outdoor's
  winter closure moves guests indoors). The **covers index** (`server/utils/capacity-history.ts`, rebuilt
  2026-11-17): regular nights only (location's own service nights, no holidays/special nights/party nights
  over 1.75× the month's median; no same-day QBO revenue required), each month ÷ the centered 12-month
  average at the same location, recent years weighted double (Jan–May lean 2/3 on 2026 Mass Ave), scaled to
  average 100. Cambridge St months join once it has 12 full months. See history. The current month is never recomputed. Rows are per calendar month and
  reused every year (a closed month's row is next year's forecast). Pins: `capacity_areas.follow_actuals`
  (1 = automatic), `capacity_area_seasonality.pinned`.
  **Goals aligned to actuals (2026-12-23, Kit)**: pinned per night: Bar 16 and Salon 4 in Jan–Apr, Nov, Dec (June 19 / 6);
  Dining Room no higher than 53 (Jan, Feb, Apr, May, Jun, Dec pinned at 53); Chef's Counter 9 before closure uplift in
  Jan, Feb, Jun. Chef's Counter spend per guest pinned at $190/$65 because the automatic figure then counted
  drinks-only guests (fixed in code the same day; "Use automatic" is safe once deployed); other areas automatic. Re-check after
  February 2027 actuals. January's earlier pin (2026-12-19, Tasting Collective lift in the covers index) is superseded.
- **Capacity grid rows are each month's next occurrence** (this month and later = this year, earlier = next year), so
  its Projected Revenue equals the Sales Plan's food + beverage budget for that month (fixed 2026-11-17; see history).
- **Covers values are per Tue–Sun night before any weekly area closure**; a closure (e.g. Chef's Counter
  Tuesdays) zeroes those nights and lifts the others by the recapture %, capped at capacity.
- **Budget lines that follow the forecast** (`server/utils/budget-forecast.ts`), for every month after
  the current one through December of next year: food sales 4010 and beverage sales 4022/4024/4026/4028
  = the Capacity projection (`createCapacityModel`) + dated buyouts, split by the real sales mix since
  the move; food & drink cost 5010/5110/5120/5125/5130 = each line's actual % of its sales over the last
  (up to) three closed months from Aug 2026 × the budgeted sales. **Food cost % is measured over all food
  sales** (4010 + event food 4150/4180 + catering food 4230; costs 5010 + 5220) and applied to all budgeted
  food sales, minus 5220's own budget. **Processing fees** (2026-11-17): Toast Fees 6220 = its real % of
  dine-in sales (4010 + 4022–4028) over the same window, **measured from `TOAST_FEE_RATE_START` 2026-11-07 on**
  (Chef's Counter moved from Stripe to Toast; 3.53% Nov 7–30 vs. ~3.0% before; 2026-12-18) × budgeted dine-in sales;
  buyouts count there (billed by Toast invoice, often paid by ACH with no card fee, sometimes by card; the
  measured % absorbs the mix). Stripe Fees 6210 = fixed `STRIPE_FEE_RATE` 3% × budgeted 41xx/42xx leaf lines
  (event and catering money paid ahead). Chef's Counter prepaid tickets (Stripe) stopped ~2026-11-06 and now
  go through Toast. See history. Pins:
  `budget_targets.pinned` / `auto_amount`. Everything else in the budget is entered by hand (Staffing Plan for labor).
- **Budget Check pace (2026-12-05)**: current-month labor is judged by Friday paychecks landed through yesterday (`payrollFractionThrough`, `shared/utils/labor-model.ts`), not operating days; ICHRA Administration (6068; the code said 6065, which QuickBooks doesn't have, until 2026-12-23) is a once-a-month charge; variable opex other than 62xx fees is compared to the whole month's budget (can be over, never behind). Account list: `paceFactorFor` in `overspending-detail.get.ts`. See history.
- **One month-end projection (2026-12-11)**: Budget's Projected column and Budget Check's "Projected month-end" both come from `projectCurrentMonth` (`app/utils/monthProjection.ts`; Budget Check loads it via `useCurrentMonthProjection`). Never add a second projection (Budget Check used to straight-line everything and showed labor $58K under; the Budget page's rows kept their own copy until 2026-12-23 and missed the salary rule). Rules per account: steady / payroll / lump, see history 2026-12-11. Until there is something to scale (no synced day, no paycheck yet, or a line with no postings in the month's first quarter), steady and payroll lines use the budget (2027-01-01). Salaried lines (2026-12-12) = actual + each paycheck still to come at the Staffing Plan salary (`salarySlots` on the current month's `/api/budget/targets`; owners' hidden for non-owners). **Toast Fees** (2026-12-18) = actual + this month's fee % (fees ÷ dine-in through the last day fees posted; they lag 1–2 days) × (dine-in synced since + the night-by-night remaining dine-in, which reads bookings) (`projectToastFees`; `toastFees` on `/api/budget/actuals-by-account`). **Stripe Fees** are a lump (budget floored at actual): they post in monthly lumps; Budget Check judges them against the whole month too.
- **Special nights and holidays**: holidays are dated (`holiday_closures`, Settings); buyouts, closures,
  off-site and event nights are dated `special_nights` (Sales Plan). A non-buyout night replaces a normal
  night with its own expected dine-in revenue; a buyout stays a normal night and adds (its price − the
  Capacity forecast's night for that date, `plannedBuyouts`), so the night is budgeted at its price (2026-12-23). The old undated per-weekday buyout counts (`revenue_buyout_plan`, the Sales Plan's
  Buyout Revenue card) were removed 2026-11-12; hypothetical buyouts go on the What-If page.
  **Two revenue fields per night** (2026-11-12, migration 0018): `expected_revenue` = regular dine-in that
  night (hint: the weekday's normal night), `event_revenue` = what the event itself brings in. Kinds: buyout
  (price rings into dine-in), off-site, on-site event, catering (runs alongside a normal night); closures are entered only as Settings holidays. For
  months that haven't started the budget writes event revenue to Event Sales / Catering (4150/4145 on-site,
  4180/4175 off-site, 4230/4210 catering; food/drink split by the real sales mix), puts a replaced night's
  dine-in back into Food/Beverage Sales, and event food counts in food cost. Those accounts are managed (typing
  pins them); a hand-budgeted row with no `auto_amount` is left alone in months with no dated event revenue.
  The current month's Event Sales stay hand-budgeted (plan frozen). **Event reservations (2026-11-22, display only)**: on-site event rows show OpenTable covers booked and, with a per-guest `ticket_price`, a suggested event revenue with an "Adopt this number" button; only the click changes the budget. Existing nights got `event_revenue` 0:
  re-enter Nov 17 Wild Things ($6,500 of tickets) in the new field.
- **Current month**: the plan is frozen; the live forecast is the night-by-night projection (synced sales
  + each remaining night's recent weekday average or special-night amount, nudged by bookings for the
  next ~3 days), used for Projected on the Sales Plan and Budget pages (`app/utils/revenueProjection.ts`).
- **Weekly goal**: `weekly_revenue_benchmark` (Settings) × each weekday's real share of a week since the
  move (`server/utils/weekly-targets.ts`, with weekly-closure adjustments) drives each night's goal on Summary's night cards and
  the Revenue Calendar.
- **Staffing Plan** (`shared/utils/labor-model.ts`, re-exported from `app/utils/laborModel.ts`): weekly rates/hours/salaries × that month's Fridays,
  first-paycheck dates, SS/Medicare locked at 6.2%/1.45%, role
  classes (direct/supervision/overhead/growth). Saving writes the labor budget from **next month** on (the
  current month's plan is frozen, so removing someone who left mid-month is safe; fixed 2026-11-28, see
  history), and saving the current
  year also rewrites all 12 months of next year's labor from the same inputs (overwriting hand-entered
  next-year labor; current-year-only inputs like a reduced salary or SUTA rate carry over as-is). A raise
  effective mid-month isn't modeled.
- **Events Manager commission** (2026-12-26, `shared/utils/commission.ts`): the 6001 Commission line = dated special nights:
  on-site event 3% of event revenue (ticket sales; drinks go in dine-in), buyout 5% of the buyout price (the agreed guaranteed
  minimum), off-site/catering 5% of event revenue; none for notes saying "Tasting Collective", large parties, or nights before
  2026-11-24. Paid the Friday after the event's Mon-Sun week. Payroll taxes follow; months after the current one, like all labor.
- **Staffing hours follow Toast** (dynamic budgeting step 4, live since 2026-11-12, migration 0019). Shared station logins (staff override "excluded", e.g. Service Bar) never count toward
  anyone's hours or OT. A job mapped "Salaried / fixed pay" is deliberately not tied to hours.
  A slot linked to a Toast employee (Staffing Plan picker; Settings › Staff & Pay Rules maps Toast jobs →
  roles, `toast_job_labor_accounts`) gets `auto_weekly_hours` = mean of that person's regular hours on the
  role's jobs over the last **6** usable Mon–Sun weeks (`AUTO_HOURS_WINDOW_WEEKS`, `server/utils/labor-hours.ts`;
  a week with a holiday closure, < 5 open nights or no synced hours is skipped, reach back ≤ 10 weeks, need ≥ 3
  or nothing changes), to the nearest 0.5, median stored beside it. Flags: vacation?, new hire, no shifts 2
  wks, auto clock-outs. The "Unplanned … add as person" hint leaves out anyone with no shifts on the role's
  jobs in the last 2 weeks (same rule as the flag). OT accounts get the group's average weekly OT hours. `hours_pinned` / `ot_hours_pinned`
  = typed by hand (every existing slot started pinned; ↺ / "use it?" unpins). `refreshLaborForecast`
  (`labor-forecast.ts`, inside `refreshForecasts()` in its own try/catch) reprices every labor line for months
  after the current one through next December with the shared model; a pinned `budget_targets` line is kept.
  Direct roles that scale multiply hours by clamp(forecast covers per open night ÷ actual per open night over
  the same window, ±`SEASONALITY_CAP_PCT`), replacing last year's seasonal index (Staffing Plan and Build next
  year's budget); migration 0019 turned scaling off for non-direct hourly/OT roles (the Sous Chef).
- **Group health plan replaces the ICHRA from 2027-01-01** (Kit, 2026-12-12, migration 0034): `benefit_group_plans` (premiums by
  tier, company pays 65% of the employee's own premium and 50% of the rest, plus the broker's $15/mo fee on medical; 2027 = Tufts
  Health Direct Silver 2000 + Delta Dental Premier Family Value, HSA Insurance proposal #7067283, seeded) and `benefit_elections` (each person's medical/dental tier and first month, keyed by Toast guid),
  edited on Team › Benefits Management. `loadLaborAccounts(db, year)` prices 6062 (health and dental in one line since 2026-12-26; 6061 is retired at $0) and 6067 (Shareholder Health & Dental: the whole premium of anyone marked company-paid, `benefit_elections.company_paid`, migration 0039; Erin, Kit 2026-12-26) from them and sets the
  ICHRA lines 6068/6066 to $0 in any year a plan covers (`server/utils/group-benefits.ts`, math in `shared/utils/group-benefits.ts`;
  a flat account's `monthlyAmounts` wins over `flatAmount`); the Staffing Plan shows those lines read-only. **Premiums are paid a
  month ahead**: budget month m carries coverage month m + 1 (December 2026 pays January 2027; that month was already frozen).
  On the Budget page those lines link to Benefits Management (`benefitsManaged` in `/api/budget/targets`). Owners are eligible
  (Erin is a `salaried` override so she lists). Employee shares come out of pay and aren't budgeted: in QBO the bill splits between 6062, 6067 and the withholdings liabilities (2121 health, 2122 dental; kept separate to match Toast's deductions), which go negative while the company fronts them. Premiums project as one monthly bill, never by paycheck. See history 2026-12-12.
  **The page tracks 2027 only (Kit, 2026-12-13)**: one table of everyone eligible (plus the waiting period) with tiles for eligible,
  enrolled, waived and not decided; enrolled = a tier saved, waived = `benefit_elections.waived` (migration 0036). The ICHRA-era
  TBD/Enrolled/Declined marks (`benefits_enrollment_status`, its POST route) are no longer used; the table is left in place.
- **Payroll taxes (2026-12-12, Kit)**: every payroll tax is on wages **plus reported tips**. Tips = a share of dine-in + event sales
  (4010, 4022–4028, 41xx) × each month's budget of them; the share = the last 13 paychecks' tips (Medicare tax ÷ 1.45% − that
  payday's labor-line wages; card tips + Chef's Counter gratuity + auto-gratuities) ÷ the prior Mon–Sun week's sales (22.6% at
  2026-12-12; calendar months overstated it at 24.5%), unless typed (`labor_tax_rates.taxable_tips_pct`, migration
  0035, ↺ unpins; `server/utils/taxable-tips.ts`). **FUTA and SUTA MA are statutory rates up to each person's yearly cap**
  ($7,000 / $15,000, `labor-model.ts`), so they land Jan–Apr: a person is a Toast employee/name across roles, FOH hourly people share
  tips by hours, OT and Other Labor follow the month's under-cap share. Rates: Jan 2026's first paychecks ran 0.60% / 3.88% (the
  page shows this). Turnover (a new hire restarts the cap) isn't modeled; 2026's fall SUTA (~$200/wk) was mostly that. See history.
- **Pay is dated by year** (2026-11-12, migration 0020): `labor_position_slots` keeps `prior_hourly_rate` /
  `prior_weekly_salary` and `pay_change_year`. A rate/salary typed on a future year's Staffing Plan applies from
  that year on; earlier years keep their pay (`resolvePay` in `labor-settings.post.ts`, `loadLaborAccounts(db, year)`).
  Hours, OT and new/removed people are still shared across years. See history.
- **Year rollover (2027-01-01, Kit; `shared/utils/business-year.ts`)**: "this year" is always worked out from today's New York date;
  never add a year constant. Results pages (Cash & Loans, Budget Check, Profit & Loss, Daily Results, Covers & Spend) open on this year
  with a switch back to 2026 (`?year=2026`, `useResultsYear`, `ResultsYearToggle.vue`); a finished year reads QBO actuals, labelled
  "Preliminary" through Jan 31 (not on Covers & Spend). The FY2026 coverage ratio shows only on Cash & Loans' 2026 view. Budget toggle: last
  year, this year, and next year from Oct 1; Sales Plan, Staffing Plan, Breakeven and Sales Strategy are forward-only. `app.vue` remounts a
  page when its year changes.
- **Next year**: "Build next year's
  budget" seeds an empty year (fixed costs from December, revenue, labor); revenue and food & drink cost
  now follow the forecast regardless.

## Design rules

- "Clean, simple, quickly readable." No traditional line/bar time-series or pie charts on the dashboard
  pages (Seasonal Trends' small sales-per-night bar row is the deliberate exception). Tables are fine.
- **Status color is never alone**: always paired with an icon/label (✓ ▲ ▼ ⚠). The user has red-green
  color vision deficiency: run new palettes through the `dataviz` skill's validator; use `--shortfall` /
  `--shortfall-deep` for adjacent severity steps; budget rows shade by `varianceTint()` (pale green
  capped, red darkens with materiality).
- Status colors and tokens live in `app/assets/css/main.css` (light and dark), as do the shared period panels
  (`.week-panel` current/past/future, `.week-pill`) and stat tiles (`.stats`/`.stat`) used by Summary.
- **Cards over sentences (Kit, 2026-12-08)**: Summary began as a text page for staff; cards, colors and icons now
  read better than prose. Show a fact as a tile or night card where one fits; keep sentences for what a card can't say.
- **Notes stay short (Kit, 2026-12-07)**: an on-page note or footnote is one plain line; method detail (excluded
  dates, data mechanics) goes in the history doc, not under every card. Long notes make a page feel overwhelming.

## Navigation map

Defined in `app/utils/navigation.ts`, rendered by `app/layouts/default.vue` (bottom bar on phones).
Home: Summary (`/`, every role; see below), Budget Check (`/budget`, owner/GM; moved from Money 2026-12-06 to declutter Planning). **Each Home page has one job**: Summary = the weeks, night by night (how we did and what's coming), plus this month, last month and cash at a glance; Budget Check = month/year money, incl. costs as % of sales vs. Settings targets (`CostPctMeters.vue`, month view only). Nights (`/this-week`) and Kitchen Nights (`/kitchen-week`) were merged into Summary on 2026-12-08 (Kit) and redirect there. Sales (a section opens on its first tab): Covers & Spend (`/capacity`; **reworked 2026-12-10, Kit**, top to bottom: (1) the selected month (current first, picker above) as two cards (`VsPlanCard.vue`): **Guests a night** led by the whole restaurant, **Spend per guest** led by the **Dining Room** (the whole-restaurant figure is pulled up by Chef's Counter's prix fixe, shown last as "prix fixe"), each with an Area / Actual / Plan / vs. plan table, every area separate; chips say it in words ("8 below plan", `app/utils/vsPlan.ts`) with a colour key under the cards; (2) Recent: last week and last month, whole-restaurant guests and Dining Room spend; (3) the weekly guests trend by area (`SparklineTrendTable.vue`, shared with FOH Hours), then the same for spend per guest by area (Toast sales ÷ guests, with the plan; 2026-12-11); (4) guests by night of the week as a bar row (`byWeekday`). **Every actual is regular nights only** (`server/utils/regular-nights.ts`, shared with `/api/capacity/area-trends`: no buyouts, events, off-site, closures, holidays or nights under 15 guests; `regular` on each period/month of `/api/capacity`), listed as "Left out"; the page header says so in one line (2026-12-11). Only **dated** nights are caught: an undated private party or ticketed dinner stays in (five such nights Sep 30–Oct 21, 2026 were found and dated in production on 2026-12-11, see history). An area closed for the season (Outdoor Nov–Apr) is hidden from the cards and the trend), Daily Results (`/pl/revenue-calendar`, sales
and profit views; the profit view leaves out Mondays and holiday closures unless a special night is dated there, listing any money that landed on them; the sales view shows a holiday closure as "Closed · name", never scored), Seasonal Trends (`/historical`; since 2026-12-07 one card: a rules-based one-sentence headline, a small guests-per-night bar row, and one table row of this year's guests per month as the difference from a typical month, "+15%" / "−12%" (last year only in the chart and hover; headline averages both), shaded blue above / orange below at ±5 and stronger at ±15; `app/utils/seasonalTrends.ts`; regular nights only since 2026-12-11; **sales per night and spend per guest dropped 2026-12-12**: busy = guests only, QBO-coded buyouts/events distort dollars, see history). Top Sellers (`/top-sellers`, every role, 2026-12-07): dishes and drinks ranked by Toast item sales or number sold, each with its share of menu sales; `daily_toast_item_sales` (migration 0032, rules in `server/utils/toast-item-sales.mjs`, nightly sync + `npm run db:backfill-toast-item-sales`); see history. Team: Kitchen Hours &
Cost (`/kitchen-labor`), FOH Hours (`/foh-hours`, GM/Floor Manager; hours per person, no dollars; `server/utils/foh-hours-report.ts`, see "FOH Hours" below), Benefits Management (`/staff-hours`; 2027 eligibility and enrollment in one table, part-time folded below). Money: Profit & Loss (`/pl`, month and year to date
from QBO actuals via `/api/pl`), Cash & Loans (`/cashflow`), Forecast Accuracy (`/forecast-accuracy`, owner). Planning: Budget (`/budget/edit`), Sales Plan
(`/budget/revenue`), Staffing Plan (`/budget/labor`), Capacity (`/capacity?tab=edit`), Breakeven
(`/breakeven`, owner), Sales Strategy (`/sales-strategy`, owner), What-If (`/revenue-modeling`). Settings (`/settings`, owner): targets and alert levels, restaurant setup (seats,
turns, weekly area closures, holidays), staff and pay rules, people and access, connections, reservation
upload, database updates.

## Forecast snapshots and accuracy report (dynamic budgeting step 3) — built 2026-11-11

The forecast overwrites itself nightly, so `takeForecastSnapshots` (`server/utils/forecast-snapshots.ts`)
saves month-level copies into `forecast_snapshots` (migration 0017): `weekly` (first sync on/after each
Monday, dated that Monday) and `month_start` (first sync on/after the 1st, dated the 1st = the month's frozen
plan). Each covers the current month through 12 months ahead, so a **month's own record is the
`month_start` dated its own 1st** (earlier months' `month_start` rows also cover it, as a lead-time forecast).
Metrics per month: `sales`, `core_sales`, `food_drink_cost`, `labor`, `opex`, `other_income`, `other_expense`,
`net_income` (leaf budget lines, same formula as `netIncome()`), plus `covers`, `max_covers`, `capacity_sales`
from `createCapacityModel`. `source = 'plan'` is `budget_targets`; `'live'` is the current month's night-by-night
core sales (`computeRevenueProjection`, moved to `server/utils/revenue-projection.ts`; the route is a thin
wrapper), skipped when the projection is incomplete. Runs in `runNightlySync()` after `refreshForecasts()`
(log-only on failure, logs "forecast snapshots: …"). Manual: `POST /api/forecast/snapshot` with optional
`{ date }` takes both kinds "as of" that date (owner-only by default).
- **Money › Forecast Accuracy** (`/forecast-accuracy`, `GET /api/forecast/accuracy`, owner-only by default
  deny): each closed, fully synced month with snapshots shows the 8/4/1-week-out forecasts (nearest weekly snapshot
  in a lead bucket), month-start plan and live forecast left to right, **actual last**; each forecast carries a
  deviation chip like a budget variance (Kit, 2026-12-01): (actual − forecast) ÷ |forecast|, + = actual came in
  higher (✓ ≤5%, ▲/▼ ≤15%, ⚠ beyond; a 0 forecast with a non-zero actual shows "⚠ not planned"). Plus the mean
  absolute deviation (same % of forecast) by lead bucket for sales, dine-in sales, covers and net income.
- **Covers & Spend**: `capacity.get.ts` uses a full closed or current month's own `month_start` snapshot for its
  assumed covers, max covers, capacity sales (and fill %/avg check from them); `assumed.fromSnapshot` carries the
  date. No snapshot (everything before the deploy) falls back to the model. Per-area figures are not snapshotted.
- Forecast math files were not touched. Details and verification: `docs/claude-history.md`.


## Home › Summary (`/`, every role) — built 2026-11-17

**Weeks as night cards (2026-12-08, Nights merged in; Kit)**: **this week** is the week of the next night to come (on a Monday the Tue–Sun starting tomorrow, pill "Starts tomorrow"; Tuesday before a night syncs "Starts tonight" and "A new week starts tonight, with a $X dine-in goal"), then **next week** (dashed, "Coming up", no headline), then **last week** folded to its headline and tiles (Daily Results has every night). Each played night's card: dine-in sales vs. its goal (✓ ▲ ▼), guests, goal; the latest played night adds labor hours and sales per labor hour for owner/GM only. Each night to come: expected guests (OpenTable estimate within ~3 days, else the weekday's normal night) and expected dine-in sales, from `computeRevenueProjection` (`expectedCovers` added), so they match Budget Check; its goal; booked vs. usually booked by now and a pace chip, only from a fresh upload; the card is **shaded by the book** (2026-12-08, Kit): green ahead (≥ 110% of usual), plain on pace or too early to tell (usual < 5), blue behind (75–90%) or none booked, deeper shortfall tint well behind (< 75%), always beside its ▲ ✓ ▼ ⚠ chip. Tiles add "Week heading for" / "Week expected" (played nights at actual, nights to come at the projection, vs. the week goal) and booked so far. Buyouts/events/closures show as chips on the cards, so this week has no special-night sentences. "Further ahead" lists special nights past the two carded weeks (next month) and a stale-bookings line. Then this month so far, last month's results, Cash and loans (owner only), plus an optional owners' note (`home_summary_note`, migration 0023, owner-only
`POST /api/home-summary/note`). **Layout (2026-12-04, Kit: attractive, concise, readable)**: key numbers are stat tiles (a
Fact's `stat`, fixed order: sales, guests, spend; month: projected dine-in, guests; last month: profit, food & drink, food, beverage, labor;
cash: reserve, loans due, gift cards); the week's spend tile is "Spend per guest, all areas" (QBO dine-in ÷ all guests) with each area's Toast spend listed under it (2026-12-11, Kit; `spendByArea`); only what the tiles and night strip don't say stays a sentence (busiest/quietest night
and "closed for X" sentences were dropped; the strip shows a holiday or event name). Weeks on the left, other sections in a
340px side column at ≥ 1100px. No progress bar. **Panels (2026-12-06)**: this week and this month are the live panel (blue wash, "In progress" pill), last week and last month the quiet one (warm grey, "Complete"/"Closed" pill); stat tiles carry a tone bar, night tiles a tint, always beside their mark. Dev only: `/?asOf=YYYY-MM-DD` shows the summary as of another day. Rules-based, not an AI writer
(`server/utils/home-summary.ts`): each finding is a fact with a tone, a size and the **roles allowed to see it, filtered
before any sentence or headline is built**. Kit's decisions: the softer tone for everyone, **good news first** (each
section sorts good → neutral → concern, main facts before details); the GM sees profit (same figure as the owner: owner
pay is folded into labor for non-owners, never removed); since 2026-12-07 the Sous Chef, Floor Manager and Beverage
Director see the same sales facts as the GM (sales vs. goal, spend, month pace) but no profit or cost % vs. targets, only the last
closed month's food cost % (5010+5220 over all food sales) and beverage cost % (5110–5130 over 4022–4028 + event/catering
beverage), each vs. plan, else the month before; owner/GM see both too, beside the combined tile (2026-12-08, Kit). Profit and cost % only for a
closed, fully synced month. Booking sentences only from a fresh OpenTable upload. Owner's reserve figures come from
`cashflowForYear(year)` in `server/api/cashflow.get.ts` (the Cash & Loans payload; fixed 2026-12-07, see history). Stale Toast/QBO data adds a "Data note" and drops the affected sentences.
This week is judged against the same nights' goals (sales) and each weekday's expected guests, not the past four weeks.
**Sales first** (Kit, 2026-11-19): a week's headline leads with dine-in sales vs. goal. On or above goal, all is
good: guest-count/spend/quiet-night concerns (`salesSide` facts) become a plain count or are dropped. Short of goal, the
headline explains why ("…, with guest counts 14% behind expected and lower spend per guest").

## FOH Hours (Team › Front of House, `/foh-hours`) — built 2026-11-17

For the GM and the Floor Manager (new `floor` role, migration 0024, = the Sous Chef's view with FOH Hours instead of
Kitchen Hours). `server/utils/foh-hours-report.ts` (+ `server/api/foh-hours.get.ts`, `foh-hours/report.get.ts` download,
`app/pages/foh-hours.vue`). Two parts, both for a Mon–Sun week with a week picker:
- **Hours** (Toast time entries by job, `daily_toast_job_hours`): per person per day, grouped **Floor / Bar / Concierge** by
  the job each person worked most that week; near-40 and auto clock-out flags; Guests row. FOH jobs match `FOH_JOB_PATTERN`;
  a job that is neither FOH nor BOH is listed as not counted.
- **Views** (`PageTabs.vue` + `usePageTab`, selection in the URL as `?show=`, first key is the default): Hours (default) and Productivity, both with the
  week picker; the Trends tab was retired 2026-12-11 (`?show=trends` falls back to Hours). Kitchen Hours has the same control: Hours (default, the BOH
  report) and Cost (labor % of food revenue). `?show=` is deliberately not `?tab=` (Capacity and the role guard use it) or `?view=` (the Sous Chef's restricted Kitchen view).
- **Context, not targets (Kit, 2026-12-11)**: these are raw Toast figures and must not read as a ranking or a standard. Productivity opens sorted by name
  (never by a figure), Floor and Bar are separate tables, guests per FOH hour is labelled a staffing measure, trends are team-level only with the change
  in plain ink (no good/bad colour), and the trends and the tables each carry a one-line note (`shared/utils/foh-notes.ts`, also in the download).
  Not done (Kit's/GM's call): dropping tips % and voids.
- **Team trends** (top of Productivity, above the week picker; `GET /api/foh-hours/trends`, `SparklineTrendTable.vue`, the same compact table as Covers &
  Spend's weekly guests by area): staffing guests per FOH hour, Floor and Bar sales per hour (the tables' totals), average turn and voided items per 100 orders (team total, so a busy week doesn't read as more voids; 2026-12-11), one point per complete
  Mon-Sun week (latest 12), normal nights only; a week with under 3 normal nights is a gap (`MIN_NIGHTS_FOR_TREND_POINT`). Change = last 4 weeks vs. the
  prior 4, pooled (sum ÷ sum; turn weighted by orders); shows "—" until there are 8 weeks.
- **Server productivity** (sortable, default by name; Floor and Bar tables, each with its own total: Bar = the shared bar login and anyone with at least half
  their productivity hours on a bartender job; Toast's Employee productivity report, `daily_toast_server_sales`, migrations 0025-0026): guests, orders,
  net sales, per guest, avg order, sales/hr, avg turn, non-cash tips %, voids. Definitions in `server/utils/toast-server-sales.mjs`
  (matched Toast's report for 2026-11-13). Only people with Server / Bartender / Lead Bartender hours that week and at least 10 orders in it
(`MIN_ORDERS_FOR_PRODUCTIVITY_ROW`; plus the shared bar login's own row); hours = clocked hours on those jobs. **Chef's Counter orders are split out** (`is_counter` rows: table `C<n>` or a
Chef's Counter selection) into their own table, with tip % blank (prix fixe includes the gratuity) and hours from the new Toast job
"Chef's Counter" (matched by `COUNTER_JOB_PATTERN`; Food Runner is FOH hours-only, never in productivity). **The GM and the Floor Manager both see these dollars** (Kit's call), so
  `/api/foh-hours` is the one dollar-carrying route the `floor` role may call. Filled nightly by the Toast sync (same orders, no
  extra call, non-fatal); history by hand: `npm run db:backfill-toast-server-sales -- --since=2026-06-16` (production:
  `fly ssh console -C "node scripts/backfill-toast-server-sales.mjs --since=2026-06-16"`, needs approval; idempotent).
**Normal-service nights only** (`classifyDays`, `MIN_ORDERS_FOR_SERVICE_DAY` = 20 in `foh-hours-report.ts`): closed Mondays,
dated holiday closures, dated buyout / event / off-site nights (Sales Plan `special_nights`), and any other night with under 20 orders
(low volume or an anomaly; falls back to the 15-covers rule where order counts aren't synced) are tagged under the date and left out of
Guests, guests per FOH hour (weekly card and a per-night row; compare the same weekday across weeks, a slow Tuesday always runs lower than a Friday) and the productivity table (their hours are still listed). Change the 20 in one place.
**Left out of every FOH figure** (Kit, 2026-11-17): managers (anyone who ever clocked a General Manager, Floor Manager or Wine
Director job: Abigail, Shane, Katie; `MANAGER_JOB_PATTERN`) and shared station logins (staff override "excluded", e.g. Service Bar,
which still shows in the productivity table as a "Shared login" row since it carries the bar's sales). There is no Management
section. **Ideas not built** (data the sync downloads but doesn't keep): clock-in/out times, per-night (not per-week) server
rows, comps/discounts per person; scheduled vs. actual hours needs a new Toast API scope. See history.

## Not yet done

- **Eastern Bank, in writing**: (a) does "all annual principal and interest payments" mean the SBA loan
  only or all 10 loans; (b) is "EBITA" a typo for EBITDA; (c) will the pre-opening reclasses count as
  non-recurring add-backs; (d) does EBITDA count a one-time gain on asset sale. **Accountant**: is
  depreciation being posted (it's $0)? If booked, the covenant's depreciation add-back must read actuals.
- **Miller amendment unsigned (as of 2026-12-10)**: until signed, hold the three Miller import files (stub accrual, capitalization JE,
  Jul-Dec payments); the QBO Miller accrual template must end after 5/31/27. Order and checks are in the folder's read-me.
- **7020 Loan Interest, Dec 2026**: re-verify against real December actuals after Dec 20 (it depends on
  pre-loaded QBO transactions). Expect $5,826.48 for the 7 notes ($2,201.48 true-up + $3,625 installment interest)
  plus SBA and Miller, $9,740.64 in all; Dec's 7020 budget was set to that on 2026-12-10 (was $9,730). The Miller accrual template (next 12/31) keeps running; end it when its payments start Jul 2027.
- **Toast covers backfill in production** further back (for Seasonal Trends' multi-year comparison), and
  confirm production `capacity_areas` capacities match seats × turns (Settings › Restaurant Setup saves fix
  this).
- A truly measured historical fill % needs Mass Ave's old seating, which was never recorded.
- Labor: SUTA MA's rate is set by the state's yearly notice: update it on the Staffing Plan when the 2027 notice arrives.
- **Possible feature (not needed now, Kit 2026-11-12): mid-month raises.** Not modeled. Design if wanted: two
  optional columns on `labor_position_slots`, `raise_effective_date` (a paycheck date, like
  `first_paycheck_date`) and `raise_new_amount` (new hourly rate, or new weekly salary). Only
  `slotMonthlyDollars` / `slotSalaryMonthlyDollars` in `shared/utils/labor-model.ts` split a month's Fridays
  before/after; slots without a raise must stay byte-identical (compare all accounts and months). OT's blended
  base rate would keep current rates unless made month-aware. Needs a migration, `schema.sql`, and two inputs
  on the Staffing Plan slot.
- Toast's per-area revenue uses check totals, which can't exclude a private event at a table.
- **Benefits Management's eligibility follows the plan wording (Kit, 2026-12-11)**: average = total hours ÷ (days ÷ 7) over a person's first 90 days from their first Toast shift (no partial weeks dropped), fixed once those 90 days pass; inside the 90 days it is the average so far (none in week 1); an unseen start falls back to the trailing 90 days (`server/api/staff-hours.get.ts`). Open: the plan doesn't say whether someone below 30 at day 90 is ever re-tested. See history 2026-12-11.
- **Budgets on inactive accounts** are hidden on the Budget page but still counted by Budget Check, Home and the forecast snapshots (the server sums don't filter `is_active`). The inactive OT rows (6017/6020/6027) for Oct-Dec 2026 were zeroed 2026-12-23.

## Breakeven (Planning › Breakeven, `/breakeven`, owner-only)

`server/api/breakeven.get.ts` + `app/pages/breakeven.vue` (moved out of Covers & Spend 2026-11-14; nothing
of it remains there). Year toggle (shared with the Budget pages) + Jan–Dec month tabs; past months this year are disabled. **Gap view**: cost layer −
dine-in margin at **expected covers** (recent average for the current month, Capacity forecast after) − planned
events/buyouts/catering margin (budget 41xx–42xx + dated buyout increment + event-night diners, at the dine-in
contribution rate) − planned retail margin (budget 43xx; cost % from actual 53xx÷43xx since the move once ≥ $1K,
else budget, else the food & drink cost target) = **still short**, also as event sales needed. Event-only labor is
not modeled. By-weekday: every night grows by the same % over expected covers (toggle: with planned events &
retail / dine-in only). **Payroll** (2026-11-17): labor defaults to an *average payroll month* (wages, OT and
their payroll taxes × the year's paychecks ÷ 12 ÷ the month's Fridays; benefits and flat pay unchanged);
"This month's N paychecks" (`?payroll=month`) is the cash view the Budget and Cash & Loans use. See history.

## Sales Strategy (Planning › Sales Strategy, `/sales-strategy`, owner-only) — step 1 built 2026-11-18

The Breakeven math for every open month of a year (`server/utils/sales-strategy.ts`, `server/api/sales-strategy.get.ts`,
`app/pages/sales-strategy.vue`). The Breakeven calculation now lives in `server/utils/breakeven.ts` (`computeBreakeven`; the
route is a thin wrapper, output verified byte-identical for all months). Each month's gap at the **P&L line, after planned
events & retail** is closed by a ladder (`planMonthGap`, Kit 2026-11-19: **at most one special event a month**, `MAX_EVENTS_PER_MONTH`;
catering is separate and doesn't count): covers alone if the lift is ≤ `REALISTIC_LIFT_PCT` 10% and within Capacity's max covers;
else one on-site/off-site event at the typical size (skipped if one is dated), covers up to 10%, up to `MAX_BUYOUTS_PER_MONTH` 2
buyouts (less any dated) on **any night** (average buyout rate − the month's average forecast night; Kit: bookings land any day), and the
rest is "still to find" (catering, retail or a bigger lift). Kinds: covered / dine-in / event / buyouts / gap / no-data. Cash short beside.
**Annual plan card** (top of the page, 2026-11-19; `app/components/AnnualSalesPlan.vue`, `server/utils/annual-sales-plan.ts`,
`/api/sales-strategy/annual` GET/POST, inputs saved per year in `annual_sales_plan`, migration 0029): the year's budget net income and
loan principal plus extra event sales, buyouts × price (each adds price − average forecast night), retail per month and extra guests
per night by area (Capacity forecast spend and open nights), each with a % kept as profit (dine-in defaults to Breakeven's contribution
rate; events 55%, retail 45%, judgment calls). Math runs in the page; defaults are Kit's middle case ($200K events, 18 buyouts, $3.5K
retail a month, +4 dining room / +2 bar / +2 salon).
**Step 2 removed (Kit, 2026-12-12)**: the Action plan table (events/buyouts booked, "reach out by") was deleted; the page keeps the "How far ahead guests book" card. Plus a "How far
ahead guests book" card by source. **Step 3 (2026-11-18)**: a Campaigns card (`marketing_campaigns`, migration 0028; `server/utils/campaigns.ts`,
`/api/campaigns` GET/POST/DELETE). Log a push (channel, dates, target weekdays, area, cost); its result compares the targeted
nights' real covers with the same weekdays in the prior 4 weeks and, for whole-restaurant campaigns, the month's frozen
`month_start` plan (per operating night × real weekday shape); extra profit = extra covers × profit per cover (Breakeven's, or the
area's own spend). Needs 3 nights; ✓/⚠ only when every comparison clears ±5%. A comparison, not proof of cause. See history.

## Cash & Loans Year-End Outlook

**Left after the loans** (2027-01-01, `freeCashFlow` in `cashflow.get.ts`): Net Income + the loan interest the reserve paid − money moved into
the reserve (its loan payments not netted off). From 2027 (`allFromReserve`) that interest is all of 7020. 2026 (restated the same day) also adds
back the pre-opening reclasses, subtracts the SBA principal paid directly through Oct 12, and takes the reserve's interest and payments from the schedule, less $10,491.67 of catch-up interest expensed in 2025, plus $911.46 Miller accrued unpaid. Never write "cash earned": say Net Income (profit). Gift card sales aren't in it until used.

**Sales goal (2027-01-01, Kit)**: Year-End Projection is one card for the open year: the sales needed to cover all expenses and loan payments,
as a sum: sales − food & drink − expenses except loan interest − scheduled loan interest − principal = left after the loans. **Needed** (ends at $0)
and **Projected** start from actuals for closed months and budget after; Projected also takes this month's sales from the night-by-night forecast, food & drink scaled
with it (labor and other costs stay at budget until the month closes; `app/utils/yearOutlook.ts`). **Budgeted** is the budget for all 12 months, so it differs from the
Budget Total tab once a month closes. Gift card lines sit under the table. `app/utils/salesGoal.ts` is shared with the Budget Total tab's "Sales needed" row. Profit needed from 2027 =
the year's scheduled loan payments − 7020 interest − depreciation (not the weekly transfer plan). Cash still to transfer is on the reserve card. A finished year keeps its result cards.
The Budget Total tab also shows three tiles (current and next year): profit needed, budgeted profit and the gap, each as a monthly and weekly average.

The Budget and Latest forecast outlook cards were replaced by the table's columns (2027-01-01). Budget accuracy lives on Forecast Accuracy.
**Cash Runway (2026-12-15, Kit; `CashRunway.vue`, math in `app/utils/cashRunway.ts`, migration 0038):** month-end operating
checking balance from this month through next December, starting from a balance the owners enter (no bank feed for that
account). Each month: profit (current month = projected month end − actual so far, `useCurrentMonthProjection`; later months
= budget) + 7020 interest (paid from the reserve) − $weekly × Mondays after the balance date + gift card cash (December's
estimate, else last year's same month) ± one-off items (`cash_runway_items`). Judged against one payroll (budgeted labor ÷
paychecks): ✓ / ▲ under one payroll / ⚠ overdrawn. Routes `/api/cashflow/runway*` (owner-only).

## Where to look

- [`schema.sql`](schema.sql) — data model (comments explain each table); [`scripts/migrations/`](scripts/migrations/) — schema changes
- [`docs/claude-history.md`](docs/claude-history.md) — full project history and the reasoning behind each rule
- Forecast and budget engine: [`server/utils/capacity-forecast.ts`](server/utils/capacity-forecast.ts), [`capacity-history.ts`](server/utils/capacity-history.ts), [`capacity-model.ts`](server/utils/capacity-model.ts), [`budget-forecast.ts`](server/utils/budget-forecast.ts), [`special-nights.ts`](server/utils/special-nights.ts), [`weekly-targets.ts`](server/utils/weekly-targets.ts), [`core-revenue.ts`](server/utils/core-revenue.ts), [`booking-pace.ts`](server/utils/booking-pace.ts)
- Sync: [`qbo-sync-runner.ts`](server/utils/qbo-sync-runner.ts), [`qbo.ts`](server/utils/qbo.ts), [`qbo-pl-parse.mjs`](server/utils/qbo-pl-parse.mjs), [`qbo-account-sync.ts`](server/utils/qbo-account-sync.ts), [`toast-metrics-sync.ts`](server/utils/toast-metrics-sync.ts), [`toast-table-map.ts`](server/utils/toast-table-map.ts), [`toast-employee-hours.ts`](server/utils/toast-employee-hours.ts); scripts `backfill-qbo-pl.mjs`, `backfill-toast-metrics.mjs`, `backfill-toast-employee-hours.mjs`, `diff-qbo-pl.mjs`, `pull-accounts-from-prod.mjs`
- Auth: [`server/middleware/auth.ts`](server/middleware/auth.ts), [`shared/utils/access.ts`](shared/utils/access.ts), [`app/middleware/role.global.ts`](app/middleware/role.global.ts)
- Budget pages: [`app/pages/budget/edit.vue`](app/pages/budget/edit.vue), [`revenue.vue`](app/pages/budget/revenue.vue), [`labor.vue`](app/pages/budget/labor.vue), [`index.vue`](app/pages/budget/index.vue) (Budget Check); shared [`app/composables/useBudgetData.ts`](app/composables/useBudgetData.ts), [`app/utils/laborModel.ts`](app/utils/laborModel.ts), [`app/utils/revenueProjection.ts`](app/utils/revenueProjection.ts); routes in [`server/api/budget/`](server/api/budget/)
- Capacity: [`app/pages/capacity/index.vue`](app/pages/capacity/index.vue), [`server/api/capacity.get.ts`](server/api/capacity.get.ts), [`server/api/capacity/`](server/api/capacity/)
- Cash & Loans: [`app/pages/cashflow.vue`](app/pages/cashflow.vue), [`server/api/cashflow.get.ts`](server/api/cashflow.get.ts), [`app/utils/yearOutlook.ts`](app/utils/yearOutlook.ts), [`server/utils/bank-register-import.mjs`](server/utils/bank-register-import.mjs)
- Home Summary: [`app/pages/index.vue`](app/pages/index.vue), [`server/utils/home-summary.ts`](server/utils/home-summary.ts), [`server/api/home-summary.get.ts`](server/api/home-summary.get.ts)
- Daily Results (and `/api/dashboard`, used by Budget Check's cost meters and Settings' suggested weekly goal): [`server/api/dashboard.get.ts`](server/api/dashboard.get.ts), [`app/pages/pl/revenue-calendar.vue`](app/pages/pl/revenue-calendar.vue), [`server/api/pl.get.ts`](server/api/pl.get.ts), [`server/api/nightly-margin.get.ts`](server/api/nightly-margin.get.ts)
- Team: [`app/pages/kitchen-labor.vue`](app/pages/kitchen-labor.vue), [`app/pages/staff-hours.vue`](app/pages/staff-hours.vue)
- Settings and navigation: [`app/pages/settings.vue`](app/pages/settings.vue), [`app/utils/navigation.ts`](app/utils/navigation.ts), [`app/layouts/default.vue`](app/layouts/default.vue); styles [`app/assets/css/main.css`](app/assets/css/main.css)
