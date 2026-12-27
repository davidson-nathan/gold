<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../../api/index.js';
import { useAsync } from '../../composables/useAsync.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import { monthOf, today } from '../../lib/date.js';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import MonthInput from '../ui/MonthInput.vue';
import SelectInput from '../ui/SelectInput.vue';
import ResourceNotice from '../ui/ResourceNotice.vue';
import FxRateDetails from './FxRateDetails.vue';

const route = useRoute();
const router = useRouter();
const { money, percent } = useMoney();
const { toast } = useToast();
const current = monthOf(today());
const month = computed(() =>
  typeof route.query.month === 'string' &&
  /^\d{4}-(0[1-9]|1[0-2])$/.test(route.query.month) &&
  !route.query.month.startsWith('0000')
    ? route.query.month
    : current,
);
const { data, error, loading, reload } = useAsync(() =>
  api.reports.monthlyReview(month.value),
);
const note = ref('');
const busy = ref(false);
const category = ref('');
const startMonth = ref(current);
const mode = ref('surplus');
const policy = computed(() =>
  data.value?.policies.find((p) => p.categoryId === category.value),
);
const categoryOptions = computed(() =>
  (data.value?.categories ?? []).map((c) => ({
    id: c.id,
    label: c.name + (c.archived ? ' (archived)' : ''),
  })),
);
const review = computed(() => data.value?.review);
const currency = computed(() => data.value?.currency);
const budgetRows = computed(
  () => data.value?.items.filter((r) => r.budgeted || r.carryover) ?? [],
);
const modeOptions = [
  { id: 'surplus', label: 'Carry unused budget only' },
  { id: 'signed', label: 'Carry surplus and deficits' },
];
const format = (value, code = currency.value) =>
  value == null ? 'Unavailable' : money(value, code);
const pct = (value) => (value == null ? '—' : percent(value));
watch(
  month,
  () => {
    data.value = null;
    void reload();
  },
  { immediate: true },
);
watch(
  data,
  (value) => {
    if (value) note.value = value.review?.note ?? '';
  },
  { flush: 'sync' },
);
watch(
  policy,
  (value) => {
    startMonth.value = value?.startMonth ?? month.value;
    mode.value = value?.mode ?? 'surplus';
  },
  { immediate: true },
);
function changeMonth(value) {
  if (value)
    router.replace({
      path: route.path,
      query: { ...route.query, month: value },
    });
}
async function action(fn, message, preserveNote = false) {
  const previousNote = note.value;
  busy.value = true;
  try {
    const result = await fn();
    data.value = result;
    if (preserveNote) note.value = previousNote;
    toast.success(message);
  } catch (cause) {
    toast.error(cause.message || 'Unable to save the review.');
    if (cause.code === 'REVIEW_CHANGED') await reload();
  } finally {
    busy.value = false;
  }
}
function saveNote() {
  return action(
    () => api.reports.saveReviewNote(month.value, note.value),
    'Review note saved.',
  );
}
function mark() {
  return action(
    () =>
      api.reports.reviewMonth(month.value, {
        note: note.value,
        fingerprint: data.value.fingerprint,
      }),
    'Month marked reviewed.',
  );
}
function reopen() {
  return action(() => api.reports.reopenMonth(month.value), 'Review reopened.');
}
function savePolicy() {
  return action(
    () =>
      api.reports.setCarryover(month.value, category.value, {
        startMonth: startMonth.value,
        mode: mode.value,
        currency: policy.value?.currency ?? currency.value,
      }),
    'Carryover policy saved.',
    true,
  );
}
function removePolicy() {
  return action(
    () => api.reports.removeCarryover(month.value, category.value),
    'Carryover policy removed.',
    true,
  );
}
function transactionLink(item, status) {
  return {
    path: '/transactions',
    query: { ids: item.id, ...(status ? { status } : {}) },
  };
}
function obligationLink(item) {
  if (item.type === 'recurring')
    return { path: '/recurring', query: { edit: item.id } };
  if (item.type === 'card') return { path: '/cards', query: { card: item.id } };
  if (item.type === 'installment')
    return { path: '/cards', query: { installment: item.id } };
  return {
    path: '/goals',
    query: { tab: item.type === 'debt' ? 'debt' : 'savings', focus: item.id },
  };
}
</script>

<template>
  <section class="review" data-report-tab="monthly-review">
    <header class="review-header">
      <div>
        <h3>Monthly review</h3>
        <p class="muted">
          Personal review of your budget and financial decisions.
        </p>
      </div>
      <MonthInput
        :model-value="month"
        label="Review month"
        @update:model-value="changeMonth"
      />
    </header>
    <ResourceNotice
      subject="monthly review"
      :loading="loading"
      :error="error"
      :has-data="!!data"
      @retry="reload"
    />
    <template v-if="data">
      <p v-if="data.futureMonth" class="muted">
        This month is in the future. Cleared results are unavailable until the
        relevant dates.
      </p>
      <p v-if="data.partial" class="muted">
        Current month results are partial, through {{ data.cutoff }}.
      </p>
      <p v-if="data.missingRates.length" role="alert">
        Some amounts are unavailable because exchange rates are missing.
        {{ data.missingRates.join(', ') }}
      </p>
      <FxRateDetails :values="[data]" />
      <Card
        title="Month results"
        :subtitle="'Converted amounts in ' + currency"
      >
        <div class="metrics">
          <div
            v-for="entry in [
              { label: 'Income', value: data.income },
              { label: 'Expenses', value: data.expenses },
              { label: 'Cash flow', value: data.cashFlow },
              { label: 'Debt payments', value: data.debtPayments },
              { label: 'Savings allocations (net)', value: data.savings },
            ]"
            :key="entry.label"
          >
            <span class="muted">{{ entry.label }}</span><strong>{{
              format(entry.value)
            }}</strong>
          </div>
        </div>
        <h4>Native currency totals</h4>
        <p v-for="(values, code) in data.native" :key="code">
          {{ code }} · Income {{ format(values.income, code) }} · Expenses
          {{ format(values.expenses, code) }}
        </p>
        <p v-if="!Object.keys(data.native).length" class="muted">
          No cleared income or expenses.
        </p>
      </Card>
      <Card title="Comparisons">
        <div class="table-scroll compact-table" data-hscroll>
          <table class="data-table">
            <thead>
              <tr>
                <th>Period</th>
                <th>Income</th>
                <th>Expenses</th>
                <th>Cash flow</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="data.prior">
                <th>{{ data.prior.month }}</th>
                <td data-label="Income">{{ format(data.prior.income) }}</td>
                <td data-label="Expenses">{{ format(data.prior.expenses) }}</td>
                <td data-label="Cash flow">
                  {{ format(data.prior.cashFlow) }}
                </td>
              </tr>
              <tr>
                <th>Year to date</th>
                <td data-label="Income">{{ format(data.ytd.income) }}</td>
                <td data-label="Expenses">{{ format(data.ytd.expenses) }}</td>
                <td data-label="Cash flow">{{ format(data.ytd.cashFlow) }}</td>
              </tr>
              <tr v-if="data.ytd.previous">
                <th>Prior year to date</th>
                <td data-label="Income">
                  {{ format(data.ytd.previous.income) }}
                </td>
                <td data-label="Expenses">
                  {{ format(data.ytd.previous.expenses) }}
                </td>
                <td data-label="Cash flow">
                  {{ format(data.ytd.previous.cashFlow) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
      <Card
        title="Budget comparison"
        subtitle="Variance is available budget minus cleared spending."
      >
        <p v-if="!data.hasBudget" class="muted">
          No budget exists for this month.
          <RouterLink :to="{ path: '/budgets', query: { month } }"
            >Set a budget</RouterLink
          >
        </p>
        <p v-if="data.totalBudget">
          Total budget {{ format(data.totalBudget.allocation) }} · Variance
          {{ format(data.totalBudget.variance) }} ·
          <RouterLink
            :to="{
              path: '/transactions',
              query: {
                from: data.start,
                to: data.cutoff < data.start ? data.start : data.cutoff,
                kind: 'expense',
                status: 'cleared',
              },
            }"
            >View expenses</RouterLink
          >
        </p>
        <div
          v-if="budgetRows.length"
          class="table-scroll compact-table"
          data-hscroll
        >
          <table class="data-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Opening</th>
                <th>Allocation</th>
                <th>Available</th>
                <th>Cleared</th>
                <th>Variance</th>
                <th>Used</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in budgetRows" :key="row.categoryId">
                <th>
                  <RouterLink :to="row.link">{{ row.name }}</RouterLink><small
                    v-if="row.carryover"
                  >
                    ·
                    {{ format(row.carryover.closing, row.carryover.currency) }}
                    closing carryover</small
                  >
                </th>
                <td data-label="Opening">{{ format(row.opening) }}</td>
                <td data-label="Allocation">{{ format(row.allocation) }}</td>
                <td data-label="Available">{{ format(row.available) }}</td>
                <td data-label="Cleared">{{ format(row.actual) }}</td>
                <td data-label="Variance">{{ format(row.variance) }}</td>
                <td data-label="Used">{{ pct(row.percent) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <h4>Groups</h4>
        <div
          v-if="data.groups.length"
          class="table-scroll compact-table"
          data-hscroll
        >
          <table class="data-table">
            <thead>
              <tr>
                <th>Group</th>
                <th>Budget</th>
                <th>Cleared</th>
                <th>Variance</th>
                <th>Used</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in data.groups" :key="row.group">
                <th>
                  <RouterLink :to="row.link">{{ row.group }}</RouterLink>
                </th>
                <td data-label="Budget">{{ format(row.allocation) }}</td>
                <td data-label="Cleared">{{ format(row.actual) }}</td>
                <td data-label="Variance">{{ format(row.variance) }}</td>
                <td data-label="Used">{{ pct(row.percent) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="muted">No category spending or budgets.</p>
        <h4>Unbudgeted spending</h4>
        <p v-for="row in data.unbudgeted" :key="row.categoryId ?? 'none'">
          <RouterLink :to="row.link">{{ row.name }}</RouterLink> ·
          {{ format(row.actual) }}
        </p>
        <p v-if="!data.unbudgeted.length" class="muted">
          No unbudgeted spending.
        </p>
      </Card>
      <Card
        title="Category carryover"
        subtitle="Policies begin at the selected start month. Carryover changes budget limits only."
      >
        <div class="controls">
          <SelectInput
            v-model="category"
            label="Expense category"
            placeholder="Choose a category"
            :entries="categoryOptions"
          />
          <MonthInput v-model="startMonth" label="Start month" />
          <SelectInput
            v-model="mode"
            label="Carryover policy"
            :entries="modeOptions"
          />
          <Button
            variant="primary"
            :disabled="busy || !category || !startMonth"
            label="Save policy"
            @click="savePolicy"
          />
          <Button
            v-if="policy"
            :disabled="busy"
            label="Remove policy"
            @click="removePolicy"
          />
        </div>
      </Card>
      <Card title="Review checklist">
        <h4>Uncategorized</h4>
        <p v-for="item in data.checklist.uncategorized" :key="item.id">
          <RouterLink :to="transactionLink(item)"
            >{{ item.name }} · {{ item.date }}</RouterLink
          >
        </p>
        <p v-if="!data.checklist.uncategorized.length" class="muted">None</p>
        <template
          v-for="section in [
            { label: 'Pending transactions', items: data.checklist.pending },
            { label: 'Future transactions', items: data.checklist.future },
          ]"
          :key="section.label"
        >
          <h4>{{ section.label }}</h4>
          <p v-for="item in section.items" :key="item.id">
            <RouterLink :to="transactionLink(item)"
              >{{ item.name }} · {{ item.date }} ·
              {{ format(item.amount, item.currency) }}</RouterLink
            >
          </p>
          <p v-if="!section.items.length" class="muted">None</p>
        </template>
        <h4>Over budget</h4>
        <p v-for="item in data.checklist.overBudget" :key="item.categoryId">
          <RouterLink :to="item.link"
            >{{ item.name }} · {{ format(item.variance) }}</RouterLink
          >
        </p>
        <p v-if="!data.checklist.overBudget.length" class="muted">None</p>
        <h4>Unpaid obligations</h4>
        <p v-for="(item, index) in data.checklist.obligations" :key="index">
          <RouterLink :to="obligationLink(item)"
            >{{ item.name }} · {{ item.date }} · {{ item.type }}</RouterLink
          >
        </p>
        <p v-if="!data.checklist.obligations.length" class="muted">None</p>
        <h4>Underfunded goals</h4>
        <p v-for="item in data.checklist.goals" :key="item.id">
          <RouterLink
            :to="{ path: '/goals', query: { focus: item.id, tab: 'savings' } }"
            >{{ item.name }} ·
            {{ format(item.remaining, item.currency) }}</RouterLink
          >
        </p>
        <p v-if="!data.checklist.goals.length" class="muted">None</p>
      </Card>
      <Card title="Review notes">
        <p v-if="review?.state === 'reviewed'" role="status">
          {{
            review.stale ? 'Review is stale. Source data changed.' : 'Reviewed'
          }}
          · {{ review.reviewedAt }}
        </p>
        <p v-else class="muted">
          {{ review?.state === 'reopened' ? 'Reopened' : 'Not reviewed' }}
        </p>
        <label class="note-label" for="monthly-review-note"
          >Decisions for next month</label
        >
        <textarea
          id="monthly-review-note"
          v-model="note"
          rows="4"
          maxlength="10000"
          :disabled="review?.state === 'reviewed'"
        />
        <div class="controls">
          <template v-if="review?.state !== 'reviewed'">
            <Button :disabled="busy" label="Save note" @click="saveNote" />
            <Button
              variant="primary"
              :disabled="busy"
              label="Mark reviewed"
              @click="mark"
            />
          </template>
          <template v-else>
            <Button :disabled="busy" label="Reopen review" @click="reopen" />
            <Button
              v-if="review.stale"
              variant="primary"
              :disabled="busy"
              label="Mark fresh review"
              @click="mark"
            />
          </template>
        </div>
        <details v-if="data.history.length">
          <summary>Review history</summary>
          <p v-for="entry in data.history" :key="entry.id">
            {{ entry.state }} · {{ entry.reviewedAt ?? entry.updatedAt }} ·
            {{ entry.note }}
          </p>
        </details>
      </Card>
    </template>
  </section>
</template>

<style scoped>
.review {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
}
.review-header,
.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-3);
}
.review-header {
  justify-content: space-between;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: var(--space-3);
}
.metrics div {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.table-scroll {
  overflow-x: auto;
}
h4 {
  margin: var(--space-3) 0 var(--space-1);
}
.note-label {
  display: block;
  margin: var(--space-2) 0;
}
textarea {
  width: 100%;
  margin-bottom: var(--space-3);
}
</style>
