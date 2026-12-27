<script setup>
import { computed } from 'vue';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import Badge from '../ui/Badge.vue';
import DropdownMenu from '../ui/DropdownMenu.vue';
import Icon from '../ui/Icon.vue';
import ProgressBar from '../ui/ProgressBar.vue';

/**
 * GoalCard props.
 *
 * @typedef {Object} GoalCardProps
 * @property {object} goal evaluated goal returned by the goals API
 * @property {string} [baseCurrency] base currency of the application
 * @property {boolean} [highlighted] draws the focus outline of the card
 */

/** @type {GoalCardProps} */
const props = defineProps({
  goal: { type: Object, required: true },
  baseCurrency: { type: String, default: 'USD' },
  highlighted: { type: Boolean, default: false },
});

/**
 * Emits the requested action with the goal it applies to.
 *
 * @type {(event: 'edit'|'archive'|'contribute'|'remove', payload: object) => void}
 */
const emit = defineEmits([
  'edit',
  'archive',
  'contribute',
  'remove',
  'reserve',
]);

const STATUS = Object.freeze({
  achieved: { label: 'Achieved', tone: 'success', progress: 'income' },
  'on-track': { label: 'On track', tone: 'info', progress: 'accent' },
  behind: { label: 'Behind', tone: 'warning', progress: 'warning' },
});

const { money } = useMoney();
const { formatDate, monthLabel } = useDate();

const status = computed(() => STATUS[props.goal.status] ?? STATUS['on-track']);

const showBase = computed(() => props.goal.currency !== props.baseCurrency);

const progressPercent = computed(() =>
  Math.min(100, Math.max(0, Number(props.goal.progress ?? 0) * 100)),
);

const menuItems = computed(() => {
  const items = [
    { id: 'edit', label: 'Edit', icon: 'pencil' },
    {
      id: 'archive',
      label: props.goal.archived ? 'Unarchive' : 'Archive',
      icon: props.goal.archived ? 'refresh-cw' : 'package',
    },
  ];
  if (props.goal.reserve)
    items.push({
      id: 'reserve',
      label: 'Review reserve cycles',
      icon: 'calendar',
    });
  if (!props.goal.archived) {
    items.push({ id: 'contribute', label: 'Add contribution', icon: 'plus' });
  }
  items.push({ id: 'remove', label: 'Delete', icon: 'trash-2', danger: true });
  return items;
});

/**
 * @param {string} action chosen menu entry id
 * @returns {void}
 */
function onMenu(action) {
  if (action === 'reserve') {
    emit('reserve', props.goal);
    return;
  }
  if (action === 'edit') {
    emit('edit', props.goal);
  } else if (action === 'archive') {
    emit('archive', props.goal);
  } else if (action === 'contribute') {
    emit('contribute', props.goal);
  } else if (action === 'remove') {
    emit('remove', props.goal);
  }
}
</script>

<template>
  <article
    class="goal-card"
    :class="{ 'is-highlighted': highlighted }"
    :data-goal-id="goal.id"
    :data-status="goal.status"
  >
    <header class="goal-header">
      <span class="goal-icon" :style="{ '--goal-color': goal.color }">
        <Icon :name="goal.icon" :size="20" />
      </span>
      <div class="goal-title">
        <h3 class="goal-name">{{ goal.name }}</h3>
        <p class="goal-subtitle muted">
          {{ goal.currency }} {{ goal.reserve ? 'reserve' : 'goal' }}
          <span v-if="goal.archived"> · Archived</span>
        </p>
      </div>
      <Badge :tone="status.tone">{{ status.label }}</Badge>
      <DropdownMenu
        :items="menuItems"
        :label="`Actions for ${goal.name}`"
        @select="onMenu"
      >
        <template #trigger>
          <Icon name="ellipsis" :size="16" />
        </template>
      </DropdownMenu>
    </header>

    <div class="goal-amounts">
      <span class="goal-saved numeric">
        {{ money(goal.saved, goal.currency) }}
      </span>
      <span class="goal-of muted">
        of {{ money(goal.targetAmount, goal.currency) }}
      </span>
    </div>

    <span
      v-if="showBase && goal.savedBase != null"
      class="goal-base muted numeric"
      :data-base-value="money(goal.savedBase, baseCurrency)"
    >
      {{ money(goal.savedBase, baseCurrency) }}
    </span>

    <ProgressBar
      :value="progressPercent"
      :label="`${goal.name} progress`"
      :tone="status.progress"
    />

    <button
      v-if="goal.reserve"
      type="button"
      class="field-hint"
      @click="emit('reserve', goal)"
    >
      Review reserve cycles
    </button>
    <dl v-if="goal.reserveSummary" class="goal-figures">
      <div class="goal-figure">
        <dt>Next due</dt>
        <dd>{{ formatDate(goal.reserveSummary.open.dueDate) }}</dd>
      </div>
      <div class="goal-figure">
        <dt>Cycle saved</dt>
        <dd>{{ money(goal.reserveSummary.open.saved, goal.currency) }}</dd>
      </div>
      <div class="goal-figure">
        <dt>Required monthly</dt>
        <dd>
          {{ money(goal.reserveSummary.open.requiredMonthly, goal.currency) }}
        </dd>
      </div>
      <div class="goal-figure">
        <dt>Funding gap</dt>
        <dd>{{ money(goal.reserveSummary.open.gap, goal.currency) }}</dd>
      </div>
    </dl>
    <dl v-else class="goal-figures">
      <div class="goal-figure">
        <dt>Remaining</dt>
        <dd class="numeric">{{ money(goal.remaining, goal.currency) }}</dd>
      </div>
      <div class="goal-figure">
        <dt>Deadline</dt>
        <dd class="numeric">
          <span v-if="goal.overdue" class="overdue">
            Overdue · {{ formatDate(goal.targetDate) }}
          </span>
          <template v-else>
            {{ goal.targetDate ? formatDate(goal.targetDate) : 'No deadline' }}
          </template>
        </dd>
      </div>
      <div class="goal-figure">
        <dt>Suggested monthly</dt>
        <dd class="numeric">
          {{
            goal.overdue
              ? 'Unavailable'
              : goal.targetDate
                ? money(goal.suggestedMonthly ?? 0, goal.currency)
                : 'Optional'
          }}
        </dd>
      </div>
      <div class="goal-figure">
        <dt>Planned contribution</dt>
        <dd class="numeric">
          {{ money(goal.plannedMonthly ?? 0, goal.currency) }}
        </dd>
      </div>
      <div
        v-if="goal.requiredWeekly !== null && goal.requiredWeekly !== undefined"
        class="goal-figure"
      >
        <dt>Required weekly</dt>
        <dd class="numeric">{{ money(goal.requiredWeekly, goal.currency) }}</dd>
      </div>
      <div
        v-if="
          (goal.estimatedCompletionMonth || goal.predictedDate) && !goal.overdue
        "
        class="goal-figure"
      >
        <dt>Estimated completion</dt>
        <dd class="numeric">
          {{
            goal.estimatedCompletionMonth
              ? monthLabel(goal.estimatedCompletionMonth)
              : `${formatDate(goal.predictedDate)} estimate`
          }}
        </dd>
      </div>
      <div v-if="goal.challengeStatus" class="goal-figure">
        <dt>Challenge</dt>
        <dd class="numeric">
          Period {{ goal.challengeStatus.period }} of
          {{ goal.challengeStatus.periodsTotal }} ·
          {{ money(goal.challengeStatus.dueAmount, goal.currency) }} due ·
          {{ goal.challengeStatus.met ? 'Met' : 'Not met' }}
        </dd>
      </div>
    </dl>
    <section
      v-if="goal.depositDates?.length && !goal.overdue"
      class="schedule"
      :aria-label="`Savings schedule for ${goal.name}`"
    >
      <h4>Savings schedule</h4>
      <p>
        {{ money(goal.suggestedMonthly, goal.currency) }} per month across
        {{ goal.depositDates.length }}
        {{ goal.depositDates.length === 1 ? 'deposit' : 'deposits' }}.
      </p>
      <ol>
        <li v-for="date in goal.depositDates" :key="date">
          {{ formatDate(date) }}
        </li>
      </ol>
    </section>
  </article>
</template>

<style scoped>
.goal-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  box-shadow: var(--shadow-sm);
  transition:
    border-color var(--transition-fast),
    box-shadow var(--transition-fast);
}

.goal-card.is-highlighted {
  border-color: var(--accent);
  box-shadow: var(--focus-ring);
}

.goal-header {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}

.goal-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  color: var(--goal-color, var(--accent));
  background: color-mix(
    in srgb,
    var(--goal-color, var(--accent)) 14%,
    transparent
  );
  border-radius: 50%;
}

.goal-title {
  flex: 1;
  min-width: 0;
}

.goal-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.goal-subtitle {
  font-size: 12px;
}

.goal-amounts {
  display: flex;
  gap: var(--space-2);
  align-items: baseline;
}

.goal-saved {
  font-size: 20px;
  font-weight: 600;
}

.goal-of {
  font-size: 12px;
}

.goal-base {
  margin-top: calc(-1 * var(--space-2));
  font-size: 12px;
}

.goal-figures {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin: 0;
}

.goal-figure {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 90px;
}

.goal-figure dt {
  color: var(--text-muted);
  font-size: 12px;
}

.goal-figure dd {
  margin: 0;
  font-weight: 600;
  white-space: nowrap;
}

.goal-months {
  font-weight: 400;
}

.overdue {
  color: var(--danger);
}

.schedule {
  padding-top: var(--space-2);
  border-top: 1px solid var(--border);
}

.schedule h4,
.schedule p {
  margin: 0;
}

.schedule ol {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding: 0;
  margin: var(--space-2) 0 0;
  list-style: none;
}

.schedule li {
  padding: 2px 6px;
  color: var(--text-muted);
  font-size: 12px;
  background: var(--surface-2);
  border-radius: var(--radius-s);
}
</style>
