<script setup>
import { computed, onMounted, ref, watch, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import api from '../../api/index.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import Button from '../ui/Button.vue';
import AmountInput from '../ui/AmountInput.vue';
import SelectInput from '../ui/SelectInput.vue';
import DebtGoalForm from './DebtGoalForm.vue';

const props = defineProps({
  accounts: { type: Array, default: () => [] },
  focusId: { type: String, default: null },
});
const emit = defineEmits(['changed']);
const router = useRouter();
const { money } = useMoney();
const { toast } = useToast();
const goals = ref([]);
const review = ref([]);
const settings = ref(null);
const strategy = ref('highest-interest');
const error = ref('');
const formOpen = ref(false);
const editing = ref(null);
const selectedAccount = ref('');
const expanded = ref('');
const schedule = ref(null);
const extra = ref(null);
const includeInstallments = ref(false);
let request = 0;
let scheduleRequest = 0;
const availableAccounts = computed(() => review.value);
const formAccounts = computed(() =>
  editing.value
    ? props.accounts.filter((a) => a.id === editing.value.accountId)
    : availableAccounts.value,
);

async function load() {
  const current = ++request;
  try {
    const [list, untracked, prefs] = await Promise.all([
      api.debtGoals.list(),
      api.debtGoals.review(),
      api.plan.settings(),
    ]);
    if (current !== request) return;
    goals.value = list.items ?? [];
    review.value = untracked.items ?? [];
    settings.value = prefs;
    strategy.value = prefs.debtStrategy;
    error.value = '';
    if (props.focusId && goals.value.some((g) => g.id === props.focusId)) {
      expanded.value = props.focusId;
      await nextTick();
      document
        .getElementById(`debt-${props.focusId}`)
        ?.scrollIntoView?.({ block: 'center' });
      await loadSchedule(props.focusId);
    }
  } catch (cause) {
    if (current === request) error.value = cause.message;
  }
}
function create(accountId = '') {
  editing.value = null;
  selectedAccount.value = accountId;
  formOpen.value = true;
}
function edit(goal) {
  editing.value = goal;
  selectedAccount.value = '';
  formOpen.value = true;
}
async function saveStrategy() {
  try {
    await api.plan.updateSettings({ debtStrategy: strategy.value });
    toast.success('Repayment strategy saved.');
    emit('changed');
    await load();
  } catch (cause) {
    error.value = cause.message;
    strategy.value = settings.value?.debtStrategy ?? strategy.value;
  }
}
async function loadSchedule(id) {
  const current = ++scheduleRequest;
  schedule.value = null;
  try {
    const result = await api.debtGoals.payoff(id, {
      extraPayment: extra.value ?? 0,
      includeInstallments: includeInstallments.value ? 1 : undefined,
    });
    if (current === scheduleRequest && expanded.value === id)
      schedule.value = result;
  } catch (cause) {
    if (current === scheduleRequest) error.value = cause.message;
  }
}
function toggle(id) {
  expanded.value = expanded.value === id ? '' : id;
  extra.value = null;
  schedule.value = null;
  ++scheduleRequest;
  if (expanded.value) loadSchedule(id);
}
async function archive(goal) {
  try {
    await api.debtGoals.update(goal.id, { archived: !goal.archived });
    emit('changed');
    await load();
  } catch (cause) {
    error.value = cause.message;
  }
}
function payment(goal) {
  const sources = props.accounts.filter(
    (a) =>
      !a.archived && ['checking', 'savings', 'cash', 'other'].includes(a.type),
  );
  const source =
    sources.find((a) => a.currency === goal.currency) ?? sources[0];
  if (!source) {
    error.value = 'Add a liquid account before recording a payment.';
    return;
  }
  const amount = Math.min(
    goal.balance,
    (goal.minimumPayment ?? 0) + (goal.plannedPayment ?? 0),
  );
  const query = {
    kind: 'transfer',
    toAccountId: goal.accountId,
    prefillPayee: `Debt payment: ${goal.account.name}`,
  };
  if (amount > 0) query.toAmount = String(amount);
  if (source) {
    query.accountId = source.id;
    if (amount > 0 && source.currency === goal.currency)
      query.amount = String(amount);
  }
  router.push({ path: '/transactions/new', query });
}
watch(
  () => props.focusId,
  (id) => {
    if (id) load();
  },
);
onMounted(load);
</script>

<template>
  <section class="section" aria-label="Debt goals">
    <div class="toolbar">
      <SelectInput
        v-model="strategy"
        label="Repayment strategy"
        :entries="[
          { id: 'highest-interest', label: 'Highest interest first' },
          { id: 'smallest-balance', label: 'Smallest balance first' },
        ]"
      />
      <Button
        label="Save strategy"
        :disabled="!settings"
        @click="saveStrategy"
      />
      <Button
        label="New debt goal"
        variant="primary"
        :disabled="!review.length"
        @click="create()"
      />
    </div>
    <p v-if="error" role="alert">
      {{ error }} <Button label="Retry" @click="load" />
    </p>
    <p class="muted">
      Minimums are reserved first. Extra payments follow the selected strategy
      in the Monthly plan. Interest uses APR divided by 12, rounded monthly.
    </p>
    <p v-if="!goals.length" class="muted">
      No debt goals yet. Select an account from the review list.
    </p>
    <article
      v-for="goal in goals"
      :id="`debt-${goal.id}`"
      :key="goal.id"
      :data-debt-goal-id="goal.id"
      class="panel"
    >
      <h3>{{ goal.account?.name }} {{ goal.archived ? '· Archived' : '' }}</h3>
      <p>
        {{ money(goal.balance, goal.currency) }} outstanding ·
        {{ goal.paidOff ? 'Paid off in ledger' : 'Payoff estimated' }}
      </p>
      <dl class="facts">
        <div>
          <dt>Minimum</dt>
          <dd>
            {{
              goal.minimumPayment == null
                ? 'Unknown'
                : money(goal.minimumPayment, goal.currency)
            }}
            ({{ goal.minimumSource }})
          </dd>
        </div>
        <div>
          <dt>Due date</dt>
          <dd>{{ goal.dueDate ?? 'Unknown' }}</dd>
        </div>
        <div>
          <dt>APR</dt>
          <dd>{{ goal.apr == null ? 'Unknown' : goal.apr + '%' }}</dd>
        </div>
        <div>
          <dt>Extra payment</dt>
          <dd>{{ money(goal.plannedPayment ?? 0, goal.currency) }}</dd>
        </div>
        <div>
          <dt>Recorded payments</dt>
          <dd>{{ money(goal.recordedPayments, goal.currency) }}</dd>
        </div>
        <div>
          <dt>Estimated payoff</dt>
          <dd>
            {{
              goal.paidOff
                ? 'Paid off'
                : goal.estimatedPayoffMonth == null
                  ? 'Unavailable'
                  : goal.estimatedPayoffMonth + ' months'
            }}
          </dd>
        </div>
      </dl>
      <div class="toolbar">
        <Button label="Edit terms" @click="edit(goal)" />
        <Button @click="archive(goal)">
          {{ goal.archived ? 'Restore' : 'Archive' }}
        </Button>
        <Button
          v-if="!goal.archived && !goal.paidOff"
          label="Record payment"
          variant="primary"
          @click="payment(goal)"
        />
        <Button @click="toggle(goal.id)">
          {{ expanded === goal.id ? 'Hide schedule' : 'View schedule' }}
        </Button>
      </div>
      <div v-if="expanded === goal.id">
        <AmountInput
          v-model="extra"
          :currency="goal.currency"
          label="Additional preview payment"
          @update:model-value="loadSchedule(goal.id)"
        />
        <label v-if="expanded === goal.id && goal.account?.type === 'credit'">
          <input
            v-model="includeInstallments"
            type="checkbox"
            @change="loadSchedule(goal.id)"
          />
          Include unbilled installment charges in this projection
        </label>
        <template v-if="schedule">
          <p>
            Estimated interest
            {{
              schedule.estimatedInterest == null
                ? 'unknown'
                : money(schedule.estimatedInterest, goal.currency)
            }}.
          </p>
          <p
            v-if="schedule.insufficientMinimum || schedule.negativeAmortization"
          >
            Payment may be insufficient to cover interest.
          </p>
          <p v-if="schedule.horizonNotReached">
            Balance does not reach zero within the forecast horizon.
          </p>
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th>Payment</th>
                <th>Interest</th>
                <th>Balance</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in schedule.months" :key="row.month">
                <td>{{ row.date.slice(0, 7) }}</td>
                <td>{{ money(row.payment, goal.currency) }}</td>
                <td>
                  {{
                    row.interest == null
                      ? 'Unknown'
                      : money(row.interest, goal.currency)
                  }}
                </td>
                <td>{{ money(row.closingBalance, goal.currency) }}</td>
              </tr>
            </tbody>
          </table>
        </template>
      </div>
    </article>
    <section class="panel" aria-label="Debts to review">
      <h3>Debts to review</h3>
      <p v-if="!review.length" class="muted">
        Every debt account has an active goal.
      </p>
      <div v-for="account in review" :key="account.id" class="toolbar">
        <span
          >{{ account.name }} · {{ money(account.balance, account.currency) }}
          {{ account.archived ? '· Archived account' : '' }}</span
        >
        <Button label="Create goal" @click="create(account.id)" />
      </div>
    </section>
    <DebtGoalForm
      :open="formOpen"
      :goal="editing"
      :accounts="formAccounts"
      :initial-account-id="selectedAccount"
      @close="formOpen = false"
      @saved="
        formOpen = false;
        emit('changed');
        load();
      "
    />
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
  overflow-x: auto;
}
.toolbar,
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
table {
  width: 100%;
  text-align: left;
}
</style>
