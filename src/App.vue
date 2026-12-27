<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { loadServerInfo } from './api/client.js';
import { useAppStore } from './stores/app.js';
import { useBooksStore } from './stores/books.js';
import AppShell from './layouts/AppShell.vue';
import BooksView from './views/BooksView.vue';
import Button from './components/ui/Button.vue';
import ToastHost from './components/ui/ToastHost.vue';
import WelcomeDialog from './components/onboarding/WelcomeDialog.vue';
import CommandPalette from './components/CommandPalette.vue';

const store = useAppStore();
const books = useBooksStore();
const lockReady = ref(false);
const passphrase = ref('');
const unlockError = ref('');
const unlocking = ref(false);

const status = computed(() => {
  if (store.ready) {
    return 'connected';
  }
  return store.error ? 'error' : 'connecting';
});

const hasBook = computed(() => books.activeId !== null);

const errorMessage = computed(
  () => store.error?.message ?? 'The local server could not be reached.',
);

/**
 * Resolves the server, loads the book list and applies the appearance.
 *
 * With no book open the books store reads the device preferences, because
 * the settings endpoint is closed until a book is opened. Book settings are
 * only requested when a book is actually open.
 *
 * @returns {Promise<void>}
 */
async function start() {
  store.ready = false;
  store.error = null;
  try {
    const bridge = globalThis.window?.gold;
    if (typeof bridge?.lockStatus === 'function') {
      store.lockState = await bridge.lockStatus();
    }
    lockReady.value = true;
    if (store.lockState?.locked) return;
    store.serverInfo = await loadServerInfo();
    await books.load();
    if (books.activeId !== null) {
      await store.reloadSettings();
      store.applyAppearance();
    }
    store.ready = true;
  } catch (cause) {
    store.error = cause;
  }
}

async function unlock() {
  if (unlocking.value) return;
  unlocking.value = true;
  unlockError.value = '';
  try {
    store.lockState = await window.gold.unlock(passphrase.value);
    passphrase.value = '';
    if (!store.lockState.locked) await start();
  } catch (error) {
    unlockError.value = error.message;
    passphrase.value = '';
  } finally {
    unlocking.value = false;
  }
}

let lastActivitySent = 0;
function reportActivity() {
  if (Date.now() - lastActivitySent < 15000) return;
  lastActivitySent = Date.now();
  globalThis.window?.gold?.activity?.();
}

onMounted(() => {
  window.addEventListener('pointermove', reportActivity);
  window.addEventListener('pointerdown', reportActivity);
  window.addEventListener('keydown', reportActivity);
  start();
});
onBeforeUnmount(() => {
  window.removeEventListener('pointermove', reportActivity);
  window.removeEventListener('pointerdown', reportActivity);
  window.removeEventListener('keydown', reportActivity);
});

/**
 * Retries the startup sequence after a connection failure.
 *
 * @returns {void}
 */
function retry() {
  start();
}
</script>

<template>
  <div
    class="app-host"
    :data-status="status"
    :aria-busy="status === 'connecting' ? 'true' : 'false'"
  >
    <main v-if="lockReady && store.lockState?.locked" class="app-state">
      <form class="app-state-card" @submit.prevent="unlock">
        <h1 class="app-state-title">Gold is locked</h1>
        <label for="unlock-passphrase">Passphrase</label>
        <input
          id="unlock-passphrase"
          v-model="passphrase"
          type="password"
          autocomplete="current-password"
          maxlength="1024"
          required
          autofocus
        />
        <p v-if="unlockError" role="alert">{{ unlockError }}</p>
        <Button
          type="submit"
          variant="primary"
          :disabled="unlocking"
          label="Unlock"
        />
      </form>
    </main>
    <template v-else-if="status === 'connected'">
      <AppShell v-if="hasBook" />
      <BooksView v-else />
      <ToastHost />
      <CommandPalette />
      <WelcomeDialog v-if="hasBook" />
    </template>

    <main v-else-if="status === 'error'" class="app-state" role="alert">
      <section class="app-state-card">
        <span class="app-state-mark" aria-hidden="true">G</span>
        <h1 class="app-state-title">Gold could not start</h1>
        <p class="app-state-message">{{ errorMessage }}</p>
        <Button variant="primary" @click="retry">Try again</Button>
      </section>
    </main>

    <main v-else class="app-state" aria-live="polite">
      <section class="app-state-card">
        <span class="app-state-mark" aria-hidden="true">G</span>
        <p class="app-state-message">Connecting to the local server</p>
      </section>
    </main>
  </div>
</template>

<style scoped>
.app-host {
  min-height: 100%;
}

.app-state {
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: var(--layout-gutter);
}

.app-state-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  align-items: center;
  width: min(100%, 420px);
  padding: var(--space-7) var(--space-6);
  text-align: center;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-l);
  box-shadow: var(--shadow-md);
}

.app-state-mark {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  color: var(--on-accent);
  font-size: 24px;
  font-weight: 700;
  background: var(--accent);
  border-radius: 50%;
}

.app-state-title {
  font-size: 20px;
}

.app-state-message {
  color: var(--text-muted);
  overflow-wrap: anywhere;
}
</style>
