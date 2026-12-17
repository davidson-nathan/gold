<script setup>
import { ref } from 'vue';
import { useAppStore } from '../../stores/app.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import SegmentedControl from '../ui/SegmentedControl.vue';
import StatCard from '../ui/StatCard.vue';

/** Theme choices of the segmented control. */
const THEME_OPTIONS = Object.freeze([
  { value: 'system', label: 'System', icon: 'monitor' },
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
]);

/**
 * Accent presets with the swatch color used by the picker. The swatch is the
 * only dynamic inline style in the view; every other color comes from tokens.
 */
const ACCENT_OPTIONS = Object.freeze([
  { id: 'gold', label: 'Gold', color: '#c9951b' },
  { id: 'emerald', label: 'Emerald', color: '#1f9d6a' },
  { id: 'sapphire', label: 'Sapphire', color: '#2f6fed' },
  { id: 'violet', label: 'Violet', color: '#7c5cd6' },
  { id: 'rose', label: 'Rose', color: '#d64570' },
]);

const app = useAppStore();
const { money } = useMoney();
const { toast } = useToast();

const saving = ref(false);

/**
 * Sends one appearance field and lets the store apply it immediately.
 *
 * @param {{ theme?: string, accent?: string }} partial changed field
 * @returns {Promise<void>}
 */
async function change(partial) {
  if (saving.value) {
    return;
  }
  saving.value = true;
  try {
    await app.updateSettings(partial);
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section
    class="settings-section"
    data-settings-section="appearance"
    :data-loading="saving ? 'true' : undefined"
  >
    <Card title="Appearance" subtitle="Theme and accent color of the app">
      <div class="section-form">
        <div class="field-block">
          <span class="field-label">Theme</span>
          <SegmentedControl
            :model-value="app.theme"
            :options="THEME_OPTIONS"
            label="Theme"
            @update:model-value="change({ theme: $event })"
          />
        </div>

        <div class="field-block">
          <span class="field-label">Accent</span>
          <div class="accent-row" role="group" aria-label="Accent color">
            <button
              v-for="option in ACCENT_OPTIONS"
              :key="option.id"
              type="button"
              class="accent-swatch"
              :class="{ 'is-selected': app.accent === option.id }"
              :aria-label="`${option.label} accent`"
              :aria-pressed="app.accent === option.id"
              :data-accent-option="option.id"
              :style="{ background: option.color }"
              @click="change({ accent: option.id })"
            ></button>
          </div>
        </div>
      </div>
    </Card>

    <Card title="Preview" subtitle="A sample of the current theme and accent">
      <div class="preview">
        <StatCard
          label="Net worth"
          :value="money(1234567, app.baseCurrency)"
          hint="+2.4% this month"
          icon="wallet"
        />
        <div class="preview-row">
          <Badge tone="success">On track</Badge>
          <Badge tone="warning">Due soon</Badge>
          <Badge tone="info">Transfer</Badge>
        </div>
        <div class="preview-row">
          <Button variant="primary">Primary action</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
        </div>
      </div>
    </Card>
  </section>
</template>

<style scoped>
.section-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.field-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.field-label {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.accent-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.accent-swatch {
  width: 36px;
  height: 36px;
  border: 2px solid transparent;
  border-radius: 50%;
  box-shadow: inset 0 0 0 2px var(--surface);
  transition:
    transform var(--transition-fast),
    border-color var(--transition-fast);
}

.accent-swatch:hover {
  transform: scale(1.05);
}

.accent-swatch.is-selected {
  border-color: var(--text);
}

.accent-swatch:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.preview {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.preview-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
</style>
