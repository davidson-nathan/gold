<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useMoney } from '../composables/useMoney.js';
import { useToast } from '../composables/useToast.js';
import Badge from '../components/ui/Badge.vue';
import Button from '../components/ui/Button.vue';
import Card from '../components/ui/Card.vue';
import DateInput from '../components/ui/DateInput.vue';
import AmountInput from '../components/ui/AmountInput.vue';
import LineChart from '../components/charts/LineChart.vue';
import Modal from '../components/ui/Modal.vue';

const route = useRoute();
const app = useAppStore();
const { money, signed } = useMoney();
const { confirm } = useToast();
const today = new Date().toISOString().slice(0, 10);
const asOf = ref(today);
const holding = ref(null);
const loading = ref(false);
const error = ref('');
const notFound = ref(false);
const dialog = ref('');
const saving = ref(false);
const formError = ref('');
const form = reactive({});
const valuations = ref([]);
const editingValuationId = ref(null);
const editingEvent = ref(null);

const id = computed(() => String(route.params.id));
const archived = computed(() => Boolean(holding.value?.archivedAt));
const calculation = computed(() => holding.value?.calculation ?? {});
const history = computed(() => holding.value?.history ?? []);
const historyPoints = computed(() =>
  history.value
    .filter((item) => Number.isFinite(item.valueMinor))
    .map((item) => ({ x: item.date, y: item.valueMinor })),
);
const currentQuantity = computed(
  () =>
    holding.value?.lots?.reduce(
      (sum, lot) => sum + Number(lot.remainingQuantity ?? lot.quantity ?? 0),
      0,
    ) ?? Number(holding.value?.quantity ?? 0),
);
const basisLabel = computed(() => calculation.value.basis ?? 'unavailable');

function amount(value) {
  return Number.isSafeInteger(value)
    ? money(value, holding.value?.currency)
    : 'Unavailable';
}

async function load() {
  loading.value = true;
  error.value = '';
  notFound.value = false;
  try {
    const [detail, valuationResponse] = await Promise.all([
      api.investments.getHolding(id.value, { asOf: asOf.value }),
      api.investments.valuations(id.value),
    ]);
    holding.value = detail;
    valuations.value = valuationResponse.items ?? [];
  } catch (cause) {
    holding.value = null;
    notFound.value = cause.status === 404 || cause.code === 'NOT_FOUND';
    error.value = notFound.value
      ? ''
      : cause.message || 'Unable to load this holding.';
  } finally {
    loading.value = false;
  }
}

watch(asOf, () => load());
watch(id, () => load());
onMounted(load);

function openDialog(kind, valuation = null) {
  dialog.value = kind;
  formError.value = '';
  editingValuationId.value =
    kind === 'valuation' ? (valuation?.id ?? null) : null;
  editingEvent.value = kind === 'edit-event' ? valuation : null;
  Object.assign(form, {
    date: valuation?.date ?? today,
    amount: valuation?.valueMinor ?? valuation?.amountMinor ?? null,
    source: valuation?.source ?? 'manual',
    note: valuation?.note ?? '',
    quantity: valuation?.quantity ?? '',
    price: valuation?.priceMinor ?? null,
    fee: valuation?.feeMinor ?? 0,
    reinvest: false,
    reinvestQuantity: '',
    reinvestPrice: null,
    tax: 0,
    withholding: valuation?.withholdingMinor ?? 0,
    annualRate: holding.value?.terms?.annualRate ?? '',
    index: holding.value?.terms?.index ?? '',
    indexMultiplier: holding.value?.terms?.indexMultiplier ?? '',
    spread: holding.value?.terms?.spread ?? '',
    dayCount: holding.value?.terms?.dayCount ?? '252',
    maturityDate: holding.value?.terms?.maturityDate ?? '',
    liquidity: holding.value?.terms?.liquidity ?? '',
    taxMode: holding.value?.terms?.taxMode ?? 'none',
  });
}

function positiveNumber(value) {
  return Number.isFinite(Number(value)) && Number(value) > 0;
}

async function save() {
  if (saving.value) return;
  formError.value = '';
  if (
    dialog.value === 'terms' &&
    form.annualRate &&
    !/^\d+(\.\d+)?$/.test(form.annualRate)
  ) {
    formError.value = 'Enter a valid annual rate.';
    return;
  }
  if (
    ['buy', 'income', 'redeem', 'sell'].includes(dialog.value) &&
    !positiveNumber(dialog.value === 'income' ? form.amount : form.quantity)
  ) {
    formError.value =
      dialog.value === 'income'
        ? 'Enter an income amount greater than zero.'
        : 'Enter a quantity greater than zero.';
    return;
  }
  if (
    (['buy', 'sell'].includes(dialog.value) ||
      (dialog.value === 'edit-event' &&
        editingEvent.value?.type !== 'income')) &&
    !positiveNumber(form.price)
  ) {
    formError.value = 'Enter a price greater than zero.';
    return;
  }
  if (
    dialog.value === 'income' &&
    form.reinvest &&
    (!positiveNumber(form.reinvestQuantity) ||
      !positiveNumber(form.reinvestPrice))
  ) {
    formError.value = 'Enter a reinvestment quantity and price.';
    return;
  }
  if (dialog.value === 'valuation' && !Number.isSafeInteger(form.amount)) {
    formError.value = 'Enter a valid valuation amount.';
    return;
  }
  saving.value = true;
  try {
    if (dialog.value === 'terms') {
      await api.investments.updateTerms(id.value, {
        terms: {
          ...holding.value.terms,
          annualRate: form.annualRate,
          index: form.index || undefined,
          indexMultiplier: form.indexMultiplier || undefined,
          spread: form.spread || undefined,
          dayCount: form.dayCount,
          maturityDate: form.maturityDate || null,
          liquidity: form.liquidity || undefined,
          taxMode: form.taxMode,
        },
        productType: holding.value.productType,
        issuer: holding.value.issuer,
        custodian: holding.value.custodian,
        institution: holding.value.institution,
        market: holding.value.market,
        identifier: holding.value.identifier,
        quoteCurrency: holding.value.quoteCurrency,
        expectedUpdatedAt: holding.value.updatedAt,
      });
    } else if (dialog.value === 'valuation') {
      const body = {
        date: form.date,
        valueMinor: form.amount,
        currency: holding.value.currency,
        source: form.source,
        note: form.note || null,
      };
      if (editingValuationId.value) {
        await api.investments.updateValuation(
          id.value,
          editingValuationId.value,
          body,
        );
      } else {
        await api.investments.createValuation(id.value, body);
      }
    } else if (dialog.value === 'edit-event') {
      const event = editingEvent.value;
      await api.investments.updateEvent(id.value, event.id, {
        date: form.date,
        note: form.note || null,
        ...(event.type === 'income'
          ? {
              amountMinor: form.amount,
              withholdingMinor: form.withholding || 0,
            }
          : {
              quantity: String(form.quantity),
              price: form.price,
              fee: form.fee || 0,
            }),
      });
    } else if (dialog.value === 'income') {
      await api.investments.dividend(id.value, {
        date: form.date,
        amountMinor: form.amount,
        withholdingMinor: form.withholding || 0,
        note: form.note || null,
        ...(form.reinvest
          ? {
              reinvest: {
                quantity: String(form.reinvestQuantity),
                price: form.reinvestPrice,
                fee: 0,
              },
            }
          : {}),
      });
    } else if (['buy', 'sell', 'redeem'].includes(dialog.value)) {
      if (
        dialog.value !== 'buy' &&
        Number(form.quantity) === currentQuantity.value &&
        !(await confirm({
          title: 'Sell entire position?',
          message: 'The holding will be archived after the sale.',
          confirmLabel: 'Record sale',
          danger: true,
        }))
      )
        return;
      await api.investments.addActivity(id.value, {
        type: dialog.value === 'buy' ? 'buy' : 'sell',
        quantity: String(form.quantity),
        price: form.price ?? holding.value.avgCost,
        fee: form.fee || 0,
        date: form.date,
        note: form.note || null,
      });
    }
    dialog.value = '';
    await load();
  } catch (cause) {
    formError.value = cause.message || 'Unable to save this change.';
  } finally {
    saving.value = false;
  }
}

async function removeEvent(event) {
  if (
    !(await confirm({
      title: 'Delete investment event?',
      message:
        'Its cash record and any linked reinvestment will also be removed. Later sales will be checked.',
      confirmLabel: 'Delete',
      danger: true,
    }))
  )
    return;
  try {
    await api.investments.removeEvent(id.value, event.id);
    await load();
  } catch (cause) {
    error.value = cause.message || 'Unable to delete event.';
  }
}

async function removeValuation(item) {
  if (
    !(await confirm({
      title: 'Delete valuation?',
      message: 'This dated valuation will be removed.',
      confirmLabel: 'Delete',
      danger: true,
    }))
  )
    return;
  try {
    await api.investments.removeValuation(id.value, item.id);
    await load();
  } catch (cause) {
    error.value = cause.message || 'Unable to delete valuation.';
  }
}
</script>

<template>
  <section class="investment-detail" data-view="investment-detail">
    <p v-if="loading" aria-live="polite">Loading investment…</p>
    <div v-else-if="error" role="alert" class="error-state">
      {{ error }} <Button variant="secondary" @click="load">Retry</Button>
    </div>
    <Card v-else-if="notFound" title="Holding not found">
      <p>This investment could not be found.</p>
      <RouterLink to="/investments">Return to investments</RouterLink>
    </Card>
    <template v-else-if="holding">
      <header class="detail-header">
        <div>
          <RouterLink to="/investments">Investments</RouterLink>
          <h1>
            {{ holding.name }} <span class="muted">{{ holding.symbol }}</span>
          </h1>
          <p>
            {{ holding.institution || 'Institution unavailable' }} ·
            {{ holding.productType || holding.assetClass }} ·
            {{ holding.accountName || 'Account unavailable' }} ·
            {{ holding.currency }}
          </p>
          <p v-if="archived">
            <Badge tone="neutral">Archived {{ holding.archivedAt }}</Badge>
          </p>
          <p>
            Current quantity: <strong>{{ currentQuantity }}</strong>
          </p>
        </div>
        <div v-if="!archived" class="actions">
          <Button @click="openDialog('buy')">Record purchase</Button>
          <Button @click="openDialog('income')">Record dividend</Button>
          <Button variant="secondary" @click="openDialog('sell')">
            Sell
          </Button>
        </div>
      </header>

      <div class="as-of">
        <DateInput v-model="asOf" label="Valuation as of" :max="today" />
        <Badge
          :tone="basisLabel === 'actual' ? 'success' : 'warning'"
          data-valuation-basis
        >
          {{ basisLabel }}
        </Badge>
      </div>
      <Card title="Valuation summary">
        <dl class="metrics">
          <div>
            <dt>Gross value</dt>
            <dd>{{ amount(calculation.grossMinor) }}</dd>
          </div>
          <div>
            <dt>Accrued income</dt>
            <dd>{{ amount(holding.income?.grossMinor) }}</dd>
          </div>
          <div>
            <dt>Deductions</dt>
            <dd>{{ amount(calculation.deductionsMinor) }}</dd>
          </div>
          <div>
            <dt>Net value</dt>
            <dd>{{ amount(calculation.netMinor) }}</dd>
          </div>
          <div>
            <dt>Income</dt>
            <dd>{{ amount(holding.income?.netMinor) }}</dd>
          </div>
          <div>
            <dt>Remaining cost</dt>
            <dd>{{ amount(holding.remainingCostMinor) }}</dd>
          </div>
          <div>
            <dt>Realized gain</dt>
            <dd>{{ amount(holding.realizedGainMinor) }}</dd>
          </div>
          <div>
            <dt>Unrealized gain</dt>
            <dd>{{ amount(holding.unrealizedGainMinor) }}</dd>
          </div>
        </dl>
        <p>As of {{ holding.asOf }}</p>
        <ul
          v-if="calculation.warnings?.length"
          class="warnings"
          aria-label="Valuation warnings"
        >
          <li v-for="warning in calculation.warnings" :key="warning">
            {{ warning }}
          </li>
        </ul>
        <ul v-if="calculation.assumptions?.length">
          <li v-for="assumption in calculation.assumptions" :key="assumption">
            {{ assumption }}
          </li>
        </ul>
        <details>
          <summary>Calculation details</summary>
          <p>Version: {{ calculation.calculationVersion || 'Unavailable' }}</p>
          <ul>
            <li v-for="line in calculation.explanation" :key="line">
              {{ line }}
            </li>
          </ul>
        </details>
      </Card>

      <Card title="Product terms">
        <div class="metrics">
          <p>Issuer: {{ holding.issuer || 'Not specified' }}</p>
          <p>Custodian: {{ holding.custodian || 'Not specified' }}</p>
          <p>Rate: {{ holding.terms?.annualRate ?? 'Not specified' }}</p>
          <p>Index: {{ holding.terms?.index ?? 'Not specified' }}</p>
          <p>
            Multiplier / spread: {{ holding.terms?.indexMultiplier ?? '—' }} /
            {{ holding.terms?.spread ?? '—' }}
          </p>
          <p>Day count: {{ holding.terms?.dayCount ?? 'Not specified' }}</p>
          <p>Maturity: {{ holding.terms?.maturityDate || 'Open-ended' }}</p>
          <p>Liquidity: {{ holding.terms?.liquidity || 'Not specified' }}</p>
          <p>Tax mode: {{ holding.terms?.taxMode ?? 'Not specified' }}</p>
        </div>
        <Button
          v-if="!archived"
          variant="secondary"
          @click="openDialog('terms')"
        >
          Edit terms
        </Button>
      </Card>

      <Card
        title="Value history"
        subtitle="Monthly values for the 12 months through the selected date"
      >
        <LineChart
          :points="historyPoints"
          :currency="holding.currency"
          :locale="app.locale"
          label="Investment value history"
        />
        <p v-if="historyPoints.length === 0">No history is available.</p>
        <div class="basis-list" aria-label="History valuation basis">
          <span v-for="point in history" :key="point.date"
            >{{ point.date }}: {{ point.basis
            }}<template v-if="point.valueMinor !== null"
              >, {{ amount(point.valueMinor) }}</template
            ></span
          >
        </div>
      </Card>

      <Card title="FIFO cost and lots">
        <p>
          Sales consume the oldest available lots first. Purchase fees are
          included in cost, and sale fees reduce proceeds. Legacy opening
          positions use their recorded average cost.
        </p>
        <p v-if="!holding.lots?.length">No lots recorded.</p>
        <div v-else class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date acquired</th>
                <th>Source</th>
                <th>Remaining quantity</th>
                <th>Cost basis</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="lot in holding.lots" :key="lot.id">
                <td>{{ lot.acquiredDate }}</td>
                <td>{{ lot.opening ? 'Opening position' : 'Purchase' }}</td>
                <td>{{ lot.quantity }}</td>
                <td>{{ amount(lot.costMinor) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Purchases, sales and dividends">
        <p v-if="!holding.events?.length">No events recorded.</p>
        <div v-else class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Quantity</th>
                <th>Amount</th>
                <th>Fee</th>
                <th>Tax</th>
                <th>Withholding</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="event in holding.events" :key="event.id">
                <td>{{ event.date }}</td>
                <td>{{ event.type }}</td>
                <td>{{ event.quantity ?? '—' }}</td>
                <td>{{ amount(event.amountMinor) }}</td>
                <td>{{ amount(event.feeMinor) }}</td>
                <td>{{ amount(event.taxMinor) }}</td>
                <td>{{ amount(event.withholdingMinor) }}</td>
                <td>
                  <template v-if="event.managedCash">
                    <Button
                      variant="ghost"
                      @click="openDialog('edit-event', event)"
                    >
                      Edit
                    </Button>
                    <Button variant="ghost" @click="removeEvent(event)">
                      Delete
                    </Button>
                  </template>
                  <span v-else>—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Dated valuations">
        <Button v-if="!archived" @click="openDialog('valuation')">
          Add valuation
        </Button>
        <p v-if="!valuations.length">No dated valuations.</p>
        <div v-else class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Value</th>
                <th>Source</th>
                <th>Note</th>
                <th v-if="!archived">Actions</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in valuations" :key="item.id">
                <td>{{ item.date }}</td>
                <td>{{ amount(item.valueMinor) }}</td>
                <td>{{ item.source }}</td>
                <td>{{ item.note || '—' }}</td>
                <td v-if="!archived">
                  <Button
                    variant="ghost"
                    @click="openDialog('valuation', item)"
                  >
                    Edit
                  </Button>
                  <Button variant="ghost" @click="removeValuation(item)">
                    Delete
                  </Button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
      <p v-if="!holding.income?.netMinor" class="muted">No income recorded.</p>

      <Modal
        :open="Boolean(dialog)"
        :title="
          dialog === 'terms'
            ? 'Edit product terms'
            : dialog === 'valuation'
              ? editingValuationId
                ? 'Edit valuation'
                : 'Add valuation'
              : dialog === 'buy'
                ? 'Record purchase'
                : dialog === 'income'
                  ? 'Record dividend'
                  : dialog === 'edit-event'
                    ? 'Edit investment event'
                    : 'Record sale'
        "
        @close="dialog = ''"
      >
        <form class="form-grid" @submit.prevent="save">
          <template v-if="dialog === 'terms'">
            <label
              >Annual rate<input
                v-model="form.annualRate"
                aria-label="Annual rate" /></label
            ><label
              >Index<input v-model="form.index" aria-label="Index" /></label
            ><label
              >Index multiplier<input
                v-model="form.indexMultiplier"
                aria-label="Index multiplier" /></label
            ><label
              >Spread<input v-model="form.spread" aria-label="Spread" /></label
            ><label
              >Day count<select v-model="form.dayCount" aria-label="Day count">
                <option>252</option>
                <option>365</option>
                <option>360</option>
                <option>actual</option>
              </select></label
            ><label
              >Maturity date<input
                v-model="form.maturityDate"
                type="date"
                aria-label="Maturity date" /></label
            ><label
              >Liquidity<input
                v-model="form.liquidity"
                aria-label="Liquidity" /></label
            ><label
              >Tax mode<select v-model="form.taxMode" aria-label="Tax mode">
                <option>none</option>
                <option>exempt</option>
                <option>fixed-rate</option>
                <option>rule</option>
                <option>manual</option>
              </select></label
            >
          </template>
          <template v-else>
            <DateInput v-model="form.date" label="Date" :max="today" />
            <template v-if="dialog === 'valuation'">
              <AmountInput
                v-model="form.amount"
                :currency="holding.currency"
                label="Valuation amount"
              /><label
                >Source<select v-model="form.source" aria-label="Source">
                  <option>manual</option>
                  <option>quoted</option>
                  <option>estimated</option>
                </select></label
              ><label
                >Note<input v-model="form.note" aria-label="Note"
              /></label>
            </template>
            <template v-else>
              <label
                v-if="
                  dialog !== 'income' &&
                  !(dialog === 'edit-event' && editingEvent?.type === 'income')
                "
                >Quantity<input
                  v-model="form.quantity"
                  inputmode="decimal"
                  aria-label="Quantity" /></label
              ><AmountInput
                v-if="
                  dialog === 'income' ||
                  (dialog === 'edit-event' && editingEvent?.type === 'income')
                "
                v-model="form.amount"
                :currency="holding.currency"
                label="Gross dividend"
              /><AmountInput
                v-if="
                  ['buy', 'sell', 'redeem'].includes(dialog) ||
                  (dialog === 'edit-event' && editingEvent?.type !== 'income')
                "
                v-model="form.price"
                :currency="holding.currency"
                label="Price per unit"
              /><AmountInput
                v-if="
                  dialog !== 'income' &&
                  !(dialog === 'edit-event' && editingEvent?.type === 'income')
                "
                v-model="form.fee"
                :currency="holding.currency"
                label="Fee"
              /><AmountInput
                v-if="
                  dialog === 'income' ||
                  (dialog === 'edit-event' && editingEvent?.type === 'income')
                "
                v-model="form.withholding"
                :currency="holding.currency"
                label="Withholding"
              />
              <label v-if="dialog === 'income'">
                <input v-model="form.reinvest" type="checkbox" /> Reinvest
                dividend
              </label>
              <template v-if="dialog === 'income' && form.reinvest">
                <label
                  >Reinvestment quantity<input
                    v-model="form.reinvestQuantity"
                    aria-label="Reinvestment quantity"
                    inputmode="decimal"
                /></label>
                <AmountInput
                  v-model="form.reinvestPrice"
                  :currency="holding.currency"
                  label="Reinvestment price per unit"
                />
              </template>
            </template>
          </template>
          <label v-if="dialog !== 'terms' && dialog !== 'valuation'">
            Note<input v-model="form.note" aria-label="Note" />
          </label>
          <p v-if="formError" role="alert">{{ formError }}</p>
        </form>
        <template #footer>
          <Button variant="ghost" @click="dialog = ''">Cancel</Button
          ><Button variant="primary" :disabled="saving" @click="save">
            {{ saving ? 'Saving…' : 'Save' }}
          </Button>
        </template>
      </Modal>
    </template>
  </section>
</template>

<style scoped>
.investment-detail {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: 100%;
  max-width: var(--layout-content-max);
  padding: var(--layout-gutter);
  margin: 0 auto;
}
.detail-header,
.as-of,
.actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  flex-wrap: wrap;
}
.detail-header h1 {
  margin: 0.4rem 0;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: var(--space-3);
}
.metrics div {
  padding: var(--space-2);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}
dt {
  color: var(--text-muted);
  font-size: 12px;
}
dd {
  margin: 0.3rem 0 0;
  font-weight: 600;
}
.warnings,
.error-state {
  color: var(--danger);
}
.basis-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  font-size: 12px;
  color: var(--text-muted);
}
.table-wrap {
  overflow-x: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
}
th,
td {
  text-align: left;
  padding: var(--space-2);
  border-bottom: 1px solid var(--border);
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: var(--space-3);
}
.form-grid label {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: 12px;
  font-weight: 600;
}
</style>
