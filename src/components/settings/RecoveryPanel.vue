<script setup>
import { onMounted, ref } from 'vue';
import api from '../../api/index.js';
import { useAppRefresh } from '../../composables/useAppRefresh.js';
import { recoveryErrorMessage } from '../../composables/useDeletionUndo.js';
import { useToast } from '../../composables/useToast.js';
import { useBooksStore } from '../../stores/books.js';

const props = defineProps({ booksOnly: { type: Boolean, default: false } });
const { toast, confirm } = useToast();
const refreshApp = useAppRefresh();
const books = useBooksStore();
const items = ref([]);
const deletedBooks = ref([]);
const error = ref('');
const busy = ref(false);

async function load() {
  error.value = '';
  try {
    const bookResult = await api.books.recovery();
    deletedBooks.value = bookResult.items ?? [];
    if (!props.booksOnly) {
      const result = await api.recovery.list();
      items.value = result.items ?? [];
    }
  } catch (cause) {
    error.value = cause.message;
  }
}

async function act(item, book, permanent) {
  if (busy.value) return;
  if (
    permanent &&
    !(await confirm({
      title: 'Permanently delete recovery item?',
      message:
        'This recovery item cannot be restored after permanent deletion.',
      confirmLabel: 'Delete permanently',
      danger: true,
    }))
  )
    return;
  busy.value = true;
  try {
    if (book) {
      if (permanent) await api.books.forget(item.token);
      else await api.books.restore(item.token);
    } else {
      if (permanent) await api.recovery.forget(item.token);
      else {
        await api.recovery.restore(item.token);
      }
    }
  } catch (cause) {
    error.value = recoveryErrorMessage(cause);
    busy.value = false;
    return;
  }
  toast.success(permanent ? 'Recovery item deleted.' : 'Item restored.');
  try {
    if (book) await books.load();
    else if (!permanent) await refreshApp();
    await load();
  } catch (cause) {
    error.value = `The operation completed. Refresh failed. ${cause.message}`;
  } finally {
    busy.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section class="recovery-panel" aria-label="Deleted item recovery">
    <h2>Deleted item recovery</h2>
    <p class="muted">
      Items can be restored for 30 days. Permanent deletion cannot be undone.
    </p>
    <p v-if="error" role="alert">{{ error }}</p>
    <button type="button" :disabled="busy" @click="load">
      Refresh recovery list
    </button>
    <ul>
      <li v-for="item in deletedBooks" :key="item.token">
        <span
          >{{ item.name }} (book){{ item.expired ? ' · Expired' : '' }}</span
        >
        <button
          type="button"
          :disabled="busy || item.expired"
          @click="act(item, true, false)"
        >
          Restore
        </button>
        <button type="button" :disabled="busy" @click="act(item, true, true)">
          Delete permanently
        </button>
      </li>
      <li v-for="item in items" :key="item.token">
        <span>{{ item.label }} ({{ item.type }})</span>
        <button type="button" :disabled="busy" @click="act(item, false, false)">
          Restore
        </button>
        <button type="button" :disabled="busy" @click="act(item, false, true)">
          Delete permanently
        </button>
      </li>
    </ul>
    <p v-if="!error && !deletedBooks.length && !items.length" class="muted">
      No retained items.
    </p>
  </section>
</template>

<style scoped>
.recovery-panel {
  display: grid;
  gap: var(--space-2);
}
ul {
  display: grid;
  gap: var(--space-2);
  padding: 0;
  list-style: none;
}
li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
li span {
  flex: 1;
}
button {
  justify-self: start;
  color: var(--accent);
  text-decoration: underline;
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
