<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, RouterLink } from 'vue-router';
import api from '../../api/index.js';
import { useBooksStore } from '../../stores/books.js';
import { useAppStore } from '../../stores/app.js';
import Button from '../../components/ui/Button.vue';
import Modal from '../../components/ui/Modal.vue';
import CoverageEditor from './CoverageEditor.vue';
import DocumentEditor from './DocumentEditor.vue';
import OperationEditor from './OperationEditor.vue';
import { localDate, minor, money } from './format.js';

const route = useRoute();
const books = useBooksStore();
const app = useAppStore();
const currency = computed(() => app.baseCurrency);
const section = computed(() => route.params.section || 'home');
const business = ref(null);
const dashboard = ref(null);
const report = ref(null);
const error = ref('');
const busy = ref(false);
const modal = ref(null);
const editor = ref(null);
const search = ref('');
const page = ref(1);
const reportKind = ref('profit');
const reportPage = ref(1);
const start = ref(localDate().slice(0, 7) + '-01');
const end = ref(localDate());
const ledgerAccount = ref('cash');
const reportStream = ref('');
const reportItem = ref('');
const reportTender = ref('');
const reconAccount = ref('bank');
const reconStart = ref(localDate().slice(0, 7) + '-01');
const reconEnd = ref(localDate());
const reconOpening = ref('0');
const reconClosing = ref('0');
const reconPreview = ref(null);
const cleared = ref([]);
const generation = ref(0);
const names = {
  home: 'Business home',
  sales: 'Sales',
  bills: 'Expenses and bills',
  contacts: 'Customers and vendors',
  accounts: 'Accounts',
  journal: 'Journal',
  reconciliation: 'Reconciliation',
  reports: 'Reports',
  settings: 'Business settings',
};
const fmt = (n) => money(n ?? 0, currency.value);
const nameOf = (list, id) =>
  business.value?.[list]?.find((x) => x.id === id)?.name ?? '—';
const accountName = (id) => nameOf('accounts', id);
const contactName = (id) => nameOf('contacts', id);
const journalEntry = ref(null);
const selectedDocument = ref(null);
const shown = ref([]);
const pages = ref(1);
let listToken = 0;
async function loadList() {
  const token = ++listToken;
  const collection = {
    sales: 'documents',
    bills: 'documents',
    contacts: 'contacts',
    accounts: 'accounts',
    journal: 'journal',
  }[section.value];
  if (!collection || !business.value) {
    shown.value = [];
    return;
  }
  try {
    const kind =
      section.value === 'sales'
        ? 'sale,daily,invoice,refund'
        : section.value === 'bills'
          ? 'bill,expense,recurring'
          : undefined;
    const result = await api.business.records(collection, {
      page: page.value,
      limit: 50,
      search: search.value,
      kind,
    });
    if (token !== listToken) return;
    shown.value = result.items;
    pages.value = result.pages;
  } catch (e) {
    if (token === listToken) error.value = e.message;
  }
}
watch(section, () => {
  page.value = 1;
  search.value = '';
  modal.value = null;
});
watch(search, () => {
  page.value = 1;
});
watch([section, search, page, business], loadList);
async function load() {
  const token = ++generation.value;
  business.value = null;
  dashboard.value = null;
  report.value = null;
  error.value = '';
  reconPreview.value = null;
  if (!books.activeId || books.active?.bookType !== 'business') return;
  try {
    const [b, d] = await Promise.all([
      api.business.get(),
      api.business.report({ kind: 'dashboard' }),
    ]);
    if (token !== generation.value) return;
    business.value = b;
    dashboard.value = d;
    if (section.value === 'reports') await loadReport();
  } catch (e) {
    if (token === generation.value) error.value = e.message;
  }
}
watch([() => books.activeId, () => books.active?.bookType], load, {
  immediate: true,
});
watch([reportKind, start, end, ledgerAccount], () => {
  reportPage.value = 1;
});
watch(section, () => {
  if (section.value === 'reports' && business.value) loadReport();
});
function openDoc(kind, opening = false, initial = null) {
  error.value = '';
  modal.value = { type: 'document', kind, opening, initial };
}
function operation(action, collection = '') {
  error.value = '';
  modal.value = { type: 'operation', action, collection };
}
async function save({ action, input, reset = false }) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await api.business.action({
      action,
      input,
      requestId: crypto.randomUUID(),
    });
    if (!reset) modal.value = null;
    await load();
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
async function loadReport() {
  error.value = '';
  try {
    const token = generation.value;
    const r = await api.business.report({
      kind: reportKind.value,
      start: start.value,
      end: end.value,
      accountId: ledgerAccount.value,
      page: reportPage.value,
      limit: 50,
      streamId: reportStream.value || undefined,
      itemId: reportItem.value || undefined,
      tenderId: reportTender.value || undefined,
    });
    if (token === generation.value) report.value = r;
  } catch (e) {
    error.value = e.message;
  }
}
async function previewReconciliation() {
  error.value = '';
  try {
    reconPreview.value = await api.business.reconciliation({
      accountId: reconAccount.value,
      end: reconEnd.value,
    });
    cleared.value = [];
  } catch (e) {
    error.value = e.message;
  }
}
async function reconcile() {
  try {
    await save({
      action: 'reconcile',
      input: {
        accountId: reconAccount.value,
        start: reconStart.value,
        end: reconEnd.value,
        opening: minor(reconOpening.value, currency.value),
        closing: minor(reconClosing.value, currency.value),
        lines: cleared.value,
      },
    });
    reconPreview.value = null;
  } catch (e) {
    error.value = e.message;
  }
}
function status(d) {
  if (d.status !== 'posted' || !['invoice', 'bill'].includes(d.kind))
    return d.status;
  const paid = d.paid ?? 0;
  return paid >= d.total
    ? 'Paid'
    : paid
      ? 'Partially paid'
      : d.dueDate < localDate()
        ? 'Overdue'
        : 'Unpaid';
}
async function showJournal(id) {
  try {
    journalEntry.value = await api.business.journal(id);
    modal.value = { type: 'journal' };
  } catch (e) {
    error.value = e.message;
  }
}
function inspect(row) {
  if (section.value === 'journal') return showJournal(row.id);
  if (row.journalId) {
    selectedDocument.value = row;
    modal.value = { type: 'documentDetail' };
    return;
  }
  if (row.status === 'draft') {
    openDoc(row.kind, false, row);
  }
}
async function useRecurring(row) {
  try {
    const draft = await api.business.action({
      action: 'useRecurring',
      input: { id: row.id, date: localDate() },
      requestId: crypto.randomUUID(),
    });
    await load();
    openDoc('bill', false, draft);
  } catch (e) {
    error.value = e.message;
  }
}
const reportRows = computed(() => {
  const r = report.value;
  if (!r) return [];
  if (r.kind === 'ledger') return r.account.lines;
  if (r.kind === 'inventory') return r.items;
  if (['tax', 'stockMovements'].includes(r.kind))
    return r.taxMovements ?? r.movements;
  if (['receivables', 'payables', 'sales', 'tax'].includes(r.kind))
    return r.documents;
  if (r.kind === 'cash') return r.movements;
  return r.accounts ?? [];
});
function printReport() {
  window.print();
}
</script>

<template>
  <div class="business">
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="!business">Loading business book…</p>
    <template v-else>
      <header class="heading">
        <div>
          <p class="eyebrow">{{ business.name }} · {{ currency }}</p>
          <h2>{{ names[section] || 'Business home' }}</h2>
        </div>
        <RouterLink to="/books">Switch books</RouterLink>
      </header>
      <section v-if="section === 'home'">
        <div v-if="!business.setupComplete" class="panel">
          <h3>Complete opening setup</h3>
          <p>
            Opening date {{ business.openingDate }}. Review accounts and enter
            opening balances, invoices, bills and stock.
          </p>
          <div class="actions">
            <Button
              label="Review accounts"
              @click="operation('reference', 'accounts')"
            />
            <Button label="Opening balance" @click="operation('opening')" />
            <Button
              label="Add contact"
              @click="operation('reference', 'contacts')"
            />
            <Button
              label="Opening receivable"
              @click="openDoc('invoice', true)"
            />
            <Button label="Opening payable" @click="openDoc('bill', true)" />
            <Button
              v-if="business.capabilities.includes('inventory')"
              label="Add item"
              @click="operation('reference', 'items')"
            />
            <Button
              v-if="business.capabilities.includes('inventory')"
              label="Opening stock"
              @click="operation('openingStock')"
            />
            <Button
              variant="primary"
              :disabled="busy"
              label="Finish setup"
              @click="save({ action: 'finishSetup', input: {} })"
            />
          </div>
        </div>
        <div v-if="dashboard" class="metrics">
          <div class="panel">
            <span>Today's sales</span
            ><strong>{{ fmt(dashboard.todaySales) }}</strong>
          </div>
          <div v-for="cash in dashboard.cash" :key="cash.id" class="panel">
            <span>{{ cash.name }} expected</span
            ><strong>{{ fmt(cash.balance) }}</strong>
          </div>
          <div class="panel">
            <span>Unpaid invoices</span
            ><strong>{{ fmt(dashboard.receivables) }}</strong>
          </div>
          <div class="panel">
            <span>Unpaid bills</span
            ><strong>{{ fmt(dashboard.payables) }}</strong>
          </div>
          <div class="panel">
            <span>Month profit · accrual</span
            ><strong>{{ fmt(dashboard.profit) }}</strong>
          </div>
        </div>
        <div v-if="business.setupComplete" class="panel actions">
          <Button variant="primary" label="New sale" @click="openDoc('sale')" />
          <Button
            v-if="!business.capabilities.includes('inventory')"
            label="Daily sales"
            @click="openDoc('daily')"
          />
          <Button label="New expense" @click="openDoc('expense')" />
          <Button label="New invoice" @click="openDoc('invoice')" />
          <Button label="Receive payment" @click="operation('payment')" />
        </div>
      </section>
      <section
        v-if="
          ['sales', 'bills', 'contacts', 'accounts', 'journal'].includes(
            section,
          )
        "
      >
        <div class="actions">
          <template v-if="section === 'sales'">
            <Button
              variant="primary"
              label="New sale"
              @click="openDoc('sale')"
            />
            <Button
              v-if="!business.capabilities.includes('inventory')"
              label="Daily sales"
              @click="openDoc('daily')"
            />
            <Button label="New invoice" @click="openDoc('invoice')" />
            <Button label="Receive payment" @click="operation('payment')" />
            <Button label="Refund" @click="operation('refund')" />
            <Button label="Credit note" @click="operation('credit')" />
          </template>
          <template v-if="section === 'bills'">
            <Button
              variant="primary"
              label="New expense"
              @click="openDoc('expense')"
            />
            <Button label="New bill" @click="openDoc('bill')" />
            <Button label="Pay bill" @click="operation('payment')" />
            <Button label="Vendor credit" @click="operation('credit')" />
            <Button label="Recurring template" @click="openDoc('recurring')" />
          </template>
          <Button
            v-if="['contacts', 'accounts'].includes(section)"
            variant="primary"
            :label="'Manage ' + section"
            @click="operation('reference', section)"
          />
          <template v-if="section === 'journal'">
            <Button label="Transfer" @click="operation('transfer')" />
            <Button
              label="Owner funding / withdrawal"
              @click="operation('owner')"
            />
            <Button label="Card settlement" @click="operation('settlement')" />
            <Button label="Cash adjustment" @click="operation('adjustment')" />
            <Button
              label="Close cash drawer"
              @click="operation('drawerClose')"
            />
            <Button
              v-if="business.capabilities.includes('tax')"
              label="Tax remittance"
              @click="operation('taxRemittance')"
            />
            <Button
              label="Journal adjustment"
              @click="operation('journalAdjustment')"
            />
            <Button label="Reverse posting" @click="operation('reverse')" />
            <Button label="Allocate credit" @click="operation('allocate')" />
          </template>
        </div>
        <label class="search"
          >Search <input v-model="search" type="search"
        /></label>
        <div class="table-wrap compact-table">
          <table>
            <thead>
              <tr>
                <th>Record</th>
                <th>Details</th>
                <th>Status</th>
                <th>Amount</th>
                <th>Open</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in shown" :key="row.id">
                <td>
                  {{
                    row.name ??
                    (row.number ? '#' + row.number + ' · ' : '') +
                      (row.kind ?? row.description ?? row.sourceType ?? '')
                  }}
                </td>
                <td data-label="Details">
                  {{ row.date ?? row.code ?? row.type ?? '' }}
                  {{ row.contactId ? contactName(row.contactId) : '' }}
                </td>
                <td data-label="Status">
                  {{
                    row.status
                      ? status(row)
                      : row.active === false
                        ? 'Inactive'
                        : ''
                  }}
                </td>
                <td data-label="Amount">
                  {{
                    row.total !== undefined
                      ? fmt(row.total)
                      : row.lines && section === 'journal'
                        ? fmt(row.lines.reduce((s, l) => s + l.debit, 0))
                        : ''
                  }}
                </td>
                <td data-label="Open">
                  <Button
                    v-if="['sales', 'bills', 'journal'].includes(section)"
                    size="sm"
                    :label="row.status === 'draft' ? 'Edit' : 'View'"
                    @click="inspect(row)"
                  />
                  <Button
                    v-if="
                      row.kind === 'recurring' && row.nextDue <= localDate()
                    "
                    size="sm"
                    label="Create bill"
                    @click="useRecurring(row)"
                  />
                </td>
              </tr>
            </tbody>
          </table>
          <p v-if="!shown.length">No records yet.</p>
        </div>
        <div class="actions">
          <Button
            size="sm"
            :disabled="page <= 1"
            label="Previous"
            @click="page--"
          />
          Page {{ page }} of {{ pages }}
          <Button
            size="sm"
            :disabled="page >= pages"
            label="Next"
            @click="page++"
          />
        </div>
      </section>
      <section v-if="section === 'reconciliation'" class="panel">
        <h3>Manual statement reconciliation</h3>
        <div class="grid">
          <label
            >Account
            <select v-model="reconAccount" @change="reconPreview = null">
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
          <label
            >Statement start <input v-model="reconStart" type="date"
          /></label>
          <label
            >Statement end
            <input v-model="reconEnd" type="date" @change="reconPreview = null"
          /></label>
          <label>Opening balance <input v-model="reconOpening" /></label>
          <label>Closing balance <input v-model="reconClosing" /></label>
        </div>
        <Button label="Load unmatched entries" @click="previewReconciliation" />
        <template v-if="reconPreview">
          <p>
            Book balance {{ fmt(reconPreview.balance) }}. Mark entries appearing
            on the statement. Unmarked entries remain outstanding.
          </p>
          <label v-for="l in reconPreview.lines" :key="l.key" class="check"
            ><input v-model="cleared" type="checkbox" :value="l.key" />
            {{ l.date }} · {{ l.description }} · {{ fmt(l.amount) }}</label
          >
          <Button
            variant="primary"
            :disabled="busy"
            label="Complete reconciliation"
            @click="reconcile"
          />
        </template>
        <h3>Sessions</h3>
        <p v-for="r in business.reconciliations" :key="r.id">
          {{ accountName(r.accountId) }} · {{ r.start }} to {{ r.end }} ·
          {{ r.status }} · {{ fmt(r.closing) }}
        </p>
        <Button
          label="Reopen session"
          @click="operation('reopenReconciliation')"
        />
        <h3>Cash drawer closes</h3>
        <p v-for="c in business.drawerCloses" :key="c.id">
          {{ c.date }} · {{ accountName(c.accountId) }} · Counted
          {{ fmt(c.counted) }} · Difference {{ fmt(c.difference) }} ·
          {{ c.status }}
        </p>
        <Button label="Reopen drawer" @click="operation('reopenDrawer')" />
      </section>
      <section v-if="section === 'reports'" class="report">
        <div class="grid controls">
          <label
            >Report
            <select v-model="reportKind">
              <option
                v-for="[id, label] in [
                  ['profit', 'Profit and loss'],
                  ['balance', 'Balance sheet'],
                  ['trial', 'Trial balance'],
                  ['ledger', 'General ledger'],
                  ['receivables', 'Receivables aging'],
                  ['payables', 'Payables aging'],
                  ['cash', 'Cash movements'],
                  ['sales', 'Sales'],
                  ['tax', 'Tax'],
                  ['inventory', 'Inventory'],
                  ['stockMovements', 'Stock movements'],
                ]"
                :key="id"
                :value="id"
              >
                {{ label }}
              </option>
            </select></label
          >
          <label>From <input v-model="start" type="date" /></label>
          <label>Through <input v-model="end" type="date" /></label>
          <label v-if="reportKind === 'ledger'"
            >Account
            <select v-model="ledgerAccount">
              <option v-for="a in business.accounts" :key="a.id" :value="a.id">
                {{ a.name }}
              </option>
            </select></label
          >
          <template v-if="reportKind === 'sales'">
            <label
              >Stream
              <select v-model="reportStream">
                <option value="">All streams</option>
                <option v-for="s in business.streams" :key="s.id" :value="s.id">
                  {{ s.name }}
                </option>
              </select></label
            >
            <label
              >Item
              <select v-model="reportItem">
                <option value="">All items</option>
                <option v-for="i in business.items" :key="i.id" :value="i.id">
                  {{ i.name }}
                </option>
              </select></label
            >
            <label
              >Tender
              <select v-model="reportTender">
                <option value="">All tenders</option>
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
          </template>
          <Button label="Run report" @click="loadReport" /><Button
            label="Print / save PDF"
            @click="printReport"
          />
        </div>
        <div v-if="report" class="panel">
          <h3>{{ report.kind }} · {{ report.book }}</h3>
          <p>
            {{ report.start }} to {{ report.end }} · {{ report.currency }} ·
            {{ report.basis }} · Generated {{ report.generatedAt.slice(0, 10) }}
          </p>
          <p v-if="report.kind === 'profit'">
            Revenue {{ fmt(report.revenue) }} · COGS {{ fmt(report.cogs) }} ·
            Gross profit {{ fmt(report.grossProfit) }} · Expenses
            {{ fmt(report.expenses) }} · Net profit {{ fmt(report.profit) }}
          </p>
          <p v-if="report.kind === 'balance'">
            Assets {{ fmt(report.assets) }} · Liabilities
            {{ fmt(report.liabilities) }} · Equity {{ fmt(report.equity) }} ·
            Earnings {{ fmt(report.earnings) }}
          </p>
          <p v-if="report.kind === 'trial'">
            Period debits {{ fmt(report.debit) }} · Credits
            {{ fmt(report.credit) }}
          </p>
          <div class="table-wrap compact-table">
            <table>
              <thead>
                <tr>
                  <th>Record</th>
                  <th>Details</th>
                  <th>Amounts</th>
                  <th class="controls">Journal</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(r, i) in reportRows" :key="r.id ?? i">
                  <td>
                    {{ r.name ?? r.date ?? (r.number ? '#' + r.number : r.id) }}
                  </td>
                  <td data-label="Details">
                    {{
                      r.description ??
                      r.type ??
                      (r.dueDate ? 'Due ' + r.dueDate : (r.kind ?? ''))
                    }}
                    <details v-if="report.kind === 'sales'">
                      <summary>Sales breakdown</summary>
                      <p>
                        Stream {{ nameOf('streams', r.streamId) }} · Net
                        {{ fmt(r.net) }} · Tax {{ fmt(r.tax) }}
                      </p>
                      <p v-for="(l, lineIndex) in r.lines" :key="lineIndex">
                        {{ l.description }} · Discount
                        {{ fmt(l.discount ?? 0) }}
                      </p>
                      <p
                        v-for="(t, tenderIndex) in r.tenders"
                        :key="tenderIndex"
                      >
                        {{ accountName(t.accountId) }} ·
                        {{ fmt(t.amount - t.change) }}
                      </p>
                    </details>
                  </td>
                  <td data-label="Amounts">
                    <span v-if="r.opening !== undefined"
                      >Opening {{ fmt(r.opening) }} · Dr {{ fmt(r.debit) }} · Cr
                      {{ fmt(r.credit) }} · Closing {{ fmt(r.closing) }}</span
                    >
                    <span v-else-if="r.running !== undefined"
                      >Dr {{ fmt(r.debit) }} · Cr {{ fmt(r.credit) }} · Balance
                      {{ fmt(r.running) }}</span
                    >
                    <span v-else-if="r.quantity !== undefined"
                      >{{ r.quantity / 1000 }} units · {{ fmt(r.value) }}</span
                    >
                    <span v-else>{{
                      fmt(r.amount ?? r.balance ?? r.total ?? 0)
                    }}</span>
                  </td>
                  <td class="controls" data-label="Journal">
                    <Button
                      v-if="r.journalId"
                      size="sm"
                      label="View"
                      @click="showJournal(r.journalId)"
                    />
                    <Button
                      v-if="
                        r.entryId ||
                        (['cash', 'tax'].includes(report.kind) && r.id)
                      "
                      size="sm"
                      label="View"
                      @click="showJournal(r.entryId ?? r.id)"
                    />
                    <Button
                      v-else-if="
                        r.id &&
                        business.documents.some(
                          (d) => d.id === r.id && d.journalId,
                        )
                      "
                      size="sm"
                      label="View"
                      @click="
                        showJournal(
                          business.documents.find((d) => d.id === r.id)
                            .journalId,
                        )
                      "
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="report.pagination" class="actions controls">
            <Button
              label="Previous"
              :disabled="reportPage <= 1"
              @click="
                reportPage--;
                loadReport();
              "
            />
            Page {{ reportPage }} of {{ report.pagination.pages }}
            <Button
              label="Next"
              :disabled="reportPage >= report.pagination.pages"
              @click="
                reportPage++;
                loadReport();
              "
            />
          </div>
          <p v-for="c in report.credits ?? []" :key="c.id">
            Unallocated credit {{ fmt(c.amount) }}
          </p>
        </div>
      </section>
      <section v-if="section === 'settings'" class="panel">
        <h3>{{ business.name }}</h3>
        <p>
          {{ business.typeName ?? business.templateId }} · Template
          {{ business.templateId }} · Financial year starts
          {{ business.financialYearStart }} · Opening {{ business.openingDate }}
        </p>
        <div class="actions">
          <Button
            label="Business configuration"
            @click="operation('settings')"
          />
          <Button label="Custom fields" @click="operation('field')" />
          <Button
            label="Items and services"
            @click="operation('reference', 'items')"
          />
          <Button
            label="Sales streams"
            @click="operation('reference', 'streams')"
          />
          <Button
            v-if="business.capabilities.includes('inventory')"
            label="Stock count"
            @click="operation('stockCount')"
          />
          <Button label="Close period" @click="operation('closePeriod')" />
          <Button label="Reopen period" @click="operation('reopenPeriod')" />
        </div>
        <p v-for="f in business.fields" :key="f.id">
          {{ f.label }} · {{ f.scope }} · {{ f.type }}
          {{ f.retired ? '· Retired' : '' }}
        </p>
        <p v-for="l in business.locks" :key="l.id">
          Closed through {{ l.end }} · {{ l.active ? 'Locked' : 'Reopened' }}
        </p>
      </section>
      <DocumentEditor
        v-if="modal?.type === 'document'"
        :key="modal.kind + String(modal.initial?.id ?? '')"
        :business="business"
        :currency="currency"
        :kind="modal.kind"
        :opening="modal.opening"
        :initial="modal.initial"
        :busy="busy"
        :server-error="error"
        @close="modal = null"
        @save="save"
      />
      <OperationEditor
        v-if="modal?.type === 'operation'"
        :key="modal.action + modal.collection"
        :business="business"
        :currency="currency"
        :action="modal.action"
        :collection="modal.collection"
        :busy="busy"
        :server-error="error"
        @close="modal = null"
        @save="save"
      />
      <Modal
        v-if="modal?.type === 'documentDetail' && selectedDocument"
        open
        title="Business document"
        size="lg"
        @close="modal = null"
      >
        <h3>{{ selectedDocument.kind }} #{{ selectedDocument.number }}</h3>
        <p>
          {{ selectedDocument.date }} ·
          {{ contactName(selectedDocument.contactId) }} ·
          {{ status(selectedDocument) }}
        </p>
        <p v-if="selectedDocument.dueDate">
          Due {{ selectedDocument.dueDate }}
        </p>
        <table>
          <thead>
            <tr>
              <th>Description</th>
              <th>Quantity</th>
              <th>Net</th>
              <th>Tax</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(l, i) in selectedDocument.lines" :key="i">
              <td>{{ l.description }}</td>
              <td>{{ l.quantity ?? '—' }}</td>
              <td>{{ fmt(l.net) }}</td>
              <td>{{ fmt(l.tax) }}</td>
            </tr>
          </tbody>
        </table>
        <p>
          Total {{ fmt(selectedDocument.total) }} · Tax
          {{ fmt(selectedDocument.tax) }}
        </p>
        <div class="actions">
          <Button
            label="Journal entry"
            @click="showJournal(selectedDocument.journalId)"
          />
          <Button label="Print document" @click="printReport" />
          <Button
            v-if="
              ['sale', 'daily'].includes(selectedDocument.kind) &&
              selectedDocument.status === 'posted'
            "
            label="Replace coverage"
            @click="modal = { type: 'coverage' }"
          />
        </div>
      </Modal>
      <CoverageEditor
        v-if="modal?.type === 'coverage'"
        :business="business"
        :document="selectedDocument"
        :currency="currency"
        :busy="busy"
        :server-error="error"
        @close="modal = null"
        @save="save"
      />
      <div
        v-if="modal?.type === 'documentDetail' && selectedDocument"
        class="business-print"
      >
        <h1>{{ business.name }}</h1>
        <h2>{{ selectedDocument.kind }} #{{ selectedDocument.number }}</h2>
        <p>
          {{ selectedDocument.date }} ·
          {{ contactName(selectedDocument.contactId) }}
        </p>
        <p v-if="selectedDocument.dueDate">
          Due {{ selectedDocument.dueDate }}
        </p>
        <p>Reference {{ selectedDocument.reference }}</p>
        <table>
          <thead>
            <tr>
              <th>Description</th>
              <th>Quantity</th>
              <th>Net</th>
              <th>Tax</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(l, i) in selectedDocument.lines" :key="i">
              <td>{{ l.description }}</td>
              <td>{{ l.quantity ?? '—' }}</td>
              <td>{{ fmt(l.net) }}</td>
              <td>{{ fmt(l.tax) }}</td>
            </tr>
          </tbody>
        </table>
        <p>
          Net {{ fmt(selectedDocument.net) }} · Tax
          {{ fmt(selectedDocument.tax) }} · Total
          {{ fmt(selectedDocument.total) }} {{ currency }}
        </p>
      </div>
      <Modal
        v-if="modal?.type === 'journal' && journalEntry"
        open
        title="Journal entry"
        size="lg"
        @close="modal = null"
      >
        <p>
          #{{ journalEntry.number }} · {{ journalEntry.date }} ·
          {{ journalEntry.description }}
        </p>
        <table>
          <thead>
            <tr>
              <th>Account</th>
              <th>Debit</th>
              <th>Credit</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(l, i) in journalEntry.lines" :key="i">
              <td>{{ accountName(l.accountId) }}</td>
              <td>{{ fmt(l.debit) }}</td>
              <td>{{ fmt(l.credit) }}</td>
            </tr>
          </tbody>
        </table>
      </Modal>
    </template>
  </div>
</template>

<style scoped>
.business {
  display: grid;
  gap: 20px;
}
.heading,
.actions,
.check {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.heading {
  justify-content: space-between;
}
.eyebrow,
.metrics span {
  color: var(--text-muted);
}
h2,
h3,
p {
  margin: 0 0 8px;
}
.panel {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 18px;
  display: grid;
  gap: 10px;
}
.metrics,
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr));
  gap: 12px;
}
.metrics strong {
  font-size: 1.5rem;
}
section {
  display: grid;
  gap: 14px;
}
label {
  display: grid;
  gap: 5px;
  font-size: 13px;
}
.check {
  display: flex;
}
input,
select {
  padding: 8px;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 5px;
  min-width: 0;
}
.search {
  max-width: 360px;
}
table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}
th,
td {
  padding: 10px;
  border-bottom: 1px solid var(--border);
}
.table-wrap {
  overflow-x: auto;
}
.error {
  color: var(--danger);
}
.business-print {
  display: none;
}
@media print {
  :global(body:has(.business-print) *) {
    visibility: hidden;
  }
  .business-print,
  .business-print * {
    visibility: visible !important;
  }
  .business-print {
    display: block;
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
  }
  .controls,
  .actions,
  .heading a {
    display: none;
  }
  .panel {
    border: 0;
  }
}
</style>
