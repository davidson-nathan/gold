<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../../api/index.js';
import { useToast } from '../../composables/useToast.js';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import DateInput from '../ui/DateInput.vue';
import EmptyState from '../ui/EmptyState.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';

const INDICES = [
  { id: 'CDI', label: 'CDI' },
  { id: 'Selic', label: 'Selic' },
  { id: 'IPCA', label: 'IPCA' },
];
const SOURCES = ['manual', 'official', 'estimated'].map((id) => ({
  id,
  label: id,
}));
const { toast } = useToast();
const index = ref('CDI');
const items = ref([]);
const gaps = ref({});
const freshness = ref({});
const loading = ref(false);
const loadError = ref('');
const dialogOpen = ref(false);
const saving = ref(false);
const editing = ref(null);
const draft = ref({ date: '', value: '', source: 'manual' });
const errors = ref({});
const isEmpty = computed(
  () => !loading.value && !loadError.value && items.value.length === 0,
);

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    const result = await api.reference.indexObservations({
      index: index.value,
    });
    items.value = result.items ?? [];
    gaps.value = result.gaps ?? {};
    freshness.value = result.freshness ?? {};
  } catch (error) {
    loadError.value = error.message || 'Could not load index observations.';
  } finally {
    loading.value = false;
  }
}
watch(index, load);
onMounted(load);

function openEditor(item = null) {
  editing.value = item;
  draft.value = item
    ? { date: item.date, value: String(item.value), source: item.source }
    : { date: '', value: '', source: 'manual' };
  errors.value = {};
  dialogOpen.value = true;
}
function validate() {
  const next = {};
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(draft.value.date) ||
    Number.isNaN(Date.parse(`${draft.value.date}T00:00:00Z`)) ||
    new Date(`${draft.value.date}T00:00:00Z`).toISOString().slice(0, 10) !==
      draft.value.date
  ) {
    next.date = 'Enter a valid date.';
  }
  if (
    !/^-?\d+(?:\.\d{1,8})?$/.test(draft.value.value) ||
    !Number.isFinite(Number(draft.value.value)) ||
    Math.abs(Number(draft.value.value)) > 1000
  ) {
    next.value =
      'Enter a decimal with at most 8 places and an absolute value no greater than 1000.';
  }
  errors.value = next;
  return Object.keys(next).length === 0;
}
async function save() {
  if (saving.value || !validate()) return;
  saving.value = true;
  try {
    const body = { index: index.value, ...draft.value };
    if (editing.value)
      await api.reference.updateIndexObservation(editing.value.id, body);
    else await api.reference.createIndexObservation(body);
    dialogOpen.value = false;
    toast.success('Index observation saved.');
    await load();
  } catch (error) {
    for (const detail of error.details ?? [])
      errors.value[detail.field] ??= detail.message;
    if (!error.details?.length) errors.value.form = error.message;
  } finally {
    saving.value = false;
  }
}
async function remove(item) {
  try {
    await api.reference.removeIndexObservation(item.id);
    await load();
  } catch (error) {
    loadError.value = error.message || 'Could not delete observation.';
  }
}
</script>

<template>
  <section class="settings-section" data-settings-section="index-data">
    <Card title="Index data" subtitle="Dated CDI, Selic and IPCA observations">
      <div class="toolbar">
        <SelectInput v-model="index" :entries="INDICES" label="Index" />
        <Button
          variant="primary"
          data-action="add-index-observation"
          @click="openEditor()"
        >
          Add observation
        </Button>
      </div>
      <p v-if="loadError" role="alert" class="error">{{ loadError }}</p>
      <p v-if="loading" aria-live="polite">Loading observations...</p>
      <template v-if="!loading && !loadError">
        <div class="metadata" data-index-metadata>
          <span
            >Observed range: {{ gaps.observedFrom ?? 'None' }} to
            {{ gaps.observedTo ?? 'None' }}</span
          >
          <span>Cadence: {{ gaps.cadence ?? 'Not declared' }}</span>
          <span
            >Missing dates:
            {{
              gaps.missing?.length ? gaps.missing.join(', ') : 'None reported'
            }}</span
          >
          <span
            >Latest: {{ freshness.latestObservationDate ?? 'None' }}; as of
            {{ freshness.asOf ?? 'unknown' }}</span
          >
          <strong :data-stale="freshness.stale ? 'true' : 'false'">{{
            freshness.stale ? 'Stale' : 'Fresh'
          }}</strong>
        </div>
        <EmptyState
          v-if="isEmpty"
          title="No observations"
          :description="`No ${index} observations are available.`"
          icon="database"
        />
        <table v-else class="observations">
          <thead>
            <tr>
              <th>Date</th>
              <th>Value</th>
              <th>Source</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in items" :key="item.id">
              <td>{{ item.date }}</td>
              <td>{{ item.value }}%</td>
              <td>{{ item.source }}</td>
              <td>
                <Button
                  size="sm"
                  :data-edit-observation="item.id"
                  @click="openEditor(item)"
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  :data-delete-observation="item.id"
                  @click="remove(item)"
                >
                  Delete
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </template>
    </Card>
    <Modal
      :open="dialogOpen"
      :title="editing ? 'Edit index observation' : 'Add index observation'"
      @close="dialogOpen = false"
    >
      <form id="index-observation-form" class="form" @submit.prevent="save">
        <DateInput v-model="draft.date" label="Observation date" />
        <p v-if="errors.date" class="error" role="alert">{{ errors.date }}</p>
        <TextInput
          v-model="draft.value"
          label="Value (%)"
          hint="Up to 8 decimal places; negative values are supported."
          :error="errors.value ?? ''"
        />
        <SelectInput v-model="draft.source" :entries="SOURCES" label="Source" />
        <p v-if="errors.form" class="error" role="alert">{{ errors.form }}</p>
      </form>
      <template #footer>
        <Button @click="dialogOpen = false">Cancel</Button>
        <Button
          type="submit"
          form="index-observation-form"
          variant="primary"
          :disabled="saving"
        >
          {{ saving ? 'Saving...' : 'Save observation' }}
        </Button>
      </template>
    </Modal>
  </section>
</template>

<style scoped>
.toolbar,
.metadata {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-3);
  margin-bottom: var(--space-4);
}
.metadata {
  align-items: center;
  padding: var(--space-3);
  background: var(--surface-2);
  border-radius: var(--radius-s);
  font-size: 12px;
}
.observations {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}
.observations th,
.observations td {
  padding: var(--space-2);
  border-bottom: 1px solid var(--border);
}
.form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.error {
  color: var(--danger);
}
</style>
