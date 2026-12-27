<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ReportBuilderTab from '../components/reports/ReportBuilderTab.vue';
import ForecastTab from '../components/reports/ForecastTab.vue';
import ScenariosTab from '../components/reports/ScenariosTab.vue';
import HealthTab from '../components/reports/HealthTab.vue';
import IncomeTab from '../components/reports/IncomeTab.vue';
import MonthlyReviewTab from '../components/reports/MonthlyReviewTab.vue';
import NetWorthTab from '../components/reports/NetWorthTab.vue';
import OverviewTab from '../components/reports/OverviewTab.vue';
import PerformanceTab from '../components/reports/PerformanceTab.vue';
import SpendingTab from '../components/reports/SpendingTab.vue';
import { useToast } from '../composables/useToast.js';
import Button from '../components/ui/Button.vue';
import Tabs from '../components/ui/Tabs.vue';

/**
 * Report sections shown as tabs. The ids are also the values accepted by the
 * `tab` route query.
 */
const TABS = Object.freeze([
  { id: 'builder', label: 'Report builder', icon: 'table-2' },
  { id: 'monthly-review', label: 'Monthly review', icon: 'calendar' },
  { id: 'overview', label: 'Overview', icon: 'chart-column' },
  { id: 'spending', label: 'Spending', icon: 'chart-pie' },
  { id: 'income', label: 'Income', icon: 'briefcase' },
  { id: 'net-worth', label: 'Net worth', icon: 'chart-line' },
  { id: 'health', label: 'Health', icon: 'heart-pulse' },
  { id: 'performance', label: 'Performance', icon: 'trending-up' },
  { id: 'forecast', label: 'Forecast', icon: 'clock' },
  { id: 'scenarios', label: 'Scenarios', icon: 'chart-line' },
]);

const route = useRoute();
const router = useRouter();
const { toast } = useToast();

/**
 * @param {unknown} value raw query value
 * @returns {string} the text, or an empty string
 */
function queryText(value) {
  if (Array.isArray(value)) {
    return queryText(value[0]);
  }
  return typeof value === 'string' ? value : '';
}

/**
 * Selected tab, kept in the route query (`?tab=overview|spending|income|
 * net-worth|health`) so dashboard links can land on a tab and a refresh reopens it.
 */
const tab = computed(() => {
  const requested = queryText(route.query.tab);
  return TABS.some((entry) => entry.id === requested) ? requested : 'overview';
});

if (queryText(route.query.tab) !== tab.value) {
  router.replace({
    path: route.path,
    query: { ...route.query, tab: tab.value },
  });
}

/**
 * @param {string} id tab id
 * @returns {void}
 */
function setTab(id) {
  router.replace({ path: route.path, query: { ...route.query, tab: id } });
}

async function exportPdf() {
  try {
    const result = await window.gold.printPdf({
      defaultName: `report-${tab.value}.pdf`,
    });
    if (!result.canceled) {
      toast.success('Report exported as PDF.');
    }
  } catch (error) {
    toast.error(error.message || 'Unable to export the report as PDF.');
  }
}
</script>

<template>
  <section class="reports-view" data-view="reports">
    <header class="view-header">
      <div>
        <h2>Reports</h2>
        <p class="muted">Spending, income and net worth over time.</p>
      </div>
      <Button variant="secondary" @click="exportPdf">Export PDF</Button>
    </header>

    <Tabs
      :model-value="tab"
      :tabs="TABS"
      label="Report sections"
      @update:model-value="setTab"
    />

    <ReportBuilderTab v-if="tab === 'builder'" />
    <MonthlyReviewTab v-else-if="tab === 'monthly-review'" />
    <OverviewTab v-else-if="tab === 'overview'" />
    <SpendingTab v-else-if="tab === 'spending'" />
    <IncomeTab v-else-if="tab === 'income'" />
    <NetWorthTab v-else-if="tab === 'net-worth'" />
    <HealthTab v-else-if="tab === 'health'" />
    <PerformanceTab v-else-if="tab === 'performance'" />
    <ForecastTab v-else-if="tab === 'forecast'" />
    <ScenariosTab v-else-if="tab === 'scenarios'" />
  </section>
</template>

<style scoped>
.reports-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: 100%;
  max-width: var(--layout-content-max);
  padding: var(--layout-gutter);
  margin: 0 auto;
}

.view-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-end;
  justify-content: space-between;
}
</style>
