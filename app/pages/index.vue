<script setup lang="ts">
import site from '~/config/site.json'

// Home › Summary (2026-11-17): how the restaurant has been doing, in a few plain sentences.
// The first page for every role. All wording and every role decision happens server-side
// (server/utils/home-summary.ts via /api/home-summary): this page only lays out what it's given.
// Good news comes first in each section; the tone markers pair an icon with color, never color alone.
useHead({ title: `${site.restaurantName} — Summary` })

type Tone = 'good' | 'neutral' | 'concern'
// One night's card, built server-side (NightCard in server/utils/home-summary.ts).
type Night = {
  date: string, day: string, dateLabel: string, tag: 'Tonight' | 'Tomorrow' | null,
  state: 'played' | 'upcoming' | 'closed' | 'missing', tone: 'good' | 'concern' | 'serious' | 'neutral' | 'event',
  value: string, unit?: string, mark?: string, line?: string, chip?: { cls: string, label: string }, subs: string[], detail: string
}
type Item = { tone: Tone, text: string }
type Stat = { tone: Tone, label: string, value: string, note?: string, dir?: 'up' | 'down' }
type Week = {
  key: 'thisweek' | 'nextweek' | 'week', kind: 'current' | 'future' | 'past', pill: string, title: string, start: string, end: string,
  headline: string | null, link: { to: string, label: string } | null, nights: Night[] | null, stats: Stat[], items: Item[]
}
type Payload = {
  today: string
  toastThrough: string | null
  salesThrough: string | null
  weeks: Week[]
  notices: string[]
  sections: { key: string, title: string, link: { to: string, label: string } | null, stats: Stat[], items: Item[] }[]
  note: { body: string, updatedAt: string, updatedBy: string | null } | null
  canEditNote: boolean
  role: 'owner' | 'gm' | 'kitchen' | 'floor' | 'beverage'
}
// Dev only: ?asOf=YYYY-MM-DD is passed through (the route ignores it in production).
const route = useRoute()
const { data, pending, error, refresh } = await useFetch<Payload>('/api/home-summary', { lazy: true, query: import.meta.dev ? { asOf: route.query.asOf } : {} })

function longDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
}
function shortDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

const TONE_MARK: Record<Tone, { icon: string, label: string }> = {
  good: { icon: '✓', label: 'Good news' },
  neutral: { icon: '•', label: 'For information' },
  concern: { icon: '⚠', label: 'Worth a look' }
}
// A tile's mark: its direction when it has one, else the tone's own (✓ / ⚠); color always pairs with it.
function statMark(s: Stat) {
  if (s.dir) return s.dir === 'up' ? '▲' : '▼'
  return s.tone === 'good' ? '✓' : s.tone === 'concern' ? '⚠' : ''
}
// The first week panel with a headline leads the page (bigger type).
const leadKey = computed(() => data.value?.weeks.find(w => w.headline)?.key)

// Owners' note (owner-only editing; everyone sees it).
const editing = ref(false)
const draft = ref('')
const saving = ref(false)
const saveError = ref('')
function startEdit() {
  draft.value = data.value?.note?.body ?? ''
  saveError.value = ''
  editing.value = true
}
async function saveNote() {
  saving.value = true
  saveError.value = ''
  try {
    await $fetch('/api/home-summary/note', { method: 'POST', body: { body: draft.value } })
    editing.value = false
    await refresh()
  } catch (err: any) {
    saveError.value = err?.data?.statusMessage || err?.message || 'Couldn’t save the note.'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div>
    <div v-if="pending && !data" class="state-note">Loading…</div>
    <div v-else-if="error" class="card">
      <span class="chip critical">Couldn't load the summary</span>
      <span class="quiet">{{ error.message }}</span>
    </div>

    <template v-else-if="data">
      <PageHeader page-name="Summary" :description="`How we've been doing · ${longDate(data.today)}`" :as-of-label="data.toastThrough ? shortDate(data.toastThrough) : undefined" @synced="refresh()" />

      <div class="summary">
        <div v-for="n in data.notices" :key="n" class="notice">
          <span class="chip warning">⚠ Data note</span>
          <span>{{ n }}</span>
        </div>

        <!-- Owners' note -->
        <div v-if="data.note && !editing" class="card owners-note">
          <div class="note-head">
            <span class="note-label">From the owners</span>
            <button v-if="data.canEditNote" type="button" class="link-btn" @click="startEdit">Edit</button>
          </div>
          <p class="note-body">{{ data.note.body }}</p>
        </div>
        <div v-else-if="data.canEditNote && !editing" class="add-note">
          <button type="button" class="link-btn" @click="startEdit">+ Add a note for the team</button>
          <span class="quiet">Shown to everyone at the top of this page.</span>
        </div>
        <div v-if="editing" class="card owners-note">
          <label class="note-label" for="owners-note">From the owners (shown to everyone)</label>
          <textarea id="owners-note" v-model="draft" rows="3" maxlength="600" placeholder="Great push on Saturday. This week, let's offer dessert at every table midweek." />
          <div class="note-actions">
            <button type="button" class="btn primary" :disabled="saving" @click="saveNote">{{ saving ? 'Saving…' : 'Save' }}</button>
            <button type="button" class="btn" :disabled="saving" @click="editing = false">Cancel</button>
            <span class="quiet">Leave it blank and save to remove the note.</span>
            <span v-if="saveError" class="error">{{ saveError }}</span>
          </div>
        </div>

        <div class="columns">
          <div class="main-col">
            <p v-if="!data.weeks.length" class="headline">There isn’t enough synced data yet to summarize a week.</p>

            <!-- This week, next week, then last week (headline and tiles only): night cards for the first two -->
            <section v-for="(w, wi) in data.weeks" :key="w.key" :class="['block', 'week-panel', w.kind, { first: wi === 0 }]">
              <div class="block-head">
                <div class="week-title">
                  <h2>{{ w.title }}</h2>
                  <span v-if="w.kind === 'current'" class="week-pill live"><span v-if="w.pill === 'In progress'" class="live-dot" aria-hidden="true" />{{ w.pill }}</span>
                  <span v-else :class="['week-pill', w.kind === 'future' && 'future']">{{ w.pill }}</span>
                </div>
                <NuxtLink v-if="w.link" :to="w.link.to" class="more">{{ w.link.label }} →</NuxtLink>
              </div>
              <p v-if="w.headline" :class="['headline', { lead: w.key === leadKey }]">{{ w.headline }}</p>

              <p v-if="w.kind === 'future'" class="estimate-note"><span aria-hidden="true">~</span> Projected estimates: the usual night for each weekday, adjusted for how the book is filling.</p>

              <div v-if="w.stats.length" class="stats">
                <div v-for="st in w.stats" :key="st.label" :class="['stat', st.tone]">
                  <span class="stat-label">{{ st.label }}</span>
                  <span class="stat-value">{{ st.value }}</span>
                  <span v-if="st.note || statMark(st)" class="stat-note">
                    <span v-if="statMark(st)" class="stat-mark" aria-hidden="true">{{ statMark(st) }}</span>
                    <span class="sr-only">{{ TONE_MARK[st.tone].label }}: </span>{{ st.note }}
                  </span>
                  <dl v-if="st.areas?.length" class="stat-rows" aria-label="By area">
                    <div v-for="r in st.areas" :key="r.label"><dt>{{ areaLabel(r.label) }}</dt><dd>{{ r.value }}</dd></div>
                  </dl>
                </div>
              </div>

              <div v-if="w.nights" class="night-row" role="list" :aria-label="w.title">
                <div v-for="n in w.nights" :key="n.date" :class="['night', `is-${n.state}`, `tone-${n.tone}`, { tonight: n.tag === 'Tonight' }]" role="listitem" :title="n.detail">
                  <div class="night-head">
                    <span class="night-day">{{ n.day }}</span>
                    <span class="night-date">{{ n.dateLabel }}</span>
                    <span v-if="n.tag" class="night-tag">{{ n.tag }}</span>
                  </div>
                  <div v-if="n.value" :class="['night-value', { quiet: n.state === 'closed' || n.state === 'missing' }]">{{ n.value }}<span v-if="n.unit" class="night-unit">{{ n.unit }}</span></div>
                  <span v-if="n.chip" :class="['chip', n.chip.cls]">{{ n.chip.label }}</span>
                  <div v-if="n.line" :class="['night-line', n.state === 'played' && n.tone]"><span v-if="n.mark" class="night-mark" aria-hidden="true">{{ n.mark }}</span>{{ n.line }}</div>
                  <div v-for="sub in n.subs" :key="sub" class="night-sub">{{ sub }}</div>
                </div>
              </div>

              <ul v-if="w.items.length" class="items">
                <li v-for="(it, i) in w.items" :key="i" :class="['item', it.tone]">
                  <span class="mark" :title="TONE_MARK[it.tone].label" aria-hidden="true">{{ TONE_MARK[it.tone].icon }}</span>
                  <span class="sr-only">{{ TONE_MARK[it.tone].label }}: </span>
                  <span>{{ it.text }}</span>
                </li>
              </ul>
            </section>
          </div>

          <div v-if="data.sections.length" class="side-col">
            <section v-for="s in data.sections" :key="s.key" :class="['block', 'side', `side-${s.key}`, { 'week-panel current': s.key === 'month', 'week-panel past': s.key === 'lastmonth' }]">
              <div class="block-head">
                <div class="week-title">
                  <h2>{{ s.title }}</h2>
                  <span v-if="s.key === 'month'" class="week-pill live"><span class="live-dot" aria-hidden="true" />In progress</span>
                  <span v-else-if="s.key === 'lastmonth'" class="week-pill">Closed</span>
                </div>
                <NuxtLink v-if="s.link" :to="s.link.to" class="more">{{ s.link.label }} →</NuxtLink>
              </div>

              <div v-if="s.stats.length" class="stats">
                <div v-for="st in s.stats" :key="st.label" :class="['stat', st.tone]">
                  <span class="stat-label">{{ st.label }}</span>
                  <span class="stat-value">{{ st.value }}</span>
                  <span v-if="st.note || statMark(st)" class="stat-note">
                    <span v-if="statMark(st)" class="stat-mark" aria-hidden="true">{{ statMark(st) }}</span>
                    <span class="sr-only">{{ TONE_MARK[st.tone].label }}: </span>{{ st.note }}
                  </span>
                  <dl v-if="st.areas?.length" class="stat-rows" aria-label="By area">
                    <div v-for="r in st.areas" :key="r.label"><dt>{{ areaLabel(r.label) }}</dt><dd>{{ r.value }}</dd></div>
                  </dl>
                </div>
              </div>

              <ul v-if="s.items.length" :class="['items', { compact: s.key === 'ahead' }]">
                <li v-for="(it, i) in s.items" :key="i" :class="['item', it.tone]">
                  <span class="mark" :title="TONE_MARK[it.tone].label" aria-hidden="true">{{ TONE_MARK[it.tone].icon }}</span>
                  <span class="sr-only">{{ TONE_MARK[it.tone].label }}: </span>
                  <span>{{ it.text }}</span>
                </li>
              </ul>
            </section>
          </div>
        </div>

        <p class="footnote">
          Updated each night from QuickBooks, Toast and OpenTable. Nights to come: expected guests and sales from recent same-weekday nights and the latest bookings.
        </p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.state-note { padding: 40px 0; text-align: center; color: var(--ink-3); font-size: 14px; }
.summary { max-width: 1180px; }
.card {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 18px;
  box-shadow: var(--card-shadow); padding: 14px 18px; display: flex; flex-direction: column; gap: 8px;
}
.quiet { font-size: 12.5px; color: var(--ink-3); }
.error { font-size: 12.5px; color: var(--critical-text); }
.notice { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; color: var(--ink-2); margin-bottom: 10px; }

.owners-note { margin: 4px 0 16px; max-width: 760px; border-left: 4px solid var(--accent); border-radius: 0 18px 18px 0; }
.note-head { display: flex; justify-content: space-between; align-items: baseline; }
.note-label { font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-3); }
.note-body { margin: 0; font-size: 15px; line-height: 1.55; color: var(--ink); white-space: pre-line; }
.add-note { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; margin: 0 0 8px; }
.owners-note textarea {
  width: 100%; box-sizing: border-box; font: inherit; font-size: 14px; padding: 10px 12px;
  border: 1px solid var(--hair); border-radius: 10px; background: var(--page); color: var(--ink); resize: vertical;
}
.note-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.link-btn { background: none; border: none; padding: 0; font: inherit; font-size: 13px; font-weight: 600; color: var(--accent-text); cursor: pointer; }
.btn { font-size: 13px; font-weight: 600; padding: 6px 14px; border-radius: 8px; border: 1px solid var(--hair); background: var(--surface); color: var(--ink); cursor: pointer; }
.btn.primary { background: var(--accent); border-color: var(--accent); color: white; }
.btn:disabled { opacity: 0.6; cursor: default; }

/* Weeks on the left; this month, last month, cash and what's ahead beside them on wide screens. */
.columns { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0 32px; align-items: start; }
@media (min-width: 1100px) {
  .columns { grid-template-columns: minmax(0, 1fr) 340px; }
}

.block { margin: 22px 0 0; }
.block.first { margin-top: 8px; }
.block-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 10px; }
.block-head h2 { font-size: 13px; font-weight: 700; margin: 0; color: var(--ink-3); text-transform: uppercase; letter-spacing: 0.05em; }
.more { font-size: 12.5px; font-weight: 600; color: var(--accent-text); text-decoration: none; white-space: nowrap; }
.more:hover { text-decoration: underline; }
.headline { font-size: 17px; line-height: 1.4; font-weight: 600; color: var(--ink); margin: 0 0 16px; text-wrap: pretty; }
.headline.lead { font-size: 21px; letter-spacing: -0.01em; }

.week-panel.past .headline { font-size: 17px; }
/* Panels, pills and stat tiles are shared (app/assets/css/main.css); page-specific touches below. */
.week-panel.current .week-title h2 { color: var(--accent-text); }

/* Night cards: Tue–Sun in the same columns in every week. A played night is tinted by how it went
   (always beside its ✓ ▲ ▼ mark); a night to come is open; next week's are dashed. */
.night-row { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 7px; }
.night {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 13px; padding: 9px 9px 10px;
  display: flex; flex-direction: column; gap: 4px; min-width: 0;
}
.night.is-played.tone-good { background: color-mix(in srgb, var(--good) 18%, var(--surface)); border-color: color-mix(in srgb, var(--good) 45%, transparent); }
.night.is-played.tone-concern { background: color-mix(in srgb, var(--warning) 18%, var(--surface)); border-color: color-mix(in srgb, var(--warning) 45%, transparent); }
.night.is-played.tone-event { background: color-mix(in srgb, var(--accent) 8%, var(--surface)); border-color: transparent; }
.week-panel.future .night { background: transparent; border-style: dashed; border-color: color-mix(in srgb, var(--ink) 16%, transparent); }
/* Nights to come, shaded by how the book looks against what's usually booked by now (always beside the
   card's ▲ ✓ ▼ ⚠ chip). Same tints as played nights; well behind takes the deeper shortfall step. */
.estimate-note { margin: 0 0 12px; font-size: 0.85rem; color: var(--ink-3); }
.night.is-upcoming.tone-good, .week-panel.future .night.is-upcoming.tone-good { background: color-mix(in srgb, var(--good) 18%, var(--surface)); border: 1px solid color-mix(in srgb, var(--good) 45%, transparent); }
.night.is-upcoming.tone-concern, .week-panel.future .night.is-upcoming.tone-concern { background: color-mix(in srgb, var(--warning) 18%, var(--surface)); border: 1px solid color-mix(in srgb, var(--warning) 45%, transparent); }
.night.is-upcoming.tone-serious, .week-panel.future .night.is-upcoming.tone-serious { background: color-mix(in srgb, var(--shortfall) 22%, var(--surface)); border: 1px solid color-mix(in srgb, var(--shortfall-deep) 50%, transparent); }
.night.tonight.tone-good, .night.tonight.tone-concern, .night.tonight.tone-serious { border: 1.5px solid var(--accent); }
.night.tonight { border: 1.5px solid var(--accent); }
.night-head { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.night-day { font-size: 11px; font-weight: 700; color: var(--ink-3); letter-spacing: 0.05em; text-transform: uppercase; }
.night-date { font-size: 11px; color: var(--ink-3); }
.night-tag { font-size: 10.5px; font-weight: 700; color: var(--accent-text); margin-left: auto; }
.night-value { font-size: 17px; font-weight: 750; white-space: nowrap; color: var(--ink); font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
.night-value.quiet { color: var(--ink-3); font-weight: 600; font-size: 15px; }
.night-unit { font-size: 12px; font-weight: 600; color: var(--ink-3); letter-spacing: 0; margin-left: 4px; }
.night-line { font-size: 12px; font-weight: 600; color: var(--ink-2); }
.night-line.good { color: var(--good-text); }
.night-line.concern { color: var(--warning-text); }
.night-mark { margin-right: 4px; }
.night-sub { font-size: 11.5px; color: var(--ink-3); line-height: 1.35; overflow-wrap: anywhere; }
.night .chip { align-self: flex-start; white-space: normal; }
.chip.event { color: var(--ink); background: color-mix(in srgb, var(--accent) 22%, var(--surface-alt)); }
.chip.neutral { color: var(--ink-2); background: var(--surface-alt); }

/* Side column: each section its own card. */
.block.side { border: 1px solid var(--hair); border-radius: 18px; padding: 14px 16px 16px; }
.block.side:not(.week-panel) { background: var(--surface); box-shadow: var(--card-shadow); }
.block.side:first-child { margin-top: 8px; }
.block.side .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.block.side .stat { background: var(--page); box-shadow: none; }
.block.side.week-panel { padding: 14px 16px 16px; border-radius: 18px; }
.block.side.week-panel .stat { background: var(--surface); box-shadow: 0 1px 2px rgba(11,11,11,0.04); }
.block.side.past { box-shadow: none; }
/* An odd last tile (e.g. last month's labor) spans the row instead of leaving a hole. */
.block.side .stat:last-child:nth-child(odd) { grid-column: 1 / -1; }
.block.side .stat-value { font-size: 22px; }
.block.side .stats:last-child { margin-bottom: 0; }
.items { list-style: none; margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.stats + .items { margin-top: 0; }
.stat-rows { margin: 6px 0 0; padding-top: 6px; border-top: 1px solid var(--hair); display: grid; gap: 2px; font-size: 12.5px; }
.stat-rows div { display: flex; justify-content: space-between; gap: 12px; }
.stat-rows dt { color: var(--ink-2); }
.stat-rows dd { margin: 0; color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }
.item { display: grid; grid-template-columns: 18px 1fr; gap: 6px; font-size: 15px; line-height: 1.5; color: var(--ink); }
.items.compact .item { font-size: 14px; }
.mark { font-weight: 700; text-align: center; }
.item.good .mark { color: var(--good-text); }
.item.neutral .mark { color: var(--ink-3); }
.item.concern .mark { color: var(--warning-text); }

.footnote { font-size: 12px; color: var(--ink-3); margin: 28px 0 0; line-height: 1.5; }
@media (max-width: 760px) {
  .night-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .headline.lead { font-size: 18px; }
  .item { font-size: 14.5px; }
}
/* Phones: three cards across leave ~100px each, too narrow for "~113 guests" on one line. */
@media (max-width: 480px) {
  .night-unit { display: block; margin-left: 0; }
}
</style>
