<script setup>
import Card from '../ui/Card.vue';
import EmptyState from '../ui/EmptyState.vue';
import Icon from '../ui/Icon.vue';

/**
 * Insight entries with a severity icon and color, the message and a link to
 * the view that owns the problem.
 *
 * @typedef {Object} Insight
 * @property {string} id stable rule id
 * @property {'alert'|'warning'|'info'} severity severity level
 * @property {string} [title] short heading
 * @property {string} message explanatory text
 * @property {{ label: string, route: string }} [action] link to the owning view
 *
 * @typedef {Object} InsightsListProps
 * @property {Insight[]} [insights] insight entries, most severe first
 */

/** @type {InsightsListProps} */
defineProps({
  insights: { type: Array, default: () => [] },
});

const SEVERITIES = Object.freeze({
  alert: { icon: 'triangle-alert', label: 'Alert' },
  warning: { icon: 'circle-alert', label: 'Warning' },
  info: { icon: 'info', label: 'Info' },
});

/**
 * @param {string} severity severity of an insight
 * @returns {{ icon: string, label: string }} its icon and label
 */
function severityFor(severity) {
  return SEVERITIES[severity] ?? SEVERITIES.info;
}
</script>

<template>
  <Card title="Insights">
    <EmptyState
      v-if="insights.length === 0"
      icon="sparkles"
      title="No insights right now"
      description="Alerts about budgets, cards and bills show up here."
    >
      <template #action>
        <a class="link-button" href="#/reports">Open reports</a>
      </template>
    </EmptyState>
    <ul v-else class="insights-list">
      <li
        v-for="insight in insights"
        :key="insight.id"
        class="insight-row"
        :class="`severity-${insight.severity}`"
        :data-severity="insight.severity"
      >
        <span class="insight-icon" aria-hidden="true">
          <Icon :name="severityFor(insight.severity).icon" :size="20" />
        </span>
        <div class="insight-body">
          <p class="insight-message">{{ insight.message }}</p>
          <a
            v-if="insight.action"
            class="insight-action"
            :href="`#${insight.action.route}`"
          >
            {{ insight.action.label }}
          </a>
        </div>
      </li>
    </ul>
  </Card>
</template>

<style scoped>
.insights-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

.insight-row {
  display: flex;
  gap: var(--space-3);
  align-items: flex-start;
}

.insight-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  background: var(--surface-2);
  border-radius: 50%;
}

.severity-alert .insight-icon {
  color: var(--expense);
}

.severity-warning .insight-icon {
  color: var(--warning);
}

.severity-info .insight-icon {
  color: var(--transfer);
}

.insight-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.insight-message {
  font-size: 13px;
}

@media (max-width: 1160px) {
  .insight-message {
    overflow-wrap: anywhere;
  }
}

.insight-action {
  font-size: 12px;
  font-weight: 600;
}

.link-button {
  font-weight: 600;
}
</style>
