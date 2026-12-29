<script setup>
import { computed, reactive, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';
import SearchableSelect from '../ui/SearchableSelect.vue';
import TextInput from '../ui/TextInput.vue';

const props = defineProps({
  goal: { type: Object, default: null },
  accounts: { type: Array, default: () => [] },
  categories: { type: Array, default: () => [] },
});
const emit = defineEmits(['close', 'changed']);
const { money } = useMoney();
const { formatDate, today } = useDate();
const { toast, confirm } = useToast();
const summary = ref(null);
const action = ref('');
const review = ref(false);
const busy = ref(false);
const records = ref([]);
const search = ref('');
const form = reactive({
  date: '',
  amount: 0,
  expenseId: '',
  newExpense: false,
  expenseAmount: null,
  accountId: '',
  payee: '',
  categoryId: '',
  close: true,
  dueDate: '',
  target: null,
  refundId: '',
  correctionCycleId: '',
  transferToAccountId: '',
  toAmount: null,
});
const open = computed(() => summary.value?.open);
const accounts = computed(() =>
  props.accounts.filter(
    (a) => !a.archived && a.currency === props.goal?.currency,
  ),
);
const expenses = computed(() =>
  records.value.filter(
    (t) =>
      t.kind === 'expense' &&
      t.status === 'cleared' &&
      t.currency === props.goal?.currency,
  ),
);
const refunds = computed(() =>
  records.value.filter(
    (t) =>
      t.kind === 'income' &&
      t.status === 'cleared' &&
      t.currency === props.goal?.currency,
  ),
);
const destinations = computed(() =>
  props.accounts.filter(
    (a) =>
      !a.archived &&
      a.id !== props.goal?.linkedAccountId &&
      ['checking', 'savings', 'cash', 'other'].includes(a.type),
  ),
);
const destination = computed(() =>
  destinations.value.find((a) => a.id === form.transferToAccountId),
);
const categories = computed(() =>
  props.categories.filter((c) => c.kind === 'expense' && !c.archived),
);
const entries = (items) =>
  items.map((t) => ({
    id: t.id,
    label: `${t.date} · ${t.payee ?? ''} · ${money(t.amount, t.currency)}`,
  }));

watch(
  () => props.goal,
  async (goal) => {
    action.value = '';
    review.value = false;
    summary.value = null;
    if (!goal) return;
    busy.value = true;
    try {
      summary.value = await api.goals.reserve(goal.id);
      records.value = (await api.transactions.list({ limit: 200 })).items;
    } catch (error) {
      toast.error(error.message);
    } finally {
      busy.value = false;
    }
  },
  { immediate: true },
);

function begin(kind) {
  action.value = kind;
  review.value = false;
  Object.assign(form, {
    date: today(),
    amount: 0,
    expenseId: '',
    newExpense: false,
    expenseAmount: open.value?.target ?? null,
    accountId: '',
    payee: props.goal.name,
    categoryId: '',
    close: true,
    dueDate: open.value?.dueDate ?? '',
    target: open.value?.target ?? null,
    refundId: '',
    correctionCycleId: open.value?.id ?? '',
    transferToAccountId: '',
    toAmount: null,
  });
  search.value = '';
}
async function searchRecords() {
  try {
    records.value = (
      await api.transactions.list({ q: search.value, limit: 200 })
    ).items;
  } catch (error) {
    toast.error(error.message);
  }
}
function selectExpense() {
  const expense = expenses.value.find((t) => t.id === form.expenseId);
  form.amount = Math.min(open.value.saved, expense?.amount ?? 0);
}
function payload() {
  const cycleId = open.value.id;
  if (action.value === 'skip') return { cycleId };
  if (action.value === 'edit-cycle')
    return { cycleId, dueDate: form.dueDate, target: form.target };
  if (action.value === 'correct')
    return {
      cycleId: form.correctionCycleId,
      refundId: form.refundId,
      amount: form.amount,
    };
  return {
    cycleId,
    date: form.date,
    amount: form.amount,
    close: form.close,
    ...(form.transferToAccountId
      ? {
          transferToAccountId: form.transferToAccountId,
          ...(destination.value?.currency !== props.goal.currency
            ? { toAmount: form.toAmount }
            : {}),
        }
      : {}),
    ...(form.newExpense
      ? {
          expense: {
            kind: 'expense',
            date: form.date,
            amount: form.expenseAmount,
            accountId: form.accountId,
            payee: form.payee,
            categoryId: form.categoryId || null,
            status: 'cleared',
          },
        }
      : { expenseId: form.expenseId }),
  };
}
async function submit() {
  if (!review.value) {
    if (
      action.value === 'settle' &&
      ((!form.newExpense && !form.expenseId) ||
        (form.newExpense &&
          (!form.accountId ||
            !form.payee ||
            !form.expenseAmount ||
            !form.categoryId)))
    ) {
      toast.error('Choose an expense or complete the new expense fields.');
      return;
    }
    review.value = true;
    return;
  }
  busy.value = true;
  try {
    summary.value = await api.goals.reserveAction(
      props.goal.id,
      action.value,
      payload(),
    );
    toast.success('Reserve updated.');
    action.value = '';
    review.value = false;
    emit('changed');
  } catch (error) {
    toast.error(error.message);
  } finally {
    busy.value = false;
  }
}
async function skip() {
  if (
    await confirm({
      title: 'Skip cycle?',
      message: 'The cycle history and unspent funds will be retained.',
      confirmLabel: 'Review skip',
    })
  )
    begin('skip');
}
</script>

<template>
  <Modal
    :open="!!goal"
    :title="goal ? `Reserve · ${goal.name}` : 'Reserve'"
    size="lg"
    @close="emit('close')"
  >
    <div v-if="summary && open" class="reserve-details">
      <section v-for="cycle in summary.cycles" :key="cycle.id" class="cycle">
        <strong>Cycle {{ cycle.index + 1 }} · {{ cycle.state }}</strong>
        <span
          >Due {{ formatDate(cycle.dueDate) }} · Target
          {{ money(cycle.target, goal.currency) }}</span
        >
        <span
          >Saved {{ money(cycle.saved, goal.currency) }} · Carry-in
          {{ money(cycle.carryIn, goal.currency) }}</span
        >
        <span v-if="cycle.state === 'open'"
          >Gap {{ money(cycle.gap, goal.currency) }} ·
          {{ money(cycle.requiredMonthly, goal.currency) }} per deposit
          <b v-if="cycle.overdue">· Overdue</b></span
        >
        <span v-if="cycle.depositDates.length"
          >Deposit dates · {{ cycle.depositDates.join(', ') }}</span
        >
        <span v-for="s in cycle.settlements" :key="s.id">
          <RouterLink :to="`/transactions/${s.expenseId}/edit`"
            >Expense</RouterLink
          >
          · {{ money(s.expenseAmount, goal.currency) }} · Draw
          {{ money(s.amount, goal.currency) }} · Unfunded
          {{ money(s.expenseAmount - s.amount, goal.currency) }}
        </span>
      </section>
      <div v-if="!action && !goal.archived" class="actions">
        <Button variant="secondary" @click="emit('close')">Close</Button>
        <Button variant="secondary" @click="begin('edit-cycle')">
          Edit open cycle
        </Button>
        <Button variant="secondary" @click="begin('correct')">
          Allocate refund
        </Button>
        <Button variant="secondary" @click="skip">Skip cycle</Button>
        <Button variant="primary" @click="begin('settle')">
          Record expense or draw
        </Button>
      </div>
      <form v-if="action" class="reserve-details" @submit.prevent="submit">
        <template v-if="!review">
          <template v-if="action === 'settle'">
            <DateInput
              v-model="form.date"
              label="Settlement date"
              :max="today()"
            />
            <label
              ><input v-model="form.newExpense" type="checkbox" /> Create a new
              expense</label
            >
            <div v-if="!form.newExpense" class="actions">
              <TextInput v-model="search" label="Find recorded expense" />
              <Button variant="secondary" @click="searchRecords">Search</Button>
            </div>
            <SelectInput
              v-if="!form.newExpense"
              v-model="form.expenseId"
              label="Existing expense"
              placeholder="Choose expense"
              :entries="entries(expenses)"
              @update:model-value="selectExpense"
            />
            <template v-else>
              <TextInput v-model="form.payee" label="Payee" />
              <SelectInput
                v-model="form.accountId"
                label="Paying account"
                placeholder="Choose account"
                :entries="accounts.map((a) => ({ id: a.id, label: a.name }))"
              />
              <SearchableSelect
                v-model="form.categoryId"
                label="Category"
                placeholder="Uncategorized"
                :entries="categories.map((c) => ({ id: c.id, label: c.name }))"
                clearable
              />
              <AmountInput
                v-model="form.expenseAmount"
                :currency="goal.currency"
                label="Expense amount"
              />
            </template>
            <AmountInput
              v-model="form.amount"
              :currency="goal.currency"
              label="Draw from reserve"
            />
            <template v-if="goal.linkedAccountId">
              <SelectInput
                v-model="form.transferToAccountId"
                label="Optional transfer destination"
                placeholder="No transfer"
                :entries="
                  destinations.map((a) => ({ id: a.id, label: a.name }))
                "
              />
              <AmountInput
                v-if="destination && destination.currency !== goal.currency"
                v-model="form.toAmount"
                :currency="destination.currency"
                label="Destination amount"
              />
            </template>
            <label
              ><input v-model="form.close" type="checkbox" /> Close cycle after
              settlement</label
            >
          </template>
          <template v-if="action === 'edit-cycle'">
            <DateInput v-model="form.dueDate" label="Open cycle due date" />
            <AmountInput
              v-model="form.target"
              :currency="goal.currency"
              label="Open cycle target"
            />
          </template>
          <template v-if="action === 'correct'">
            <TextInput v-model="search" label="Find recorded refund" />
            <Button variant="secondary" @click="searchRecords">Search</Button>
            <SelectInput
              v-model="form.correctionCycleId"
              label="Cycle to correct"
              :entries="
                summary.cycles.map((c) => ({
                  id: c.id,
                  label: `Cycle ${c.index + 1} · ${c.state}`,
                }))
              "
            />
            <SelectInput
              v-model="form.refundId"
              label="Recorded refund income"
              placeholder="Choose refund"
              :entries="entries(refunds)"
            />
            <AmountInput
              v-model="form.amount"
              :currency="goal.currency"
              label="Allocate to open cycle"
            />
          </template>
          <p v-if="action === 'skip'">
            Skip the current cycle and carry its unspent funds forward.
          </p>
        </template>
        <template v-else>
          <strong>Review {{ action }}</strong>
          <p v-if="action === 'settle'">
            Record or link the expense and draw
            {{ money(form.amount ?? 0, goal.currency) }}.
            {{ form.close ? 'Close the cycle.' : 'Keep the cycle open.' }}
          </p>
          <p v-if="action === 'edit-cycle'">
            Set due date to {{ form.dueDate }} and target to
            {{ money(form.target ?? 0, goal.currency) }}.
          </p>
          <p v-if="action === 'correct'">
            Allocate {{ money(form.amount ?? 0, goal.currency) }} from the
            selected recorded refund.
          </p>
          <p v-if="action === 'skip'">
            Skip this cycle. Existing transactions will remain.
          </p>
        </template>
        <div class="actions">
          <Button
            variant="secondary"
            :disabled="busy"
            @click="review ? (review = false) : (action = '')"
          >
            Back
          </Button>
          <Button type="submit" variant="primary" :disabled="busy">
            {{ review ? 'Confirm' : 'Review' }}
          </Button>
        </div>
      </form>
    </div>
    <p v-else role="status">Loading reserve…</p>
  </Modal>
</template>

<style scoped>
.reserve-details,
.cycle {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.reserve-details {
  gap: var(--space-3);
}
.cycle {
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
