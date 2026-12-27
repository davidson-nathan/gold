<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  matchEntryAccounts,
  parseEntryTsv,
  parseQuickLine,
} from '../../../server/domain/transaction-entry.js';
import api from '../../api/index.js';
import {
  entrySessions as sessions,
  requestBook,
} from '../../api/book-scope.js';
import { today } from '../../lib/date.js';
import { formatMoney } from '../../lib/format.js';
import { useToast } from '../../composables/useToast.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import Modal from '../ui/Modal.vue';

const props = defineProps({
  mode: { type: String, default: '' },
  accounts: { type: Array, default: () => [] },
  categories: { type: Array, default: () => [] },
  selected: { type: Array, default: () => [] },
  accountId: { type: String, default: '' },
  draft: { type: Object, default: null },
  locale: { type: String, default: 'en-US' },
});
const emit = defineEmits(['close', 'saved']);
const { toast, confirm } = useToast();
const rows = ref([]);
const line = ref('');
const errors = ref([]);
const preview = ref(null);
const busy = ref(false);
const templates = ref([]);
const suggestedPayees = ref([]);
const suggestedAccounts = ref([]);
const templateId = ref('');
const templateName = ref('');
const bulkField = ref('categoryId');
const bulkValue = ref('');
const tagMode = ref('replace');
const requestId = ref('');
const dirty = ref(false);
const book = ref(null);
let initializing = false;

const activeAccounts = computed(() =>
  props.accounts.filter((a) => !a.archived),
);
const quick = computed(() => props.mode === 'quick');
const batch = computed(() => props.mode === 'batch');
const bulk = computed(() => props.mode === 'bulk');
const currency = (row) =>
  props.accounts.find((a) => a.id === row.accountId)?.currency ?? 'USD';
const rowCategories = (row) =>
  props.categories.filter((c) => c.kind === row.kind && !c.archived);
const makeRow = (values = {}) => ({
  key: crypto.randomUUID(),
  date: today(),
  kind: 'expense',
  accountId: props.accountId || sessions.get(requestBook())?.accountId || '',
  payee: '',
  amount: null,
  categoryId: '',
  status: 'cleared',
  note: '',
  tags: '',
  allowDuplicate: false,
  accountTouched: Boolean(props.accountId),
  ...values,
});

watch(
  () => props.mode,
  async (mode) => {
    if (!mode) return;
    initializing = true;
    book.value = requestBook();
    const last = sessions.get(book.value);
    const draft = props.draft;
    rows.value = [
      makeRow({
        date: last?.date ?? today(),
        ...(draft
          ? {
              kind: draft.kind,
              accountId: draft.accountId,
              payee: draft.payee,
              amount: draft.amount,
              categoryId: draft.categoryId ?? '',
              note: draft.note ?? '',
              status: draft.status,
              tags: (draft.tags ?? []).join(', '),
              date: today(),
            }
          : {}),
      }),
    ];
    line.value = '';
    errors.value = [];
    preview.value = null;
    templateId.value = '';
    templateName.value = '';
    bulkField.value = 'categoryId';
    bulkValue.value = '';
    tagMode.value = 'replace';
    requestId.value = crypto.randomUUID();
    dirty.value = Boolean(draft);
    initializing = false;
    if (mode === 'quick') {
      try {
        templates.value = (await api.transactions.templates()).items;
      } catch (error) {
        toast.error(error.message);
      }
    }
  },
  { immediate: true },
);
watch(
  [rows, line, bulkField, bulkValue, tagMode],
  () => {
    if (initializing || !props.mode) return;
    dirty.value = true;
    preview.value = null;
    errors.value = [];
    requestId.value = crypto.randomUUID();
  },
  { deep: true, flush: 'sync' },
);

function beforeUnload(event) {
  if (props.mode && dirty.value) {
    event.preventDefault();
    event.returnValue = '';
  }
}
if (typeof window !== 'undefined')
  window.addEventListener('beforeunload', beforeUnload);
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload));

async function canDiscard() {
  if (busy.value) return false;
  if (
    dirty.value &&
    !(await confirm({
      title: 'Discard entry drafts?',
      message: 'Unsaved changes will be lost.',
      confirmLabel: 'Discard',
      danger: true,
    }))
  )
    return false;
  dirty.value = false;
  return true;
}
async function close() {
  if (await canDiscard()) emit('close');
}
defineExpose({ close, canDiscard, dirty });

function parseLine() {
  const row = rows.value[0];
  const parsed = parseQuickLine(line.value, currency(row), props.locale);
  if (parsed.error) {
    errors.value = [{ index: 0, message: parsed.error }];
    return;
  }
  let payee = parsed.payee;
  let matches = [];
  const words = payee.split(/\s+/);
  for (let i = 1; i < words.length; i++) {
    const found = matchEntryAccounts(words.slice(i).join(' '), props.accounts);
    if (found.length) {
      matches = found;
      payee = words.slice(0, i).join(' ');
      break;
    }
  }
  if (matches.length) row.accountTouched = true;
  if (matches.length === 1) row.accountId = matches[0].id;
  else if (matches.length > 1) row.accountId = '';
  const reparsed = parseQuickLine(line.value, currency(row), props.locale);
  if (reparsed.error) {
    errors.value = [{ index: 0, message: reparsed.error }];
    return;
  }
  row.amount = reparsed.amount;
  row.payee = payee;
  suggest(row);
  searchPayees(row);
}
let suggestionTimer;
function searchPayees(row) {
  clearTimeout(suggestionTimer);
  const payee = row.payee;
  if (!payee.trim()) {
    suggestedPayees.value = [];
    suggestedAccounts.value = [];
    return;
  }
  suggestionTimer = setTimeout(async () => {
    try {
      const result = await api.transactions.entrySuggestions(payee, row.kind);
      if (row.payee === payee) {
        suggestedPayees.value = result.payees;
        suggestedAccounts.value = result.accounts;
      }
    } catch {
      /* Suggestions are optional. */
    }
  }, 200);
}
onBeforeUnmount(() => clearTimeout(suggestionTimer));
async function suggest(row) {
  if (row.categoryId || !row.payee.trim()) return;
  const payee = row.payee;
  const kind = row.kind;
  if (quick.value && !row.accountTouched) {
    try {
      const result = await api.transactions.entrySuggestions(payee, kind);
      if (row.payee === payee && !row.accountTouched) {
        suggestedAccounts.value = result.accounts;
        if (result.accounts.length === 1) row.accountId = result.accounts[0].id;
        else if (result.accounts.length > 1) row.accountId = '';
      }
    } catch {
      /* Account suggestions are optional. */
    }
  }
  try {
    const result = await api.categorization.suggest(payee, kind);
    if (
      !row.categoryTouched &&
      !row.categoryId &&
      row.payee === payee &&
      row.kind === kind
    )
      row.categoryId = result.categoryId ?? '';
  } catch {
    /* Suggestions are optional. */
  }
}
function changeKind(row) {
  row.categoryId = '';
  row.categoryTouched = false;
  suggest(row);
}
function addRow() {
  rows.value.push(
    makeRow({
      date: rows.value.at(-1)?.date ?? today(),
      accountId: rows.value.at(-1)?.accountId ?? '',
    }),
  );
}
function removeRow(index) {
  rows.value.splice(index, 1);
  if (!rows.value.length) addRow();
}
function enter(event, index) {
  if (
    !batch.value ||
    event.target.tagName === 'TEXTAREA' ||
    event.target.tagName === 'BUTTON' ||
    event.target.tagName === 'SELECT'
  )
    return;
  event.preventDefault();
  if (index === rows.value.length - 1) addRow();
  requestAnimationFrame(() =>
    document.getElementById(`entry-date-${index + 1}`)?.focus(),
  );
}
function paste(event, index) {
  const text = event.clipboardData?.getData('text/plain') ?? '';
  if (!batch.value || !text.includes('\t')) return;
  event.preventDefault();
  const parsed = parseEntryTsv(text);
  if (index + parsed.length > 200) {
    toast.error('Paste at most 200 rows.');
    return;
  }
  for (const [offset, fields] of parsed.entries()) {
    const [date, kind, account, payee, amount, category, status] = fields;
    const matches = matchEntryAccounts(account ?? '', props.accounts);
    const accountId = matches.length === 1 ? matches[0].id : '';
    const row = makeRow({
      date: date ?? '',
      kind: kind ?? 'expense',
      accountId,
      payee: payee ?? '',
      status: status || 'cleared',
    });
    const parsedAmount = parseQuickLine(
      amount ?? '',
      currency(row),
      props.locale,
    );
    row.amount = parsedAmount.amount ?? null;
    const cats = rowCategories(row).filter(
      (c) => c.name.toLowerCase() === (category ?? '').toLowerCase(),
    );
    row.categoryId = cats.length === 1 ? cats[0].id : '';
    row.unmatchedCategory = category && cats.length !== 1 ? category : '';
    rows.value[index + offset] = row;
  }
}
function payload(row) {
  return {
    date: row.date,
    kind: row.kind,
    accountId: row.accountId,
    payee: row.payee.trim(),
    amount: row.amount,
    categoryId: row.categoryId || null,
    status: row.status,
    note: row.note || null,
    tags: row.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    allowDuplicate: row.allowDuplicate,
  };
}
function displayChange(value) {
  if (bulkField.value === 'categoryId')
    return props.categories.find((c) => c.id === value)?.name ?? 'None';
  return Array.isArray(value)
    ? value.join(', ') || 'None'
    : String(value ?? 'None');
}
function displayAmount(amount, currencyCode) {
  return formatMoney(amount, currencyCode, props.locale);
}
function bulkBody(eligible = false) {
  const value =
    bulkField.value === 'tags'
      ? bulkValue.value
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : bulkValue.value || null;
  return {
    rows: props.selected
      .filter(
        (r) => !eligible || preview.value?.preview.some((p) => p.id === r.id),
      )
      .map((r) => ({ id: r.id, revision: r.revision })),
    changes: { [bulkField.value]: value },
    tagMode: tagMode.value,
  };
}
async function review() {
  const unresolved = rows.value.find((row) => row.unmatchedCategory);
  if (!bulk.value && unresolved) {
    toast.error('Choose a category for each unmatched pasted category.');
    return;
  }
  busy.value = true;
  try {
    preview.value = bulk.value
      ? await api.transactions.previewBulk(bulkBody())
      : await api.transactions.previewBatch({ rows: rows.value.map(payload) });
    errors.value = preview.value.errors ?? [];
  } catch (error) {
    toast.error(error.message);
  } finally {
    busy.value = false;
  }
}
async function save() {
  if (
    !preview.value ||
    (bulk.value ? !preview.value.preview.length : errors.value.length) ||
    book.value !== requestBook()
  )
    return;
  busy.value = true;
  try {
    const result = bulk.value
      ? await api.transactions.applyBulk({
          ...bulkBody(true),
          requestId: requestId.value,
        })
      : await api.transactions.createBatch({
          rows: rows.value.map(payload),
          requestId: requestId.value,
        });
    if (!bulk.value)
      sessions.set(book.value, {
        accountId: rows.value.at(-1).accountId,
        date: rows.value.at(-1).date,
      });
    dirty.value = false;
    toast.success(
      `${result.ids.length} transactions saved. Undo is retained for up to ${result.retentionDays} days or ${result.maxReceipts} batches.`,
    );
    emit('saved', result);
    emit('close');
  } catch (error) {
    errors.value = Array.isArray(error.details) ? error.details : [];
    preview.value = null;
    toast.error(error.message);
  } finally {
    busy.value = false;
  }
}
function useTemplate() {
  const t = templates.value.find((item) => item.id === templateId.value);
  if (!t) return;
  Object.assign(rows.value[0], {
    ...t,
    accountId: t.accountId ?? rows.value[0].accountId,
    categoryId: t.categoryId ?? '',
    tags: (t.tags ?? []).join(', '),
    date: today(),
    categoryTouched: true,
  });
}
async function saveTemplate() {
  if (!templateName.value.trim()) return;
  const { kind, accountId, categoryId, amount, payee, note, tags } = payload(
    rows.value[0],
  );
  try {
    await api.transactions.saveTemplate({
      name: templateName.value,
      kind,
      accountId: accountId || null,
      categoryId,
      amount,
      payee,
      note,
      tags,
    });
    templates.value = (await api.transactions.templates()).items;
    templateName.value = '';
    toast.success('Template saved.');
  } catch (error) {
    toast.error(error.message);
  }
}
async function deleteTemplate() {
  if (
    !templateId.value ||
    !(await confirm({
      title: 'Delete template?',
      message: 'Remove this saved template?',
      confirmLabel: 'Delete',
      danger: true,
    }))
  )
    return;
  try {
    await api.transactions.deleteTemplate(templateId.value);
    templates.value = (await api.transactions.templates()).items;
    templateId.value = '';
  } catch (error) {
    toast.error(error.message);
  }
}
const totals = computed(() => {
  const result = {};
  for (const row of rows.value)
    if (Number.isSafeInteger(row.amount))
      result[currency(row)] = (result[currency(row)] ?? 0) + row.amount;
  return result;
});
</script>

<template>
  <Modal
    :open="!!mode"
    :title="quick ? 'Quick entry' : batch ? 'Batch entry' : 'Bulk edit'"
    size="lg"
    @close="close"
  >
    <div class="workspace">
      <template v-if="quick">
        <div class="line-entry">
          <label
            >Amount and payee
            <input
              v-model="line"
              placeholder="185 mercado nubank"
              @keydown.enter.prevent="parseLine"
          /></label>
          <Button variant="secondary" @click="parseLine">Parse line</Button>
        </div>
        <p class="muted">
          Choose the account first for its currency. Review all fields before
          saving.
        </p>
        <div class="line-entry">
          <label
            >Template
            <select v-model="templateId" @change="useTemplate">
              <option value="">Choose template</option>
              <option v-for="t in templates" :key="t.id" :value="t.id">
                {{ t.name }}
              </option>
            </select>
          </label>
          <Button
            variant="ghost"
            :disabled="!templateId"
            @click="deleteTemplate"
          >
            Delete template
          </Button>
        </div>
      </template>
      <datalist id="entry-payees">
        <option v-for="p in suggestedPayees" :key="p" :value="p" />
      </datalist>
      <p v-if="quick && suggestedAccounts.length" class="muted">
        Previously used accounts ·
        {{ suggestedAccounts.map((a) => a.name).join(', ') }}
      </p>
      <template v-if="!bulk">
        <div
          v-for="(row, index) in rows"
          :key="row.key"
          class="entry-row"
          @paste="paste($event, index)"
          @keydown.enter="enter($event, index)"
        >
          <strong v-if="batch">Row {{ index + 1 }}</strong>
          <div class="fields">
            <label
              >Date
              <input :id="`entry-date-${index}`" v-model="row.date" type="date"
            /></label>
            <label
              >Kind
              <select v-model="row.kind" @change="changeKind(row)">
                <option value="expense">Expense</option>
                <option value="income">Income</option>
              </select></label
            >
            <label
              >Account
              <select
                v-model="row.accountId"
                @change="row.accountTouched = true"
              >
                <option value="">Choose account</option>
                <option v-for="a in activeAccounts" :key="a.id" :value="a.id">
                  {{ a.name }} · {{ a.currency }}
                </option>
              </select></label
            >
            <label
              >Payee
              <input
                v-model="row.payee"
                list="entry-payees"
                @input="searchPayees(row)"
                @blur="suggest(row)"
            /></label>
            <AmountInput
              v-model="row.amount"
              :currency="currency(row)"
              :label="`Amount (${currency(row)})`"
            />
            <label
              >Category
              <select
                v-model="row.categoryId"
                @change="
                  row.categoryTouched = true;
                  row.unmatchedCategory = '';
                "
              >
                <option value="">Choose category</option>
                <option
                  v-for="c in rowCategories(row)"
                  :key="c.id"
                  :value="c.id"
                >
                  {{ c.name }}
                </option>
              </select></label
            >
            <label
              >Status
              <select v-model="row.status">
                <option value="cleared">Cleared</option>
                <option value="pending">Pending</option>
              </select></label
            >
          </div>
          <p v-if="row.unmatchedCategory" class="field-error" role="alert">
            Unmatched category: {{ row.unmatchedCategory }}. Choose a category
            or Uncategorized.
          </p>
          <details>
            <summary>Notes and tags</summary>
            <div class="fields">
              <label>Note <input v-model="row.note" /></label
              ><label>Tags, comma separated <input v-model="row.tags" /></label>
            </div>
          </details>
          <label
            v-if="
              preview?.duplicates?.includes(index) ||
              errors.some(
                (e) =>
                  e.index === index &&
                  e.details?.some((d) => d.field === 'allowDuplicate'),
              )
            "
          >
            <input v-model="row.allowDuplicate" type="checkbox" /> Allow
            possible duplicate
          </label>
          <p
            v-for="(error, n) in errors.filter((e) => e.index === index)"
            :key="n"
            role="alert"
            class="field-error"
          >
            {{ error.message }}
            {{ error.details?.map((d) => d.message).join(' ') }}
          </p>
          <Button
            v-if="batch"
            size="sm"
            variant="ghost"
            @click="removeRow(index)"
          >
            Remove row
          </Button>
        </div>
        <Button v-if="batch" variant="secondary" @click="addRow">
          Add row
        </Button>
        <p v-if="batch" class="muted">
          Paste tab-separated columns in any row in this order: date, kind,
          account name, payee, amount, category name, status. Maximum 200 rows.
        </p>
        <p v-if="batch" class="muted">
          Totals ·
          {{
            Object.entries(totals)
              .map(([c, n]) => displayAmount(n, c))
              .join(' / ')
          }}
        </p>
        <div v-if="quick" class="line-entry">
          <label
            >Save as template
            <input v-model="templateName" placeholder="Template name" /></label
          ><Button variant="secondary" @click="saveTemplate">
            Save template
          </Button>
        </div>
      </template>
      <template v-else>
        <p>
          {{ selected.length }} selected transactions. Linked records are
          protected.
        </p>
        <label
          >Operation
          <select v-model="bulkField">
            <option value="categoryId">Category</option>
            <option value="tags">Tags</option>
            <option value="status">Status</option>
          </select></label
        >
        <label v-if="bulkField === 'categoryId'"
          >Category
          <select v-model="bulkValue">
            <option value="">Uncategorized</option>
            <option
              v-for="c in props.categories.filter((c) => !c.archived)"
              :key="c.id"
              :value="c.id"
            >
              {{ c.name }} ({{ c.kind }})
            </option>
          </select></label
        >
        <template v-if="bulkField === 'tags'">
          <label
            >Tag operation
            <select v-model="tagMode">
              <option>replace</option>
              <option>add</option>
              <option>remove</option>
            </select></label
          >
          <label
            >Tags <input v-model="bulkValue" placeholder="Comma separated"
          /></label>
        </template>
        <label v-if="bulkField === 'status'"
          >Status
          <select v-model="bulkValue">
            <option value="">Choose status</option>
            <option>cleared</option>
            <option>pending</option>
          </select></label
        >
        <div v-if="preview">
          <p>
            {{ preview.preview.length }} affected,
            {{ preview.errors.length }} excluded
          </p>
          <p v-for="(amount, code) in preview.totals" :key="code">
            Affected total · {{ displayAmount(amount, code) }}
          </p>
          <p v-for="r in preview.preview" :key="r.id">
            {{ r.date }} · {{ r.payee }} ·
            {{ displayChange(r.before[bulkField]) }} →
            {{ displayChange(r.after[bulkField]) }}
          </p>
        </div>
      </template>
      <p
        v-for="error in errors.filter((e) => bulk || e.index === undefined)"
        :key="error.index ?? error.message"
        role="alert"
        class="field-error"
      >
        {{ error.message }}
      </p>
      <p
        v-if="preview && (bulk ? preview.preview.length : !errors.length)"
        role="status"
      >
        Review complete. Confirm to apply
        {{ bulk ? preview.preview.length : rows.length }} transaction(s).
      </p>
    </div>
    <template #footer>
      <Button variant="secondary" :disabled="busy" @click="close">
        Cancel
      </Button>
      <Button
        v-if="!preview || (bulk ? !preview.preview.length : errors.length)"
        variant="primary"
        :disabled="busy"
        @click="review"
      >
        Review
      </Button>
      <Button v-else variant="primary" :disabled="busy" @click="save">
        Confirm save
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.workspace,
.entry-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.entry-row {
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));
  gap: var(--space-2);
}
.line-entry {
  display: flex;
  align-items: end;
  gap: var(--space-2);
}
label {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: 13px;
}
.line-entry label {
  flex: 1;
}
input,
select {
  min-width: 0;
  padding: 8px;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}
.field-error {
  color: var(--danger);
}
</style>
