<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import api from '../../api/index.js';
import { useMoney } from '../../composables/useMoney.js';
import { useReferenceStore } from '../../stores/reference.js';
import { addDays, today } from '../../lib/date.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';
import LineChart from '../charts/LineChart.vue';

const route = useRoute();
const reference = useReferenceStore();
const { money, signed } = useMoney();
const kinds = [
  ['income', 'One-off or recurring income'],
  ['expense', 'One-off or recurring expense'],
  ['transfer', 'Transfer'],
  ['recurring-amount', 'Change recurring amount'],
  ['pause', 'Pause recurring rule'],
  ['budget', 'Change budget limit'],
  ['savings', 'Savings earmark'],
  ['debt', 'Extra debt payment'],
].map(([id, label]) => ({ id, label }));
const accounts = ref([]);
const rules = ref([]);
const budgets = ref([]);
const goals = ref([]);
const saved = ref([]);
const selected = ref('');
const result = ref(null);
const review = ref(null);
const error = ref('');
const notice = ref('');
const busy = ref(false);
const deleting = ref(false);
let generation = 0;
const day = today();
const initial = () => ({
  schemaVersion: 1,
  name: 'New scenario',
  baselineDate: day,
  startDate: day,
  endDate: addDays(day, 90),
  assumptions: { dailySpending: true, interest: true },
  changes: [],
});
const definition = ref(initial());
const entries = (items, label = 'name') =>
  items.map((item) => ({ id: item.id, label: item[label] ?? item.id }));
const accountOptions = computed(() =>
  entries(accounts.value.filter((a) => !a.archived)),
);
const debtOptions = computed(() =>
  entries(
    accounts.value.filter(
      (a) => !a.archived && ['credit', 'loan'].includes(a.type),
    ),
  ),
);
const ruleOptions = computed(() =>
  entries(rules.value.filter((r) => r.active)),
);
const budgetOptions = computed(() => entries(budgets.value, 'scopeName'));
const goalOptions = computed(() =>
  entries(goals.value.filter((g) => !g.archived)),
);
const chart = computed(() => [
  {
    name: 'Baseline',
    points: (result.value?.differences ?? []).map((r) => ({
      x: r.month,
      y: r.baselineCash,
    })),
  },
  {
    name: 'Scenario',
    points: (result.value?.differences ?? []).map((r) => ({
      x: r.month,
      y: r.scenarioCash,
    })),
  },
]);
const sourceFields = {
  income: ['accountId'],
  expense: ['accountId', 'categoryId'],
  transfer: ['accountId', 'toAccountId'],
  'recurring-amount': ['ruleId'],
  pause: ['ruleId'],
  budget: ['budgetId'],
  savings: ['goalId'],
  debt: ['accountId', 'toAccountId'],
};
function addChange(kind = 'expense', source = '') {
  const change = {
    id: crypto.randomUUID(),
    kind,
    date: addDays(day, 1),
    currency:
      reference.accounts.find((a) => a.id === source)?.currency ?? 'USD',
    amount: null,
    toAmount: null,
    repeat: 'once',
  };
  const key = {
    'recurring-amount': 'ruleId',
    pause: 'ruleId',
    budget: 'budgetId',
    savings: 'goalId',
    debt: 'toAccountId',
  }[kind];
  if (key && source) change[key] = source;
  const record = [...rules.value, ...budgets.value, ...goals.value].find(
    (r) => r.id === source,
  );
  if (record) {
    change.currency = record.currency;
    change.amount = record.amount ?? null;
    if (kind === 'budget')
      change.date =
        record.month === day.slice(0, 7) ? day : record.month + '-01';
  }
  definition.value.changes.push(change);
}
function changeKind(c) {
  const index = definition.value.changes.findIndex((v) => v.id === c.id);
  const kind = c.kind;
  definition.value.changes[index] = {
    id: c.id,
    kind,
    date: c.date,
    currency: c.currency,
    amount: null,
    repeat: 'once',
    toAmount: null,
  };
}
function syncCurrency(c, field) {
  const collection = {
    accountId: accounts.value,
    ruleId: rules.value,
    budgetId: budgets.value,
    goalId: goals.value,
  }[field];
  const record = collection?.find((r) => r.id === c[field]);
  if (record) {
    c.currency = record.currency;
    if (field === 'budgetId')
      c.date = record.month === day.slice(0, 7) ? day : record.month + '-01';
  }
}
function payload() {
  const d = JSON.parse(JSON.stringify(definition.value));
  d.changes = d.changes.map((c) => {
    const keys = ['id', 'kind', 'date', 'currency', ...sourceFields[c.kind]];
    if (c.kind !== 'pause' && c.amount != null) keys.push('amount');
    if (['income', 'expense', 'transfer', 'debt'].includes(c.kind))
      keys.push('repeat');
    if (
      ['transfer', 'debt', 'recurring-amount'].includes(c.kind) &&
      c.toAmount != null
    )
      keys.push('toAmount');
    if (c.name) keys.push('name');
    return Object.fromEntries(
      keys
        .filter((k) => c[k] !== undefined && c[k] !== '')
        .map((k) => [k, c[k]]),
    );
  });
  return d;
}
watch(
  definition,
  () => {
    generation++;
    result.value = null;
    review.value = null;
    notice.value = '';
    deleting.value = false;
  },
  { deep: true, flush: 'sync' },
);
async function run(action) {
  error.value = '';
  busy.value = true;
  try {
    await action();
  } catch (e) {
    error.value = e.message || 'The request failed.';
  } finally {
    busy.value = false;
  }
}
async function loadList() {
  saved.value = await api.scenarios.list();
}
function preview() {
  const ticket = ++generation;
  return run(async () => {
    const response = await api.scenarios.preview(payload());
    if (ticket === generation) result.value = response;
  });
}
function openScenario(id) {
  selected.value = id;
  if (!id) {
    definition.value = initial();
    return;
  }
  return run(async () => {
    const ticket = ++generation;
    const response = await api.scenarios.get(id);
    if (ticket !== generation || selected.value !== id) return;
    definition.value = response.definition;
    result.value = response.result;
    if (response.changedReferences.length)
      notice.value =
        'Referenced records changed since this scenario was saved. The comparison was recalculated.';
  });
}
function save() {
  return run(async () => {
    const response = selected.value
      ? await api.scenarios.update(selected.value, payload())
      : await api.scenarios.create(payload());
    selected.value = response.id;
    await loadList();
    notice.value = 'Scenario saved.';
  });
}
function duplicate() {
  return run(async () => {
    const response = await api.scenarios.duplicate(selected.value);
    await loadList();
    await openScenario(response.id);
  });
}
function remove() {
  return run(async () => {
    await api.scenarios.remove(selected.value);
    selected.value = '';
    definition.value = initial();
    await loadList();
    notice.value = 'Scenario deleted.';
  });
}
function requestReview(id) {
  const ticket = ++generation;
  return run(async () => {
    const response = await api.scenarios.review(payload(), id);
    if (ticket === generation) review.value = { ...response, changeId: id };
  });
}
function apply() {
  const current = review.value;
  return run(async () => {
    await api.scenarios.apply({
      definition: payload(),
      changeId: current.changeId,
      token: current.token,
      confirm: true,
    });
    review.value = null;
    result.value = null;
    notice.value =
      'Confirmed edit applied. Preview again to update the comparison.';
  });
}
function sourceLink(c) {
  if (c.ruleId) return { path: '/recurring', query: { edit: c.ruleId } };
  if (c.budgetId)
    return { path: '/budgets', query: { month: c.date.slice(0, 7) } };
  if (c.goalId) return { path: '/goals', query: { focus: c.goalId } };
  if (c.kind === 'debt' && c.toAccountId) {
    const target = accounts.value.find((a) => a.id === c.toAccountId);
    return target?.type === 'credit'
      ? { path: '/cards', query: { card: c.toAccountId } }
      : { path: '/accounts/' + c.toAccountId };
  }
  return null;
}
onMounted(() =>
  run(async () => {
    if (!reference.loaded) await reference.refresh();
    accounts.value = reference.accounts;
    const [r, b, g, s] = await Promise.all([
      api.recurring.list({ limit: 200 }),
      api.budgets.list(
        typeof route.query.month === 'string'
          ? route.query.month
          : day.slice(0, 7),
      ),
      api.goals.list({ limit: 200 }),
      api.scenarios.list(),
    ]);
    rules.value = r.items ?? [];
    budgets.value = b.items ?? [];
    goals.value = g.items ?? [];
    saved.value = s;
    if (
      typeof route.query.kind === 'string' &&
      kinds.some((k) => k.id === route.query.kind)
    )
      addChange(
        route.query.kind,
        typeof route.query.source === 'string' ? route.query.source : '',
      );
  }),
);
</script>

<template>
  <section class="scenarios">
    <header>
      <h3>Scenarios</h3>
      <p class="muted">
        Compare hypothetical changes with your current book. Previews never post
        transactions.
      </p>
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <div class="fields">
      <SelectInput
        :model-value="selected"
        :entries="saved.map((s) => ({ id: s.id, label: s.definition.name }))"
        label="Saved scenario"
        placeholder="New scenario"
        @update:model-value="openScenario"
      />
      <TextInput v-model="definition.name" label="Scenario name" />
      <DateInput v-model="definition.baselineDate" label="Baseline date" />
      <DateInput v-model="definition.startDate" label="Start date" />
      <DateInput v-model="definition.endDate" label="End date" />
    </div>
    <fieldset>
      <legend>Assumptions</legend>
      <label
        ><input
          v-model="definition.assumptions.dailySpending"
          type="checkbox"
        />
        Estimate unknown spending from recent activity</label
      >
      <label
        ><input v-model="definition.assumptions.interest" type="checkbox" />
        Include recorded debt interest</label
      >
      <p class="muted">
        Variable amounts use their recorded values. Both branches use the same
        book exchange rates.
      </p>
    </fieldset>
    <fieldset v-for="(c, i) in definition.changes" :key="c.id">
      <legend>Change {{ i + 1 }}</legend>
      <div class="fields">
        <SelectInput
          v-model="c.kind"
          :entries="kinds"
          label="Change type"
          @update:model-value="changeKind(c)"
        />
        <DateInput v-model="c.date" label="Effective date" />
        <SelectInput
          v-if="sourceFields[c.kind].includes('ruleId')"
          v-model="c.ruleId"
          :entries="ruleOptions"
          label="Recurring rule"
          placeholder="Select rule"
          @update:model-value="syncCurrency(c, 'ruleId')"
        />
        <SelectInput
          v-if="c.kind === 'budget'"
          v-model="c.budgetId"
          :entries="budgetOptions"
          label="Budget"
          placeholder="Select budget"
          @update:model-value="syncCurrency(c, 'budgetId')"
        />
        <SelectInput
          v-if="c.kind === 'savings'"
          v-model="c.goalId"
          :entries="goalOptions"
          label="Savings goal"
          placeholder="Select goal"
          @update:model-value="syncCurrency(c, 'goalId')"
        />
        <SelectInput
          v-if="sourceFields[c.kind].includes('accountId')"
          v-model="c.accountId"
          :entries="accountOptions"
          label="Source account"
          placeholder="Select account"
          @update:model-value="syncCurrency(c, 'accountId')"
        />
        <SelectInput
          v-if="sourceFields[c.kind].includes('toAccountId')"
          v-model="c.toAccountId"
          :entries="c.kind === 'debt' ? debtOptions : accountOptions"
          label="Destination account"
          placeholder="Select account"
        />
        <SelectInput
          v-if="c.kind === 'expense'"
          v-model="c.categoryId"
          :entries="entries(reference.expenseCategories)"
          label="Expense category"
          placeholder="Select category"
        />
        <SelectInput
          v-model="c.currency"
          :entries="['USD', 'BRL', 'JPY'].map((id) => ({ id }))"
          label="Currency"
        />
        <AmountInput
          v-if="c.kind !== 'pause'"
          v-model="c.amount"
          :currency="c.currency"
          label="Amount"
        />
        <AmountInput
          v-if="
            ['transfer', 'debt'].includes(c.kind) &&
            accounts.find((a) => a.id === c.toAccountId)?.currency !==
              c.currency
          "
          v-model="c.toAmount"
          :currency="
            accounts.find((a) => a.id === c.toAccountId)?.currency ?? c.currency
          "
          label="Destination amount"
        />
        <AmountInput
          v-if="
            c.kind === 'recurring-amount' &&
            rules.find((r) => r.id === c.ruleId)?.type === 'transfer' &&
            rules.find((r) => r.id === c.ruleId)?.toCurrency !== c.currency
          "
          v-model="c.toAmount"
          :currency="
            rules.find((r) => r.id === c.ruleId)?.toCurrency ?? c.currency
          "
          label="Destination amount"
        />
        <SelectInput
          v-if="['income', 'expense', 'transfer', 'debt'].includes(c.kind)"
          v-model="c.repeat"
          :entries="[
            { id: 'once', label: 'Once' },
            { id: 'monthly', label: 'Monthly' },
          ]"
          label="Repeat"
        />
      </div>
      <RouterLink v-if="sourceLink(c)" :to="sourceLink(c)"
        >View source</RouterLink
      >
      <Button
        variant="ghost"
        label="Remove change"
        @click="definition.changes.splice(i, 1)"
      />
    </fieldset>
    <div class="actions">
      <Button @click="addChange()">Add change</Button>
      <Button
        variant="primary"
        :disabled="busy"
        label="Compare"
        @click="preview"
      />
      <Button :disabled="busy" @click="save">Save</Button>
      <Button
        v-if="selected"
        :disabled="busy"
        label="Duplicate"
        @click="duplicate"
      />
      <Button
        v-if="selected && !deleting"
        variant="danger"
        label="Delete"
        @click="deleting = true"
      />
      <template v-if="deleting">
        <Button variant="danger" @click="remove">Confirm delete</Button>
        <Button @click="deleting = false">Cancel</Button>
      </template>
    </div>
    <section v-if="result" aria-label="Comparison">
      <h4>Comparison</h4>
      <ul>
        <li v-for="a in result.assumptions" :key="a">{{ a }}</li>
      </ul>
      <p v-for="w in result.warnings" :key="w" role="status">{{ w }}</p>
      <p v-for="(issue, i) in result.issues" :key="i" role="alert">
        {{ issue.field }} — {{ issue.message }}
      </p>
      <template v-if="result.nativeAccounts">
        <h4>Account projections in native currencies</h4>
        <p v-for="a in result.nativeAccounts" :key="a.id">
          {{ a.name }} · {{ money(a.baselineEnd, a.currency) }} →
          {{ money(a.end, a.currency) }} · Lowest
          {{ money(a.lowest.balance, a.currency) }} on {{ a.lowest.date }}
        </p>
      </template>
      <template v-if="result.complete">
        <p>
          Lowest scenario liquid balance
          {{ money(result.scenario.lowest.balance, result.currency) }} on
          {{ result.scenario.lowest.date }}.
        </p>
        <p
          v-for="a in result.scenario.accounts.filter((a) => a.flag)"
          :key="a.id"
        >
          {{ a.name }} · {{ a.flag }} on {{ a.lowest.date }}
        </p>
        <LineChart
          :series="chart"
          :currency="result.currency"
          label="Monthly liquid balances"
        />
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th>Baseline cash</th>
                <th>Scenario cash</th>
                <th>Difference</th>
                <th>Expense change</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in result.differences" :key="r.month">
                <th>{{ r.month }}</th>
                <td>{{ money(r.baselineCash, result.currency) }}</td>
                <td>{{ money(r.scenarioCash, result.currency) }}</td>
                <td>{{ signed(r.cashDifference, result.currency) }}</td>
                <td>{{ signed(r.expenseDifference, result.currency) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <h4>Budget variance</h4>
        <p v-for="m in result.differences" :key="m.month">
          <span v-for="b in m.budgets" :key="b.id">
            {{ m.month }} · {{ b.name }} ·
            {{ money(b.variance, result.currency) }} remaining
          </span>
        </p>
        <h4>Debt payoff</h4>
        <p v-for="d in result.debts" :key="d.id">
          {{ d.name }} ·
          {{
            d.termsMissing
              ? 'Terms unavailable'
              : (d.baselinePayoffMonth ?? 'Beyond horizon') +
                ' → ' +
                (d.scenarioPayoffMonth ?? 'Beyond horizon') +
                ' months'
          }}
        </p>
        <h4>Savings gaps</h4>
        <p v-for="g in result.goals" :key="g.id">
          {{ g.name }} · {{ money(g.baselineGap, g.currency) }} →
          {{ money(g.scenarioGap, g.currency) }}
        </p>
        <h4>Change impact</h4>
        <div v-for="c in result.changes" :key="c.id" class="actions">
          <span
            >{{ c.kind }} · {{ c.date }} · {{ c.affectedOccurrences }} projected
            occurrences · Expense change
            {{ signed(c.expenseDifference, result.currency) }}</span
          >
          <Button
            v-if="['recurring-amount', 'pause', 'budget'].includes(c.kind)"
            label="Review real edit"
            @click="requestReview(c.id)"
          />
        </div>
      </template>
    </section>
    <fieldset v-if="review">
      <legend>Review real edit</legend>
      <p>{{ review.name }}</p>
      <p v-for="(value, key) in review.edit" :key="key">
        {{ key }} · {{ review.current[key] }} → {{ value }}
      </p>
      <Button
        variant="danger"
        :disabled="busy"
        label="Confirm this edit"
        @click="apply"
      />
      <Button @click="review = null">Cancel</Button>
    </fieldset>
  </section>
</template>

<style scoped>
.scenarios,
fieldset {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
fieldset {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: var(--space-3);
}
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: var(--space-3);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.table-wrap {
  overflow-x: auto;
}
table {
  width: 100%;
  text-align: left;
}
th,
td {
  padding: var(--space-2);
}
</style>
