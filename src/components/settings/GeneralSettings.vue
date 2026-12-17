<script setup>
import { computed, ref, watch } from 'vue';
import { useAppStore } from '../../stores/app.js';
import { useToast } from '../../composables/useToast.js';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import SegmentedControl from '../ui/SegmentedControl.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';

/** Common locales offered by the select; any BCP 47 tag can be typed. */
const LOCALE_OPTIONS = Object.freeze([
  { id: 'en-US', label: 'English (United States)' },
  { id: 'en-GB', label: 'English (United Kingdom)' },
  { id: 'pt-BR', label: 'Portuguese (Brazil)' },
  { id: 'es-ES', label: 'Spanish (Spain)' },
  { id: 'fr-FR', label: 'French (France)' },
]);

const FIRST_DAY_OPTIONS = Object.freeze([
  { value: '0', label: 'Sunday' },
  { value: '1', label: 'Monday' },
]);

const app = useAppStore();
const { toast } = useToast();

const localeDraft = ref(app.locale);
const firstDayDraft = ref(String(app.settings?.firstDayOfWeek ?? 0));
const saving = ref(false);
const errors = ref({});

watch(
  () => app.locale,
  (value) => {
    localeDraft.value = value;
  },
);

/**
 * Select entries, including the current locale when it is not one of the
 * common ones.
 */
const localeEntries = computed(() => {
  const current = localeDraft.value.trim();
  if (current && !LOCALE_OPTIONS.some((entry) => entry.id === current)) {
    return [{ id: current, label: current }, ...LOCALE_OPTIONS];
  }
  return LOCALE_OPTIONS;
});

/**
 * Validates the form locally and sends the changed fields to the API.
 * Validation details of the response are shown under their field.
 *
 * @returns {Promise<void>}
 */
async function save() {
  if (saving.value) {
    return;
  }
  errors.value = {};

  const locale = localeDraft.value.trim();
  if (!locale) {
    errors.value.locale = 'Enter a locale such as en-US.';
  }
  if (Object.keys(errors.value).length > 0) {
    return;
  }

  saving.value = true;
  try {
    await app.updateSettings({
      locale,
      firstDayOfWeek: Number(firstDayDraft.value),
    });
    toast.success('General settings saved.');
  } catch (cause) {
    toast.error(cause.message);
    for (const detail of cause.details ?? []) {
      const field = String(detail.field ?? '');
      if (field) {
        errors.value[field] ??= detail.message;
      }
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section
    class="settings-section"
    data-settings-section="general"
    :data-loading="saving ? 'true' : undefined"
  >
    <Card title="General" subtitle="Language of the interface and calendar">
      <form class="section-form" @submit.prevent="save">
        <div class="field-block">
          <SelectInput
            v-model="localeDraft"
            :entries="localeEntries"
            label="Locale"
          />
          <TextInput
            v-model="localeDraft"
            label="Custom locale"
            placeholder="en-US"
            hint="A BCP 47 tag; it drives number and date formatting."
            :error="errors.locale ?? ''"
          />
        </div>

        <div class="field-block">
          <SegmentedControl
            v-model="firstDayDraft"
            :options="FIRST_DAY_OPTIONS"
            label="First day of week"
          />
          <p class="field-hint">The first day of the week in calendars.</p>
          <p v-if="errors.firstDayOfWeek" class="field-error" role="alert">
            {{ errors.firstDayOfWeek }}
          </p>
        </div>

        <div class="form-actions">
          <Button type="submit" variant="primary" :disabled="saving">
            {{ saving ? 'Saving...' : 'Save changes' }}
          </Button>
        </div>
      </form>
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

.field-hint {
  color: var(--text-muted);
  font-size: 12px;
}

.field-error {
  color: var(--danger);
  font-size: 12px;
}

.form-actions {
  display: flex;
  justify-content: flex-end;
}
</style>
