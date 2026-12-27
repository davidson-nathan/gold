/**
 * Application router: hash history against the packaged renderer entry.
 *
 * View tasks register their routes by adding one object to the exported
 * `routes` array; the shell never needs to change for a new view.
 */
import { createRouter, createWebHashHistory } from 'vue-router';
import BooksView from './views/BooksView.vue';

/**
 * Route records, in match order.
 *
 * @type {import('vue-router').RouteRecordRaw[]}
 */
export const routes = [
  { path: '/', redirect: '/dashboard' },
  {
    path: '/dashboard',
    name: 'dashboard',
    component: () => import('./views/DashboardView.vue'),
    meta: { title: 'Dashboard' },
  },
  {
    path: '/overview',
    name: 'overview',
    component: () => import('./views/OverviewView.vue'),
    meta: { title: 'Overview' },
  },
  {
    path: '/transactions',
    name: 'transactions',
    component: () => import('./views/TransactionsView.vue'),
    meta: { title: 'Transactions' },
  },
  {
    path: '/transactions/new',
    name: 'transaction-new',
    component: () => import('./views/TransactionsView.vue'),
    meta: { title: 'New transaction' },
  },
  {
    path: '/transactions/:id/edit',
    name: 'transaction-edit',
    component: () => import('./views/TransactionsView.vue'),
    meta: { title: 'Edit transaction' },
  },
  {
    path: '/accounts',
    name: 'accounts',
    component: () => import('./views/AccountsView.vue'),
    meta: { title: 'Accounts' },
  },
  {
    path: '/accounts/:id',
    name: 'account-detail',
    component: () => import('./views/AccountDetailView.vue'),
    meta: { title: 'Account' },
  },
  {
    path: '/cards',
    name: 'cards',
    component: () => import('./views/CardsView.vue'),
    meta: { title: 'Cards' },
  },
  {
    path: '/debits',
    name: 'debits',
    component: () => import('./views/DebitsView.vue'),
    meta: { title: 'Debits' },
  },
  {
    path: '/budgets',
    name: 'budgets',
    component: () => import('./views/BudgetsView.vue'),
    meta: { title: 'Budgets' },
  },
  {
    path: '/income',
    name: 'income',
    component: () => import('./views/IncomeView.vue'),
    meta: { title: 'Income' },
  },
  {
    path: '/calendar',
    name: 'calendar',
    component: () => import('./views/CalendarView.vue'),
    meta: { title: 'Calendar' },
  },
  {
    path: '/goals',
    name: 'goals',
    component: () => import('./views/GoalsView.vue'),
    meta: { title: 'Goals' },
  },
  {
    path: '/recurring',
    name: 'recurring',
    component: () => import('./views/RecurringView.vue'),
    meta: { title: 'Bills and subscriptions' },
  },
  {
    path: '/investments',
    name: 'investments',
    component: () => import('./views/InvestmentsView.vue'),
    meta: { title: 'Investments' },
  },
  {
    path: '/investments/:id',
    name: 'investment-detail',
    component: () => import('./views/InvestmentDetailView.vue'),
    meta: { title: 'Investment detail' },
  },
  {
    path: '/books',
    name: 'books',
    component: BooksView,
    meta: { title: 'Books (ledgers)' },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('./views/SettingsView.vue'),
    meta: { title: 'Settings' },
  },
  {
    path: '/reports',
    name: 'reports',
    component: () => import('./views/ReportsView.vue'),
    meta: { title: 'Reports' },
  },
  {
    path: '/business/:section?',
    name: 'business',
    component: () => import('./views/business/BusinessView.vue'),
    meta: { title: 'Business bookkeeping' },
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('./views/NotFoundView.vue'),
    meta: { title: 'Not found' },
  },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior() {
    return { top: 0 };
  },
});

export default router;
