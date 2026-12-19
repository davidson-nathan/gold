<script setup>
import { computed } from 'vue';

const props = defineProps({
  title: { type: String, required: true },
  currency: { type: String, required: true },
  limit: { type: Number, default: null },
  spent: { type: Number, default: 0 },
  pending: { type: Number, default: 0 },
  remaining: { type: Number, default: null },
  dailyAllowance: { type: Number, default: null },
  previousSpent: { type: Number, default: null },
  previousMonth: { type: String, default: '' },
  formatMoney: { type: Function, required: true },
});
const progress = computed(() =>
  props.limit > 0 ? Math.min(100, (props.spent / props.limit) * 100) : 0,
);
</script>

<template>
  <article class="spending-progress">
    <h4>
      {{ title }} <small>{{ currency }}</small>
    </h4>
    <dl>
      <div>
        <dt>Limit</dt>
        <dd>{{ limit == null ? 'No limit' : formatMoney(limit, currency) }}</dd>
      </div>
      <div>
        <dt>Cleared spent</dt>
        <dd>{{ formatMoney(spent, currency) }}</dd>
      </div>
      <div>
        <dt>Pending</dt>
        <dd>{{ formatMoney(pending, currency) }}</dd>
      </div>
      <div>
        <dt>Remaining</dt>
        <dd>
          {{
            remaining == null
              ? 'Not available'
              : formatMoney(remaining, currency)
          }}
        </dd>
      </div>
      <div>
        <dt>Daily allowance</dt>
        <dd>
          {{
            dailyAllowance == null
              ? 'Not available'
              : formatMoney(dailyAllowance, currency)
          }}
        </dd>
      </div>
      <div v-if="previousSpent != null">
        <dt>{{ previousMonth }} spent</dt>
        <dd>{{ formatMoney(previousSpent, currency) }}</dd>
      </div>
    </dl>
    <progress
      v-if="limit > 0"
      :value="progress"
      max="100"
      :aria-label="`${title} budget used`"
    ></progress>
  </article>
</template>

<style scoped>
.spending-progress {
  min-width: 0;
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  background: var(--surface);
}
h4 {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}
small {
  color: var(--text-muted);
}
dl {
  display: grid;
  gap: var(--space-1);
  margin: 0;
}
dl > div {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
}
dt {
  color: var(--text-muted);
}
dd {
  margin: 0;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
progress {
  width: 100%;
  margin-top: var(--space-3);
}
</style>
