<script setup>
import { computed, onMounted } from 'vue';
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

onMounted(() => {
  start();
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
    <template v-if="status === 'connected'">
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
