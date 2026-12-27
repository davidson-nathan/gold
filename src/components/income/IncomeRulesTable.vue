<script setup>
import { useMoney } from '../../composables/useMoney.js';
import { useDate } from '../../composables/useDate.js';
import Badge from '../ui/Badge.vue';
import Card from '../ui/Card.vue';
import DropdownMenu from '../ui/DropdownMenu.vue';
import Icon from '../ui/Icon.vue';

/**
 * One income rule row, merged from the income plan and the recurring rule.
 *
 * @typedef {Object} IncomeRuleRow
 * @property {string} ruleId recurring rule id
 * @property {string} name rule name
 * @property {number} amount native amount in minor units
 * @property {string} currency rule currency
 * @property {string} frequency recurring frequency
 * @property {string} startDate first occurrence date
 * @property {number|null} dayOfMonth monthly payday
 * @property {number|null} secondDayOfMonth second semimonthly payday
 * @property {string} nextPayDate next due date, or an empty string
 * @property {number|null} monthlyEquivalent monthly equivalent in the rule
 *   currency, or null when the recurring rule is unknown
 * @property {boolean} active whether the rule still posts
 */

/**
 * IncomeRulesTable props.
 *
 * @typedef {Object} IncomeRulesTableProps
 * @property {IncomeRuleRow[]} [rules] rows in display order
 * @property {string} [locale] BCP 47 locale used for weekday names
 */

/** @type {IncomeRulesTableProps} */
const props = defineProps({
  rules: { type: Array, default: () => [] },
  locale: { type: String, default: 'en-US' },
});

/**
 * Emits the row chosen from its menu.
 *
 * @type {(event: 'edit', payload: IncomeRuleRow) => void
 *   | (event: 'allocate', payload: IncomeRuleRow) => void}
 */
const emit = defineEmits(['edit', 'allocate']);

const MENU_ITEMS = Object.freeze([
  { id: 'edit', label: 'Edit', icon: 'pencil' },
  { id: 'allocate', label: 'Apply allocation', icon: 'hand-coins' },
]);

const { money } = useMoney();
const { formatDate } = useDate();

/**
 * @param {number} value positive day of month
 * @returns {string} the day with its English ordinal suffix
 */
function ordinal(value) {
  const day = Number(value);
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) {
    return `${day}th`;
  }
  if (day % 10 === 1) {
    return `${day}st`;
  }
  if (day % 10 === 2) {
    return `${day}nd`;
  }
  if (day % 10 === 3) {
    return `${day}rd`;
  }
  return `${day}th`;
}

/**
 * @param {string} date calendar date in the YYYY-MM-DD form
 * @param {string} locale BCP 47 locale
 * @returns {string} the weekday name, empty for an invalid date
 */
function weekdayName(date, locale) {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    timeZone: 'UTC',
  }).format(parsed);
}

/**
 * Plain-language payday schedule of a rule.
 *
 * @param {IncomeRuleRow} rule row to describe
 * @returns {string} schedule sentence
 */
function scheduleText(rule) {
  const day = rule.dayOfMonth;
  switch (rule.frequency) {
    case 'once':
      return rule.startDate
        ? `One time on ${formatDate(rule.startDate)}`
        : 'One time';
    case 'weekly':
      return `Weekly on ${weekdayName(rule.startDate, props.locale)}`;
    case 'biweekly':
      return `Every two weeks on ${weekdayName(rule.startDate, props.locale)}`;
    case 'semimonthly':
      return rule.secondDayOfMonth
        ? `Twice a month on the ${ordinal(day)} and ${ordinal(rule.secondDayOfMonth)}`
        : `Twice a month on the ${ordinal(day)}`;
    case 'quarterly':
      return `Every 3 months on the ${ordinal(day)}`;
    case 'yearly':
      return `Yearly on the ${ordinal(day)}`;
    case 'monthly':
      return day === 31
        ? 'Monthly on the last day'
        : `Monthly on the ${ordinal(day)}`;
    default:
      return 'No schedule';
  }
}

/**
 * @param {IncomeRuleRow} rule row whose menu was used
 * @param {string} id chosen menu entry id
 * @returns {void}
 */
function onSelect(rule, id) {
  if (id === 'edit') {
    emit('edit', rule);
  } else if (id === 'allocate') {
    emit('allocate', rule);
  }
}
</script>

<template>
  <Card
    title="Income rules"
    subtitle="Paydays, next pay dates and monthly equivalents."
  >
    <div class="table-scroll compact-table" data-hscroll>
      <table class="rules-table" data-income-rules>
        <thead>
          <tr>
            <th scope="col">Rule</th>
            <th scope="col">Amount</th>
            <th scope="col">Payday</th>
            <th scope="col">Next pay date</th>
            <th scope="col">Monthly equivalent</th>
            <th scope="col"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="rule in rules"
            :key="rule.ruleId"
            :data-rule-id="rule.ruleId"
          >
            <td>
              <span class="rule-name">{{ rule.name }}</span>
              <Badge v-if="!rule.active" tone="neutral">Inactive</Badge>
            </td>
            <td class="numeric" data-native-amount data-label="Amount">
              {{ money(rule.amount, rule.currency) }}
            </td>
            <td class="schedule" data-label="Payday">
              {{ scheduleText(rule) }}
            </td>
            <td class="numeric" data-next-pay-date data-label="Next pay date">
              {{
                rule.nextPayDate
                  ? formatDate(rule.nextPayDate)
                  : 'Not scheduled'
              }}
            </td>
            <td
              class="numeric"
              data-monthly-equivalent
              data-label="Monthly equivalent"
            >
              {{
                rule.monthlyEquivalent === null
                  ? 'Not available'
                  : money(rule.monthlyEquivalent, rule.currency)
              }}
            </td>
            <td class="row-actions" data-label="Actions">
              <DropdownMenu
                floating
                :items="MENU_ITEMS"
                :label="`Actions for ${rule.name}`"
                @select="onSelect(rule, $event)"
              >
                <template #trigger>
                  <Icon name="ellipsis-vertical" :size="16" />
                </template>
              </DropdownMenu>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </Card>
</template>

<style scoped>
.table-scroll {
  position: relative;
  width: 100%;
  min-width: 0;
  overflow-x: auto;
}

.rules-table {
  width: 100%;
}

.rule-name {
  margin-right: var(--space-2);
  font-weight: 600;
}

.schedule {
  color: var(--text-muted);
}

.row-actions {
  width: 1%;
  text-align: right;
  white-space: nowrap;
}
</style>
