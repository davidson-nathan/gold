<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';
import api from '../../api/index.js';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import Icon from '../ui/Icon.vue';

const items = ref([]);
const error = ref('');
const loading = ref(false);
const open = ref(false);
const { formatDate } = useDate();
const { money } = useMoney();

async function load() {
  loading.value = true;
  try {
    const result = await api.recurring.reminders();
    items.value = result.items;
    error.value = '';
  } catch (cause) {
    error.value = cause.message;
  } finally {
    loading.value = false;
  }
}

function toggleMenu() {
  open.value = !open.value;
  if (open.value) {
    // Refresh on open and focus; recurring changes elsewhere are picked up on the next open.
    load();
  }
}

function onWindowFocus() {
  load();
}

function onKeydown(event) {
  if (event.key === 'Escape') {
    open.value = false;
  }
}

onMounted(() => {
  load();
  window.addEventListener('focus', onWindowFocus);
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('focus', onWindowFocus);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="reminders-menu">
    <button
      type="button"
      class="reminders-trigger"
      aria-label="Reminders"
      aria-controls="reminders-popover"
      :aria-expanded="open"
      @click="toggleMenu"
    >
      <Icon name="bell" :size="20" />
      <span v-if="items.length" class="reminders-count" aria-label="reminders">
        {{ items.length }}
      </span>
    </button>

    <section
      v-if="open"
      id="reminders-popover"
      class="reminders-popover"
      aria-label="Upcoming reminders"
    >
      <h2 class="reminders-heading">Reminders</h2>
      <p
        v-if="loading && items.length === 0"
        class="reminders-status"
        role="status"
      >
        Loading reminders…
      </p>
      <p v-else-if="error" class="reminders-status" role="alert">{{ error }}</p>
      <p v-else-if="items.length === 0" class="reminders-status">
        No upcoming reminders.
      </p>
      <ul v-else class="reminders-list">
        <li v-for="item in items" :key="`${item.ruleId}-${item.date}`">
          <a class="reminder-row" href="#/recurring">
            <span class="reminder-info">
              <span class="reminder-name">{{ item.name }}</span>
              <span class="reminder-meta">
                {{ item.type }} · {{ formatDate(item.date) }} ·
                {{
                  item.daysUntil === 0 ? 'Today' : `in ${item.daysUntil} days`
                }}
              </span>
            </span>
            <span class="reminder-amount numeric">
              {{ money(item.amount, item.currency) }}
            </span>
          </a>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.reminders-menu {
  position: relative;
}

.reminders-trigger {
  position: relative;
  display: flex;
  width: 36px;
  height: 36px;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  border-radius: var(--radius-s);
}

.reminders-trigger:hover,
.reminders-trigger:focus-visible {
  color: var(--text);
  background: var(--surface-2);
}

.reminders-count {
  position: absolute;
  top: 0;
  right: 0;
  display: grid;
  min-width: 16px;
  height: 16px;
  padding: 0 3px;
  place-items: center;
  color: var(--on-accent);
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  background: var(--accent);
  border: 2px solid var(--bg);
  border-radius: 999px;
}

.reminders-popover {
  position: absolute;
  z-index: 20;
  top: calc(100% + var(--space-2));
  right: 0;
  width: min(360px, calc(100vw - 32px));
  max-height: min(70vh, 480px);
  overflow-y: auto;
  padding: var(--space-3);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  box-shadow: var(--shadow-md);
}

.reminders-heading {
  padding: var(--space-1) var(--space-2) var(--space-2);
  font-size: 14px;
}

.reminders-status {
  padding: var(--space-3) var(--space-2);
  color: var(--text-muted);
  font-size: 13px;
}

.reminders-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.reminder-row {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2);
  color: var(--text);
  border-radius: var(--radius-s);
}

.reminder-row:hover {
  text-decoration: none;
  background: var(--surface-2);
}

.reminder-info {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.reminder-name {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reminder-meta {
  color: var(--text-muted);
  font-size: 12px;
  text-transform: capitalize;
}

.reminder-amount {
  flex: none;
  font-size: 13px;
  font-weight: 600;
}
</style>
