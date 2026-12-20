const ACCOUNT_ROLES = Object.freeze([
  'checking',
  'savings',
  'cash',
  'rewardsCard',
  'loan',
  'brokerage',
  'travelCard',
]);

const USD_CURRENCIES = Object.freeze(
  Object.fromEntries(ACCOUNT_ROLES.map((role) => [role, 'USD'])),
);
const BRL_CURRENCIES = Object.freeze(
  Object.fromEntries(ACCOUNT_ROLES.map((role) => [role, 'BRL'])),
);
const MIXED_CURRENCIES = Object.freeze({
  checking: 'BRL',
  savings: 'BRL',
  cash: 'BRL',
  rewardsCard: 'BRL',
  loan: 'BRL',
  brokerage: 'USD',
  travelCard: 'USD',
});

const USD_PAYEES = Object.freeze({
  grocery: Object.freeze(['Green Basket', 'Corner Market', 'Fresh Fields']),
  dining: Object.freeze(['Taverna Lucia', 'Sushi Corner', 'Pasta House']),
  coffee: Object.freeze(['Daily Grind', 'Bean Street']),
  fuel: Object.freeze(['Metro Fuel', 'Route 9 Fuel']),
  shopping: Object.freeze(['Northside Mall', 'Urban Goods']),
});
const BRL_PAYEES = Object.freeze({
  grocery: Object.freeze([
    'Mercado Bom Preço',
    'Feira da Praça',
    'Supermercado Central',
  ]),
  dining: Object.freeze([
    'Cantina Brasileira',
    'Sabor do Brasil',
    'Casa da Massa',
  ]),
  coffee: Object.freeze(['Café da Esquina', 'Grão Brasileiro']),
  fuel: Object.freeze(['Posto Avenida', 'Combustíveis Brasil']),
  shopping: Object.freeze(['Shopping Central', 'Lojas Brasileiras']),
});

export const DEMO_FX_RATES = Object.freeze({ USD: 1, BRL: 5.4, JPY: 150 });
export const DEMO_PROFILE_IDS = Object.freeze(['usd', 'brl', 'mixed']);
export const DEMO_PROFILES = Object.freeze({
  usd: Object.freeze({
    name: 'Dollar only',
    description: 'A demo account with all accounts and budgets in US dollars.',
    baseCurrency: 'USD',
    accountCurrency: USD_CURRENCIES,
    payees: USD_PAYEES,
  }),
  brl: Object.freeze({
    name: 'Real only',
    description:
      'A demo account with all accounts and budgets in Brazilian reais.',
    baseCurrency: 'BRL',
    accountCurrency: BRL_CURRENCIES,
    payees: BRL_PAYEES,
  }),
  mixed: Object.freeze({
    name: 'Real with dollar',
    description:
      'A demo account with daily accounts in reais and investments and travel credit in US dollars.',
    baseCurrency: 'BRL',
    accountCurrency: MIXED_CURRENCIES,
    payees: BRL_PAYEES,
  }),
});
