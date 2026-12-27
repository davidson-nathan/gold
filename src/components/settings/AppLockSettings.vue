<script setup>
import { ref } from 'vue';
import { useAppStore } from '../../stores/app.js';
import Card from '../ui/Card.vue';

const app = useAppStore();
const current = ref('');
const passphrase = ref('');
const confirmation = ref('');
const minutes = ref(app.lockState?.idleMinutes ?? 5);
const message = ref('');
const error = ref('');
const busy = ref(false);

async function save(disable = false) {
  if (busy.value) return;
  error.value = '';
  message.value = '';
  if (!disable && passphrase.value !== confirmation.value) {
    error.value = 'Passphrases do not match.';
    return;
  }
  busy.value = true;
  try {
    app.lockState = disable
      ? await window.gold.disableLock(current.value)
      : await window.gold.configureLock({
          currentPassphrase: app.lockState.enabled ? current.value : undefined,
          passphrase: passphrase.value || undefined,
          idleMinutes: Number(minutes.value),
        });
    message.value = disable ? 'App lock disabled.' : 'App lock settings saved.';
  } catch (cause) {
    error.value = cause.message;
  } finally {
    current.value = '';
    passphrase.value = '';
    confirmation.value = '';
    busy.value = false;
  }
}
</script>

<template>
  <Card
    title="App lock"
    subtitle="Device-wide protection for casual access to Gold"
  >
    <form class="lock-form" @submit.prevent="save(false)">
      <p>
        SQLite books, backups and exports remain readable to anyone with
        filesystem access. Keep your passphrase safe. Gold cannot recover it.
      </p>
      <label v-if="app.lockState.enabled">
        Current passphrase
        <input
          v-model="current"
          type="password"
          autocomplete="current-password"
          maxlength="1024"
          required
        />
      </label>
      <label>
        {{ app.lockState.enabled ? 'New passphrase (optional)' : 'Passphrase' }}
        <input
          v-model="passphrase"
          type="password"
          autocomplete="new-password"
          minlength="8"
          maxlength="1024"
          :required="!app.lockState.enabled"
        />
      </label>
      <label>
        Confirm new passphrase
        <input
          v-model="confirmation"
          type="password"
          autocomplete="new-password"
          maxlength="1024"
        />
      </label>
      <label>
        Inactivity timeout in minutes (0 disables automatic idle locking)
        <input
          v-model.number="minutes"
          type="number"
          min="0"
          max="60"
          step="1"
          required
        />
      </label>
      <div class="lock-actions">
        <button type="submit" :disabled="busy">
          {{ app.lockState.enabled ? 'Save lock settings' : 'Enable app lock' }}
        </button>
        <button
          v-if="app.lockState.enabled"
          type="button"
          :disabled="busy || !current"
          @click="save(true)"
        >
          Disable app lock
        </button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="message" role="status">{{ message }}</p>
    </form>
  </Card>
</template>

<style scoped>
.lock-form,
.lock-form label {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.lock-form {
  gap: var(--space-3);
}
.lock-actions {
  display: flex;
  gap: var(--space-3);
}
.lock-actions button {
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}
</style>
