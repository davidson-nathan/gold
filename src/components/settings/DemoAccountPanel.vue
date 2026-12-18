<script setup>
import { computed, onMounted, ref } from 'vue';
import api from '../../api/index.js';
import { useAppRefresh } from '../../composables/useAppRefresh.js';
import { useToast } from '../../composables/useToast.js';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';

const { toast, confirm } = useToast();
const refreshApp = useAppRefresh();
const catalog = ref({ current: null, profiles: [] });
const action = ref('');

const currentProfile = computed(
  () =>
    catalog.value.profiles.find(
      (profile) => profile.id === catalog.value.current,
    ) ?? null,
);
const busy = computed(() => action.value !== '');

onMounted(loadProfiles);

/**
 * Loads the available profiles and currently active profile.
 *
 * @returns {Promise<void>}
 */
async function loadProfiles() {
  try {
    catalog.value = await api.data.demoProfiles();
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * Replaces the current data with the selected demo profile after confirmation.
 *
 * @param {object} profile selected profile
 * @returns {Promise<void>}
 */
async function switchProfile(profile) {
  const accepted = await confirm({
    title: `Switch to ${profile.name}?`,
    message: `This replaces the current data. A backup is written first, and the base currency becomes ${profile.baseCurrency}.`,
    confirmLabel: 'Switch',
  });
  if (!accepted) {
    return;
  }

  action.value = 'switch';
  try {
    await api.data.demo(profile.id);
    await refreshApp();
    await loadProfiles();
    toast.success(`${profile.name} demo account loaded.`);
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    action.value = '';
  }
}

/**
 * Resets the active demo data after destructive confirmation.
 *
 * @returns {Promise<void>}
 */
async function startFresh() {
  const accepted = await confirm({
    title: 'Exit demo and start fresh?',
    message: 'The demo data is cleared and the welcome dialog will open.',
    confirmLabel: 'Start fresh',
    danger: true,
  });
  if (!accepted) {
    return;
  }

  action.value = 'reset';
  try {
    await api.data.reset();
    await refreshApp();
    await loadProfiles();
    toast.success('Demo data cleared.');
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    action.value = '';
  }
}
</script>

<template>
  <section
    class="demo-account-panel"
    data-settings-section="demo-account"
    :data-loading="busy ? 'true' : undefined"
  >
    <Card
      title="Demo account"
      subtitle="Switch between demo profiles or leave the demo account."
    >
      <div class="demo-content">
        <p class="current-profile" data-current-demo>
          Current account:
          <strong>{{ currentProfile?.name ?? 'No demo account' }}</strong>
        </p>
        <ul class="profile-list">
          <li v-for="profile in catalog.profiles" :key="profile.id">
            <div class="profile-details">
              <strong>{{ profile.name }}</strong>
              <span class="muted">{{ profile.description }}</span>
              <span class="muted"
                >Base currency: {{ profile.baseCurrency }}</span
              >
            </div>
            <Button
              variant="secondary"
              data-action="demo-switch"
              :data-profile="profile.id"
              :disabled="busy"
              @click="switchProfile(profile)"
            >
              Switch
            </Button>
          </li>
        </ul>
        <Button
          v-if="catalog.current !== null"
          variant="danger"
          data-action="start-fresh"
          :disabled="busy"
          @click="startFresh"
        >
          Exit demo and start fresh
        </Button>
      </div>
    </Card>
  </section>
</template>

<style scoped>
.demo-content {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.current-profile {
  margin: 0;
}

.profile-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.profile-list li {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}

.profile-details {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
</style>
