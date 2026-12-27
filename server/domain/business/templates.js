export const BUSINESS_TEMPLATES = Object.freeze([
  {
    id: 'general',
    version: 1,
    name: 'General business',
    capabilities: [],
    fields: [],
  },
  {
    id: 'retail',
    version: 1,
    name: 'Retail shop',
    capabilities: ['inventory'],
    fields: [{ key: 'sku', label: 'SKU', scope: 'items', type: 'text' }],
  },
  {
    id: 'services',
    version: 1,
    name: 'Services',
    capabilities: [],
    fields: [
      {
        key: 'project',
        label: 'Project reference',
        scope: 'invoices',
        type: 'text',
      },
    ],
  },
  {
    id: 'food',
    version: 1,
    name: 'Food service',
    capabilities: [],
    fields: [{ key: 'shift', label: 'Shift', scope: 'daily', type: 'text' }],
  },
]);

export const CAPABILITIES = ['inventory', 'tax'];
export const FIELD_SCOPES = [
  'sales',
  'invoices',
  'bills',
  'contacts',
  'items',
  'daily',
];
export const FIELD_TYPES = [
  'text',
  'integer',
  'decimal',
  'date',
  'boolean',
  'select',
];

export function businessTemplate(id) {
  return BUSINESS_TEMPLATES.find((template) => template.id === id);
}

const CHART = [
  ['1000', 'Cash drawer', 'asset', 'cash'],
  ['1010', 'Bank', 'asset', 'bank'],
  ['1020', 'Card clearing', 'asset', 'clearing'],
  ['1100', 'Accounts receivable', 'asset', 'receivable'],
  ['1200', 'Inventory', 'asset', 'inventory'],
  ['2000', 'Accounts payable', 'liability', 'payable'],
  ['2100', 'Sales tax payable', 'liability', 'tax'],
  ['3000', 'Owner equity', 'equity', 'equity'],
  ['3100', 'Opening equity', 'equity', 'opening'],
  ['4000', 'Sales revenue', 'revenue', 'revenue'],
  ['5000', 'Cost of goods sold', 'expense', 'cogs'],
  ['6000', 'Operating expenses', 'expense', 'expense'],
  ['6100', 'Processing fees', 'expense', 'fees'],
  ['6200', 'Cash over and short', 'expense', 'variance'],
];

export function createBusiness({
  templateId = 'general',
  openingDate,
  financialYearStart = '01-01',
  name = 'Business',
}) {
  const template = businessTemplate(templateId);
  if (!template) throw new TypeError('Unknown business template.');
  const fields = template.fields.map((field) => ({
    ...field,
    id: field.key,
    version: 1,
    retired: false,
    required: false,
  }));
  return {
    version: 1,
    name,
    typeName: template.name,
    templateId,
    templateVersion: 1,
    capabilities: [...template.capabilities],
    fields,
    fieldHistory: [{ version: 1, fields: structuredClone(fields) }],
    drawerCloses: [],
    fieldVersion: 1,
    financialYearStart,
    openingDate,
    setupComplete: false,
    tax: null,
    accounts: CHART.map(([code, accountName, type, role]) => ({
      id: role,
      code,
      name: accountName,
      type,
      role,
      active: true,
      parentId: null,
    })),
    contacts: [],
    items: [],
    streams: [{ id: 'main', name: 'Main', active: true }],
    documents: [],
    payments: [],
    allocations: [],
    journal: [],
    stock: [],
    reconciliations: [],
    locks: [],
    audit: [],
    requests: [],
  };
}
