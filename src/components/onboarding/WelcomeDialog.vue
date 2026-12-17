<script setup>
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import api from '../../api/index.js';
import { useAppStore } from '../../stores/app.js';
import { useReferenceStore } from '../../stores/reference.js';
import { useToast } from '../../composables/useToast.js';
import Button from '../ui/Button.vue';
import Modal from '../ui/Modal.vue';

const CURRENCY_ENTRIES = Object.freeze([
  { id: 'USD', label: 'USD ($)' },
  { id: 'BRL', label: 'BRL (R$)' },
]);

const app = useAppStore();
const reference = useReferenceStore();
const router = useRouter();
const { toast } = useToast();

const currency = ref('USD');
const busy = ref(false);

/**
 * The dialog is shown once the store is ready and until onboarding is
 * complete. It has no close event handler, so Escape and a backdrop click
 * cannot dismiss it: the user must pick one of the actions.
 */
const open = computed(() => app.ready && !app.onboarded);

watch(
  open,
  (value) => {
    if (value) {
      currency.value = app.baseCurrency;
    }
  },
  { immediate: true },
);

/**
 * Applies the chosen currency and marks onboarding complete.
 *
 * @returns {Promise<void>}
 */
async function startFresh() {
  if (busy.value) {
    return;
  }
  busy.value = true;
  try {
    await app.completeOnboarding(currency.value);
    toast.success('Welcome to Gold.');
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    busy.value = false;
  }
}

/**
 * Finishes onboarding with the chosen currency and opens the sample data
 * manager in Settings. The router is optional so the dialog still renders in
 * isolation.
 *
 * @returns {Promise<void>}
 */
async function browseSamples() {
  if (busy.value) {
    return;
  }
  busy.value = true;
  try {
    await app.completeOnboarding(currency.value);
    if (router) {
      await router.push({ path: '/settings', query: { section: 'data' } });
    }
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    busy.value = false;
  }
}

/**
 * Loads the demo dataset and reloads the app state around it.
 *
 * @returns {Promise<void>}
 */
async function exploreDemo() {
  if (busy.value) {
    return;
  }
  busy.value = true;
  try {
    await api.data.demo();
    await app.reloadSettings();
    app.applyAppearance();
    await reference.refresh();
    toast.success('Demo data loaded.');
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Modal :open="open" label="Welcome to Gold" size="sm" data-dialog="welcome">
    <div class="welcome" :data-loading="busy ? 'true' : undefined">
      <span class="welcome-mark" aria-hidden="true">G</span>
      <h2 class="welcome-title">Welcome to Gold</h2>
      <p class="welcome-text">
        Gold is a local-first finance app that keeps everything on this
        computer. Pick the currency you use most; you can change it later in
        Settings.
      </p>

      <div class="field-block">
        <label class="field-label" for="welcome-currency">Currency</label>
        <select id="welcome-currency" v-model="currency" data-field="currency">
          <option
            v-for="entry in CURRENCY_ENTRIES"
            :key="entry.id"
            :value="entry.id"
          >
            {{ entry.label }}
          </option>
        </select>
      </div>

      <div class="welcome-actions">
        <Button
          variant="primary"
          data-welcome-action="demo"
          :disabled="busy"
          @click="exploreDemo"
        >
          Explore with demo data
        </Button>
        <Button
          variant="secondary"
          data-welcome-action="start-fresh"
          :disabled="busy"
          @click="startFresh"
        >
          Start fresh
        </Button>
      </div>

      <p class="welcome-samples">
        Young professional, Family, Freelancer and Debt payoff investor are
        ready in Settings &gt; Data.
      </p>
      <Button
        variant="ghost"
        data-welcome-action="samples"
        :disabled="busy"
        @click="browseSamples"
      >
        Browse sample data
      </Button>
    </div>
  </Modal>
</template>

<style scoped>
.welcome {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  align-items: flex-start;
}

.welcome-mark {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  color: var(--on-accent);
  font-size: 22px;
  font-weight: 700;
  background: var(--accent);
  border-radius: 50%;
}

.welcome-title {
  font-size: 20px;
}

.welcome-text {
  color: var(--text-muted);
}

.field-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  width: 100%;
}

.field-label {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.welcome-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.welcome-samples {
  color: var(--text-muted);
  font-size: 12px;
}
</style>
