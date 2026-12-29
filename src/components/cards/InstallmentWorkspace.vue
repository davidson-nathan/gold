<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../../api/index.js';
import { useMoney } from '../../composables/useMoney.js';
import { today } from '../../lib/date.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Modal from '../ui/Modal.vue';
import MonthInput from '../ui/MonthInput.vue';
import SelectInput from '../ui/SelectInput.vue';
import SearchableSelect from '../ui/SearchableSelect.vue';
import TextInput from '../ui/TextInput.vue';

const props = defineProps({
  cards: { type: Array, default: () => [] },
  categories: { type: Array, default: () => [] },
  defaultCardId: { type: String, default: '' },
});
const emit = defineEmits(['changed']);
const route = useRoute();
const router = useRouter();
const { money } = useMoney();
const month = ref(today().slice(0, 7));
const cardFilter = ref(props.defaultCardId);
const agreements = ref([]);
const focus = ref(
  typeof route.query.installment === 'string' ? route.query.installment : '',
);
const error = ref('');
const busy = ref(false);
const modal = ref('');
const preview = ref(null);
const selected = ref(null);
const item = ref(null);
const transactions = ref([]);
const transactionId = ref('');
const originalId = ref('');
const revisionItems = ref([]);
const revisedTotal = ref(0);
const form = ref({});
let request = 0;
const cardEntries = computed(() =>
  props.cards.map((c) => ({ id: c.id, label: c.name })),
);
const categoryEntries = computed(() =>
  props.categories
    .filter((c) => c.kind === 'expense' && !c.archived)
    .map((c) => ({ id: c.id, label: c.name })),
);
const formCurrency = computed(
  () => props.cards.find((c) => c.id === form.value.cardId)?.currency ?? 'USD',
);
const visible = computed(() =>
  agreements.value.filter(
    (a) => !cardFilter.value || a.cardId === cardFilter.value,
  ),
);
const selectedCard = computed(() =>
  props.cards.find((c) => c.id === selected.value?.cardId),
);
const transactionEntries = computed(() =>
  transactions.value.map((t) => ({
    id: t.id,
    label: `${t.date} · ${t.payee} · ${money(t.amount, t.currency)} · ${t.status}`,
  })),
);
const originalEntries = computed(() =>
  (selected.value?.items ?? [])
    .filter((i) => i.transactionId)
    .map((i) => ({
      id: i.transactionId,
      label: `${i.month} · ${money(i.amount, selected.value.currency)}`,
    })),
);
const revisionSum = computed(() =>
  revisionItems.value.reduce(
    (n, i) => n + (i.cancelled ? 0 : (i.amount ?? 0)),
    0,
  ),
);

async function load() {
  const current = ++request;
  try {
    const response = await api.installments.list();
    if (current === request) agreements.value = response.items ?? [];
  } catch (cause) {
    if (current === request) error.value = cause.message;
  }
}
watch(
  () => [
    form.value.cardId,
    form.value.total,
    form.value.count,
    form.value.purchaseDate,
    form.value.firstBillingMonth,
  ],
  () => {
    preview.value = null;
  },
);
function create() {
  error.value = '';
  preview.value = null;
  form.value = {
    cardId: cardFilter.value || props.cards[0]?.id || '',
    categoryId: '',
    payee: '',
    total: null,
    count: 3,
    purchaseDate: today(),
    firstBillingMonth: month.value,
  };
  modal.value = 'create';
}
function createBody() {
  const {
    cardId,
    categoryId,
    payee,
    total,
    count,
    purchaseDate,
    firstBillingMonth,
  } = form.value;
  return {
    cardId,
    categoryId,
    payee,
    total,
    count: Number(count),
    purchaseDate,
    firstBillingMonth,
    ...(preview.value
      ? {
          amounts: preview.value.items.map((i) => i.amount),
          expectedDates: preview.value.items.map((i) => i.expectedDate),
        }
      : {}),
  };
}
async function run(action) {
  busy.value = true;
  error.value = '';
  try {
    await action();
  } catch (cause) {
    error.value = cause.details?.[0]?.message ?? cause.message;
  } finally {
    busy.value = false;
  }
}
function generate() {
  run(async () => {
    const body = createBody();
    delete body.amounts;
    delete body.expectedDates;
    preview.value = await api.installments.preview(body);
  });
}
function save() {
  run(async () => {
    const saved = await api.installments.create(createBody());
    focus.value = saved.id;
    cardFilter.value = saved.cardId;
    month.value = saved.firstBillingMonth;
    modal.value = '';
    await load();
    emit('changed');
  });
}
function openAction(action, agreement, target = null) {
  error.value = '';
  selected.value = agreement;
  item.value = target;
  transactionId.value = '';
  originalId.value = '';
  transactions.value = [];
  modal.value = action;
  if (['revise', 'cancel', 'payoff'].includes(action)) {
    revisionItems.value = agreement.items.map((i) => ({ ...i }));
    revisedTotal.value = agreement.total;
    if (action !== 'revise') {
      for (const i of revisionItems.value)
        if (!i.transactionId && i.expectedDate >= today()) i.cancelled = true;
      revisedTotal.value = revisionSum.value;
    }
  }
  if (['link', 'refund', 'payoff'].includes(action))
    loadTransactions(action, agreement);
}
async function loadTransactions(action, agreement) {
  await run(async () => {
    const result = await api.transactions.list({
      accountId: agreement.cardId,
      ...(action === 'link'
        ? { kind: 'expense' }
        : action === 'refund'
          ? { kind: 'income' }
          : {}),
      limit: 200,
    });
    if (selected.value?.id !== agreement.id || modal.value !== action) return;
    transactions.value = (result.items ?? []).filter(
      (t) =>
        action !== 'payoff' ||
        (t.status === 'cleared' &&
          ((t.kind === 'expense' && t.accountId === agreement.cardId) ||
            (t.kind === 'transfer' && t.toAccountId === agreement.cardId))),
    );
  });
}
function submitAction() {
  run(async () => {
    const a = selected.value;
    const base = { revision: a.revision };
    if (modal.value === 'link')
      await api.installments.link(a.id, item.value.id, {
        ...base,
        transactionId: transactionId.value,
      });
    else if (modal.value === 'unlink')
      await api.installments.unlink(a.id, item.value.id, base);
    else if (modal.value === 'unlinkRefund')
      await api.installments.unlinkRefund(a.id, {
        ...base,
        transactionId: item.value.transactionId,
        confirm: true,
      });
    else if (modal.value === 'refund')
      await api.installments.refund(a.id, {
        ...base,
        transactionId: transactionId.value,
        originalTransactionId: originalId.value,
        confirm: true,
      });
    else {
      await api.installments.revise(a.id, {
        ...base,
        confirm: true,
        total: revisedTotal.value,
        items: revisionItems.value
          .filter((i) => !i.transactionId)
          .map(({ id, amount, cancelled, expectedDate }) => ({
            id,
            amount,
            cancelled,
            expectedDate,
          })),
        ...(modal.value === 'payoff'
          ? { payoffTransactionId: transactionId.value }
          : {}),
      });
    }
    modal.value = '';
    await load();
    emit('changed');
  });
}
function record(a, i) {
  router.push({
    path: '/transactions/new',
    query: {
      kind: 'expense',
      accountId: a.cardId,
      category: a.categoryId,
      amount: String(i.amount),
      prefillPayee: a.payee,
      prefillDate: i.expectedDate,
      installmentAgreement: a.id,
      installmentItem: i.id,
      installmentRevision: String(a.revision),
    },
  });
}
function recordRefund() {
  const a = selected.value;
  router.push({
    path: '/transactions/new',
    query: {
      kind: 'income',
      accountId: a.cardId,
      prefillPayee: a.payee,
      prefillDate: today(),
      installmentAgreement: a.id,
      installmentRefund: originalId.value,
      installmentRevision: String(a.revision),
    },
  });
}
function cardName(id) {
  return props.cards.find((c) => c.id === id)?.name ?? 'Credit card';
}
watch(
  () => route.query.installment,
  (id) => {
    if (typeof id === 'string') {
      focus.value = id;
      cardFilter.value = '';
    }
  },
);
onMounted(load);
</script>

<template>
  <section class="workspace" aria-label="Installments">
    <header class="toolbar">
      <div>
        <h3>Installments</h3>
        <p class="muted">
          Track parcelamento and other card purchase schedules.
        </p>
      </div>
      <Button
        variant="primary"
        :disabled="!cards.length"
        label="New agreement"
        @click="create"
      />
    </header>
    <div class="toolbar">
      <SelectInput
        v-model="cardFilter"
        label="Card filter"
        placeholder="All cards"
        :entries="cardEntries"
      />
      <MonthInput v-model="month" label="Billing month" />
    </div>
    <p v-if="error && !modal" role="alert">
      {{ error }} <Button size="sm" label="Reload" @click="load" />
    </p>
    <p v-if="!visible.length" class="muted">
      No installment agreements for this card.
    </p>
    <article v-for="a in visible" :key="a.id" class="agreement">
      <div class="toolbar">
        <div>
          <strong>{{ a.payee }}</strong> · {{ cardName(a.cardId) }}
        </div>
        <Button
          size="sm"
          :label="focus === a.id ? 'Hide schedule' : 'View schedule'"
          @click="focus = focus === a.id ? '' : a.id"
        />
      </div>
      <p>
        Original {{ money(a.originalTotal, a.currency) }} · Billed
        {{ money(a.billedTotal, a.currency) }} · Pending
        {{ money(a.pendingTotal, a.currency) }} · Unbilled
        {{ money(a.unbilledTotal, a.currency) }}
      </p>
      <p class="muted">
        Next
        {{
          a.next
            ? money(a.next.amount, a.currency) + ' · ' + a.next.month
            : 'none'
        }}
        · {{ a.remainingMonths }} remaining months<span v-if="a.reviewTotal">
          · {{ money(a.reviewTotal, a.currency) }} needs review</span
        >
      </p>
      <p v-for="i in a.items.filter((i) => i.month === month)" :key="i.id">
        {{ i.month }} · {{ money(i.amount, a.currency) }} · {{ i.status }}
      </p>
      <div v-if="focus === a.id">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Billing</th>
                <th>Due</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="i in a.items" :key="i.id">
                <td>{{ i.expectedDate }}</td>
                <td>{{ i.dueDate ?? '—' }}</td>
                <td>{{ money(i.amount, a.currency) }}</td>
                <td>{{ i.status }}</td>
                <td class="actions">
                  <template v-if="i.status === 'unbilled'">
                    <Button size="sm" label="Record" @click="record(a, i)" />
                    <Button
                      size="sm"
                      label="Link"
                      @click="openAction('link', a, i)"
                    />
                  </template>
                  <Button
                    v-if="i.transactionId"
                    size="sm"
                    label="Unlink"
                    @click="openAction('unlink', a, i)"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-for="r in a.refunds" :key="r.transactionId">
          Refund {{ money(r.amount, a.currency) }} · {{ r.status }}
          <Button
            size="sm"
            label="Unlink refund"
            @click="openAction('unlinkRefund', a, r)"
          />
        </p>
        <p v-if="a.payoffTransactionId">
          Early payoff recorded<span v-if="a.payoffReview">
            · needs review</span
          >
        </p>
        <div class="actions">
          <Button
            size="sm"
            label="Review changes"
            @click="openAction('revise', a)"
          />
          <Button
            size="sm"
            label="Cancel future items"
            @click="openAction('cancel', a)"
          />
          <Button
            size="sm"
            label="Early payoff"
            @click="openAction('payoff', a)"
          />
          <Button
            size="sm"
            :disabled="!a.items.some((i) => i.transactionId)"
            label="Link refund"
            @click="openAction('refund', a)"
          />
        </div>
      </div>
    </article>
    <Modal
      :open="Boolean(modal)"
      :title="
        modal === 'create'
          ? 'New installment agreement'
          : 'Review installment ' + modal
      "
      size="lg"
      @close="modal = ''"
    >
      <p v-if="error" role="alert">{{ error }}</p>
      <template v-if="modal === 'create'">
        <SelectInput
          v-model="form.cardId"
          label="Credit card"
          :entries="cardEntries"
        />
        <SearchableSelect
          v-model="form.categoryId"
          label="Expense category"
          placeholder="Search or choose a category"
          :entries="categoryEntries"
        />
        <TextInput v-model="form.payee" label="Payee" />
        <AmountInput
          v-model="form.total"
          :currency="formCurrency"
          label="Total including fees"
          @update:model-value="preview = null"
        />
        <label
          >Installment count
          <input
            v-model.number="form.count"
            type="number"
            min="1"
            max="120"
            @input="preview = null"
        /></label>
        <DateInput
          v-model="form.purchaseDate"
          label="Purchase date"
          @update:model-value="preview = null"
        />
        <MonthInput
          v-model="form.firstBillingMonth"
          label="First billing month"
          @update:model-value="preview = null"
        />
        <p class="muted">
          Preview the schedule, then adjust issuer amounts or expected dates.
          Amounts must equal the total.
        </p>
        <Button :disabled="busy" label="Preview schedule" @click="generate" />
        <div v-if="preview" class="preview-list">
          <div v-for="(i, index) in preview.items" :key="i.id" class="toolbar">
            <AmountInput
              v-model="i.amount"
              :currency="formCurrency"
              :label="'Installment ' + (index + 1)"
            />
            <DateInput
              v-model="i.expectedDate"
              :label="'Expected date ' + (index + 1)"
            />
          </div>
        </div>
        <Button
          variant="primary"
          :disabled="!preview || busy"
          label="Save agreement"
          @click="save"
        />
      </template>
      <template v-else-if="modal">
        <p>{{ selected?.payee }} · {{ selectedCard?.name }}</p>
        <template v-if="['link', 'refund', 'payoff'].includes(modal)">
          <p v-if="modal === 'link'">
            Choose an existing expense for
            {{ money(item.amount, selected.currency) }}.
          </p>
          <p v-if="modal === 'refund'">
            Choose the original charge and the matching card credit.
          </p>
          <p v-if="modal === 'payoff'">
            Choose the actual cleared card charge or payment. Confirming cancels
            unlinked future items.
          </p>
          <SelectInput
            v-if="modal === 'refund'"
            v-model="originalId"
            label="Original charge"
            placeholder="Choose charge"
            :entries="originalEntries"
          />
          <Button
            v-if="modal === 'refund'"
            :disabled="!originalId"
            label="Record a new refund"
            @click="recordRefund"
          />
          <SelectInput
            v-model="transactionId"
            label="Ledger transaction"
            placeholder="Choose transaction"
            :entries="transactionEntries"
          />
        </template>
        <template v-if="['revise', 'cancel', 'payoff'].includes(modal)">
          <p>
            Linked history is preserved. Review the remaining schedule and the
            revised total before confirming.
          </p>
          <AmountInput
            v-model="revisedTotal"
            :currency="selected.currency"
            label="Revised agreement total"
          />
          <div v-for="i in revisionItems" :key="i.id" class="toolbar">
            <span v-if="i.transactionId"
              >{{ i.month }} · Linked ·
              {{ money(i.amount, selected.currency) }}</span
            >
            <template v-else>
              <AmountInput
                v-model="i.amount"
                :currency="selected.currency"
                :label="i.month"
                :disabled="modal !== 'revise' || i.expectedDate < today()"
              />
              <DateInput
                v-model="i.expectedDate"
                label="Expected date"
                :disabled="modal !== 'revise' || i.expectedDate < today()"
              />
              <label
                ><input
                  v-model="i.cancelled"
                  type="checkbox"
                  :disabled="modal !== 'revise' || i.expectedDate < today()"
                />
                Cancelled</label
              >
            </template>
          </div>
          <p>
            Active schedule total {{ money(revisionSum, selected.currency) }}
          </p>
          <Button
            size="sm"
            label="Use schedule total"
            @click="revisedTotal = revisionSum"
          />
        </template>
        <p v-if="modal === 'unlinkRefund'">
          Remove the refund link? The ledger credit will remain unchanged.
        </p>
        <p v-if="modal === 'unlink'">
          Unlink this installment? The ledger transaction will remain unchanged.
        </p>
        <div class="actions">
          <Button label="Cancel" @click="modal = ''" />
          <Button
            variant="primary"
            :disabled="
              busy ||
              (['link', 'refund', 'payoff'].includes(modal) &&
                !transactionId) ||
              (modal === 'refund' && !originalId)
            "
            :label="'Confirm ' + modal"
            @click="submitAction"
          />
        </div>
      </template>
    </Modal>
  </section>
</template>

<style scoped>
.workspace,
.agreement,
.preview-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.workspace,
.agreement {
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  background: var(--surface);
}
.toolbar,
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.toolbar {
  justify-content: space-between;
}
.toolbar > * {
  min-width: 0;
}
h3,
p {
  margin: 0;
}
.muted {
  color: var(--text-muted);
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
  border-bottom: 1px solid var(--border);
}
</style>
