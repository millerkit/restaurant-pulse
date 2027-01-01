<script setup lang="ts">
// 2027 / 2026 switch for the results pages (useResultsYear). `closing-note` adds the "December is still
// closing" label on the pages that show money from QuickBooks.
import { resultsYears } from '#shared/utils/business-year'

const props = defineProps<{ closingNote?: boolean }>()
const { year, isClosing, setYear } = useResultsYear()
const years = resultsYears()
</script>

<template>
  <div class="results-year">
    <div class="year-toggle" role="group" aria-label="Year shown">
      <span class="year-toggle-label">Year</span>
      <button
        v-for="y in years"
        :key="y"
        type="button"
        :class="['year-btn', { active: y === year }]"
        :aria-pressed="y === year"
        @click="y !== year && setYear(y)"
      >{{ y }}</button>
    </div>
    <span v-if="props.closingNote && isClosing" class="chip warning">▲ Preliminary: December {{ year }} is still closing</span>
  </div>
</template>

<style scoped>
.results-year { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin: 14px 0; }
.year-toggle { display: inline-flex; align-items: center; gap: 4px; padding: 3px; border: 1px solid var(--hair); border-radius: 10px; background: var(--surface); }
.year-toggle-label { font-size: 12px; color: var(--ink-2); padding: 0 8px 0 6px; }
.year-btn { border: 0; background: transparent; color: var(--ink-2); font: inherit; font-size: 13px; font-weight: 600; padding: 5px 14px; border-radius: 7px; cursor: pointer; }
.year-btn:hover { color: var(--ink); }
.year-btn.active { background: var(--accent-wash); color: var(--accent-text); }
</style>
