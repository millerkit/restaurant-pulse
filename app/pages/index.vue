<script setup lang="ts">
import site from '~/config/site.json'

// Home › Summary (2026-11-17): how the restaurant has been doing, in a few plain sentences.
// The first page for every role. All wording and every role decision happens server-side
// (server/utils/home-summary.ts via /api/home-summary): this page only lays out what it's given.
// Good news comes first in each section; the tone markers pair an icon with color, never color alone.
useHead({ title: `${site.restaurantName} — Summary` })

type Tone = 'good' | 'neutral' | 'concern'
type Night = { date: string, short: string, status: 'up' | 'on' | 'down' | 'event' | 'closed' | 'none' | 'upcoming', value: string, detail: string, sub?: string }
type Item = { tone: Tone, text: string }
type Stat = { tone: Tone, label: string, value: string, note?: string, dir?: 'up' | 'down' }
type Week = { key: 'thisweek' | 'week', title: string, start: string, end: string, headline: string, link: { to: string, label: string } | null, nights: { basis: 'sales' | 'covers', items: Night[] }, stats: Stat[], items: Item[] }
type Payload = {
  today: string
  toastThrough: string | null
  salesThrough: string | null
  weeks: Week[]
  notices: string[]
  sections: { key: string, title: string, link: { to: string, label: string } | null, stats: Stat[], items: Item[] }[]
  note: { body: string, updatedAt: string, updatedBy: string | null } | null
  canEditNote: boolean
  role: 'owner' | 'gm' | 'kitchen' | 'floor'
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
const NIGHT_MARK: Record<Night['status'], { icon: string, cls: string }> = {
  up: { icon: '▲', cls: 'good' },
  on: { icon: '✓', cls: 'good' },
  down: { icon: '▼', cls: 'warning' },
  event: { icon: '★', cls: 'event' },
  closed: { icon: '◦', cls: 'neutral' },
  none: { icon: '', cls: 'neutral' },
  upcoming: { icon: '', cls: 'upcoming' }
}
// A tile's mark: its direction when it has one, else the tone's own (✓ / ⚠); color always pairs with it.
function statMark(s: Stat) {
  if (s.dir) return s.dir === 'up' ? '▲' : '▼'
  return s.tone === 'good' ? '✓' : s.tone === 'concern' ? '⚠' : ''
}
// The strip's one-line key: only the marks that actually appear.
function stripKey(w: Week) {
  const parts = [w.nights.basis === 'sales' ? 'Dine-in sales vs. each night’s goal' : 'Guests each night vs. expected for that weekday']
  if (w.nights.items.some(n => n.status === 'event')) parts.push('★ special night')
  return parts.join(' · ')
}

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

            <!-- This week so far, then last week: headline, key numbers, night strip, anything else worth saying -->
            <section v-for="(w, wi) in data.weeks" :key="w.key" :class="['block', { first: wi === 0 }]">
              <div class="block-head">
                <h2>{{ w.title }}</h2>
                <NuxtLink v-if="w.link" :to="w.link.to" class="more">{{ w.link.label }} →</NuxtLink>
              </div>
              <p :class="['headline', { lead: wi === 0 }]">{{ w.headline }}</p>

              <div v-if="w.stats.length" class="stats">
                <div v-for="st in w.stats" :key="st.label" :class="['stat', st.tone]">
                  <span class="stat-label">{{ st.label }}</span>
                  <span class="stat-value">{{ st.value }}</span>
                  <span v-if="st.note || statMark(st)" class="stat-note">
                    <span v-if="statMark(st)" class="stat-mark" aria-hidden="true">{{ statMark(st) }}</span>
                    <span class="sr-only">{{ TONE_MARK[st.tone].label }}: </span>{{ st.note }}
                  </span>
                </div>
              </div>

              <div class="nights" role="list" :aria-label="`${w.title}: ${stripKey(w)}`">
                <div v-for="n in w.nights.items" :key="n.date" :class="['night', { upcoming: n.status === 'upcoming' }]" role="listitem" :title="n.detail" :aria-label="n.detail">
                  <span class="night-day">{{ n.short }}</span>
                  <span :class="['night-value', NIGHT_MARK[n.status].cls]"><span v-if="NIGHT_MARK[n.status].icon" aria-hidden="true">{{ `${NIGHT_MARK[n.status].icon}\u00a0` }}</span>{{ n.value }}</span>
                  <span v-if="n.sub" class="night-sub">{{ n.sub }}</span>
                </div>
              </div>
              <div class="strip-note">{{ stripKey(w) }}</div>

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
            <section v-for="s in data.sections" :key="s.key" class="block side">
              <div class="block-head">
                <h2>{{ s.title }}</h2>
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
          Updated each night from QuickBooks, Toast and OpenTable.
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
.columns { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0 48px; }
@media (min-width: 1100px) {
  .columns { grid-template-columns: minmax(0, 1fr) 340px; }
  .side-col .block.side:first-child .block-head { border-top: none; padding-top: 4px; }
}

.block { margin: 22px 0 0; }
.block.first { margin-top: 8px; }
.block.first .block-head { border-top: none; padding-top: 4px; }
.block-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; border-top: 1px solid var(--hair); padding-top: 14px; margin-bottom: 8px; }
.block-head h2 { font-size: 13px; font-weight: 700; margin: 0; color: var(--ink-3); text-transform: uppercase; letter-spacing: 0.05em; }
.more { font-size: 12.5px; font-weight: 600; color: var(--accent-text); text-decoration: none; white-space: nowrap; }
.headline { font-size: 17px; line-height: 1.4; font-weight: 600; color: var(--ink); margin: 0 0 14px; text-wrap: pretty; }
.headline.lead { font-size: 20px; }

/* Key numbers */
.stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; margin-bottom: 12px; }
.stat {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 14px;
  padding: 10px 12px; display: flex; flex-direction: column; gap: 2px; min-width: 0;
}
.stat-label { font-size: 12px; font-weight: 600; color: var(--ink-3); }
.stat-value { font-size: 22px; font-weight: 700; color: var(--ink); font-variant-numeric: tabular-nums; line-height: 1.2; }
.stat-note { font-size: 12.5px; color: var(--ink-2); line-height: 1.35; }
.stat-mark { font-weight: 700; margin-right: 4px; }
.stat.good .stat-mark { color: var(--good-text); }
.stat.concern .stat-mark { color: var(--warning-text); }
.stat.concern { border-color: color-mix(in srgb, var(--warning-text) 35%, var(--hair)); }

/* Night strip */
.nights { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 6px; }
.night { background: var(--surface-alt); border-radius: 10px; padding: 7px 4px; text-align: center; display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.night-day { font-size: 11px; font-weight: 700; color: var(--ink-3); letter-spacing: 0.02em; }
.night-value { font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; }
.night-value.good { color: var(--good-text); }
.night-value.warning { color: var(--warning-text); }
.night-value.event, .night-value.neutral { color: var(--ink-2); }
.night-sub { font-size: 11px; color: var(--ink-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.night.upcoming { background: transparent; border: 1px dashed var(--hair); }
.night-value.upcoming { color: var(--ink-3); font-weight: 600; }
.strip-note { font-size: 11.5px; color: var(--ink-3); margin-top: 6px; }

.items { list-style: none; margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.stats + .items { margin-top: 0; }
.item { display: grid; grid-template-columns: 18px 1fr; gap: 6px; font-size: 15px; line-height: 1.5; color: var(--ink); }
.items.compact .item { font-size: 14px; }
.mark { font-weight: 700; text-align: center; }
.item.good .mark { color: var(--good-text); }
.item.neutral .mark { color: var(--ink-3); }
.item.concern .mark { color: var(--warning-text); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

.footnote { font-size: 12px; color: var(--ink-3); margin: 28px 0 0; line-height: 1.5; }
@media (max-width: 760px) {
  .nights { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .headline.lead { font-size: 18px; }
  .item { font-size: 14.5px; }
}
</style>
