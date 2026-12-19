<script setup>
import { onMounted, ref } from 'vue';
import api from '../../api/index.js';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import Card from '../ui/Card.vue';
import EmptyState from '../ui/EmptyState.vue';

const items = ref([]);
const error = ref('');
const loading = ref(true);
const { formatDate } = useDate();
const { money } = useMoney();

onMounted(async () => {
  try {
    const result = await api.recurring.reminders();
    items.value = result.items;
  } catch (cause) {
    error.value = cause.message;
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <Card title="Reminders" subtitle="Upcoming recurring payments">
    <p v-if="loading" class="snapshot-status" role="status">
      Loading reminders…
    </p>
    <p v-else-if="error" class="snapshot-status" role="alert">{{ error }}</p>
    <EmptyState
      v-else-if="items.length === 0"
      icon="bell"
      title="No upcoming reminders"
      description="Recurring items within their reminder window appear here."
    >
      <template #action>
        <a class="reminders-link" href="#/recurring">Manage recurring</a>
      </template>
    </EmptyState>
    <ul v-else class="snapshot-list">
      <li v-for="item in items" :key="`${item.ruleId}-${item.date}`">
        <a class="snapshot-row" href="#/recurring">
          <span class="snapshot-info">
            <span class="snapshot-name">{{ item.name }}</span>
            <span class="snapshot-meta">
              {{ item.type }} · {{ formatDate(item.date) }} ·
              {{ item.daysUntil === 0 ? 'Today' : `in ${item.daysUntil} days` }}
            </span>
          </span>
          <span class="snapshot-amount numeric">
            {{ money(item.amount, item.currency) }}
          </span>
        </a>
      </li>
    </ul>
  </Card>
</template>

<style scoped>
.snapshot-status {
  padding: var(--space-3);
  color: var(--text-muted);
}

.snapshot-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.snapshot-row {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2);
  color: var(--text);
  border-radius: var(--radius-s);
}

.snapshot-row:hover {
  text-decoration: none;
  background: var(--surface-2);
}

.snapshot-info {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.snapshot-name {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.snapshot-meta {
  color: var(--text-muted);
  font-size: 12px;
  text-transform: capitalize;
}

.snapshot-amount {
  flex: none;
  font-size: 13px;
  font-weight: 600;
}

.reminders-link {
  font-weight: 600;
}
</style>
