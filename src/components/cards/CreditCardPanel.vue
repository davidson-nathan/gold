<script setup>
import { computed } from 'vue';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import UtilizationGauge from './UtilizationGauge.vue';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import Icon from '../ui/Icon.vue';

/**
 * CreditCardPanel props.
 *
 * @typedef {Object} CreditCardPanelProps
 * @property {object} card credit card summary from the credit cards API
 */

/** @type {CreditCardPanelProps} */
const props = defineProps({
  card: { type: Object, required: true },
});

/**
 * Emits the requested action of the panel.
 *
 * @type {(event: 'edit'|'payment', payload: object) => void}
 */
const emit = defineEmits(['edit', 'payment']);

const { formatDate } = useDate();
const { money, percent } = useMoney();

const currency = computed(() => props.card.currency ?? 'USD');
const utilization = computed(() => Number(props.card.utilization ?? 0));
const remaining = computed(() =>
  Number(props.card.remainingStatementBalance ?? 0),
);
const paymentDisabled = computed(() => remaining.value <= 0);

const utilizationTone = computed(() => {
  if (utilization.value > 0.7) {
    return 'danger';
  }
  if (utilization.value > 0.3) {
    return 'warning';
  }
  return 'success';
});

const dueTone = computed(() => {
  const days = Number(props.card.daysUntilDue ?? 0);
  if (days < 0) {
    return 'danger';
  }
  if (days <= 3) {
    return 'warning';
  }
  return 'neutral';
});

const dueLabel = computed(() => {
  const days = Number(props.card.daysUntilDue ?? 0);
  if (days === 0) {
    return 'Due today';
  }
  if (days === 1) {
    return 'Due tomorrow';
  }
  if (days > 0) {
    return `Due in ${days} days`;
  }
  return `${Math.abs(days)} days overdue`;
});

/**
 * Asks the parent to open the payment drawer for this card.
 *
 * @returns {void}
 */
function requestPayment() {
  if (!paymentDisabled.value) {
    emit('payment', props.card);
  }
}

/**
 * Asks the parent to open the edit dialog for this card.
 *
 * @returns {void}
 */
function requestEdit() {
  emit('edit', props.card);
}
</script>

<template>
  <Card class="card-panel" data-card-panel>
    <template #header>
      <div class="panel-head">
        <div class="panel-title">
          <span class="panel-icon" aria-hidden="true">
            <Icon name="credit-card" :size="20" />
          </span>
          <div>
            <h3>{{ card.name }}</h3>
            <p class="muted panel-currency">{{ card.currency }}</p>
          </div>
        </div>
        <Badge :tone="utilizationTone"> {{ percent(utilization) }} used </Badge>
      </div>
    </template>

    <div class="panel-figures">
      <div class="figure">
        <span class="figure-label">Limit</span>
        <span class="figure-value numeric">
          {{ money(card.limit, currency) }}
        </span>
      </div>
      <div class="figure">
        <span class="figure-label">Owed</span>
        <span class="figure-value numeric">
          {{ money(card.owed, currency) }}
        </span>
      </div>
      <div class="figure">
        <span class="figure-label">Available</span>
        <span class="figure-value numeric">
          {{ money(card.available, currency) }}
        </span>
      </div>
    </div>

    <p v-if="card.unbilledCommitments > 0" class="muted">
      Unbilled commitments: {{ money(card.unbilledCommitments, currency) }}.
      Issuers may reserve the full limit at purchase. Available credit shown
      uses recorded balances only.
    </p>
    <UtilizationGauge :value="utilization" label="Utilization" />

    <dl class="panel-details">
      <div class="detail">
        <dt>Statement date</dt>
        <dd>{{ formatDate(card.lastStatementDate) }}</dd>
      </div>
      <div class="detail">
        <dt>Due date</dt>
        <dd class="detail-due">
          <span>{{ formatDate(card.nextDueDate) }}</span>
          <Badge :tone="dueTone">{{ dueLabel }}</Badge>
        </dd>
      </div>
      <div class="detail">
        <dt>Statement balance</dt>
        <dd class="numeric">{{ money(card.statementBalance, currency) }}</dd>
      </div>
      <div class="detail">
        <dt>Minimum payment</dt>
        <dd class="numeric">{{ money(card.minPayment, currency) }}</dd>
      </div>
      <div class="detail">
        <dt>Remaining statement balance</dt>
        <dd class="numeric">{{ money(remaining, currency) }}</dd>
      </div>
      <div class="detail">
        <dt>Current charges</dt>
        <dd class="numeric">{{ money(card.currentCharges, currency) }}</dd>
      </div>
    </dl>

    <template #footer>
      <div class="panel-actions">
        <Button
          variant="primary"
          size="sm"
          :disabled="paymentDisabled"
          @click="requestPayment"
        >
          <Icon name="banknote" :size="16" />
          Record payment
        </Button>
        <Button variant="secondary" size="sm" @click="requestEdit">
          <Icon name="pencil" :size="16" />
          Edit card
        </Button>
        <a class="panel-link" :href="`#/accounts/${card.id}`">
          View transactions
        </a>
      </div>
    </template>
  </Card>
</template>

<style scoped>
.card-panel {
  height: 100%;
}

.panel-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-start;
  justify-content: space-between;
}

.panel-title {
  display: flex;
  gap: var(--space-3);
  align-items: center;
}

.panel-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  color: var(--text-muted);
  background: var(--surface-2);
  border-radius: 50%;
}

.panel-currency {
  font-size: 12px;
}

.panel-figures {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-3);
  margin-bottom: var(--space-4);
}

.figure {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.figure-label {
  color: var(--text-muted);
  font-size: 12px;
}

.figure-value {
  overflow-wrap: anywhere;
  font-weight: 600;
}

.panel-details {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
  gap: var(--space-3);
  margin: var(--space-4) 0 0;
}

.detail {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.detail dt {
  color: var(--text-muted);
  font-size: 12px;
}

.detail dd {
  margin: 0;
  font-weight: 600;
}

.detail-due {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.panel-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.panel-link {
  margin-left: auto;
  font-size: 12px;
  font-weight: 600;
}

@media (max-width: 584px) {
  .panel-figures {
    grid-template-columns: minmax(0, 1fr);
  }

  .panel-link {
    margin-left: 0;
  }
}
</style>
