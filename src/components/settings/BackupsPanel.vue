<script setup>
import { computed, onMounted, ref } from 'vue';
import api from '../../api/index.js';
import { useAppRefresh } from '../../composables/useAppRefresh.js';
import { useAsync } from '../../composables/useAsync.js';
import { useToast } from '../../composables/useToast.js';
import Button from '../ui/Button.vue';
import ConfirmDialog from '../ui/ConfirmDialog.vue';

const emit = defineEmits(['restored']);
const refreshApp = useAppRefresh();
const { toast } = useToast();
const { data, error, loading, reload } = useAsync(() => api.data.backups());
const results = ref({});
const working = ref('');
const selected = ref(null);
const restoreError = ref('');
const backups = computed(() => data.value?.backups ?? []);
const labels = {
  daily: 'Daily',
  'pre-import': 'Before import',
  recovery: 'Recovery',
};
const countLabels = {
  accounts: 'Accounts',
  categories: 'Categories',
  transactions: 'Transactions',
  recurring: 'Recurring rules',
  budgets: 'Budgets',
  goals: 'Goals',
  contributions: 'Contributions',
  holdings: 'Holdings',
  activities: 'Activities',
  sampleBatches: 'Sample batches',
};
const selectedCounts = computed(() => {
  const counts = results.value[selected.value?.id]?.counts ?? {};
  return Object.entries(counts).filter(([, count]) => count > 0);
});

onMounted(refreshList);

async function refreshList() {
  results.value = {};
  await reload();
}

function formatSize(bytes) {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

function formatDate(date) {
  return new Date(date).toLocaleString();
}

async function verify(backup) {
  working.value = backup.id;
  results.value[backup.id] = { status: 'verifying' };
  try {
    results.value[backup.id] = await api.data.verifyBackup(backup.id);
  } catch (cause) {
    results.value[backup.id] = { status: 'invalid', message: cause.message };
  } finally {
    working.value = '';
  }
}

function chooseRestore(backup) {
  selected.value = backup;
  restoreError.value = '';
}

async function restore() {
  if (!selected.value || working.value) return;
  working.value = selected.value.id;
  restoreError.value = '';
  try {
    const result = await api.data.restoreBackup(selected.value.id);
    selected.value = null;
    toast.success('Backup restored.');
    if (result.metadataWarning)
      toast.error('Book metadata will refresh when the book is reopened.');
    try {
      await refreshApp();
    } catch (cause) {
      toast.error(cause.message);
    }
    emit('restored');
    await refreshList();
  } catch (cause) {
    restoreError.value = cause.message;
  } finally {
    working.value = '';
  }
}
</script>

<template>
  <section class="backups-panel" aria-label="Book backups">
    <div class="backup-heading">
      <h3>Book backups</h3>
      <Button
        variant="secondary"
        :disabled="loading || !!working"
        @click="refreshList"
      >
        Refresh
      </Button>
    </div>
    <p v-if="loading" role="status">Loading backups…</p>
    <p v-else-if="error" role="alert">{{ error.message }}</p>
    <p v-else-if="!backups.length">No backups are available for this book.</p>
    <ul v-else class="backup-list">
      <li v-for="backup in backups" :key="backup.id">
        <div class="backup-details">
          <strong>{{ labels[backup.type] ?? backup.type }}</strong>
          <span
            >{{ formatDate(backup.date) }} · {{ formatSize(backup.size) }}</span
          >
          <span v-if="results[backup.id]?.status === 'verified'">Verified</span>
          <span
            v-else-if="results[backup.id]?.status === 'invalid'"
            role="alert"
          >
            {{ results[backup.id].message }}
          </span>
          <span v-else>{{
            results[backup.id]?.status === 'verifying'
              ? 'Verifying…'
              : 'Not verified'
          }}</span>
        </div>
        <div class="backup-actions">
          <Button
            variant="secondary"
            :disabled="!!working"
            @click="verify(backup)"
          >
            <span>Verify</span>
          </Button>
          <Button
            variant="danger"
            :disabled="!!working || results[backup.id]?.status !== 'verified'"
            @click="chooseRestore(backup)"
          >
            <span>Restore</span>
          </Button>
        </div>
      </li>
    </ul>

    <ConfirmDialog
      :open="!!selected"
      title="Restore this backup?"
      message="Restoration replaces the active book. A recovery backup of the current data will be written first."
      confirm-label="Restore"
      danger
      @confirm="restore"
      @cancel="!working && (selected = null)"
    >
      <ul class="count-list">
        <li v-for="[key, count] in selectedCounts" :key="key">
          {{ countLabels[key] ?? key }} · {{ count }}
        </li>
      </ul>
      <p v-if="!selectedCounts.length">No records in this backup.</p>
      <p v-if="restoreError" role="alert">{{ restoreError }}</p>
      <p v-if="working" role="status">Restoring…</p>
    </ConfirmDialog>
  </section>
</template>

<style scoped>
.backups-panel,
.backup-list,
.backup-details {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.backups-panel {
  border-top: 1px solid var(--border);
  padding-top: var(--space-3);
}
.backup-heading,
.backup-actions,
.backup-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.backup-heading,
.backup-list li {
  justify-content: space-between;
}
.backup-heading h3,
.backups-panel p {
  margin: 0;
}
.backup-list {
  padding: 0;
  margin: 0;
  list-style: none;
}
.backup-list li {
  padding: var(--space-3);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}
.backup-details span {
  color: var(--text-muted);
  font-size: 12px;
}
.count-list {
  max-height: 12rem;
  overflow: auto;
}
</style>
