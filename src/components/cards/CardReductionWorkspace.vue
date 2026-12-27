<script setup>
import { computed, ref, watch } from 'vue';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import MonthInput from '../ui/MonthInput.vue';

const props = defineProps({
  month: { type: String, required: true },
  data: { type: Object, default: null },
  previousUsage: { type: Number, default: null },
  selectedCardId: { type: String, default: '' },
  plans: { type: Array, default: () => [] },
  planLoading: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
});
const emit = defineEmits([
  'update:month',
  'update:selectedCardId',
  'save',
  'payment',
]);
const { money: formatMoney, percent } = useMoney();
const { formatDate } = useDate();
function money(value, currency) {
  return formatMoney(value ?? 0, currency);
}
const selected = computed(
  () =>
    props.data?.cards?.find((card) => card.cardId === props.selectedCardId) ??
    null,
);
const currencies = computed(() => props.data?.totals?.byCurrency ?? []);
const form = ref({
  startMonth: props.month,
  startTarget: '',
  zeroMonth: monthText(monthNumber(props.month) + 12),
  effectiveMonth: props.month,
});
const effectiveVersion = computed(() =>
  props.plans.find((item) => item.effectiveMonth === form.value.effectiveMonth),
);
const suggested = computed(() => {
  if (props.previousUsage !== null) return props.previousUsage;
  const schedule = selected.value?.schedule ?? [];
  const prior = schedule.find(
    (item) => item.month < props.month && item.actualMinor != null,
  );
  return prior?.actualMinor ?? null;
});
const preview = computed(() => {
  const start = monthNumber(form.value.startMonth);
  const zero = monthNumber(form.value.zeroMonth);
  const target = Math.max(
    0,
    Math.round(Number(form.value.startTarget || 0) * 100),
  );
  if (!Number.isFinite(start) || !Number.isFinite(zero) || zero < start)
    return [];
  return Array.from({ length: Math.min(120, zero - start + 1) }, (_, index) => {
    const month = monthText(start + index);
    const amount =
      zero === start
        ? 0
        : Math.floor((target * (zero - start - index)) / (zero - start));
    return { month, amount };
  });
});
watch(
  () => [props.selectedCardId, props.month, props.plans, props.previousUsage],
  () => {
    const prior = props.plans.find(
      (item) => item.effectiveMonth === props.month,
    );
    form.value = {
      startMonth: prior?.startMonth ?? props.month,
      startTarget: prior
        ? String(prior.startTargetMinor / 100)
        : suggested.value === null
          ? ''
          : String(suggested.value / 100),
      zeroMonth: prior?.zeroMonth ?? monthText(monthNumber(props.month) + 12),
      effectiveMonth: props.month,
    };
  },
  { immediate: true },
);
function monthNumber(month) {
  if (!/^\d{4}-\d{2}$/.test(month)) return NaN;
  const [year, number] = month.split('-').map(Number);
  return year * 12 + number - 1;
}
function monthText(index) {
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}
function shiftMonth(amount) {
  emit('update:month', monthText(monthNumber(props.month) + amount));
}
function save() {
  const body = {
    effectiveMonth: form.value.effectiveMonth,
    startMonth: form.value.startMonth,
    startTargetMinor: Math.round(Number(form.value.startTarget || 0) * 100),
    zeroMonth: form.value.zeroMonth,
  };
  if (effectiveVersion.value)
    body.expectedUpdatedAt = effectiveVersion.value.updatedAt;
  emit('save', body);
}
function selectCard(card) {
  emit('update:selectedCardId', card.cardId);
}
</script>

<template>
  <section class="reduction-workspace" aria-labelledby="reduction-heading">
    <header class="workspace-header">
      <div>
        <h3 id="reduction-heading">Monthly reduction workspace</h3>
        <p class="muted">Compare card usage and plan monthly targets.</p>
      </div>
      <div class="month-controls">
        <Button
          variant="ghost"
          size="sm"
          aria-label="Previous month"
          @click="shiftMonth(-1)"
        >
          Previous
        </Button>
        <MonthInput
          :model-value="month"
          label="Planning month"
          @update:model-value="emit('update:month', $event)"
        />
        <Button
          variant="ghost"
          size="sm"
          aria-label="Next month"
          @click="shiftMonth(1)"
        >
          Next
        </Button>
      </div>
    </header>

    <p v-if="!data" class="muted" role="status">Loading monthly card data...</p>
    <template v-else>
      <div class="currency-totals" aria-label="Totals by currency">
        <Card
          v-for="total in currencies"
          :key="total.currency"
          :title="`${total.currency} totals`"
        >
          <dl class="facts">
            <div>
              <dt>Usage</dt>
              <dd>{{ money(total.combinedUsageMinor, total.currency) }}</dd>
            </div>
            <div>
              <dt>Payments</dt>
              <dd>{{ money(total.paymentsMinor, total.currency) }}</dd>
            </div>
            <div>
              <dt>Balance</dt>
              <dd>{{ money(total.balanceMinor, total.currency) }}</dd>
            </div>
          </dl>
        </Card>
      </div>
      <Card title="Card comparison">
        <p v-if="data.cards.length === 0" class="muted">
          No active credit cards for this month.
        </p>
        <div v-else class="table-scroll compact-table-wide">
          <table>
            <thead>
              <tr>
                <th>Card</th>
                <th>Currency</th>
                <th>Gross purchases</th>
                <th>Other debt increases</th>
                <th>Combined usage</th>
                <th>Refunds</th>
                <th>Payments</th>
                <th>Target</th>
                <th>Remaining allowance</th>
                <th>Balance</th>
                <th>Due date</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="card in data.cards"
                :key="card.cardId"
                :class="{ active: card.cardId === selectedCardId }"
              >
                <th scope="row">
                  <button
                    class="card-select"
                    :aria-pressed="card.cardId === selectedCardId"
                    @click="selectCard(card)"
                  >
                    {{ card.name }}
                  </button>
                </th>
                <td data-label="Currency">{{ card.currency }}</td>
                <td data-label="Gross purchases">
                  {{ money(card.grossPurchasesMinor, card.currency) }}
                </td>
                <td data-label="Other debt increases">
                  {{ money(card.otherDebtIncreasesMinor, card.currency) }}
                </td>
                <td data-label="Combined usage">
                  {{ money(card.combinedUsageMinor, card.currency) }}
                </td>
                <td data-label="Refunds">
                  {{ money(card.refundsMinor, card.currency) }}
                </td>
                <td data-label="Payments">
                  {{ money(card.paymentsMinor, card.currency) }}
                </td>
                <td data-label="Target">
                  {{
                    card.targetMinor == null
                      ? 'No target'
                      : money(card.targetMinor, card.currency)
                  }}
                </td>
                <td data-label="Remaining allowance">
                  {{
                    card.remainingMinor == null
                      ? 'No target'
                      : money(card.remainingMinor, card.currency)
                  }}
                </td>
                <td data-label="Balance">
                  {{ money(card.currentBalanceMinor, card.currency) }}
                </td>
                <td data-label="Due date">{{ formatDate(card.dueDate) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Card v-if="selected" :title="`${selected.name} details`">
        <div class="detail-actions">
          <Button @click="emit('payment', selected)">Record card payment</Button
          ><span class="muted"
            >Check the issuer's actual bill before paying.</span
          >
        </div>
        <dl class="facts">
          <div>
            <dt>Issuer limit</dt>
            <dd>{{ money(selected.issuerLimitMinor, selected.currency) }}</dd>
          </div>
          <div>
            <dt>Utilization</dt>
            <dd>{{ percent(selected.utilization) }}</dd>
          </div>
          <div>
            <dt>
              {{
                data.isPastMonth
                  ? 'Month-end balance'
                  : 'Current balance as of today'
              }}
            </dt>
            <dd>
              {{ money(selected.currentBalanceMinor, selected.currency) }}
              <small>as of {{ formatDate(selected.balanceAsOf) }}</small>
            </dd>
          </div>
          <div>
            <dt>Statement balance</dt>
            <dd>
              {{ money(selected.statementBalanceMinor, selected.currency) }}
            </dd>
          </div>
          <div>
            <dt>Minimum payment</dt>
            <dd>
              {{ money(selected.minimumPaymentMinor, selected.currency) }}
            </dd>
          </div>
          <div>
            <dt>Statement date</dt>
            <dd>{{ formatDate(selected.statementDate) }}</dd>
          </div>
          <div>
            <dt>Due date</dt>
            <dd>{{ formatDate(selected.dueDate) }}</dd>
          </div>
          <div>
            <dt>Plan in effect</dt>
            <dd>
              {{
                selected.plan
                  ? `${selected.plan.startMonth} to ${selected.plan.zeroMonth}, effective ${selected.plan.effectiveMonth}`
                  : 'No plan'
              }}
            </dd>
          </div>
        </dl>
        <p v-if="selected.targetMinor === null" class="muted">
          No reduction target is set.
        </p>
        <p v-else-if="selected.reductionNeededMinor > 0" class="warning">
          Known usage is
          {{ money(selected.reductionNeededMinor, selected.currency) }} over
          target. Stopping new charges cannot undo what has already been spent.
        </p>
        <p class="muted">
          A zero target does not cancel payments or pay down debt.
        </p>
        <div class="facts commitments">
          <div>
            <strong>Cleared actual</strong
            ><span>{{
              money(selected.commitments.clearedActualMinor, selected.currency)
            }}</span>
          </div>
          <div>
            <strong>Pending</strong
            ><span>{{
              money(selected.commitments.pendingMinor, selected.currency)
            }}</span>
          </div>
          <div>
            <strong>Scheduled</strong
            ><span>{{
              money(selected.commitments.scheduledMinor, selected.currency)
            }}</span>
          </div>
          <div>
            <strong>Projected estimate</strong
            ><span>{{
              money(selected.commitments.projectedMinor, selected.currency)
            }}</span>
          </div>
        </div>
        <p class="muted">
          Projections are estimates based on known commitments, never
          guarantees.
        </p>
        <h4 id="monthly-schedule">Monthly schedule</h4>
        <div class="table-scroll compact-table-wide">
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th>Target</th>
                <th>Actual</th>
                <th>Projected estimate</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in selected.schedule" :key="item.month">
                <th scope="row">{{ item.month }}</th>
                <td data-label="Target">
                  {{
                    item.targetMinor === null
                      ? 'No target'
                      : money(item.targetMinor, selected.currency)
                  }}
                </td>
                <td data-label="Actual">
                  {{
                    item.actualMinor === null
                      ? 'Not available'
                      : money(item.actualMinor, selected.currency)
                  }}
                </td>
                <td data-label="Projected estimate">
                  {{ money(item.projectedUsageMinor, selected.currency) }}
                </td>
              </tr>
              <tr v-if="selected.schedule.length === 0">
                <td colspan="4">No schedule available.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <h4>Recurring commitments</h4>
        <ul v-if="selected.recurringCharges.length" class="commitment-list">
          <li
            v-for="item in [...selected.recurringCharges].sort(
              (a, b) => b.amountMinor - a.amountMinor,
            )"
            :key="`${item.recurringId}-${item.date}`"
          >
            {{ item.name || 'Recurring charge' }} ·
            {{ formatDate(item.date) }} ·
            {{ money(item.amountMinor, selected.currency) }}
            <a href="#/recurring">Edit rule</a>
          </li>
        </ul>
        <p v-else class="muted">No known recurring charges this month.</p>
        <h4>Suggested actions</h4>
        <ul>
          <li>
            <label
              ><input type="checkbox" /> Move a subscription to a bank
              account</label
            >
          </li>
          <li>
            <label
              ><input type="checkbox" /> Stop or defer a planned purchase</label
            >
          </li>
        </ul>
      </Card>

      <Card v-if="selected" title="Reduction plan">
        <p v-if="suggested !== null" class="muted">
          Suggested starting target from last complete month's usage:
          {{ money(suggested, selected.currency) }}. Review or change it before
          saving.
        </p>
        <p v-if="planLoading" role="status">Loading plan versions...</p>
        <div class="plan-fields">
          <label
            >Starting target ({{ selected.currency }})<input
              v-model="form.startTarget"
              type="number"
              min="0"
              step="0.01"
              inputmode="decimal"
          /></label>
          <MonthInput v-model="form.startMonth" label="Start month" />
          <MonthInput v-model="form.zeroMonth" label="Zero month" />
          <MonthInput v-model="form.effectiveMonth" label="Effective month" />
        </div>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th>Target</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in preview" :key="item.month">
                <th scope="row">{{ item.month }}</th>
                <td>{{ money(item.amount, selected.currency) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <Button
          :disabled="
            saving ||
            planLoading ||
            !form.startMonth ||
            !form.zeroMonth ||
            !form.effectiveMonth ||
            Number(form.startTarget) < 0
          "
          @click="save"
        >
          {{ effectiveVersion ? 'Save plan version' : 'Create plan version' }}
        </Button>
        <p class="muted">
          Saving creates or edits a version effective from the selected month.
          No plan is created until you save.
        </p>
      </Card>
    </template>
  </section>
</template>

<style scoped>
.reduction-workspace,
.workspace-header,
.month-controls,
.detail-actions {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.workspace-header {
  align-items: flex-start;
}
.month-controls {
  align-items: stretch;
}
.currency-totals {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
  gap: var(--space-3);
}
.facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr));
  gap: var(--space-3);
  margin: 0;
}
.facts > div {
  min-width: 0;
}
.facts dt {
  color: var(--text-muted);
  font-size: 12px;
}
.facts dd {
  margin: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.table-scroll {
  overflow-x: auto;
}
.table-scroll table {
  min-width: 0;
  width: 100%;
}
.table-scroll th,
.table-scroll td {
  padding: var(--space-2);
  text-align: left;
  overflow-wrap: anywhere;
}
.table-scroll td:nth-child(n + 3) {
  text-align: right;
}
@container (max-width: 680px) {
  .compact-table-wide table td:nth-child(n + 3) {
    text-align: left;
  }
}
.card-select {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.active {
  background: var(--surface-2);
}
.commitments {
  margin-top: var(--space-4);
}
.commitment-list {
  padding-left: 1.25rem;
}
.commitment-list li {
  margin: var(--space-2) 0;
}
.warning {
  color: var(--danger);
  font-weight: 600;
}
.plan-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  gap: var(--space-3);
  margin: var(--space-3) 0;
}
.plan-fields label {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: 12px;
  font-weight: 600;
}
.plan-fields input {
  min-height: 36px;
  width: 100%;
}
@media (min-width: 720px) {
  .workspace-header {
    flex-direction: row;
    justify-content: space-between;
    align-items: flex-end;
  }
  .month-controls {
    flex-direction: row;
    align-items: flex-end;
  }
}
</style>
