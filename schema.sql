-- Restaurant Performance Dashboard — starting schema (SQLite)
--
-- Design goal: every dashboard question (today vs. same-weekday history,
-- COGS/labor vs. revenue, black/red, on-pace-vs-budget) is answerable from
-- daily_line_items joined against accounts and budget_targets. Nothing here
-- is QuickBooks-report-shaped — it's shaped for the questions we're asking.

-- One row per QBO account we care about, tagged with the internal category
-- the dashboard groups by. This mapping is what makes "which labor category
-- is costing us too much" possible later without a schema change — just add
-- more granular accounts under category = 'labor'.
--
-- account_number/parent_account_id reconstruct the real QBO chart of
-- accounts hierarchy (e.g. 6000 Labor -> 6010 BOH Wages -> 6012 Garde
-- Manger Cook), needed so a budget can be exported back into QBO's own
-- account-level Excel template and re-imported. qbo_account_id is
-- nullable because accounts seeded from that Excel template (see
-- scripts/import-budget-xlsx.mjs) don't carry QBO's internal object ID —
-- only a real QBO Account sync (not yet built) can fill that in, matched
-- by account_number.
CREATE TABLE accounts (
  id                 INTEGER PRIMARY KEY,
  qbo_account_id     TEXT UNIQUE,            -- QuickBooks Online Account.Id, filled in once the real account sync exists
  account_number     TEXT,                   -- QBO account number, e.g. "6012" (some built-in QBO accounts have none)
  parent_account_id  INTEGER REFERENCES accounts(id),  -- reconstructs the COA's sub-account nesting
  name               TEXT NOT NULL,          -- QBO account name, e.g. "Garde Manger Cook"
  category           TEXT NOT NULL CHECK (category IN ('revenue', 'cogs', 'labor', 'opex', 'other_income', 'other_expense')),
  subcategory        TEXT,                   -- optional finer bucket, e.g. "BOH", "FOH", "Food", "Beverage"
  -- Only meaningful for category='opex': rent/insurance/loan interest are
  -- 'fixed' (not controllable month to month, so not worth benchmarking);
  -- marketing/repairs/supplies/admin are 'variable' (the actionable slice,
  -- benchmarked as 'opex_variable' in category_benchmarks). NULL elsewhere.
  cost_behavior      TEXT CHECK (cost_behavior IN ('fixed', 'variable')),
  -- Only meaningful for category='labor': marks an owner-operator's own
  -- salary (added 2026-07-22 — this restaurant's Executive Chef and
  -- Business Manager are the two owners), as distinct from a hired
  -- market-rate role like General Manager. Deliberately NOT modeled as
  -- cost_behavior='fixed' — owner comp is controllable (you set your own
  -- pay), unlike rent/insurance, so it isn't "fixed" in that sense; this is
  -- a separate concern (is this compensation representative of what a
  -- hired-staff industry benchmark assumes, or does it include an
  -- ownership premium the benchmark was never built to include) and gets
  -- its own flag rather than overloading cost_behavior's meaning. Owner
  -- comp still counts toward total labor $ and net income — this only
  -- controls whether it's included in the labor % shown against the
  -- benchmark. 0/1 boolean, defaults to 0 (not owner compensation).
  is_owner_compensation INTEGER NOT NULL DEFAULT 0,
  is_active          INTEGER NOT NULL DEFAULT 1
);

-- One row per (date, account) with the day's amount, pulled from QBO's
-- ProfitAndLoss report at summarize_column_by=Days. This is the single
-- fact table everything else aggregates from.
CREATE TABLE daily_line_items (
  id          INTEGER PRIMARY KEY,
  date        TEXT NOT NULL,              -- ISO 8601, e.g. '2026-07-16'
  account_id  INTEGER NOT NULL REFERENCES accounts(id),
  amount      REAL NOT NULL,              -- QBO's own signed value (normal line items positive; contra/correcting entries negative, e.g. "Discounts & Comps" reduces revenue) — see qbo-pl-parse.mjs
  UNIQUE (date, account_id)
);

CREATE INDEX idx_daily_line_items_date ON daily_line_items(date);
CREATE INDEX idx_daily_line_items_account ON daily_line_items(account_id);

-- Budget targets, one row per (year, month, account) — matches how QBO's
-- own budget object actually works (per-account, not per-category), which
-- is what makes an export -> re-import round trip with QBO possible. The
-- app's macro Budget tab rolls these up through accounts.category at query
-- time (same pattern as the category_benchmarks queries below), the same
-- way "which labor category" drill-downs already roll up daily_line_items.
--
-- There is deliberately no 'net_income' row here — QBO has no real "Net
-- Income" account (see the Total Net Income row in a QBO budget export,
-- which is a computed subtotal, not an account), so budgeted net income is
-- always derived as revenue - cogs - labor - opex + other_income -
-- other_expense, never entered directly, so it can't drift out of sync with
-- the category budgets it's made of. (category was a single 'other' bucket
-- until 2026-07-29, when it was split into other_income/other_expense so
-- each account's real sign is known instead of guessed — see CLAUDE.md.)
CREATE TABLE budget_targets (
  id          INTEGER PRIMARY KEY,
  year        INTEGER NOT NULL,
  month       INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  account_id  INTEGER NOT NULL REFERENCES accounts(id),
  amount      REAL NOT NULL,
  -- Automatic budget lines (2026-11-11, server/utils/budget-forecast.ts): for the
  -- lines the forecast manages, in months that haven't started, pinned = 1 means
  -- typed by hand and kept; otherwise amount follows auto_amount, the forecast's figure.
  pinned      INTEGER NOT NULL DEFAULT 0,
  auto_amount REAL,
  UNIQUE (year, month, account_id)
);

-- Configurable red/green thresholds for cost-ratio categories (COGS%,
-- labor% of revenue), used by the P&L tab to color a period's actual
-- ratio. Separate from budget_targets, which is dollar amounts by month —
-- this is percentages, and doesn't vary by month/year, just by category.
--
-- 'prime_cost' (COGS% + labor% combined) gets its own row rather than being
-- derived from the cogs/labor rows added together — restaurants benchmark
-- prime cost against its own industry-standard target (~60-65%), which
-- isn't just the sum of the two individual targets.
CREATE TABLE category_benchmarks (
  id            INTEGER PRIMARY KEY,
  category      TEXT NOT NULL UNIQUE CHECK (category IN ('cogs', 'labor', 'prime_cost', 'opex_variable')),
  target_pct    REAL NOT NULL,   -- e.g. 0.30 for 30% of revenue
  warning_pct   REAL NOT NULL,   -- above this: warning
  serious_pct   REAL NOT NULL,   -- above this: serious
  critical_pct  REAL NOT NULL    -- above this: critical
);

-- Holds the QBO OAuth tokens for the one connected company. Single-row
-- table (id is always 1) since this app is scoped to one restaurant, per
-- CLAUDE.md. Separate from budget_targets/category_benchmarks-style config
-- because tokens rotate on every refresh and expire, so this is live
-- credential state, not settings.
CREATE TABLE qbo_tokens (
  id                        INTEGER PRIMARY KEY CHECK (id = 1),
  realm_id                  TEXT NOT NULL,   -- QBO company ID returned by the OAuth callback
  access_token              TEXT NOT NULL,
  refresh_token             TEXT NOT NULL,
  access_token_expires_at   TEXT NOT NULL,   -- ISO 8601
  refresh_token_expires_at  TEXT NOT NULL,   -- ISO 8601 (refresh tokens are single-use and rotate)
  updated_at                TEXT NOT NULL
);

-- One row per business date, pulled from Toast POS — covers (guest count)
-- and total labor hours, the two figures the Dashboard needs for average
-- check and sales/labor-hour that QBO has no equivalent of (see
-- server/utils/toast-metrics-sync.ts). Deliberately its own table rather
-- than shoehorned into daily_line_items: these aren't GL account amounts,
-- they're POS-sourced counts with a different unit and no accounts row to
-- join against.
--
-- covers is the sum of each order's own numberOfGuests (Toast's
-- check-level numberOfGuests field was found to be null on every check for
-- this restaurant when spot-checked against a real day — order-level is
-- the reliable field). labor_hours is the sum of regularHours +
-- overtimeHours across that day's labor/v1/timeEntries — fields Toast
-- already computes per entry (accounting for breaks/rounding), rather than
-- this app re-deriving hours from raw clock-in/out timestamps — excluding
-- any time entry whose job is wageFrequency='SALARY' in Toast's own Labor
-- config (fixed 2026-08-21: the General Manager, a genuinely salaried
-- role, was clocking in/out like hourly staff on ~70% of real nights
-- checked, inflating this figure by ~8-10%/night — see
-- fetchSalariedJobGuids in server/utils/toast-metrics-sync.ts).
CREATE TABLE daily_toast_metrics (
  date         TEXT PRIMARY KEY,   -- ISO 8601, e.g. '2026-07-29' (matches daily_line_items.date)
  covers       INTEGER NOT NULL,
  labor_hours  REAL NOT NULL,
  synced_at    TEXT NOT NULL
);

-- Per-area covers + revenue, added 2026-08-13 once the TOAST_* credential
-- was granted Configuration API scope (previously 403, see CLAUDE.md's
-- "Toast Config API access" note) — resolves each order's opaque
-- table.guid to a real table name via /config/v2/tables, then classifies
-- that name into one of capacity_areas' 5 areas by the restaurant's own
-- table-numbering convention (server/utils/toast-table-map.ts), NOT
-- Toast's own RevenueCenter grouping — Toast's RevenueCenter conflates
-- Bar+Salon into one "Bar" center and misfiles table C2 under "Dining
-- Room" (both confirmed live), so the name-pattern classification the
-- restaurant actually uses is more accurate than Toast's own config.
-- revenue is the sum of each area's non-voided check *amount* (the
-- pre-tax, pre-tip subtotal — NOT check.totalAmount, which is amount +
-- taxAmount + tip and overstates real revenue by ~20%+, caught 2026-08-13
-- when Dining Room's actuals looked implausibly high) for dinner-hour,
-- non-deleted orders (same isDinnerHour/deleted filters as
-- daily_toast_metrics) — necessarily Toast's own dollar total, not QBO's,
-- since QBO's P&L has no per-area breakdown to draw from. Unlike
-- daily_line_items/history.get.ts's "core dine-in revenue" concept, this
-- can't exclude event/catering revenue at the per-check level, so an area
-- day with a private buyout will read high — a known simplification, not
-- attempted given no per-check revenue-category signal exists.
-- food_revenue/beverage_revenue are NULL for every area except Chef's
-- Counter (added 2026-08-13) — see toast-metrics-sync.ts's
-- CHEFS_COUNTER_FOOD_PRICE_PER_COVER comment for why that one area needs
-- a real split computed specially rather than derived from
-- daily_line_items' restaurant-wide Food/Beverage mix the way
-- area-actuals.get.ts's "Set from Actuals" button otherwise does. `revenue`
-- for Chef's Counter is food_revenue + beverage_revenue (not Toast's own
-- check totals) for the same reason; every other area's `revenue` is still
-- Toast's real check totals, unchanged.
CREATE TABLE daily_toast_area_metrics (
  date              TEXT NOT NULL,
  area_id           INTEGER NOT NULL REFERENCES capacity_areas(id),
  covers            INTEGER NOT NULL,
  revenue           REAL NOT NULL,
  food_revenue      REAL,
  beverage_revenue  REAL,
  synced_at         TEXT NOT NULL,
  PRIMARY KEY (date, area_id)
);

-- Per-employee hours for the Staff Hours report (added 2026-10-27), which
-- answers "who averages 30+ hours a week over the last 90 days" for
-- benefits (ICHRA) eligibility. hours is regularHours + overtimeHours summed
-- across that employee's non-deleted Toast time entries for the business
-- date, across every job — including salaried roles that clock in, unlike
-- daily_toast_metrics.labor_hours (a $/labor-hour productivity input that
-- deliberately excludes salaried jobs). Eligibility is about hours worked,
-- not how someone is paid. Only dates an employee actually worked get a row
-- (hours > 0). auto_clocked_out_shifts/_hours are the part of that day's
-- hours that came from entries Toast clocked out automatically because the
-- employee forgot to — those run long (a live 30-day sample averaged 10.8h
-- vs. 7.4h for manual clock-outs), so the report flags them rather than
-- silently counting them. Written by the same Toast sync that fills daily_toast_metrics
-- (server/utils/toast-employee-hours.ts), plus
-- scripts/backfill-toast-employee-hours.mjs for history.
CREATE TABLE daily_toast_employee_hours (
  date           TEXT NOT NULL,       -- ISO 8601 business date
  employee_guid  TEXT NOT NULL,       -- Toast employeeReference.guid
  hours          REAL NOT NULL,
  auto_clocked_out_shifts  INTEGER NOT NULL DEFAULT 0,
  auto_clocked_out_hours   REAL NOT NULL DEFAULT 0,
  synced_at      TEXT NOT NULL,
  PRIMARY KEY (date, employee_guid)
);

-- Names for the guids above, from Toast's Labor API /labor/v1/employees
-- (needs the labor.employees:read scope, granted 2026-10-27 — the separate
-- Employees API stays forbidden). Deliberately stores only what the report
-- shows: the API also returns email, phone and a passcode, none of which
-- are persisted. deleted = 1 means the employee was removed in Toast (a
-- former employee); the row is kept so recent hours still resolve to a name.
CREATE TABLE toast_employees (
  guid         TEXT PRIMARY KEY,
  first_name   TEXT,
  last_name    TEXT,
  chosen_name  TEXT,
  deleted      INTEGER NOT NULL DEFAULT 0,
  synced_at    TEXT NOT NULL
);

-- Hours by job, for the Kitchen Labor tab's BOH hours report (added 2026-11-06).
-- daily_toast_employee_hours above is one row per employee-day and has no job,
-- so it can't say whether a shift was kitchen or floor; this is the same Toast
-- time entries kept at employee-day-JOB grain (a person can work two jobs in a
-- day). regular_hours/overtime_hours are Toast's own fields, kept apart so the
-- report can show overtime. Only entries with hours > 0 get a row. Replaced
-- wholesale per date like the table above. Written by the same Toast sync
-- (server/utils/toast-employee-hours.ts) and scripts/backfill-toast-employee-hours.mjs.
CREATE TABLE daily_toast_job_hours (
  date            TEXT NOT NULL,
  employee_guid   TEXT NOT NULL,
  job_guid        TEXT NOT NULL,
  regular_hours   REAL NOT NULL,
  overtime_hours  REAL NOT NULL,
  -- Part of the day's hours from entries Toast clocked out automatically (the
  -- employee forgot); added 2026-11-06 so the BOH report can flag them.
  auto_clocked_out_shifts  INTEGER NOT NULL DEFAULT 0,
  auto_clocked_out_hours   REAL NOT NULL DEFAULT 0,
  synced_at       TEXT NOT NULL,
  PRIMARY KEY (date, employee_guid, job_guid)
);

-- Per-server, per-business-date order totals (2026-11-17, migration 0025): the figures behind Toast's
-- Employee productivity report, for the FOH Hours page. Rules and definitions (net sales, turn time,
-- non-cash tips, voids): server/utils/toast-server-sales.mjs. One row per server who rang an order that
-- day, kept for everyone (the report leaves managers and the shared station login out at read time).
-- Replaced wholesale per date. Written by the nightly Toast sync (non-fatal) and
-- scripts/backfill-toast-server-sales.mjs for history. Toast's non-cash tips % = non_cash_tips / (net_sales + tax).
CREATE TABLE daily_toast_server_sales (
  date           TEXT NOT NULL,
  employee_guid  TEXT NOT NULL,
  is_counter     INTEGER NOT NULL DEFAULT 0, -- 1 = Chef's Counter orders, kept apart (migration 0026)
  orders         INTEGER NOT NULL,
  guests         INTEGER NOT NULL,
  net_sales      REAL NOT NULL,
  tax            REAL NOT NULL,
  non_cash_tips  REAL NOT NULL,
  void_count     INTEGER NOT NULL,
  turn_seconds   REAL NOT NULL,       -- summed order open -> paid time
  turn_orders    INTEGER NOT NULL,    -- orders in that sum (the divisor for average turn time)
  synced_at      TEXT NOT NULL,
  PRIMARY KEY (date, employee_guid, is_counter)
);

-- Per-item, per-business-date Toast sales (2026-12-07, migration 0032) for Sales › Top Sellers. One row per menu
-- item sold that day (item_key = Toast item guid; an open item is 'open:<name>'). net_sales = the selections' price
-- (after discounts, before tax and tip; they sum exactly to the checks' amount), gross_sales = before discounts.
-- menu_group / sales_category are Toast's names at sync time. Rules: server/utils/toast-item-sales.mjs. Replaced
-- wholesale per date by the nightly Toast sync (non-fatal) and scripts/backfill-toast-item-sales.mjs.
CREATE TABLE daily_toast_item_sales (
  date            TEXT NOT NULL,
  item_key        TEXT NOT NULL,
  name            TEXT NOT NULL,
  menu_group      TEXT,
  sales_category  TEXT,
  quantity        REAL NOT NULL,
  net_sales       REAL NOT NULL,
  gross_sales     REAL NOT NULL,
  synced_at       TEXT NOT NULL,
  PRIMARY KEY (date, item_key)
);

-- Job titles for the guids above, from /labor/v1/jobs (one call per sync run).
CREATE TABLE toast_jobs (
  guid            TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  wage_frequency  TEXT,               -- 'HOURLY' | 'SALARY'
  deleted         INTEGER NOT NULL DEFAULT 0,
  synced_at       TEXT NOT NULL
);

-- Benefits enrollment marks for the Staff Hours report (added 2026-10-27):
-- the enrollment decision for someone who is health-benefits eligible. No row
-- means TBD — eligible, but no decision recorded yet (newly qualified, or
-- we're waiting to hear back); the report surfaces these at the top. Otherwise
-- 'enrolled', or not enrolled because they 'declined' or their coverage was
-- 'canceled' (e.g. non-payment, or missing documentation). Keyed by the Toast
-- employee guid and set from the Staff Hours page. The mark only matters
-- while the person is eligible — a marked person who later drops below the
-- full-time line just shows as part-time. (Until 2026-10-27 evening the
-- allowed values were only declined/canceled and no row meant enrolled;
-- scripts/add-toast-employee-hours-tables.mjs rebuilds an old-shape table.)
CREATE TABLE benefits_enrollment_status (
  employee_guid  TEXT PRIMARY KEY,
  status         TEXT NOT NULL CHECK (status IN ('enrolled', 'declined', 'canceled')),
  note           TEXT,
  updated_at     TEXT NOT NULL
);

-- Group health and dental plan (2026-12-12, migration 0034), replacing the ICHRA from Jan 1, 2027.
-- One row per plan year: monthly premiums by coverage tier and the company's share (employee_share_pct
-- of the "just you" premium, dependent_share_pct of the rest of the tier). A plan year applies to its
-- year and later years until a newer row. Edited on Benefits Management; seeded with the 2027 Tufts
-- Health Direct Silver 2000 / Delta Dental Premier Family Value rates (HSA Insurance final proposal
-- #7067283). Premiums are paid a month ahead: budget month m carries coverage month m + 1.
-- Math: shared/utils/group-benefits.ts.
CREATE TABLE benefit_group_plans (
  year                 INTEGER PRIMARY KEY,
  medical_name         TEXT,
  dental_name          TEXT,
  medical_employee     REAL NOT NULL DEFAULT 0,
  medical_two          REAL NOT NULL DEFAULT 0,
  medical_children     REAL NOT NULL DEFAULT 0,
  medical_family       REAL NOT NULL DEFAULT 0,
  dental_employee      REAL NOT NULL DEFAULT 0,
  dental_two           REAL NOT NULL DEFAULT 0,
  dental_children      REAL NOT NULL DEFAULT 0,
  dental_family        REAL NOT NULL DEFAULT 0,
  employee_share_pct   REAL NOT NULL DEFAULT 0,
  dependent_share_pct  REAL NOT NULL DEFAULT 0,
  monthly_fee          REAL NOT NULL DEFAULT 0, -- broker's service fee per month, budgeted on 6062
  updated_at           TEXT NOT NULL
);

-- Each person's group plan coverage for a plan year (a null tier = not taking that coverage), keyed
-- by Toast employee guid, set on Benefits Management. from_month = first month covered in the plan's
-- own year. The company's share of everyone's premiums is the budget's 6062 (health and dental;
-- 6061 is retired), company_paid people's whole premium is 6067, and 6068/6066 (ICHRA) are $0 in any year a plan covers (server/utils/group-benefits.ts,
-- applied in loadLaborAccounts).
CREATE TABLE benefit_elections (
  year           INTEGER NOT NULL,
  employee_guid  TEXT NOT NULL,
  medical_tier   TEXT CHECK (medical_tier IN ('employee', 'two', 'children', 'family')),
  dental_tier    TEXT CHECK (dental_tier IN ('employee', 'two', 'children', 'family')),
  from_month     INTEGER NOT NULL DEFAULT 1 CHECK (from_month BETWEEN 1 AND 12),
  updated_at     TEXT NOT NULL,
  waived         INTEGER NOT NULL DEFAULT 0, -- 1 = declined the plan (no tiers); migration 0036
  company_paid   INTEGER NOT NULL DEFAULT 0, -- 1 = company pays the whole premium (an owner), budgeted on 6067; migration 0039
  PRIMARY KEY (year, employee_guid)
);

-- The revenue-projection model behind the Capacity tab (added 2026-08-07):
-- "how many covers, at what revenue per cover, are we assuming per seating
-- area, and are we actually hitting that." One row per dining area (bar,
-- salon, dining room, chef's counter, outdoor), seeded once from a real
-- capacity/pricing worksheet via scripts/import-capacity-projections.mjs —
-- same "source file not checked in, only the imported rows" posture as the
-- budget xlsx and debt-schedule imports (data/*.csv is gitignored) — but
-- editable afterward via the Capacity tab's Edit page
-- (app/pages/capacity/edit.vue), unlike those one-shot imports: the user
-- expects to revise capacity/turns/per-cover-revenue assumptions over time,
-- not just re-run the import.
--
-- Capacity is seasonal, not a single year-round number: outdoor seating
-- doesn't exist Nov-April at all (capacity_nov_apr is NULL for that row),
-- and every other area's nightly capacity happens to be identical across
-- both seasons for this restaurant (not assumed to always be true — hence
-- two separate columns rather than one, matching the source worksheet).
-- Nightly capacity (seats * max_turns_per_night) is stored directly rather
-- than recomputed from seats/max_turns_per_night at query time, so editing
-- the capacity number directly (without touching seats/turns) is possible
-- without the two drifting apart — the Edit page exposes all of seats,
-- max_turns_per_night, and the two capacity columns as independently
-- editable fields, per the user's explicit request 2026-08-07.
-- per_cover_revenue was a single blended $/guest figure until 2026-08-10,
-- when it was split into per_cover_revenue_food/per_cover_revenue_beverage
-- (added at the user's request, to feed Capacity's projected revenue
-- forward into the Budget tab's real revenue accounts — see CLAUDE.md's
-- "Capacity revenue feeds the Budget tab" section). Total per-cover revenue
-- (what Capacity Pace's fill %/avg-check math and the Edit Capacity page's
-- derived columns use) is food + beverage, computed at query time, not a
-- separately stored column — same reasoning as capacity_nov_apr/
-- capacity_may_oct being derived from Seats × Max Turns/Night rather than
-- risking the parts and the whole drifting apart.
--
-- The split mirrors accounts.subcategory's existing Food/Beverage grouping
-- (see the "COGS budgeted as % of revenue" section of CLAUDE.md) so a
-- month's Capacity-projected Food $ can be written directly to account 4010
-- Restaurant Food, and Beverage $ distributed across the real beverage-type
-- leaf accounts (4022/4024/4026/4028 Beer/Liquor/Wine/Non-Alcoholic).
-- Existing rows were migrated (scripts/migrate-capacity-revenue-split.mjs)
-- by applying this restaurant's own trailing actual Food/Beverage revenue
-- split to each area's prior blended per-cover figure — a first-pass
-- estimate, not real per-area data (no area-level Food-vs-Beverage split
-- existed before this), and editable per area afterward on the Edit
-- Capacity page, same "first-pass rule, editable later" posture as
-- cost_behavior/is_owner_compensation elsewhere in this schema.
CREATE TABLE capacity_areas (
  id                          INTEGER PRIMARY KEY,
  name                        TEXT NOT NULL,   -- e.g. 'dining room', 'bar', 'salon', 'chefs counter', 'outdoor'
  seats                       INTEGER NOT NULL,
  max_turns_per_night         REAL NOT NULL,
  capacity_nov_apr            INTEGER,          -- nightly max covers, NULL if the area is closed this season
  capacity_may_oct            INTEGER NOT NULL,
  per_cover_revenue_food      REAL NOT NULL,   -- assumed $ FOOD revenue per guest in this area
  per_cover_revenue_beverage  REAL NOT NULL,   -- assumed $ BEVERAGE revenue per guest in this area
  notes                       TEXT,
  -- Opt-in (added 2026-10-29): when 1, the first nightly sync after a month
  -- closes overwrites the two per_cover_revenue_* columns with that area's
  -- real per-cover blend of the two most recently closed months (see
  -- server/utils/capacity-actuals.ts). Default 0 = fully manual, since the
  -- per-cover figures are assumptions the Actual columns are judged against.
  -- follow_actuals_through is the 'YYYY-MM' of the last closed month applied,
  -- which makes the update idempotent across nightly runs and restarts.
  follow_actuals              INTEGER NOT NULL DEFAULT 0,
  follow_actuals_through      TEXT,
  -- Automatic forecast (2026-11-11, server/utils/capacity-forecast.ts):
  -- follow_actuals = 1 now means "automatic", 0 means "pinned" (typed by hand).
  -- auto_per_cover_* hold the automatic value (two most recently closed, fully
  -- synced months) even when pinned, so the page can show it beside the pin;
  -- follow_actuals_through is the later of those two months ('YYYY-MM').
  auto_per_cover_food         REAL,
  auto_per_cover_beverage     REAL,
  -- Weekly closure of this area (added 2026-11-02; first use: Chef's Counter
  -- closed Tuesdays from 2026-12-01). closed_dows is a comma list of weekday
  -- numbers (0=Sun..6=Sat; Monday is the restaurant's standing closure and
  -- is ignored here). From closed_from on, the area has zero capacity and
  -- zero expected covers on those weekdays, and its expected_covers (in
  -- capacity_area_seasonality, still the PRE-closure per-Tue-Sun-night
  -- baseline) are uplifted on its remaining open nights by
  -- closure_recapture_pct: the share (0-100) of the closed nights' covers
  -- assumed to move to open nights. uplift = (6 - closed*(1-r)) / (6 - closed),
  -- capped at the area's nightly capacity. See server/api/capacity.get.ts.
  -- Dated so earlier periods are still judged on the old schedule and the
  -- trial can be reverted by clearing closed_dows.
  closed_dows                 TEXT,
  closed_from                 TEXT,
  closure_recapture_pct       REAL NOT NULL DEFAULT 0,
  -- JSON {"3":35,"4":35,"5":15,"6":15}: how the recaptured covers split across
  -- the area's open weekdays (relative weights, normalized on use; a weekday
  -- left out gets none). NULL = equal across its open weekdays. Only the
  -- weekday revenue targets use this (server/utils/weekly-targets.ts); the
  -- monthly Capacity totals only need the sum.
  closure_recapture_weights   TEXT
);

-- Holiday closures only (added nights closed beyond the standing Monday
-- closure — e.g. Thanksgiving, Christmas). A flat count per month rather
-- than specific dates: precise enough for the assumption this feeds
-- (subtracted from that month's Tue-Sun day count to get real operating
-- days before multiplying by nightly capacity — see
-- server/api/capacity.get.ts), and there's no need for exact dates since
-- the *actual* side of every comparison just reflects whatever
-- daily_toast_metrics/daily_line_items rows are really there. Seeded
-- 2026-08-07 with the user's own figures: 2 in January, 1 in July, 1 in
-- November, 2 in December, 0 elsewhere. One row per calendar month (1-12),
-- reused every year until edited.
--
-- Used to carry a single restaurant-wide expected_pct here too, applied
-- uniformly to every area's own capacity — replaced 2026-08-07 (same day)
-- by capacity_area_seasonality below, after the user pointed out $86.12/
-- cover looked low and asked to see (and edit) each area's own assumed
-- nightly covers directly, rather than one blended % standing in for every
-- area. A single % was also never going to be right for very different
-- areas — the chef's counter's real fill pattern has no reason to track
-- the bar's.
CREATE TABLE capacity_seasonality (
  month             INTEGER PRIMARY KEY CHECK (month BETWEEN 1 AND 12),
  -- NO LONGER READ (2026-11-08): replaced by holiday_closures below. Kept so
  -- Settings can show old nonzero counts until they're replaced with dates.
  holiday_closures  INTEGER NOT NULL DEFAULT 0
);

-- Named, dated whole-restaurant holiday closures (2026-11-08), edited in
-- Settings › Restaurant Setup. Replaces the monthly counts above, which had also
-- been used for buyouts, events and an off-site catering night before those had
-- their own budget treatment. One-off nights (buyouts, events, off-site, other
-- closures) belong in special_nights instead. A holiday is read as a 'closed'
-- night with $0 expected (server/utils/special-nights.ts loadPlannedNights).
CREATE TABLE holiday_closures (
  date        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- Benefits-eligibility overrides (2026-11-09), edited in Settings > Benefits eligibility rules.
-- salaried: always eligible, listed even with no hours; grandfathered: eligible whatever the
-- average; excluded: a shared station login, not a person. name_key is Toast's lowercased
-- "first last" (salaried/grandfathered) or the lowercased display name (excluded).
CREATE TABLE staff_overrides (
  name_key    TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('salaried', 'grandfathered', 'excluded')),
  updated_at  TEXT NOT NULL
);

-- Per-person access (2026-11-09), keyed by the email Cloudflare Access verifies.
-- Roles and what they can see: shared/utils/access.ts. Edited in Settings > People & Access.
CREATE TABLE user_roles (
  email       TEXT PRIMARY KEY,
  role        TEXT NOT NULL CHECK (role IN ('owner', 'gm', 'kitchen', 'floor', 'beverage')),
  name        TEXT,
  updated_at  TEXT NOT NULL
);

-- Per-area, per-month expected nightly covers — the real editable
-- projection input as of 2026-08-07, replacing capacity_seasonality's old
-- single blended expected_pct. Stored as a raw covers count (not a %):
-- this is what the Edit Capacity page's table actually lets the user type
-- in directly ("how many covers/night do we expect in the dining room in
-- July"), and a raw forecast doesn't automatically need to rescale just
-- because someone edits that area's seat count later — if capacity
-- changes, the covers assumption is something to reconsider, not something
-- that should silently drift. Expected revenue for an area/month is this
-- value * that area's own per_cover_revenue; expected fill % (shown as a
-- derived, read-only figure on the Edit Capacity page) is this value ÷
-- that area's own nightly capacity for the season. One row per
-- (area, month), reused every year until edited — same reuse convention as
-- capacity_seasonality above.
CREATE TABLE capacity_area_seasonality (
  area_id          INTEGER NOT NULL REFERENCES capacity_areas(id),
  month            INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  expected_covers  REAL NOT NULL,
  -- Automatic forecast (2026-11-11): expected_covers is the value everything
  -- reads. pinned = 1 means it was typed by hand and is left alone; otherwise
  -- the nightly refresh sets it to auto_covers (history shape × data-driven
  -- baseline) for every month that hasn't started. The current month is never
  -- recomputed (frozen at what the forecast said when it began).
  pinned           INTEGER NOT NULL DEFAULT 0,
  auto_covers      REAL,
  auto_basis       TEXT,   -- e.g. 'history:45.3' (the month's fill %)
  auto_updated_at  TEXT,
  PRIMARY KEY (area_id, month)
);

-- When the automatic capacity forecast last ran, so page loads only refresh it
-- once a day or when newer Toast data arrives.
CREATE TABLE capacity_forecast_refresh (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  refreshed_on   TEXT NOT NULL,
  toast_through  TEXT NOT NULL
);

-- Buyout revenue (a private event that buys out an entire dining area or
-- the whole restaurant for a guaranteed minimum, in exchange for reducing
-- that month's normal service nights by one) is budgeted for but
-- deliberately NOT modeled here yet — bookmarked 2026-08-07 at the user's
-- own request. The guaranteed minimum to charge isn't yet known (it depends
-- on how much a normal night at that capacity/pct would otherwise make,
-- which this app can now estimate, but the user hasn't settled on a number
-- to plug in), and a buyout night's real economics (one fewer regular
-- service night, one bigger guaranteed night) don't fit this table's
-- per-night-capacity model without a real design pass. Revisit once a
-- guaranteed-minimum figure exists to model against.

-- Full per-loan, per-payment debt-service schedule (principal + interest
-- split, including each loan's one-time catch-up interest payment) for
-- Urban Hearth's 10 loans (see CLAUDE.md's Debt Service / Cash Flow tab
-- section). Imported once via scripts/import-debt-schedule.mjs from two
-- source amortization workbooks (investor_loans_v6.xlsx,
-- Eastern_Bank_Loan_Amortization_Reference.xlsx — neither checked in, same
-- posture as the real budget xlsx scripts/import-budget-xlsx.mjs reads
-- from). Exists because QBO's P&L has no principal line at all — a loan
-- payment's principal portion reduces a balance-sheet liability, not an
-- expense account — so daily_line_items/budget_targets can only ever see
-- the interest portion (account 7020 Loan Interest). This table is the only
-- place principal, and the one-time catch-up interest events, are tracked.
--
-- loan_key is a stable slug ('sba', 'chen', 'savage', 'schaefer',
-- 'gilreath', 'mis', 'price', 'reid', 'jones', 'miller'), not a QBO
-- liability account number — the source brief's own account reference had
-- the SBA loan and the unrelated Price investor loan both cited as
-- account 2740, so accounts.account_number isn't a safe join key here
-- without confirming the real SBA sub-account number against QBO directly
-- (not yet done).
CREATE TABLE loan_schedule (
  id             INTEGER PRIMARY KEY,
  loan_key       TEXT NOT NULL,
  lender         TEXT NOT NULL,
  payment_date   TEXT NOT NULL,   -- ISO 8601, e.g. '2026-12-20'
  payment_type   TEXT NOT NULL CHECK (payment_type IN ('catch_up', 'regular')),
  interest       REAL NOT NULL,
  principal      REAL NOT NULL,
  total_payment  REAL NOT NULL,
  -- Set when the installment left the Loan Reserve early (outside the usual few days before its due
  -- date), e.g. the duplicate Jones payment of 2026-12-14 applied to the Jan 15, 2027 installment.
  -- Cash & Loans matches it to a same-amount register withdrawal on/after this date. payment_date
  -- stays the accounting date. Set with scripts/mark-loan-prepaid.mjs (migration 0037).
  withdrawn_on   TEXT,
  UNIQUE (loan_key, payment_date, payment_type)
);

-- Real, actual transfers into the QBO 1005 Loan Payment Reserve account,
-- toward the loan_schedule catch-up-interest target (see CLAUDE.md's Debt
-- Service / Cash Flow tab section). Deliberately NOT derived from a fixed
-- $/week schedule assumption — a real gap caught 2026-07-31: the app
-- originally assumed every planned Monday transfer happened at a fixed
-- $2,200, but two of the real transfers (7/13, 7/20) were reversed the same
-- week (the user needed the cash for bills), and the weekly amount itself
-- later changed to $2,500 starting 7/27. No bank feed exists to detect any
-- of this automatically, so this table is manually recorded (via the Cash
-- Flow tab's "Record a transfer" form) and is the sole source of truth for
-- "how much is actually saved" — amount is signed so a reversal is just
-- another row (a negative one) rather than a special case, and multiple
-- rows may share a transfer_date (a same-day transfer + reversal, e.g.).
CREATE TABLE reserve_transfers (
  id             INTEGER PRIMARY KEY,
  transfer_date  TEXT NOT NULL,   -- ISO 8601, e.g. '2026-07-27'
  amount         REAL NOT NULL,   -- negative = reversal/withdrawal
  note           TEXT,
  -- 'bank' rows come from the imported QBO bank register (replaced on every import);
  -- 'manual' rows were typed into the Record a transfer form.
  source         TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'bank'))
);

-- The most recent bank register import (single row): how current the bank-sourced rows are.
CREATE TABLE reserve_bank_sync (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  through_date   TEXT NOT NULL,
  ending_balance REAL NOT NULL,
  row_count      INTEGER NOT NULL,
  imported_at    TEXT NOT NULL
);

-- The user's currently-declared weekly reserve transfer plan — separate
-- from reserve_transfers' history because "what I'm planning to transfer
-- each week going forward" and "what I've actually transferred" are two
-- different facts that can disagree at any moment (e.g. the user
-- announcing a new $4,000/week plan before that week's transfer has
-- actually happened yet). Before this table existed, the Cash Flow tab's
-- projection inferred the "current weekly rate" from the single most
-- recent positive reserve_transfers row — which broke the first time the
-- user wanted to declare a new rate ahead of the next actual transfer.
-- Single-row (id is always 1); reserve_transfers stays the sole source of
-- truth for "saved so far," this table only feeds the forward projection.
CREATE TABLE reserve_plan (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  weekly_amount  REAL NOT NULL,
  updated_at     TEXT NOT NULL
);

-- Gift card cash still expected before year end (added 2026-10-28). Gift
-- card sales are cash in the bank but a balance-sheet liability, not
-- revenue, so they never reach daily_line_items or Net Income; the Cash
-- Flow tab shows it as a separate cushion (2026-11-14: no longer added to
-- Free Cash Flow or breakeven). The cash is borrowed from future revenue:
-- redemptions later show up as revenue with no new cash. Single-row
-- (id is always 1), same shape as reserve_plan.
CREATE TABLE gift_card_plan (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  expected_cash  REAL NOT NULL,
  -- RETIRED 2026-11-14 (unused; gift card cash is a pure cushion now). Kept
  -- to avoid a migration.
  cushion_pct    REAL NOT NULL DEFAULT 25 CHECK (cushion_pct >= 0 AND cushion_pct <= 100),
  updated_at     TEXT NOT NULL
);
-- (2026-11-15: expected_cash is no longer read; gift card cash now comes from
-- gift_card_activity below.)

-- Gift card activity on QBO account 2440 (Gift Cards Outstanding), synced
-- nightly from the GeneralLedger report (server/utils/qbo-gift-card-sync.ts,
-- migration 0022). One row per day with any posting: sold = credits (cards
-- sold), redeemed = debits (cards redeemed; that revenue is in the P&L with
-- no new cash). Each sync replaces the whole window from the tracking start
-- (GIFT_CARD_TRACKING_START), so corrections in QBO are picked up. Net
-- (sold - redeemed) is the cash cushion on Cash & Loans: never in Net Income,
-- breakeven, Free Cash Flow or the covenant.
CREATE TABLE gift_card_activity (
  date      TEXT PRIMARY KEY,
  sold      REAL NOT NULL DEFAULT 0,
  redeemed  REAL NOT NULL DEFAULT 0,
  lines     INTEGER NOT NULL DEFAULT 0,
  -- Face value of cards given away free that day (migration 0033): sold includes it (Toast credits 2440 for the
  -- full value), but no cash came in, so the cushion uses sold - comped. Read from 4910 lines whose memo says
  -- "comped gift cards".
  comped    REAL NOT NULL DEFAULT 0
);

-- Single row (id is always 1): the window and time of the last gift card sync.
CREATE TABLE gift_card_sync (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  qbo_account_id  TEXT NOT NULL,
  account_name    TEXT,
  start_date      TEXT NOT NULL,
  through_date    TEXT NOT NULL,
  synced_at       TEXT NOT NULL
);

-- The user's currently-declared "good week" revenue benchmark — a single
-- dollar target for one full operating week (Tue-Sun), added 2026-08-19 to
-- back the Dashboard's Weekly Performance section (see
-- server/api/dashboard.get.ts's weekday-target computation). Single-row
-- (id is always 1), same shape as reserve_plan above — chosen over folding
-- into category_benchmarks (that table is %-of-revenue cost ratios, the
-- wrong shape for a revenue dollar target) or a hardcoded constant (this is
-- a real number the user expects to revise over time, same as
-- reserve_plan.weekly_amount). The day-specific dollar/covers targets
-- themselves are never stored — they're derived at query time from this
-- single number plus the real weekday revenue pattern
-- (CORE_REVENUE_ACCOUNT_NUMBERS, see server/utils/core-revenue.ts), so
-- there's nothing here to keep in sync when the weekday pattern shifts.
CREATE TABLE weekly_revenue_benchmark (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  weekly_amount  REAL NOT NULL,
  updated_at     TEXT NOT NULL
);

-- Editable buyout guaranteed-minimum pricing, added 2026-09-24. Since 2026-11-12 it only
-- prefills a dated buyout's price on the Sales Plan and drives the What-If page. Two tiers matching the real pricing
-- structure (Tue/Wed/Thu vs. Fri/Sat/Sun) — editable because the user
-- expects to revise these rates over time, unlike the weekday grouping
-- itself. Single-row (id is always 1), same shape as reserve_plan/
-- weekly_revenue_benchmark above. Starts empty rather than needing a seed
-- insert, same reasoning as drilldown_thresholds — server/api/budget/
-- buyout-plan.get.ts falls back to the current real-world rates ($10,000/
-- $12,000) in code until the user saves one here.
CREATE TABLE buyout_rates (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  weekday_rate  REAL NOT NULL,  -- Tue/Wed/Thu guaranteed F&B minimum
  weekend_rate  REAL NOT NULL,  -- Fri/Sat/Sun guaranteed F&B minimum
  updated_at    TEXT NOT NULL
);

-- Planned/assumed buyout counts, one row per (year, month, weekday) — the
-- Revenue tab's input for projecting buyout revenue before it's actually
-- booked. dow follows the same 0=Sun..6=Sat convention as every other
-- weekday-keyed concept in this app (server/utils/weekly-targets.ts);
-- Monday (1) is never populated, since the restaurant doesn't operate
-- Mondays. count is a REAL, not an integer count of buyouts — a buyout
-- actually priced above or below the standard rate for its weekday (e.g. a
-- negotiated $11,000 Thursday against a $10,000 standard rate) is entered
-- as a fractional multiple of a standard buyout (1.4645, here), so it's
-- still visible as a tracked buyout rather than folded invisibly into
-- Restaurant Sales. This only works for a real, full-restaurant buyout at
-- a different price — a *partial* buyout (e.g. just the dining room) isn't
-- a fraction of a full buyout at all (it displaces that one area's normal
-- revenue, not the whole restaurant's), so it's still entered by hand as a
-- one-off Food/Beverage budget adjustment instead.
-- UNUSED since 2026-11-12: undated "hoped-for" buyout counts were removed (Special Nights holds
-- dated buyouts; the What-If page holds hypotheticals). Kept so old data isn't lost.
CREATE TABLE revenue_buyout_plan (
  year   INTEGER NOT NULL,
  month  INTEGER NOT NULL,
  dow    INTEGER NOT NULL CHECK (dow BETWEEN 0 AND 6 AND dow != 1),
  count  REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (year, month, dow)
);

-- What the Revenue tab's "Apply buyout revenue" action most recently wrote
-- into a real revenue account's budget_targets row, per (year, month,
-- account) — the only thing that lets a re-apply (after changing counts or
-- rates) correctly net against its own prior contribution instead of
-- stacking a second addition on top of a manually-typed Food/Beverage
-- figure that has nowhere else to live (4010 Restaurant Food is already a
-- leaf account with no child to hold a separate "buyout revenue" line —
-- considered and rejected adding a pseudo-account for this specifically to
-- avoid it, since a pseudo-account would need special-casing everywhere
-- that assumes every accounts row is a real QBO account: the export
-- template, actuals-by-account matching, the account tree itself).
-- UNUSED (see revenue_buyout_plan).
CREATE TABLE revenue_buyout_applied (
  year        INTEGER NOT NULL,
  month       INTEGER NOT NULL,
  account_id  INTEGER NOT NULL REFERENCES accounts(id),
  amount      REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (year, month, account_id)
);

-- Editable materiality thresholds for the Budget Pace page's Overspending
-- section's Labor/Opex subcategory "why" breakdown (originally built into
-- a standalone P&L Drill-Downs page, added 2026-08-20 the same day that
-- flagging switched from "vs. the prior month/year" to "vs. this
-- month's/year's expected-to-date budget pace"; that page was retired the
-- same day and this logic moved to server/api/budget/overspending-detail.get.ts
-- — see CLAUDE.md's "Budget Pace / Drill-Downs consolidation" section). A
-- subcategory's actual-vs-expected-pace dollar variance must clear this
-- amount before it's surfaced as a tile; below it is noise. Two columns,
-- not one — Month and Year drill-downs need
-- very different scales (a year's dollar totals run much larger than a
-- month's, same reasoning category_benchmarks-adjacent thresholds don't
-- share a single number elsewhere in this app). Single-row (id is always
-- 1), same shape as reserve_plan/weekly_revenue_benchmark above. Seeded
-- from the values previously hardcoded as
-- MATERIALITY_THRESHOLD_BY_PERIOD in pl.get.ts ($250 month / $1,000 year);
-- pl.get.ts still falls back to those same numbers when no row has been
-- saved yet, so this table starts empty rather than needing a seed insert.
CREATE TABLE drilldown_thresholds (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  month_threshold REAL NOT NULL,
  year_threshold  REAL NOT NULL,
  updated_at      TEXT NOT NULL
);

-- The Labor tab (added 2026-09-18) — one row per labor leaf account it manages.
-- Presence of a row here (not a hardcoded account-number list) is what marks an account
-- as "edited on the Labor tab" — server/api/budget/targets.get.ts uses this to set
-- `laborManaged` so budget/edit.vue renders it read-only instead of an editable input.
-- pay_type drives what else is meaningful for that account:
--   'hourly'   — modeled from this account's labor_position_slots rows (see below)
--   'salary'   — modeled from this account's labor_position_slots rows (weekly_salary)
--   'overtime' — 1.5 * that ot_base_group's blended hourly rate * ot_hours (BOH/FOH OT only)
--   'flat'     — flat_amount is a fixed monthly $, not scaled by payroll frequency or season
--   'tax'      — tax_key selects which labor_tax_rates column applies; the resulting $ is
--                rate * that month's modeled wage-subject total (see server-side compute)
-- scales_with_seasonality (default 1) applies only to 'hourly'/'overtime' accounts: when
-- on, modeled hours for a given month are multiplied by that month's real historical
-- demand index (monthlyIndex.indexPct from server/api/capacity/history.get.ts — the same
-- real, already-computed figure "Set by History" on the Capacity tab uses) instead of
-- staying flat all year. Off for a role whose hours genuinely don't track overall demand.
-- Seeded once (scripts/seed-labor-position-settings.mjs) with pay_type assigned by a
-- first-pass rule from the account name/parent (same "classify now, editable/revisable
-- later" posture as accounts.cost_behavior/is_owner_compensation); numeric fields start
-- at 0 rather than being guessed from today's budget_targets dollar figures.
-- 6082 Employer FICA Tax deliberately gets no row — confirmed unused/legacy and being
-- deactivated by the user, so it's left as a normal editable line on the Budget Edit page.
-- is_hidden (added 2026-09-19, default 0) is a display-only declutter flag for accounts
-- that are unused but not yet formally deactivated in the real QBO chart of accounts —
-- deliberately separate from accounts.is_active, which reflects real QBO state and drives
-- laborManaged/Budget Edit visibility too. Hiding an account never excludes it from any
-- computation (totals, wage-subject, what Save writes to budget_targets) — purely a Labor
-- tab display filter, toggleable back via a "Show N hidden" control on the page.
-- role_class (added 2026-10-02) classifies a wage account (pay_type hourly/salary/overtime)
-- by how its cost behaves, for the Labor tab's "Labor by role class" summary card:
--   'direct'      — production labor that scales with volume (cooks, servers, bartenders, porters, hosts)
--   'supervision' — required oversight sized to shifts/stations/staff, not covers (GM, floor manager, sous/exec chef)
--   'overhead'    — enabling/admin roles with no direct supervision duty (business manager, assistant to the GM)
--   'growth'      — fixed-cost roles justified by a revenue bet (wine director, retail/events)
-- NULL = unclassified (always the case for 'flat'/'tax' accounts, which the summary allocates
-- separately). One class per role — a hybrid like the Executive Chef (cooks AND supervises) gets
-- whichever reason dominates. First-pass defaults via scripts/add-labor-role-class.mjs; editable
-- in the Labor tab, same "classify now, revise later" posture as accounts.cost_behavior.
CREATE TABLE labor_position_settings (
  account_id               INTEGER PRIMARY KEY REFERENCES accounts(id),
  pay_type                 TEXT NOT NULL CHECK (pay_type IN ('hourly', 'salary', 'overtime', 'flat', 'tax')),
  scales_with_seasonality  INTEGER NOT NULL DEFAULT 1,
  ot_hours                 REAL NOT NULL DEFAULT 0,
  ot_base_group            TEXT CHECK (ot_base_group IN ('boh', 'foh')),
  flat_amount              REAL NOT NULL DEFAULT 0,
  tax_key                  TEXT CHECK (tax_key IN ('medicare', 'social_security', 'futa', 'suta_ma', 'pfml_ma')),
  is_hidden                 INTEGER NOT NULL DEFAULT 0,
  role_class                TEXT CHECK (role_class IN ('direct', 'supervision', 'overhead', 'growth')),
  -- Overtime accounts (migration 0019): ot_hours_pinned 1 = ot_hours typed by hand; 0 = follows
  -- auto_ot_hours (the window's average weekly overtime hours on the group's mapped jobs).
  ot_hours_pinned           INTEGER NOT NULL DEFAULT 1,
  auto_ot_hours             REAL,
  auto_ot_basis             TEXT,
  updated_at                TEXT NOT NULL
);

-- Named people under an 'hourly' or 'salary' account — what lets a role like Prep Cook
-- (staffed by several people) be broken into individually-editable rows instead of one
-- blended rate. Every hourly/salary account gets at least one slot (seeded blank); the
-- Labor tab's "+ Add person" / per-row remove controls just add/delete rows here.
-- employee_name is optional (shown as "Person N" until named) — naming is a convenience,
-- not required, so a role nobody's bothered to name still models correctly.
-- hourly_rate/weekly_hours are this SLOT's own typical figures (pre-seasonality) when the
-- parent account's pay_type='hourly'; weekly_salary is used when pay_type='salary'.
-- 'overtime'/'flat'/'tax' accounts have no slot rows at all — their one relevant number
-- lives directly on labor_position_settings.
CREATE TABLE labor_position_slots (
  id             INTEGER PRIMARY KEY,
  account_id     INTEGER NOT NULL REFERENCES accounts(id),
  slot_index     INTEGER NOT NULL,
  employee_name  TEXT,
  hourly_rate    REAL NOT NULL DEFAULT 0,
  weekly_hours   REAL NOT NULL DEFAULT 0,
  weekly_salary  REAL NOT NULL DEFAULT 0,
  -- first_paycheck_date (added 2026-10-07): ISO date of this person's first paycheck, or NULL
  -- for "paid every payroll Friday". The Labor tab only models Fridays on/after it, so a
  -- mid-month hire's first month isn't budgeted as a full month. It is a PAYCHECK date, not
  -- a hire date: payroll lags work, e.g. start Oct 12 -> first paycheck Oct 23.
  first_paycheck_date TEXT,
  -- Dynamic budgeting step 4 (2026-11-12, migration 0019): hours follow Toast. toast_employee_guid
  -- = which Toast employee this slot is (NULL = not mapped). hours_pinned 1 = weekly_hours typed
  -- by hand and kept; 0 = weekly_hours follows auto_weekly_hours (the mean over the last 6 usable
  -- Mon-Sun weeks of that person's hours on jobs mapped to this account, to the nearest 0.5).
  -- auto_hours_basis is JSON ({guid, weeks, hours, mean, median, flags}); the auto value is stored
  -- even when pinned so the page can offer it. See server/utils/labor-hours.ts.
  toast_employee_guid TEXT,
  hours_pinned   INTEGER NOT NULL DEFAULT 1,
  auto_weekly_hours REAL,
  auto_hours_basis TEXT,
  auto_updated_at TEXT,
  -- Dated pay (migration 0020): hourly_rate / weekly_salary above apply from pay_change_year
  -- onward; years before it use prior_hourly_rate / prior_weekly_salary. NULL pay_change_year =
  -- one pay for every year. A change typed on a future year's Staffing Plan sets these, so it
  -- carries forward but never back (server/utils/labor-accounts.ts, labor-settings.post.ts).
  prior_hourly_rate REAL,
  prior_weekly_salary REAL,
  pay_change_year INTEGER,
  updated_at     TEXT NOT NULL,
  UNIQUE (account_id, slot_index)
);

-- Toast job -> labor budget account (migration 0019), edited in Settings > Staff & Pay Rules.
-- account_id NULL = deliberately not budgeted (e.g. an owner's job). Only mapped jobs count
-- toward a slot's automatic hours.
CREATE TABLE toast_job_labor_accounts (
  job_guid    TEXT PRIMARY KEY,
  account_id  INTEGER REFERENCES accounts(id),
  updated_at  TEXT NOT NULL
);

-- The current employer payroll tax rates used to compute the Labor tab's 'tax'-type
-- accounts (6083-6087; never 6082, see above) from modeled wages. Single-row (id=1),
-- same shape as reserve_plan/weekly_revenue_benchmark. Since 2026-12-12 FUTA and SUTA MA are the
-- statutory rates, applied to each person's pay only up to the yearly wage cap (FUTA $7,000,
-- SUTA MA $15,000; the caps are constants in shared/utils/labor-model.ts).
CREATE TABLE labor_tax_rates (
  id                    INTEGER PRIMARY KEY CHECK (id = 1),
  medicare_rate         REAL NOT NULL,
  social_security_rate  REAL NOT NULL,
  futa_rate             REAL NOT NULL,
  suta_ma_rate          REAL NOT NULL,
  pfml_ma_rate          REAL NOT NULL,
  -- taxable_tips_per_payroll (added 2026-10-07): tips reported through payroll each weekly
  -- run. Added to the wage base for Social Security and Medicare ONLY (FUTA/SUTA/PFML stay
  -- on wages). The statutory 6.2%/1.45% rates stay locked; this is what makes the modeled
  -- tax match actuals, which run well above rate x wages because tips are taxable.
  -- No longer read since 2026-12-12 (replaced by taxable_tips_pct).
  taxable_tips_per_payroll REAL NOT NULL DEFAULT 0,
  updated_at            TEXT NOT NULL,
  -- taxable_tips_pct (migration 0035): tips reported through payroll as a share of dine-in sales
  -- (4010 + 4022-4028), typed on the Staffing Plan. NULL = follow the trailing actuals
  -- (server/utils/taxable-tips.ts). Tips are taxed for Medicare, Social Security, PFML, and
  -- FUTA/SUTA up to each person's cap.
  taxable_tips_pct      REAL
);

-- Tracks each nightly sync run against the QBO Reports API, so the
-- dashboard can show "as of" freshness and surface sync failures instead
-- of silently going stale.
CREATE TABLE sync_runs (
  id            INTEGER PRIMARY KEY,
  started_at    TEXT NOT NULL,
  finished_at   TEXT,
  status        TEXT NOT NULL CHECK (status IN ('running', 'success', 'error')),
  rows_synced   INTEGER,
  error_message TEXT
);

-- Example queries the schema above needs to answer directly:
--
-- Last night's revenue vs. a comparison date:
--   SELECT SUM(dli.amount)
--   FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
--   WHERE a.category = 'revenue' AND dli.date = ?;
--
-- Month-to-date COGS % of revenue:
--   SELECT
--     SUM(CASE WHEN a.category = 'cogs' THEN dli.amount ELSE 0 END) /
--     SUM(CASE WHEN a.category = 'revenue' THEN dli.amount ELSE 0 END) AS cogs_pct
--   FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
--   WHERE dli.date BETWEEN date('now', 'start of month') AND date('now');
--
-- Budget pace: compare actual-to-date against (monthly target * day-of-month / days-in-month).
--
-- Budget tab — macro category budget for a month, rolled up from
-- account-level budget_targets rows:
--   SELECT a.category, SUM(bt.amount) AS budgeted
--   FROM budget_targets bt JOIN accounts a ON a.id = bt.account_id
--   WHERE bt.year = ? AND bt.month = ? GROUP BY a.category;
--
-- P&L tab — weekly/monthly/yearly rollup with COGS%/labor% status color:
--   SELECT a.category,
--     SUM(dli.amount) AS total,
--     SUM(dli.amount) / (SELECT SUM(amount) FROM daily_line_items dli2
--       JOIN accounts a2 ON a2.id = dli2.account_id
--       WHERE a2.category = 'revenue' AND dli2.date BETWEEN ? AND ?) AS pct_of_revenue
--   FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
--   WHERE dli.date BETWEEN ? AND ? GROUP BY a.category;
--   -- compare pct_of_revenue against category_benchmarks to pick a status color
--
-- P&L drill-down — labor by subcategory within a period (e.g. isolate
-- overtime once it has its own accounts row, category='labor', subcategory='Overtime'):
--   SELECT a.subcategory, SUM(dli.amount)
--   FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
--   WHERE a.category = 'labor' AND dli.date BETWEEN ? AND ?
--   GROUP BY a.subcategory ORDER BY SUM(dli.amount) DESC;
--
-- Revenue shortfall drill-down — which days within the period underperformed
-- vs. the same weekday last week/month/year (reuses the existing daily
-- comparison logic, just applied to every day in the period instead of one):
--   SELECT dli.date, SUM(dli.amount) AS actual
--   FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
--   WHERE a.category = 'revenue' AND dli.date BETWEEN ? AND ?
--   GROUP BY dli.date ORDER BY dli.date;
--
-- Opex drill-down — fixed vs. variable subtotals (only the variable subtotal
-- gets compared against category_benchmarks; fixed costs aren't controllable
-- month to month, so benchmarking them isn't actionable), plus the
-- subcategory breakdown within variable to find what's driving it:
--   SELECT a.cost_behavior, SUM(dli.amount)
--   FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
--   WHERE a.category = 'opex' AND dli.date BETWEEN ? AND ?
--   GROUP BY a.cost_behavior;
--
--   SELECT a.subcategory, SUM(dli.amount)
--   FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
--   WHERE a.category = 'opex' AND a.cost_behavior = 'variable' AND dli.date BETWEEN ? AND ?
--   GROUP BY a.subcategory ORDER BY SUM(dli.amount) DESC;

-- OpenTable reservations (added 2026-11-04), one row per reservation or walk-in
-- from a GuestCenter CSV export, for forecasting covers from the booking curve.
-- Deliberately NO guest names, phones, emails, notes or tags: the importer
-- (server/utils/opentable-import.mjs) only reads the columns below and never
-- sees the rest. Created/canceled timestamps let any past "as of" snapshot be
-- reconstructed (booked on day D if created_at <= D and not yet canceled), so
-- re-importing does not need to keep old snapshots. An import REPLACES every
-- row whose visit_date falls inside the uploaded file's date range.
-- Times are restaurant-local ('YYYY-MM-DD HH:MM'); status is OpenTable's raw text.
CREATE TABLE reservations (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  visit_date        TEXT NOT NULL,
  visit_time        TEXT,
  created_at        TEXT,
  canceled_at       TEXT,
  no_show_at        TEXT,
  seated_at         TEXT,
  size              INTEGER NOT NULL,
  status            TEXT NOT NULL,
  tables            TEXT,
  area_assigned     TEXT,
  area_booked       TEXT,
  source            TEXT,
  online_waitlist   INTEGER NOT NULL DEFAULT 0,
  experience_title  TEXT,
  prepayment_status TEXT,
  imported_at       TEXT NOT NULL
);
CREATE INDEX idx_reservations_visit_date ON reservations (visit_date);

-- One row per CSV upload, for the Reservations page's "what's loaded" summary.
CREATE TABLE reservation_imports (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  imported_at   TEXT NOT NULL,
  rows          INTEGER NOT NULL,
  date_from     TEXT NOT NULL,
  date_to       TEXT NOT NULL,
  replaced_rows INTEGER NOT NULL
);

-- Dated nights that aren't ordinary dinner service (added 2026-11-05): buyouts,
-- closures (holidays etc.), off-site events, ticketed on-site event nights and catering.
-- Used by the Revenue tab's night-by-night current-month projection, the Dashboard's Next 7
-- Nights panel and the automatic budget. Two revenue fields (2026-11-12):
--   expected_revenue = regular CORE dine-in revenue that night (CORE_REVENUE_ACCOUNT_NUMBERS):
--     a buyout rings into core, so its price goes here; closure/off-site $0; an event only the
--     dine-in alongside it. Catering nights are normal service, so it is ignored for them.
--   event_revenue = what the event itself brings in (tickets, event food/drink, catering fee),
--     posted to Event Sales / Catering (4145/4150, 4175/4180, 4210/4230). Split food/drink by
--     the real sales mix. For months that haven't started the budget follows it automatically
--     (server/utils/budget-forecast.ts); the current month's plan is frozen.
-- A dated buyout also feeds the budget (expected_revenue minus that weekday's normal night, in
-- the Revenue tab's Buyout Revenue panel); revenue_buyout_plan's per-weekday counts remain only
-- for buyouts expected but not yet dated.
CREATE TABLE special_nights (
  date             TEXT PRIMARY KEY,
  kind             TEXT NOT NULL CHECK (kind IN ('buyout', 'closed', 'offsite', 'event', 'catering')),
  expected_revenue REAL NOT NULL DEFAULT 0 CHECK (expected_revenue >= 0),
  event_revenue    REAL NOT NULL DEFAULT 0 CHECK (event_revenue >= 0),
  note             TEXT,
  updated_at       TEXT NOT NULL,
  -- booked_on (2026-11-18, migration 0027): when the event/buyout/catering job was booked (deposit paid or
  -- agreement signed), YYYY-MM-DD, nullable. Sales Strategy's event outreach dates use date - booked_on.
  booked_on        TEXT,
  -- ticket_price (2026-11-22, migration 0030): price per guest of a ticketed on-site event. The Sales Plan shows
  -- covers booked (latest OpenTable upload) x ticket_price as a suggested event_revenue; display only.
  ticket_price     REAL
);

-- Forecast snapshots (2026-11-11, server/utils/forecast-snapshots.ts). The forecast overwrites
-- itself nightly, so month-level copies are saved as it goes: 'weekly' (first sync on/after each
-- Monday; snapshot_date = that Monday) and 'month_start' (first sync on/after the 1st; the frozen
-- plan record). One row per month x metric, for the current month through 12 months ahead.
-- source 'plan' = budget_targets / capacity model for that month; 'live' = the current month's
-- night-by-night projection (core_sales only). Metrics: sales, core_sales, food_drink_cost, labor,
-- opex, other_income, other_expense, net_income, covers, max_covers, capacity_sales.
CREATE TABLE forecast_snapshots (
  snapshot_date TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('weekly', 'month_start')),
  year          INTEGER NOT NULL,
  month         INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  source        TEXT NOT NULL CHECK (source IN ('plan', 'live')),
  metric        TEXT NOT NULL,
  value         REAL NOT NULL,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (snapshot_date, kind, year, month, source, metric)
);

-- Nights one area shouldn't count in the Covers & Spend trend (e.g. Chef's Counter used for a private,
-- no-revenue event while the rest of the restaurant ran normally). Added by migration 0021.
CREATE TABLE IF NOT EXISTS area_night_exclusions (
  area_id INTEGER NOT NULL REFERENCES capacity_areas(id),
  date    TEXT NOT NULL,
  note    TEXT,
  PRIMARY KEY (area_id, date)
);

-- Home › Summary owners' note (migration 0023, 2026-11-17): one optional free-text note typed by
-- an owner on the Summary page (POST /api/home-summary/note, owner-only by default deny) and shown
-- to every role above the automatic summary. Single row (id is always 1); an empty note deletes it.
CREATE TABLE home_summary_note (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  body        TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  updated_by  TEXT
);

-- Marketing campaigns (2026-11-18, migration 0028, Sales Strategy step 3): one row per marketing push, entered on
-- Planning > Sales Strategy. target_dows = comma-separated weekdays (0=Sun, 2..6; NULL = every service night),
-- target_area = a capacity_areas name (NULL = whole restaurant). Results (server/utils/campaigns.ts) compare the
-- targeted nights' real covers with the 4 same-weekday nights before it and, for whole-restaurant campaigns,
-- the month's frozen plan (forecast_snapshots). A comparison, not proof of cause.
CREATE TABLE marketing_campaigns (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  channel      TEXT NOT NULL,
  start_date   TEXT NOT NULL,
  end_date     TEXT NOT NULL,
  target_dows  TEXT,
  target_area  TEXT,
  cost         REAL NOT NULL DEFAULT 0 CHECK (cost >= 0),
  note         TEXT,
  created_at   TEXT NOT NULL
);

-- Annual sales plan (2026-11-19, migration 0029): the owners' saved inputs for Planning > Sales Strategy's full-year
-- scenario card (extra event sales, buyouts and their price, retail per month, extra covers per night by area, and the
-- share of each kept as profit). One row per year; inputs is JSON (server/utils/annual-sales-plan.ts). No row = defaults.
CREATE TABLE annual_sales_plan (
  year        INTEGER PRIMARY KEY,
  inputs      TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  updated_by  TEXT
);

-- Cash runway on Cash & Loans (2026-12-15, migration 0038). The app has no feed for the operating checking account,
-- so the owners enter its balance on a date (single row, id is always 1); the runway projects month-end balances
-- from there (app/utils/cashRunway.ts). cash_runway_items are one-off cash in (+) or out (-) in a month (YYYY-MM):
-- the Mass Ave sale, an owner contribution, a grant. Neither touches Net Income, the budget or the covenant.
CREATE TABLE cash_runway_balance (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  as_of       TEXT NOT NULL,
  amount      REAL NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE TABLE cash_runway_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  month       TEXT NOT NULL,
  label       TEXT NOT NULL,
  amount      REAL NOT NULL,
  created_at  TEXT NOT NULL
);
