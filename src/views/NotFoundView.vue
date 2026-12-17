<script setup>
import { RouterLink } from 'vue-router';
</script>

<template>
  <section class="not-found" data-view="not-found">
    <p class="not-found-code" aria-hidden="true">404</p>
    <h2 class="not-found-title">Page not found</h2>
    <p class="not-found-message">
      The page you are looking for does not exist or has moved.
    </p>
    <RouterLink class="not-found-link" to="/">Back to the dashboard</RouterLink>
  </section>
</template>

<style scoped>
.not-found {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: center;
  justify-content: center;
  min-height: 60vh;
  padding: var(--layout-gutter);
  text-align: center;
}

.not-found-code {
  color: var(--text-muted);
  font-size: var(--font-size-stat);
  font-weight: 700;
  letter-spacing: 0.08em;
}

.not-found-message {
  color: var(--text-muted);
}

.not-found-link {
  margin-top: var(--space-2);
  font-weight: 600;
}
</style>
