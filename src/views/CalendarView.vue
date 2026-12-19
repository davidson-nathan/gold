<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useDate } from '../composables/useDate.js';
import Button from '../components/ui/Button.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import Icon from '../components/ui/Icon.vue';
import DayDrawer from '../components/calendar/DayDrawer.vue';
import MonthGrid from '../components/calendar/MonthGrid.vue';

const app = useAppStore();
const { addMonths, monthOf, monthLabel, today } = useDate();
const month = ref(monthOf(today()));
const calendar = ref(null);
const loading = ref(false);
const error = ref(null);
const selectedDay = ref(null);
const firstDayOfWeek = computed(() => app.settings?.firstDayOfWeek ?? 0);

async function loadMonth() {
  loading.value = true;
  error.value = null;
  try {
    calendar.value = await api.recurring.calendar(month.value);
  } catch (cause) {
    error.value = cause;
  } finally {
    loading.value = false;
  }
}

function shiftMonth(amount) {
  month.value = monthOf(addMonths(`${month.value}-01`, amount));
}

watch(month, () => {
  selectedDay.value = null;
  void loadMonth();
});

onMounted(loadMonth);
</script>

<template>
  <section
    class="calendar-view"
    data-view="calendar"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="view-header">
      <div>
        <p class="eyebrow">Cash flow, at a glance</p>
        <h2>Calendar</h2>
        <p class="muted">
          Expected recurring activity and your projected liquid balance.
        </p>
      </div>
      <nav class="month-controls" aria-label="Calendar month navigation">
        <Button
          variant="secondary"
          size="sm"
          aria-label="Previous month"
          @click="shiftMonth(-1)"
        >
          <Icon name="chevron-left" :size="16" />
        </Button>
        <h3 aria-live="polite">{{ monthLabel(month) }}</h3>
        <Button
          variant="secondary"
          size="sm"
          aria-label="Next month"
          @click="shiftMonth(1)"
        >
          <Icon name="chevron-right" :size="16" />
        </Button>
      </nav>
    </header>

    <p v-if="loading && !calendar" class="loading-state" role="status">
      Loading calendar…
    </p>
    <div v-else-if="error" class="calendar-error" role="alert">
      <span>{{ error.message || 'The calendar could not be loaded.' }}</span>
      <Button variant="secondary" size="sm" @click="loadMonth">Retry</Button>
    </div>
    <EmptyState
      v-else-if="calendar && !calendar.days.length"
      title="No calendar data"
      description="There are no days to show for this month."
      icon="calendar"
    />
    <MonthGrid
      v-else-if="calendar"
      :month="month"
      :days="calendar.days"
      :currency="calendar.currency"
      :first-day-of-week="firstDayOfWeek"
      @select-day="selectedDay = $event"
    />

    <DayDrawer
      :open="selectedDay !== null"
      :day="selectedDay"
      :currency="calendar?.currency ?? app.baseCurrency"
      @close="selectedDay = null"
    />
  </section>
</template>

<style scoped>
.calendar-view {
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
  gap: var(--space-4);
  align-items: flex-end;
  justify-content: space-between;
}

.view-header h2,
.month-controls h3 {
  margin: 0;
}

.muted {
  margin: var(--space-1) 0 0;
  color: var(--text-muted);
}

.eyebrow {
  margin: 0 0 var(--space-1);
  color: var(--accent);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.month-controls {
  display: flex;
  gap: var(--space-3);
  align-items: center;
}

.month-controls h3 {
  min-width: 92px;
  text-align: center;
}

.loading-state {
  padding: var(--space-5);
  color: var(--text-muted);
  text-align: center;
}

.calendar-error {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4);
  color: var(--danger);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}
</style>
