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
  { id: 'JPY', label: 'JPY (¥)' },
]);

const DEMO_PROFILES = Object.freeze([
  { id: 'usd', name: 'Dollar only', baseCurrency: 'USD' },
  { id: 'brl', name: 'Real only', baseCurrency: 'BRL' },
  { id: 'mixed', name: 'Real with dollar', baseCurrency: 'BRL' },
]);

const app = useAppStore();
const reference = useReferenceStore();
const router = useRouter();
const { toast } = useToast();

const currency = ref('USD');
const selectedProfile = ref('usd');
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
      selectedProfile.value = app.baseCurrency === 'BRL' ? 'brl' : 'usd';
    }
  },
  { immediate: true },
);

/**
 * Selects a demo profile and applies its base currency to onboarding.
 *
 * @param {string} profileId
 * @returns {void}
 */
function selectDemoProfile(profileId) {
  selectedProfile.value = profileId;
  currency.value =
    DEMO_PROFILES.find((profile) => profile.id === profileId)?.baseCurrency ??
    currency.value;
}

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
 * Finishes onboarding with the chosen currency and opens the books screen,
 * where the sample books can be entered. The router is optional so the dialog
 * still renders in isolation.
 *
 * @returns {Promise<void>}
 */
async function browseSampleBooks() {
  if (busy.value) {
    return;
  }
  busy.value = true;
  try {
    await app.completeOnboarding(currency.value);
    if (router) {
      await router.push('/books');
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
    await api.data.demo(selectedProfile.value);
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

      <fieldset class="demo-profiles" role="radiogroup">
        <legend class="field-label">Demo account</legend>
        <label
          v-for="profile in DEMO_PROFILES"
          :key="profile.id"
          class="demo-profile"
          :data-demo-profile="profile.id"
          @click="selectDemoProfile(profile.id)"
        >
          <input
            v-model="selectedProfile"
            type="radio"
            name="demo-profile"
            :value="profile.id"
            @change="selectDemoProfile(profile.id)"
          />
          <span>{{ profile.name }}</span>
        </label>
      </fieldset>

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
        Sample books with realistic data are ready on the Books (ledgers)
        screen.
      </p>
      <Button
        variant="ghost"
        data-welcome-action="samples"
        :disabled="busy"
        @click="browseSampleBooks"
      >
        Try a sample book (ledger)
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

.demo-profiles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
  width: 100%;
  padding: 0;
  border: 0;
}

.demo-profiles legend {
  margin-bottom: var(--space-1);
}

.demo-profile {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 40px;
  padding: var(--space-2);
  color: var(--text);
  font-size: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  cursor: pointer;
}

.demo-profile:has(input:checked) {
  border-color: var(--accent);
  background: var(--surface-2);
}

.demo-profile input {
  accent-color: var(--accent);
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
