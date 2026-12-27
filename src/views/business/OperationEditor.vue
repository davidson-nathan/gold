<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import Modal from '../../components/ui/Modal.vue';
import Button from '../../components/ui/Button.vue';
import api from '../../api/index.js';
import { decimal, localDate, minor, money } from './format.js';

const props = defineProps({
  business: { type: Object, default: null },
  currency: { type: String, default: '' },
  action: { type: String, default: '' },
  collection: { type: String, default: '' },
  busy: Boolean,
  serverError: { type: String, default: '' },
});
const emit = defineEmits(['close', 'save']);
const b = props.business;
const action = props.action;
const collection = props.collection;
const form = reactive({
  date: localDate(),
  end: localDate(),
  start: localDate().slice(0, 7) + '-01',
  name: '',
  code: '',
  type: 'expense',
  kind: 'customer',
  active: true,
  price: '0',
  accountId: 'cash',
  fromId: 'cash',
  toId: 'bank',
  amount: '',
  fee: '0',
  reason: '',
  direction: action === 'owner' ? 'funding' : 'over',
  contactId: '',
  documentId: '',
  id: '',
  quantity: '0',
  unitCost: '0',
  value: '',
  templateId: b.templateId,
  typeName:
    b.typeName ??
    {
      general: 'General business',
      retail: 'Retail shop',
      services: 'Services',
      food: 'Food service',
    }[b.templateId] ??
    '',
  financialYearStart: b.financialYearStart,
  openingDate: b.openingDate,
  capabilities: [...b.capabilities],
  applyTemplateDefaults: false,
  templateFieldIds: [],
  taxEnabled: Boolean(b.tax),
  rate: String((b.tax?.basisPoints ?? 0) / 100),
  taxCode: b.tax?.code ?? 'Standard',
  deposit: '0',
  bankId: 'bank',
  inclusive: b.tax?.inclusive ?? false,
  tracked: false,
  parentId: '',
  role: '',
  scope: 'sales',
  fieldType: 'text',
  label: '',
  required: false,
  retired: false,
  options: '',
  opening: '0',
  counted: '0',
  streamId: 'main',
  referenceFields: {},
  closing: '0',
  lines: [],
  acknowledgeDrafts: false,
  paymentId: '',
});
const error = ref('');
const preview = ref(null);
const previewBusy = ref(false);
const templates = ref([]);
const selectedTemplate = computed(() =>
  templates.value.find((template) => template.id === form.templateId),
);
const missingTemplateFields = computed(() =>
  (selectedTemplate.value?.fields ?? []).filter(
    (field) => !b.fields.some((existing) => existing.id === field.key),
  ),
);
watch(
  () => form.templateId,
  () => {
    form.templateFieldIds = [];
  },
);
onMounted(async () => {
  if (action !== 'settings') return;
  try {
    templates.value = await api.business.templates();
  } catch (e) {
    error.value = e.message;
  }
});
const selected = computed(() =>
  b[action === 'field' ? 'fields' : collection]?.find((x) => x.id === form.id),
);
const canPreview = [
  'opening',
  'openingStock',
  'stockCount',
  'payment',
  'transfer',
  'owner',
  'settlement',
  'adjustment',
  'journalAdjustment',
  'taxRemittance',
  'drawerClose',
  'refund',
  'credit',
  'reverse',
].includes(action);
const entries = (items) =>
  items.map((x) => ({
    id: x.id,
    label:
      x.name ??
      x.label ??
      (x.number ? `#${x.number} · ${x.kind} · ${x.date}` : x.id),
  }));
const choices = (values) => values.map((v) => ({ id: v, label: v }));
const financial = entries(
  b.accounts.filter(
    (a) => a.active && ['cash', 'bank', 'clearing'].includes(a.role),
  ),
);
const cash = entries(
  b.accounts.filter((a) => a.active && ['cash', 'bank'].includes(a.role)),
);
const docs = b.documents.filter(
  (d) => d.status === 'posted' && ['invoice', 'bill'].includes(d.kind),
);
const spec = computed(() => {
  const t = (key, label, type = 'text', options = []) => ({
    key,
    label,
    type,
    options,
  });
  const select = (key, label, options) => t(key, label, 'select', options);
  const day = t('date', 'Accounting date', 'date');
  const amount = t('amount', `Amount (${props.currency})`, 'money');
  const reason = t('reason', 'Reason');
  if (action === 'reference') {
    const fields = [t('name', 'Name')];
    if (collection === 'accounts')
      fields.push(
        t('code', 'Account code'),
        select(
          'type',
          'Account type',
          choices(['asset', 'liability', 'equity', 'revenue', 'expense']),
        ),
        select('parentId', 'Parent account', entries(b.accounts)),
        select(
          'role',
          'Financial role (optional)',
          choices(['cash', 'bank', 'clearing']),
        ),
      );
    if (collection === 'contacts')
      fields.push(
        select('kind', 'Contact type', choices(['customer', 'vendor', 'both'])),
      );
    if (collection === 'items')
      fields.push(
        t('code', 'SKU'),
        t('price', 'Selling price', 'money'),
        t('tracked', 'Track inventory', 'checkbox'),
      );
    return [
      select('id', 'Edit existing', entries(b[collection] ?? [])),
      ...fields,
      t('active', 'Active', 'checkbox'),
    ];
  }
  if (action === 'settings')
    return [
      t('name', 'Business name'),
      t('typeName', 'Business type name'),
      select('templateId', 'Template', [
        { id: 'general', label: 'General business' },
        { id: 'retail', label: 'Retail shop' },
        { id: 'services', label: 'Services' },
        { id: 'food', label: 'Food service' },
      ]),
      t('applyTemplateDefaults', 'Add missing template defaults', 'checkbox'),
      t('financialYearStart', 'Financial year start (MM-DD)'),
      t('openingDate', 'Opening date', 'date'),
      t('inventory', 'Inventory tracking', 'checkbox'),
      t('taxEnabled', 'Tax tracking', 'checkbox'),
      ...(form.taxEnabled
        ? [
            t('rate', 'Tax rate (%)', 'text'),
            t('taxCode', 'Tax code'),
            t('inclusive', 'Prices include tax', 'checkbox'),
          ]
        : []),
    ];
  if (action === 'field')
    return [
      select('id', 'Edit existing', entries(b.fields)),
      t('label', 'Label'),
      select(
        'scope',
        'Scope',
        choices(['sales', 'invoices', 'bills', 'contacts', 'items', 'daily']),
      ),
      select(
        'fieldType',
        'Type',
        choices(['text', 'integer', 'decimal', 'date', 'boolean', 'select']),
      ),
      t('required', 'Required for new records', 'checkbox'),
      t('retired', 'Retired', 'checkbox'),
      ...(form.fieldType === 'select'
        ? [t('options', 'Options, one per line', 'textarea')]
        : []),
    ];
  if (action === 'payment')
    return [
      day,
      select('kind', 'Payment type', choices(['invoice', 'bill'])),
      select('contactId', 'Contact', entries(b.contacts)),
      select('accountId', 'Account', financial),
      amount,
      select(
        'documentId',
        'Allocate to document',
        entries(
          docs.filter(
            (d) => d.kind === form.kind && d.contactId === form.contactId,
          ),
        ),
      ),
    ];
  if (action === 'allocate')
    return [
      day,
      select('paymentId', 'Credit or payment', entries(b.payments)),
      select('documentId', 'Document', entries(docs)),
      amount,
    ];
  if (['refund', 'credit', 'reverse'].includes(action)) {
    const candidates =
      action === 'refund'
        ? b.documents.filter(
            (d) => ['sale', 'daily'].includes(d.kind) && d.status === 'posted',
          )
        : action === 'credit'
          ? docs
          : [
              ...b.documents.filter((d) => d.status === 'posted'),
              ...b.payments,
            ];
    return [
      select(
        action === 'reverse' ? 'id' : 'documentId',
        'Source document',
        entries(candidates),
      ),
      day,
      ...(action !== 'reverse' ? [amount] : []),
      ...(action === 'refund'
        ? [select('accountId', 'Refund from', financial)]
        : []),
      reason,
    ];
  }
  if (action === 'transfer')
    return [
      day,
      select('fromId', 'From', financial),
      select('toId', 'To', financial),
      amount,
      reason,
    ];
  if (action === 'settlement')
    return [day, amount, t('fee', 'Processing fee', 'money'), reason];
  if (action === 'owner' || action === 'adjustment')
    return [
      day,
      select('accountId', 'Account', cash),
      select(
        'direction',
        'Direction',
        choices(
          action === 'owner' ? ['funding', 'withdrawal'] : ['over', 'short'],
        ),
      ),
      amount,
      reason,
    ];
  if (action === 'taxRemittance')
    return [day, select('accountId', 'Paid from', cash), amount, reason];
  if (action === 'journalAdjustment') return [day, reason];
  if (action === 'drawerClose')
    return [
      day,
      select(
        'accountId',
        'Cash drawer',
        entries(b.accounts.filter((a) => a.role === 'cash')),
      ),
      select('streamId', 'Stream', entries(b.streams)),
      t('counted', 'Counted cash', 'money'),
      t('deposit', 'Deposit to bank (optional)', 'money'),
      select(
        'bankId',
        'Deposit account',
        entries(b.accounts.filter((a) => a.role === 'bank')),
      ),
      reason,
    ];
  if (action === 'opening')
    return [
      select('accountId', 'Opening account', financial),
      t('amount', 'Signed opening balance', 'money'),
    ];
  if (action === 'openingStock')
    return [
      select('id', 'Tracked item', entries(b.items.filter((i) => i.tracked))),
      t('quantity', 'Opening quantity'),
      t('value', 'Opening value', 'money'),
    ];
  if (action === 'stockCount')
    return [
      select('id', 'Tracked item', entries(b.items.filter((i) => i.tracked))),
      day,
      t('quantity', 'Counted quantity'),
      t('unitCost', 'Unit cost for surplus', 'money'),
      reason,
    ];
  if (action === 'closePeriod')
    return [
      t('end', 'Close through', 'date'),
      reason,
      t('acknowledgeDrafts', 'Outstanding drafts reviewed', 'checkbox'),
    ];
  if (action === 'reopenDrawer')
    return [
      select(
        'id',
        'Drawer close',
        entries(b.drawerCloses.filter((c) => c.status === 'complete')),
      ),
      reason,
    ];
  if (action === 'reopenPeriod' || action === 'reopenReconciliation')
    return [
      select(
        'id',
        'Session',
        entries(
          action === 'reopenPeriod'
            ? b.locks.filter((x) => x.active)
            : b.reconciliations.filter((x) => x.status === 'complete'),
        ),
      ),
      reason,
    ];
  return [];
});
form.kind = action === 'payment' ? 'invoice' : 'customer';
form.type = collection === 'accounts' ? 'expense' : 'text';
function loadExisting() {
  const x = selected.value;
  if (!x || !['reference', 'field'].includes(action)) return;
  if (action === 'field') {
    Object.assign(form, {
      label: x.label,
      scope: x.scope,
      fieldType: x.type,
      required: x.required,
      retired: x.retired,
      options: (x.options ?? []).map((o) => o.label).join('\n'),
    });
  } else
    Object.assign(form, {
      ...x,
      price: decimal(x.price ?? 0, props.currency),
      code: x.sku ?? x.code ?? '',
      referenceFields: { ...x.fields },
    });
}
async function submit(previewOnly = false) {
  error.value = '';
  preview.value = null;
  try {
    const m = (v) => minor(v || '0', props.currency);
    let input = { ...form };
    if (action === 'reference')
      input = {
        ...input,
        collection,
        price: m(form.price),
        sku: form.code,
        fields: Object.fromEntries(
          Object.entries(form.referenceFields)
            .map(([k, v]) => [
              k,
              b.fields.find((f) => f.id === k)?.type === 'integer'
                ? Number(v)
                : v,
            ])
            .filter(([, v]) => v !== '' && v !== undefined),
        ),
      };
    if (action === 'settings')
      input = {
        name: form.name || b.name,
        typeName: form.typeName,
        templateId: form.templateId,
        applyTemplateDefaults: form.applyTemplateDefaults,
        templateFieldIds: form.templateFieldIds,
        financialYearStart: form.financialYearStart,
        openingDate: form.openingDate,
        capabilities: [
          ...(form.inventory ? ['inventory'] : []),
          ...(form.taxEnabled ? ['tax'] : []),
        ],
        tax: form.taxEnabled
          ? {
              code: form.taxCode,
              basisPoints: Math.round(Number(form.rate) * 100),
              inclusive: form.inclusive,
            }
          : null,
      };
    else if (action === 'field') {
      const old = b.fields.find((f) => f.id === form.id);
      input = {
        id: form.id || undefined,
        label: form.label,
        scope: form.scope,
        type: form.fieldType,
        required: form.required,
        retired: form.retired,
        options:
          form.fieldType === 'select'
            ? form.options
                .split('\n')
                .filter(Boolean)
                .map((label, index) => ({
                  id: old?.options?.[index]?.id ?? crypto.randomUUID(),
                  label,
                  retired: false,
                }))
                .concat(
                  (old?.options ?? [])
                    .slice(form.options.split('\n').filter(Boolean).length)
                    .map((o) => ({ ...o, retired: true })),
                )
            : undefined,
      };
    } else if (action === 'payment')
      input = {
        date: form.date,
        kind: form.kind,
        contactId: form.contactId,
        accountId: form.accountId,
        amount: m(form.amount),
        allocations: form.documentId
          ? [{ documentId: form.documentId, amount: m(form.amount) }]
          : [],
      };
    else if (action === 'journalAdjustment')
      input = {
        date: form.date,
        reason: form.reason,
        lines: form.lines.map((l) => ({
          accountId: l.accountId,
          amount: (l.direction === 'debit' ? 1 : -1) * m(l.amount),
        })),
      };
    else if (action === 'drawerClose')
      input = { ...input, counted: m(form.counted), deposit: m(form.deposit) };
    else if (action === 'opening')
      input = {
        lines: [{ accountId: form.accountId, amount: m(form.amount) }],
      };
    else if (['openingStock', 'stockCount'].includes(action))
      input = {
        ...input,
        itemId: form.id,
        value: m(form.value),
        unitCost: m(form.unitCost),
      };
    else if (action !== 'reference')
      input = { ...input, amount: m(form.amount), fee: m(form.fee) };
    if (previewOnly) {
      previewBusy.value = true;
      preview.value = await api.business.preview({ action, input });
    } else emit('save', { action, input });
  } catch (e) {
    error.value = e.message;
  } finally {
    previewBusy.value = false;
  }
}
if (action === 'settings') form.name = b.name;
form.inventory = b.capabilities.includes('inventory');
</script>

<template>
  <Modal
    open
    :title="
      action === 'reference'
        ? 'Manage ' + collection
        : action.replace(/([A-Z])/g, ' $1')
    "
    @close="emit('close')"
  >
    <form class="editor" @submit.prevent="submit(false)">
      <label v-for="field in spec" :key="field.key"
        >{{ field.label }}
        <select
          v-if="field.type === 'select'"
          v-model="form[field.key]"
          @change="field.key === 'id' && loadExisting()"
        >
          <option value="">
            {{ field.key === 'id' ? 'Create new / choose session' : 'Choose' }}
          </option>
          <option v-for="o in field.options" :key="o.id" :value="o.id">
            {{ o.label }}
          </option>
        </select>
        <textarea
          v-else-if="field.type === 'textarea'"
          v-model="form[field.key]"
        />
        <input
          v-else
          v-model="form[field.key]"
          :type="['money', 'text'].includes(field.type) ? 'text' : field.type"
        />
      </label>
      <fieldset v-if="action === 'settings' && form.applyTemplateDefaults">
        <legend>Template defaults preview</legend>
        <p>
          Suggested capabilities
          {{ selectedTemplate?.capabilities.join(', ') || 'None' }}. Choose
          capabilities above.
        </p>
        <p v-if="!missingTemplateFields.length">No new fields to add.</p>
        <label v-for="field in missingTemplateFields" :key="field.key">
          <input
            v-model="form.templateFieldIds"
            type="checkbox"
            :value="field.key"
          />
          Add {{ field.label }} · {{ field.scope }}
        </label>
      </fieldset>
      <fieldset
        v-if="
          action === 'reference' && ['contacts', 'items'].includes(collection)
        "
      >
        <legend>Business fields</legend>
        <label
          v-for="f in b.fields.filter(
            (x) => x.scope === collection && !x.retired,
          )"
          :key="f.id"
          >{{ f.label }}
          <select
            v-if="f.type === 'select'"
            v-model="form.referenceFields[f.id]"
          >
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
            v-model="form.referenceFields[f.id]"
            type="checkbox"
          />
          <input
            v-else
            v-model="form.referenceFields[f.id]"
            :type="f.type === 'date' ? 'date' : 'text'"
          />
        </label>
      </fieldset>
      <fieldset v-if="action === 'journalAdjustment'">
        <legend>Journal lines</legend>
        <div v-for="(l, i) in form.lines" :key="i">
          <label
            >Account
            <select v-model="l.accountId">
              <option
                v-for="a in b.accounts.filter((x) => x.active)"
                :key="a.id"
                :value="a.id"
              >
                {{ a.name }}
              </option>
            </select></label
          >
          <label
            >Direction
            <select v-model="l.direction">
              <option>debit</option>
              <option>credit</option>
            </select></label
          >
          <label>Amount <input v-model="l.amount" /></label>
          <Button label="Remove line" @click="form.lines.splice(i, 1)" />
        </div>
        <Button
          label="Add line"
          @click="
            form.lines.push({
              accountId: 'expense',
              direction: 'debit',
              amount: '0',
            })
          "
        />
      </fieldset>
      <p v-if="action === 'settings'">
        Changing the template preserves existing accounts, fields and postings.
      </p>
      <p v-if="action === 'field'">
        Existing field types and scopes are fixed. Retire a field to stop using
        it on new records.
      </p>
      <p v-if="action === 'payment' && form.documentId">
        The payment is allocated up to the outstanding balance. Enter a smaller
        amount for a partial payment.
      </p>
      <p v-if="error || serverError" role="alert">{{ error || serverError }}</p>
      <div v-if="preview">
        <h3>Journal preview</h3>
        <p v-if="!preview.entries.length">
          No journal entries will be created.
        </p>
        <div v-for="entry in preview.entries" :key="entry.id">
          <p v-for="(line, index) in entry.lines" :key="index">
            {{ b.accounts.find((a) => a.id === line.accountId)?.name }} ·
            {{ line.debit ? 'Debit' : 'Credit' }}
            {{ money(line.debit || line.credit, currency) }}
          </p>
        </div>
      </div>
      <Button
        v-if="canPreview"
        type="button"
        :disabled="busy || previewBusy"
        label="Preview journal"
        @click="submit(true)"
      />
      <Button type="submit" variant="primary" :disabled="busy" label="Save" />
    </form>
  </Modal>
</template>
<style scoped>
.editor,
label {
  display: grid;
  gap: 8px;
}
.editor {
  gap: 14px;
}
input,
select,
textarea {
  padding: 8px;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 5px;
}
input[type='checkbox'] {
  justify-self: start;
}
</style>
