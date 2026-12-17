import { createHash } from 'node:crypto';

export const DEFAULT_CATEGORY_TIMESTAMP = '2025-01-01T00:00:00.000Z';

const CATEGORY_DEFINITIONS = [
  ['Salary', 'income', 'Income', 'briefcase', '#1f9d6a'],
  ['Freelance', 'income', 'Income', 'laptop', '#2f9e8f'],
  ['Investment income', 'income', 'Income', 'trending-up', '#3b82c4'],
  ['Other income', 'income', 'Income', 'hand-coins', '#667085'],
  ['Rent', 'expense', 'Housing', 'key-round', '#c9951b'],
  ['Mortgage', 'expense', 'Housing', 'landmark', '#b8860b'],
  ['Utilities', 'expense', 'Housing', 'plug-zap', '#d98b06'],
  ['Internet', 'expense', 'Housing', 'wifi', '#3b82c4'],
  ['Home maintenance', 'expense', 'Housing', 'wrench', '#8a6d3b'],
  ['Groceries', 'expense', 'Groceries', 'shopping-cart', '#1f9d6a'],
  ['Dining', 'expense', 'Dining', 'utensils', '#d98b06'],
  ['Coffee', 'expense', 'Dining', 'coffee', '#a0682a'],
  ['Fuel', 'expense', 'Transport', 'fuel', '#d9534f'],
  ['Transit', 'expense', 'Transport', 'bus', '#3b82c4'],
  ['Parking', 'expense', 'Transport', 'circle-parking', '#667085'],
  ['Car maintenance', 'expense', 'Transport', 'wrench', '#8a6d3b'],
  ['Shopping', 'expense', 'Shopping', 'shopping-bag', '#d64570'],
  ['Electronics', 'expense', 'Shopping', 'smartphone', '#7c5cd6'],
  ['Health', 'expense', 'Health', 'heart-pulse', '#d9534f'],
  ['Fitness', 'expense', 'Health', 'dumbbell', '#1f9d6a'],
  ['Entertainment', 'expense', 'Entertainment', 'clapperboard', '#7c5cd6'],
  ['Subscriptions', 'expense', 'Entertainment', 'repeat', '#2f6fed'],
  ['Travel', 'expense', 'Travel', 'plane', '#3b82c4'],
  ['Insurance', 'expense', 'Insurance', 'shield-check', '#667085'],
  ['Education', 'expense', 'Education', 'graduation-cap', '#7c5cd6'],
  ['Bank fees', 'expense', 'Bank fees', 'banknote', '#667085'],
  ['Gifts and donations', 'expense', 'Gifts and donations', 'gift', '#d64570'],
  ['Taxes', 'expense', 'Taxes', 'percent', '#d9534f'],
  ['Card interest', 'expense', 'Card interest', 'credit-card', '#d98b06'],
];

function slugify(name) {
  return name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '');
}

function stableId(slug) {
  const hex = createHash('sha256')
    .update(`gold:category:${slug}`)
    .digest('hex')
    .slice(0, 32)
    .split('');
  hex[12] = '4';
  hex[16] = '8';
  const text = hex.join('');
  return [
    text.slice(0, 8),
    text.slice(8, 12),
    text.slice(12, 16),
    text.slice(16, 20),
    text.slice(20, 32),
  ].join('-');
}

/**
 * Builds a fresh copy of the seeded categories. Ids are derived from the
 * category name, so they are stable across runs and installs.
 */
export function defaultCategories() {
  return CATEGORY_DEFINITIONS.map(([name, kind, group, icon, color]) => ({
    id: stableId(slugify(name)),
    name,
    kind,
    group,
    color,
    icon,
    archived: false,
    isDefault: true,
    createdAt: DEFAULT_CATEGORY_TIMESTAMP,
    updatedAt: DEFAULT_CATEGORY_TIMESTAMP,
  }));
}
