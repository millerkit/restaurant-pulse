<script setup lang="ts">
// The Budget/Revenue/Labor tabs and the results pages treat their year as a constant for the life of the
// page (see useBudgetYearSelection and useResultsYear), so switching the year remounts the page via its key.
const route = useRoute()
const { year } = useBudgetYearSelection()
const pageKey = computed(() => {
  if (RESULTS_YEAR_PATHS.includes(route.path)) return `${route.path}:${resultsYearFromQuery(route.query.year)}`
  return route.path.startsWith('/budget') ? `${route.path}:${year.value}` : undefined
})
</script>

<template>
  <div>
    <NuxtRouteAnnouncer />
    <NuxtLoadingIndicator color="var(--accent)" :height="3" :throttle="0" />
    <NuxtLayout>
      <NuxtPage :page-key="pageKey" />
    </NuxtLayout>
  </div>
</template>
