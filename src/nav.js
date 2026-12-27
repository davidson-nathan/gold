/**
 * Sidebar entries of the application shell.
 *
 * Each view task adds its own entry through {@link addNavEntry} (or by
 * pushing onto the array directly); the shell renders whatever is present.
 *
 * @typedef {Object} NavEntry
 * @property {string} label visible text and accessible name of the link
 * @property {string} icon icon name understood by the ui Icon component
 * @property {string} route router path, for example `/dashboard`
 */

/**
 * Entries shown in the sidebar, in display order.
 *
 * @type {NavEntry[]}
 */
export const navItems = [
  { label: 'Dashboard', icon: 'layout-dashboard', route: '/dashboard' },
  { label: 'Overview', icon: 'chart-line', route: '/overview' },
  { label: 'Transactions', icon: 'receipt-text', route: '/transactions' },
  { label: 'Accounts', icon: 'wallet', route: '/accounts' },
  { label: 'Cards', icon: 'credit-card', route: '/cards' },
  { label: 'Debits', icon: 'arrow-down', route: '/debits' },
  { label: 'Investments', icon: 'trending-up', route: '/investments' },
  { label: 'Budgets', icon: 'chart-column', route: '/budgets' },
  { label: 'Goals', icon: 'target', route: '/goals' },
  { label: 'Income', icon: 'briefcase', route: '/income' },
  { label: 'Calendar', icon: 'calendar-days', route: '/calendar' },
  { label: 'Bills and subscriptions', icon: 'repeat', route: '/recurring' },
  { label: 'Reports', icon: 'chart-pie', route: '/reports' },
  { label: 'Settings', icon: 'settings', route: '/settings' },
];

/**
 * Registers one sidebar entry.
 *
 * @param {NavEntry} entry the entry to add
 * @returns {NavEntry} the added entry
 */
export function addNavEntry(entry) {
  navItems.push(entry);
  return entry;
}

export const businessNavItems = [
  { label: 'Business home', icon: 'layout-dashboard', route: '/business/home' },
  { label: 'Sales', icon: 'receipt-text', route: '/business/sales' },
  { label: 'Expenses and bills', icon: 'arrow-down', route: '/business/bills' },
  {
    label: 'Customers and vendors',
    icon: 'briefcase',
    route: '/business/contacts',
  },
  { label: 'Accounts', icon: 'wallet', route: '/business/accounts' },
  { label: 'Journal', icon: 'file-text', route: '/business/journal' },
  {
    label: 'Reconciliation',
    icon: 'credit-card',
    route: '/business/reconciliation',
  },
  { label: 'Reports', icon: 'chart-pie', route: '/business/reports' },
  { label: 'Business settings', icon: 'settings', route: '/business/settings' },
];
