<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import SelectInput from '../ui/SelectInput.vue';

const props = defineProps({
  goals: { type: Array, default: () => [] },
  accounts: { type: Array, default: () => [] },
});
const { money } = useMoney();
const { toast } = useToast();
const draft = reactive({
  cashBuffer: { amount: 0, currency: 'USD' },
  plannedSavings: 0,
  plannedExtraDebt: 0,
  fundingAccountIds: [],
  goalPriority: [],
  goalAllocations: [],
  debtStrategy: 'highest-interest',
});
const preview = ref(null);
const change = reactive({
  kind: 'spending-limit',
  goalId: '',
  accountId: '',
  amount: null,
});
const comparison = ref(null);
const error = ref('');
const busy = ref(false);
const initialized = ref(false);
const dirty = ref(false);
let request = 0;
const liquid = computed(() =>
  props.accounts.filter(
    (a) =>
      !a.archived && ['checking', 'savings', 'cash', 'other'].includes(a.type),
  ),
);
const ordered = computed(() => {
  const order = new Map(draft.goalPriority.map((id, i) => [id, i]));
  return props.goals
    .filter((g) => !g.archived)
    .slice()
    .sort(
      (a, b) =>
        (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) ||
        a.name.localeCompare(b.name),
    );
});
const goalEntries = computed(() =>
  ordered.value.map((g) => ({ id: g.id, label: g.name })),
);
const debtEntries = computed(() =>
  (preview.value?.debts ?? []).map((d) => ({ id: d.accountId, label: d.name })),
);
function payload() {
  return JSON.parse(JSON.stringify(draft));
}
function invalidate() {
  ++request;
  busy.value = false;
  comparison.value = null;
  if (initialized.value) dirty.value = true;
}
watch(draft, invalidate, { deep: true, flush: 'sync' });
watch(
  change,
  () => {
    comparison.value = null;
    ++request;
    busy.value = false;
  },
  { deep: true },
);
async function load() {
  try {
    const settings = await api.plan.settings();
    Object.assign(draft, settings, {
      goalAllocations: settings.goalAllocations ?? [],
    });
    delete draft.id;
    initialized.value = true;
    await runPreview();
  } catch (cause) {
    error.value = cause.message;
  }
}
async function runPreview() {
  const current = ++request;
  busy.value = true;
  error.value = '';
  try {
    const result = await api.plan.previewWith(payload());
    if (current === request) {
      preview.value = result;
      dirty.value = false;
      comparison.value = null;
    }
  } catch (cause) {
    if (current === request) error.value = cause.message;
  } finally {
    if (current === request) busy.value = false;
  }
}
async function save() {
  const current = ++request;
  busy.value = true;
  error.value = '';
  try {
    await api.plan.updateSettings(payload());
    toast.success('Monthly plan preferences saved.');
    if (current === request) await runPreview();
  } catch (cause) {
    if (current === request) error.value = cause.message;
  } finally {
    if (current === request) busy.value = false;
  }
}
function toggleAccount(id) {
  const ids = draft.fundingAccountIds.length
    ? [...draft.fundingAccountIds]
    : liquid.value.map((a) => a.id);
  const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
  if (!next.length) {
    error.value = 'Select at least one funding account.';
    return;
  }
  draft.fundingAccountIds = next;
}
function selected(id) {
  return (
    !draft.fundingAccountIds.length || draft.fundingAccountIds.includes(id)
  );
}
function move(id, step) {
  const ids = ordered.value.map((g) => g.id);
  const index = ids.indexOf(id);
  const target = index + step;
  if (target < 0 || target >= ids.length) return;
  [ids[index], ids[target]] = [ids[target], ids[index]];
  draft.goalPriority = ids;
}
function allocation(id) {
  return draft.goalAllocations.find((a) => a.goalId === id)?.amount ?? null;
}
function setAllocation(id, amount) {
  draft.goalAllocations = draft.goalAllocations.filter((a) => a.goalId !== id);
  if (amount !== null) draft.goalAllocations.push({ goalId: id, amount });
}
async function whatIf() {
  if (
    change.amount === null ||
    (change.kind === 'savings' && !change.goalId) ||
    (change.kind === 'debt' && !change.accountId)
  ) {
    error.value = 'Complete the preview fields.';
    return;
  }
  const current = ++request;
  busy.value = true;
  error.value = '';
  try {
    // Preview the current draft first so the comparison uses the same assumptions.
    const base = await api.plan.previewWith(payload());
    const overrides = payload();
    if (change.kind === 'spending-limit')
      overrides.spendingLimit = change.amount;
    if (change.kind === 'savings') {
      overrides.savingsPayment = {
        goalId: change.goalId,
        amount: change.amount,
      };
    }
    if (change.kind === 'debt')
      overrides.debtPayment = {
        accountId: change.accountId,
        amount: change.amount,
      };
    const result = { after: await api.plan.previewWith(overrides) };
    if (current === request) {
      preview.value = base;
      dirty.value = false;
      comparison.value = { before: base, after: result.after };
    }
  } catch (cause) {
    if (current === request) error.value = cause.message;
  } finally {
    if (current === request) busy.value = false;
  }
}
function goalDate(plan, id) {
  return (
    plan?.goals.find((g) => g.id === id)?.estimatedCompletionMonth ??
    'No estimate'
  );
}
function debtDate(plan, id) {
  const d = plan?.debts.find((x) => x.accountId === id);
  return d?.payoffMonth == null ? 'No estimate' : `In ${d.payoffMonth} months`;
}
onMounted(load);
</script>

<template>
  <section class="section" aria-label="Monthly plan">
    <h3>Monthly plan</h3>
    <p class="muted">
      Preview the rest of this month using liquid-account movements. Saving
      changes only updates planning preferences.
    </p>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="initialized">
      <section class="panel">
        <h4>Funding assumptions</h4>
        <fieldset>
          <legend>Funding accounts</legend>
          <label v-for="account in liquid" :key="account.id"
            ><input
              type="checkbox"
              :checked="selected(account.id)"
              @change="toggleAccount(account.id)"
            />
            {{ account.name }} ({{ account.currency }})</label
          >
          <p v-if="!liquid.length" class="muted">
            No liquid accounts available.
          </p>
        </fieldset>
        <div class="fields">
          <SelectInput
            v-model="draft.cashBuffer.currency"
            label="Plan currency"
            :entries="['USD', 'BRL', 'JPY'].map((id) => ({ id, label: id }))"
          />
          <AmountInput
            v-model="draft.cashBuffer.amount"
            :currency="draft.cashBuffer.currency"
            label="Cash buffer"
          />
          <AmountInput
            v-model="draft.plannedSavings"
            :currency="draft.cashBuffer.currency"
            label="Savings budget"
          />
          <AmountInput
            v-model="draft.plannedExtraDebt"
            :currency="draft.cashBuffer.currency"
            label="Extra debt budget"
          />
          <SelectInput
            v-model="draft.debtStrategy"
            label="Debt strategy"
            :entries="[
              { id: 'highest-interest', label: 'Highest interest first' },
              { id: 'smallest-balance', label: 'Smallest balance first' },
            ]"
          />
        </div>
      </section>
      <section v-if="ordered.length" class="panel">
        <h4>Savings priorities</h4>
        <p class="muted">
          Leave an amount empty to use the suggested monthly deposit. Funds are
          allocated in priority order.
        </p>
        <div v-for="(goal, index) in ordered" :key="goal.id" class="priority">
          <strong>{{ goal.name }}</strong>
          <AmountInput
            :model-value="allocation(goal.id)"
            :currency="goal.currency"
            label="Planned contribution"
            @update:model-value="setAllocation(goal.id, $event)"
          />
          <Button
            label="Move up"
            size="sm"
            :disabled="index === 0"
            @click="move(goal.id, -1)"
          />
          <Button
            label="Move down"
            size="sm"
            :disabled="index === ordered.length - 1"
            @click="move(goal.id, 1)"
          />
        </div>
      </section>
      <div class="fields">
        <Button label="Preview plan" :disabled="busy" @click="runPreview" />
        <Button
          label="Save preferences"
          variant="primary"
          :disabled="busy"
          @click="save"
        />
      </div>
      <section v-if="preview" class="panel" aria-label="Cash allocation">
        <h4>Cash allocation · {{ preview.month }}</h4>
        <p v-if="dirty" role="status">
          Preferences changed. Preview again to update these figures.
        </p>
        <p class="muted">
          As of {{ preview.asOf }}. Recurring flows and spending rates are
          estimates. Credit purchases affect debt, and liquid payments affect
          cash.
        </p>
        <div v-for="row in preview.currencies" :key="row.currency">
          <h5>{{ row.currency }}</h5>
          <dl class="facts">
            <div
              v-for="[key, label] in [
                ['opening', 'Opening liquid funds'],
                ['confirmedIncome', 'Confirmed income'],
                ['estimatedIncome', 'Estimated income'],
                ['essential', 'Essential expenses'],
                ['discretionary', 'Discretionary expenses'],
                ['estimatedExpenses', 'Estimated expenses'],
                ['debtPayments', 'Scheduled debt payments'],
                ['remainingMinimums', 'Remaining minimums'],
                ['earmarked', 'Earmarked savings'],
                ['free', 'Free cash'],
              ]"
              :key="key"
            >
              <dt>{{ label }}</dt>
              <dd>{{ money(row[key], row.currency) }}</dd>
            </div>
          </dl>
        </div>
        <p v-if="!preview.combined" role="status">
          Exchange rates are unavailable. Combined allocations use only
          {{ preview.currency }} funds.
        </p>
        <dl class="facts">
          <div
            v-for="[key, label] in [
              ['buffer', 'Cash buffer'],
              ['available', 'Available after buffer'],
              ['availableToSave', 'Available to save'],
              ['shortfall', 'Shortfall'],
              ['extraDebt', 'Extra repayments'],
              ['savings', 'Savings allocated'],
              ['unallocated', 'Unallocated cash'],
            ]"
            :key="key"
          >
            <dt>{{ label }}</dt>
            <dd>{{ money(preview[key], preview.currency) }}</dd>
          </div>
        </dl>
        <p v-if="preview.unknownApr" class="muted">
          Unknown APRs prevent reliable highest-interest ranking.
        </p>
        <p v-for="warning in preview.warnings" :key="warning" role="status">
          {{ warning }}
        </p>
        <section
          v-if="preview.earmarkAccounts?.length"
          aria-label="Account earmarks"
        >
          <h4>Account earmarks</h4>
          <p v-for="account in preview.earmarkAccounts" :key="account.id">
            {{ account.name }} ·
            {{ money(account.earmarked, account.currency) }} earmarked of
            {{ money(account.balance, account.currency) }}
          </p>
        </section>
        <section
          v-if="preview.budgets?.length"
          aria-label="Monthly budget context"
        >
          <h4>Budget context</h4>
          <p v-for="budget in preview.budgets" :key="budget.id">
            {{ budget.name }} ·
            {{
              budget.remaining == null
                ? 'Unavailable'
                : money(budget.remaining, budget.currency)
            }}
            remaining of {{ money(budget.amount, budget.currency) }}
          </p>
        </section>
        <h4>Savings schedule</h4>
        <p v-if="!preview.goals.length" class="muted">
          No active savings goals.
        </p>
        <p v-for="goal in preview.goals" :key="goal.id">
          {{ goal.name }} · {{ money(goal.amount, goal.currency) }} planned ·
          {{ goal.estimatedCompletionMonth ?? 'No estimated completion' }}
          <strong v-if="goal.missesDeadline">· Misses deadline</strong>
        </p>
        <h4>Debt schedule</h4>
        <p v-if="!preview.debts.length" class="muted">No outstanding debts.</p>
        <p v-for="debt in preview.debts" :key="debt.accountId">
          {{ debt.name }} · {{ money(debt.extra, debt.currency) }} extra ·
          {{
            debt.payoffMonth == null
              ? 'No estimated payoff'
              : 'Estimated in ' + debt.payoffMonth + ' months'
          }}
        </p>
      </section>
      <section v-if="preview" class="panel">
        <h4>What-if preview</h4>
        <div class="fields">
          <SelectInput
            v-model="change.kind"
            label="Change"
            :entries="[
              {
                id: 'spending-limit',
                label: 'Lower discretionary spending limit',
              },
              { id: 'savings', label: 'Change a savings contribution' },
              { id: 'debt', label: 'Change an extra debt payment' },
            ]"
          />
          <SelectInput
            v-if="change.kind === 'savings'"
            v-model="change.goalId"
            :entries="goalEntries"
            label="Savings goal"
            placeholder="Select goal"
          />
          <SelectInput
            v-if="change.kind === 'debt'"
            v-model="change.accountId"
            :entries="debtEntries"
            label="Debt account"
            placeholder="Select debt"
          />
          <AmountInput
            v-model="change.amount"
            :currency="
              change.kind === 'savings'
                ? (ordered.find((g) => g.id === change.goalId)?.currency ??
                  draft.cashBuffer.currency)
                : change.kind === 'debt'
                  ? (preview.debts.find((d) => d.accountId === change.accountId)
                      ?.currency ?? draft.cashBuffer.currency)
                  : draft.cashBuffer.currency
            "
            label="Preview amount"
          />
          <Button :disabled="busy" label="Compare" @click="whatIf" />
        </div>
        <div v-if="comparison" aria-live="polite">
          <p>
            Unallocated cash
            {{ money(comparison.before.unallocated, preview.currency) }} →
            {{ money(comparison.after.unallocated, preview.currency) }}
          </p>
          <p v-for="goal in preview.goals" :key="goal.id">
            {{ goal.name }} · {{ goalDate(comparison.before, goal.id) }} →
            {{ goalDate(comparison.after, goal.id) }}
          </p>
          <p v-for="debt in preview.debts" :key="debt.accountId">
            {{ debt.name }} ·
            {{ debtDate(comparison.before, debt.accountId) }} →
            {{ debtDate(comparison.after, debt.accountId) }}
          </p>
        </div>
      </section>
    </template>
    <Button v-else-if="error" label="Retry" @click="load" />
  </section>
</template>

<style scoped>
.section,
.panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.panel {
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}
.fields,
.priority,
.facts {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-3);
}
.facts dd {
  margin: 0;
  font-weight: 600;
}
.facts dt {
  color: var(--text-muted);
}
fieldset {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  border: 1px solid var(--border);
}
</style>
