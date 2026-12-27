<script setup>
import { computed } from 'vue';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import CurrencyIcon from '../ui/CurrencyIcon.vue';
import Icon from '../ui/Icon.vue';

/**
 * BookCard props.
 *
 * @typedef {Object} BookCardProps
 * @property {object} book book entry with id, name, color, sampleId and
 *   currencies
 */

/** @type {BookCardProps} */
const props = defineProps({
  book: { type: Object, required: true },
});

/**
 * Emits the requested action with the book it applies to.
 *
 * @type {(event: 'enter'|'rename'|'delete', payload: object) => void}
 */
const emit = defineEmits(['enter', 'rename', 'delete']);
const isBusiness = computed(() => props.book.bookType === 'business');

/**
 * @param {string} color book color
 * @returns {string} usable CSS color
 */
function bookColor(color) {
  return color || 'var(--accent)';
}

/**
 * @returns {string[]} currencies of the book
 */
function currencies() {
  return Array.isArray(props.book.currencies) ? props.book.currencies : [];
}
</script>

<template>
  <article class="book-card" :data-book-card="book.id">
    <header class="book-header">
      <span
        class="book-mark"
        :style="{ backgroundColor: bookColor(book.color) }"
        aria-hidden="true"
      />
      <div class="book-title">
        <h3 class="book-name">{{ book.name }}</h3>
        <div class="book-tags">
          <Badge v-if="isBusiness" tone="info">Business</Badge>
          <Badge v-if="book.sampleId" tone="info">Sample</Badge>
        </div>
      </div>
      <div class="book-currencies" aria-label="Book currencies">
        <CurrencyIcon
          v-for="code in currencies()"
          :key="code"
          :currency="code"
        />
      </div>
    </header>

    <div class="book-actions">
      <Button
        variant="primary"
        size="sm"
        data-action="enter"
        @click="emit('enter', book)"
      >
        Enter
      </Button>
      <Button
        variant="secondary"
        size="sm"
        data-action="rename"
        @click="emit('rename', book)"
      >
        <Icon name="pencil" :size="16" />
        Rename
      </Button>
      <Button
        variant="ghost"
        size="sm"
        data-action="delete"
        @click="emit('delete', book)"
      >
        <Icon name="trash-2" :size="16" />
        Delete
      </Button>
    </div>
  </article>
</template>

<style scoped>
.book-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  box-shadow: var(--shadow-sm);
}

.book-header {
  display: flex;
  gap: var(--space-3);
  align-items: flex-start;
}

.book-mark {
  flex: none;
  width: 12px;
  height: 12px;
  margin-top: 4px;
  border-radius: 50%;
}

.book-title {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.book-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.book-currencies {
  display: flex;
  flex: none;
  gap: var(--space-1);
  align-items: center;
  color: var(--text-muted);
}

.book-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: auto;
}
</style>
