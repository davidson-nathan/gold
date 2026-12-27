<script setup>
import { reactive, ref } from 'vue';
import Modal from '../../components/ui/Modal.vue';
import Button from '../../components/ui/Button.vue';
import api from '../../api/index.js';
import { minor, money } from './format.js';

const props = defineProps({
  business: { type: Object, required: true },
  document: { type: Object, required: true },
  currency: { type: String, required: true },
  busy: Boolean,
  serverError: { type: String, default: '' },
});
const emit = defineEmits(['close', 'save']);
const rows = reactive([
  {
    description: '',
    quantity: '1',
    price: '0',
    accountId: 'cash',
    itemId: '',
    taxable: false,
    fields: {},
  },
]);
const reason = ref('');
function selectItem(row) {
  const item = props.business.items.find((i) => i.id === row.itemId);
  if (item) {
    row.description = item.name;
    row.price = String(item.price / (props.currency === 'JPY' ? 1 : 100));
  }
}
function total(row) {
  const value = Math.round(
    Number(row.quantity) * minor(row.price, props.currency),
  );
  const tax = props.business.tax;
  if (!row.taxable || !tax || tax.inclusive) return value;
  return (
    value + Number((BigInt(value) * BigInt(tax.basisPoints) + 5000n) / 10000n)
  );
}
const error = ref('');
const preview = ref(null);
function payload() {
  const replacements = rows.map((r) => {
    const price = minor(r.price, props.currency);
    const fields = Object.fromEntries(
      Object.entries(r.fields ?? {})
        .filter(([, v]) => v !== '' && v !== undefined)
        .map(([k, v]) => [
          k,
          props.business.fields.find((f) => f.id === k)?.type === 'integer'
            ? Number(v)
            : v,
        ]),
    );
    return {
      kind: 'sale',
      fields,
      lines: [
        {
          description: r.description,
          quantity: r.quantity,
          unitPrice: price,
          itemId: r.itemId || null,
          taxable: r.taxable,
        },
      ],
      tenders: [{ accountId: r.accountId, amount: total(r) }],
    };
  });
  return { documentId: props.document.id, reason: reason.value, replacements };
}
async function showPreview() {
  error.value = '';
  try {
    preview.value = await api.business.preview({
      action: 'replaceCoverage',
      input: payload(),
    });
  } catch (e) {
    error.value = e.message;
  }
}
function submit() {
  try {
    emit('save', { action: 'replaceCoverage', input: payload() });
  } catch (e) {
    error.value = e.message;
  }
}
</script>
<template>
  <Modal open title="Replace sales coverage" size="lg" @close="emit('close')">
    <form class="editor" @submit.prevent="submit">
      <p>
        All posted sales for this stream and date will be reversed together.
        Review the replacement sales before posting.
      </p>
      <label>Correction reason <input v-model="reason" required /></label>
      <fieldset v-for="(row, i) in rows" :key="i">
        <legend>Sale {{ i + 1 }}</legend>
        <label v-if="business.items.length"
          >Item
          <select v-model="row.itemId" @change="selectItem(row)">
            <option value="">Custom</option>
            <option
              v-for="item in business.items.filter((x) => x.active)"
              :key="item.id"
              :value="item.id"
            >
              {{ item.name }}
            </option>
          </select>
        </label>
        <label>Description <input v-model="row.description" required /></label>
        <label>Quantity <input v-model="row.quantity" required /></label>
        <label>Unit price <input v-model="row.price" required /></label>
        <label
          >Payment account
          <select v-model="row.accountId">
            <option
              v-for="a in business.accounts.filter((x) =>
                ['cash', 'bank', 'clearing'].includes(x.role),
              )"
              :key="a.id"
              :value="a.id"
            >
              {{ a.name }}
            </option>
          </select></label
        >
        <label v-if="business.capabilities.includes('tax')"
          ><input v-model="row.taxable" type="checkbox" /> Taxable</label
        >
        <label
          v-for="field in business.fields.filter(
            (f) => f.scope === 'sales' && !f.retired,
          )"
          :key="field.id"
          >{{ field.label }}
          <select v-if="field.type === 'select'" v-model="row.fields[field.id]">
            <option value="">Choose</option>
            <option
              v-for="o in field.options.filter((x) => !x.retired)"
              :key="o.id"
              :value="o.id"
            >
              {{ o.label }}
            </option>
          </select>
          <input
            v-else-if="field.type === 'boolean'"
            v-model="row.fields[field.id]"
            type="checkbox"
          />
          <input
            v-else
            v-model="row.fields[field.id]"
            :type="field.type === 'date' ? 'date' : 'text'"
          />
        </label>
        <Button
          v-if="rows.length > 1"
          label="Remove sale"
          @click="rows.splice(i, 1)"
        />
      </fieldset>
      <Button
        label="Add sale"
        @click="
          rows.push({
            description: '',
            quantity: '1',
            price: '0',
            accountId: 'cash',
            itemId: '',
            taxable: false,
            fields: {},
          })
        "
      />
      <Button label="Preview correction" @click="showPreview" />
      <div v-if="preview">
        <h3>Journal preview</h3>
        <div v-for="entry in preview.entries" :key="entry.id">
          <p v-for="(line, i) in entry.lines" :key="i">
            {{ business.accounts.find((a) => a.id === line.accountId)?.name }} ·
            {{ line.debit ? 'Debit' : 'Credit' }}
            {{ money(line.debit || line.credit, currency) }}
          </p>
        </div>
      </div>
      <p v-if="error || serverError" role="alert">{{ error || serverError }}</p>
      <Button
        type="submit"
        variant="primary"
        :disabled="busy"
        label="Reverse and replace"
      />
    </form>
  </Modal>
</template>
<style scoped>
.editor,
label,
fieldset {
  display: grid;
  gap: 8px;
}
.editor {
  gap: 14px;
}
input,
select,
fieldset {
  padding: 8px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
}
</style>
