<script setup>
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { registerEntryDraftGuard } from '../../api/book-scope.js';
import Modal from '../../components/ui/Modal.vue';
import Button from '../../components/ui/Button.vue';
import api from '../../api/index.js';
import { decimal, localDate, minor, money } from './format.js';

const props = defineProps({
  business: { type: Object, default: null },
  currency: { type: String, default: '' },
  kind: { type: String, default: '' },
  initial: { type: Object, default: null },
  opening: Boolean,
  busy: Boolean,
  serverError: { type: String, default: '' },
});
const emit = defineEmits(['close', 'save']);
const b = props.business;
const original = props.initial;
const kind = props.kind;
const lastStream = [...(b.documents ?? [])]
  .reverse()
  .find(
    (document) =>
      ['sale', 'daily'].includes(document.kind) &&
      document.status === 'posted' &&
      b.streams.some(
        (stream) => stream.id === document.streamId && stream.active,
      ),
  )?.streamId;
const line = () => ({
  description: '',
  itemId: '',
  quantity: '1',
  unitPrice: '0',
  discount: '0',
  taxable: false,
});
const form = reactive({
  date: original?.date ?? (props.opening ? b.openingDate : localDate()),
  dueDate: original?.dueDate ?? (props.opening ? b.openingDate : localDate()),
  contactId: original?.contactId ?? '',
  streamId: original?.streamId ?? lastStream ?? 'main',
  reference: original?.reference ?? '',
  accountId: original?.accountId ?? 'cash',
  categoryId: original?.categoryId ?? 'expense',
  fields: { ...original?.fields },
  lines: original?.lines?.map((l) => ({
    ...l,
    unitPrice: decimal(l.unitPrice, props.currency),
    discount: decimal(l.discount, props.currency),
  })) ?? [line()],
  tenders: original?.tenders?.length
    ? original.tenders.map((t) => ({
        accountId: t.accountId,
        amount: decimal(t.amount, props.currency),
        change: decimal(t.change, props.currency),
      }))
    : [{ accountId: 'cash', amount: '', change: '0' }],
  gross: decimal(original?.breakdown?.gross ?? 0, props.currency),
  discounts: decimal(original?.breakdown?.discounts ?? 0, props.currency),
  returns: decimal(original?.breakdown?.returns ?? 0, props.currency),
  tax: decimal(original?.breakdown?.tax ?? 0, props.currency),
  adjustment: decimal(original?.adjustment ?? 0, props.currency),
  reason: original?.reason ?? '',
  frequency: original?.frequency ?? 'monthly',
});
const dirty = ref(false);
watch(
  form,
  () => {
    dirty.value = true;
  },
  { deep: true },
);
function canLeave() {
  return !dirty.value || window.confirm('Discard this unsaved draft?');
}
const unregister = registerEntryDraftGuard(canLeave);
onBeforeUnmount(unregister);
onBeforeRouteLeave(() => canLeave());
function close() {
  if (canLeave()) emit('close');
}
const error = ref('');
const preview = ref(null);
const loading = ref(false);
const financial = b.accounts.filter(
  (a) => a.active && ['cash', 'bank', 'clearing'].includes(a.role),
);
const categories = b.accounts.filter(
  (a) => a.active && (a.type === 'expense' || a.role === 'inventory'),
);
const scope = {
  sale: 'sales',
  daily: 'daily',
  invoice: 'invoices',
  bill: 'bills',
  expense: 'bills',
  recurring: 'bills',
}[kind];
const definitions =
  b.fieldHistory.find((h) => h.version === original?.fieldVersion)?.fields ??
  b.fields;
const fields = definitions.filter((f) => f.scope === scope && !f.retired);
const isSale = ['sale', 'daily'].includes(kind);
const hasContact = ['invoice', 'bill', 'expense', 'recurring'].includes(kind);
const estimate = computed(() => {
  try {
    if (kind === 'daily')
      return (
        minor(form.gross, props.currency) -
        minor(form.discounts, props.currency) -
        minor(form.returns, props.currency) +
        minor(form.tax, props.currency)
      );
    return form.lines.reduce((total, l) => {
      const net =
        Math.round(Number(l.quantity) * minor(l.unitPrice, props.currency)) -
        minor(l.discount || '0', props.currency);
      const rate = l.taxable ? (b.tax?.basisPoints ?? 0) : 0;
      return (
        total + net + (b.tax?.inclusive ? 0 : Math.round((net * rate) / 10000))
      );
    }, 0);
  } catch {
    return 0;
  }
});
function selectItem(l) {
  const item = b.items.find((i) => i.id === l.itemId);
  if (item) {
    l.description = item.name;
    l.unitPrice = decimal(item.price, props.currency);
  }
}
function payload() {
  const amount = (v) => minor(v || '0', props.currency);
  const values = {};
  for (const f of fields) {
    const v = form.fields[f.id];
    if (v !== '' && v !== undefined && v !== null)
      values[f.id] = f.type === 'integer' ? Number(v) : v;
  }
  return {
    ...(original ? { id: original.id, revision: original.revision } : {}),
    kind,
    date: form.date,
    dueDate: form.dueDate,
    contactId: form.contactId || null,
    streamId: form.streamId,
    reference: form.reference,
    accountId: form.accountId,
    categoryId: form.categoryId,
    fields: values,
    reason: form.reason,
    lines:
      kind === 'daily'
        ? []
        : form.lines.map((l) => ({
            description: l.description,
            itemId: l.itemId || null,
            quantity: l.quantity,
            unitPrice: amount(l.unitPrice),
            discount: amount(l.discount),
            taxable: l.taxable,
          })),
    tenders: isSale
      ? form.tenders.map((t) => ({
          accountId: t.accountId,
          amount: t.amount ? amount(t.amount) : estimate.value,
          change: amount(t.change),
        }))
      : [],
    breakdown:
      kind === 'daily'
        ? {
            gross: amount(form.gross),
            discounts: amount(form.discounts),
            returns: amount(form.returns),
            tax: amount(form.tax),
          }
        : undefined,
    adjustment: kind === 'daily' ? amount(form.adjustment) : 0,
    frequency: form.frequency ?? 'monthly',
  };
}
async function showPreview() {
  error.value = '';
  loading.value = true;
  try {
    const action = props.opening ? 'openingDocument' : 'post';
    preview.value = await api.business.preview({ action, input: payload() });
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
function save(action, reset = false) {
  error.value = '';
  try {
    emit('save', { action, input: payload(), reset });
  } catch (e) {
    error.value = e.message;
  }
}
defineExpose({
  showError: (message) => {
    error.value = message;
  },
});
</script>

<template>
  <Modal
    open
    :title="opening ? 'Opening ' + kind : 'New ' + kind"
    size="lg"
    @close="close"
  >
    <form
      class="editor"
      @submit.prevent="
        save(
          opening
            ? 'openingDocument'
            : kind === 'recurring'
              ? 'recurring'
              : 'post',
        )
      "
    >
      <div class="grid">
        <label
          >Date
          <input v-model="form.date" type="date" required :disabled="opening"
        /></label>
        <label v-if="['invoice', 'bill'].includes(kind)"
          >Due date <input v-model="form.dueDate" type="date" required
        /></label>
        <label v-if="hasContact || kind === 'sale'"
          >Contact
          <select v-model="form.contactId" :required="hasContact">
            <option value="">Choose contact</option>
            <option
              v-for="c in b.contacts.filter((x) => x.active)"
              :key="c.id"
              :value="c.id"
            >
              {{ c.name }}
            </option>
          </select>
        </label>
        <label v-if="isSale"
          >Sales stream
          <select v-model="form.streamId">
            <option
              v-for="s in b.streams.filter((x) => x.active)"
              :key="s.id"
              :value="s.id"
            >
              {{ s.name }}
            </option>
          </select></label
        >
        <label
          >Reference <input v-model="form.reference" maxlength="120"
        /></label>
        <label v-if="['bill', 'expense', 'recurring'].includes(kind)"
          >Category
          <select v-model="form.categoryId">
            <option v-for="a in categories" :key="a.id" :value="a.id">
              {{ a.name }}
            </option>
          </select></label
        >
        <label v-if="kind === 'expense'"
          >Paid from
          <select v-model="form.accountId">
            <option
              v-for="a in financial.filter((x) => x.role !== 'clearing')"
              :key="a.id"
              :value="a.id"
            >
              {{ a.name }}
            </option>
          </select></label
        >
        <label v-if="kind === 'recurring'"
          >Frequency
          <select v-model="form.frequency">
            <option>monthly</option>
            <option>weekly</option>
            <option>yearly</option>
          </select></label
        >
      </div>
      <fieldset v-if="kind === 'daily'">
        <legend>Daily totals · {{ currency }}</legend>
        <p>
          Enter gross sales before discounts, returns and tax. Tax is entered
          separately.
        </p>
        <div class="grid">
          <label
            v-for="[key, label] in [
              ['gross', 'Gross sales'],
              ['discounts', 'Discounts'],
              ['returns', 'Returns'],
              ['tax', 'Tax collected'],
              ['adjustment', 'Cash over (+) or short (−)'],
            ]"
            :key="key"
            >{{ label }}
            <input v-model="form[key]" inputmode="decimal" required
          /></label>
          <label>Adjustment reason <input v-model="form.reason" /></label>
        </div>
      </fieldset>
      <fieldset v-else>
        <legend>Line items · {{ currency }}</legend>
        <div v-for="(l, index) in form.lines" :key="index" class="line">
          <div class="grid">
            <label v-if="b.items.length"
              >Item
              <select v-model="l.itemId" @change="selectItem(l)">
                <option value="">Custom line</option>
                <option
                  v-for="i in b.items.filter((x) => x.active)"
                  :key="i.id"
                  :value="i.id"
                >
                  {{ i.name }}
                </option>
              </select></label
            >
            <label
              >Description
              <input v-model="l.description" required maxlength="120"
            /></label>
            <label
              >Quantity
              <input v-model="l.quantity" inputmode="decimal" required
            /></label>
            <label
              >Unit price
              <input v-model="l.unitPrice" inputmode="decimal" required
            /></label>
            <label
              >Discount amount <input v-model="l.discount" inputmode="decimal"
            /></label>
            <label
              v-if="
                b.capabilities.includes('tax') &&
                ['sale', 'invoice'].includes(kind)
              "
              ><input v-model="l.taxable" type="checkbox" /> Taxable</label
            >
          </div>
          <Button
            v-if="form.lines.length > 1"
            size="sm"
            label="Remove line"
            @click="form.lines.splice(index, 1)"
          />
        </div>
        <Button size="sm" label="Add line" @click="form.lines.push(line())" />
      </fieldset>
      <fieldset v-if="isSale">
        <legend>Payment methods</legend>
        <div v-for="(t, index) in form.tenders" :key="index" class="grid">
          <label
            >Account
            <select v-model="t.accountId">
              <option v-for="a in financial" :key="a.id" :value="a.id">
                {{ a.name }}
              </option>
            </select></label
          >
          <label
            >Amount received
            <input
              v-model="t.amount"
              inputmode="decimal"
              :placeholder="
                form.tenders.length === 1 ? 'Exact total' : 'Required'
              "
          /></label>
          <label
            >Cash change <input v-model="t.change" inputmode="decimal"
          /></label>
          <Button
            v-if="form.tenders.length > 1"
            size="sm"
            label="Remove tender"
            @click="form.tenders.splice(index, 1)"
          />
        </div>
        <Button
          size="sm"
          label="Add tender"
          @click="
            form.tenders.push({
              accountId: 'clearing',
              amount: '',
              change: '0',
            })
          "
        />
      </fieldset>
      <fieldset v-if="fields.length">
        <legend>Business fields</legend>
        <div class="grid">
          <label v-for="f in fields" :key="f.id"
            >{{ f.label }}{{ f.required ? ' *' : '' }}
            <select v-if="f.type === 'select'" v-model="form.fields[f.id]">
              <option value="">Choose</option>
              <option
                v-for="o in f.options.filter((x) => !x.retired)"
                :key="o.id"
                :value="o.id"
              >
                {{ o.label }}
              </option>
            </select>
            <input
              v-else-if="f.type === 'boolean'"
              v-model="form.fields[f.id]"
              type="checkbox"
            />
            <input
              v-else
              v-model="form.fields[f.id]"
              :type="f.type === 'date' ? 'date' : 'text'"
              :required="f.required"
            />
          </label>
        </div>
      </fieldset>
      <p>
        Estimated total <strong>{{ money(estimate, currency) }}</strong>
      </p>
      <div v-if="preview" class="preview">
        <h3>Journal preview</h3>
        <div v-for="entry in preview.entries" :key="entry.id">
          <p v-for="(l, i) in entry.lines" :key="i">
            {{ b.accounts.find((a) => a.id === l.accountId)?.name }} ·
            {{ l.debit ? 'Debit' : 'Credit' }}
            {{ money(l.debit || l.credit, currency) }}
          </p>
        </div>
      </div>
      <p v-if="error || serverError" role="alert" class="error">
        {{ error || serverError }}
      </p>
      <div class="actions">
        <Button
          v-if="kind !== 'recurring'"
          :disabled="loading || busy"
          label="Preview posting"
          @click="showPreview"
        />
        <Button
          v-if="!opening && kind !== 'recurring'"
          :disabled="busy"
          label="Save draft"
          @click="save('draft')"
        />
        <Button
          type="submit"
          variant="primary"
          :disabled="busy"
          :label="
            opening
              ? 'Post opening'
              : kind === 'recurring'
                ? 'Save template'
                : 'Post'
          "
        />
        <Button
          v-if="kind === 'sale' && !original"
          :disabled="busy"
          label="Post and next sale"
          @click="save('post', true)"
        />
      </div>
    </form>
  </Modal>
</template>
<style scoped>
.editor,
fieldset {
  display: grid;
  gap: 12px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  gap: 12px;
}
label {
  display: grid;
  gap: 4px;
  font-size: 13px;
}
input,
select {
  min-width: 0;
  padding: 8px;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 5px;
}
fieldset,
.line,
.preview {
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 12px;
}
.line,
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.line .grid {
  width: 100%;
}
.error {
  color: var(--danger);
}
</style>
