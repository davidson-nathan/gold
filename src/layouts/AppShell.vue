<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import Icon from '../components/ui/Icon.vue';
import BookSwitcher from '../components/books/BookSwitcher.vue';
import RemindersMenu from '../components/shell/RemindersMenu.vue';
import { navItems, businessNavItems } from '../nav.js';
import { useTheme } from '../composables/useTheme.js';
import { useBooksStore } from '../stores/books.js';
import { useAppStore } from '../stores/app.js';

/** localStorage key holding whether the sidebar is collapsed to its rail. */
const COLLAPSE_KEY = 'gold.sidebar.collapsed';
/** Below this viewport width the sidebar starts collapsed to its rail. */
const AUTO_COLLAPSE_QUERY = '(max-width: 1120px)';

const THEME_ICONS = Object.freeze({
  system: 'monitor',
  light: 'sun',
  dark: 'moon',
});

const route = useRoute();
const app = useAppStore();
const books = useBooksStore();
const router = useRouter();
const visibleNav = computed(() =>
  books.active?.bookType === 'business' ? businessNavItems : navItems,
);
watch(
  [() => books.active?.bookType, () => route.path],
  ([type, path]) => {
    if (
      type === 'business' &&
      !path.startsWith('/business') &&
      !['/books', '/settings'].includes(path)
    ) {
      router.replace('/business/home');
    } else if (type === 'personal' && path.startsWith('/business')) {
      router.replace('/dashboard');
    }
  },
  { immediate: true },
);
async function lockGold() {
  await window.gold.lock();
}
const { theme, cycle } = useTheme();

function readCollapsed() {
  try {
    return globalThis.localStorage?.getItem(COLLAPSE_KEY) === 'true';
  } catch {
    return false;
  }
}

function persistCollapsed(value) {
  try {
    globalThis.localStorage?.setItem(COLLAPSE_KEY, String(value));
  } catch {
    // Storage can be unavailable; the rail still works for this session.
  }
}

const media =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(AUTO_COLLAPSE_QUERY)
    : null;
const narrow = ref(media?.matches ?? false);
const preferenceCollapsed = ref(readCollapsed());
/** Explicit expansion while narrow; it never overrides the stored preference. */
const narrowExpanded = ref(false);
let viewportObserver;

const collapsed = computed(() =>
  narrow.value ? !narrowExpanded.value : preferenceCollapsed.value,
);

watch(preferenceCollapsed, persistCollapsed);

/**
 * Tracks the viewport crossing the auto-collapse threshold.
 *
 * @param {MediaQueryListEvent} event media query change
 * @returns {void}
 */
function onViewportChange(event) {
  narrow.value = event.matches;
  if (!event.matches) {
    narrowExpanded.value = false;
  }
}

function syncViewport() {
  const isNarrow = media?.matches ?? false;
  if (narrow.value !== isNarrow) {
    onViewportChange({ matches: isNarrow });
  }
}

onMounted(() => {
  media?.addEventListener('change', onViewportChange);
  window.addEventListener('resize', syncViewport);
  if (typeof ResizeObserver !== 'undefined') {
    viewportObserver = new ResizeObserver(syncViewport);
    viewportObserver.observe(document.documentElement);
  }
  syncViewport();
});

onBeforeUnmount(() => {
  media?.removeEventListener('change', onViewportChange);
  window.removeEventListener('resize', syncViewport);
  viewportObserver?.disconnect();
});

/**
 * An entry stays active on its nested routes, for example `/accounts/:id`
 * under the `/accounts` link.
 *
 * @param {string} path route path of the entry
 * @returns {boolean} whether the current route belongs to the entry
 */
function isActive(path) {
  return route.path === path || route.path.startsWith(`${path}/`);
}

const activeEntry = computed(
  () => visibleNav.value.find((item) => isActive(item.route)) ?? null,
);

const title = computed(
  () => route.meta?.title ?? activeEntry.value?.label ?? 'Gold',
);

const themeIcon = computed(() => THEME_ICONS[theme.value] ?? 'monitor');
const themeLabel = computed(() => `Theme: ${theme.value}. Change theme`);

function toggleCollapsed() {
  if (media?.matches || narrow.value) {
    narrow.value = true;
    narrowExpanded.value = !narrowExpanded.value;
    return;
  }
  preferenceCollapsed.value = !preferenceCollapsed.value;
}
</script>

<template>
  <div
    class="shell"
    :class="{
      'shell-rail': collapsed,
      'shell-narrow-expanded': narrow && narrowExpanded,
    }"
    @keydown.esc="narrowExpanded = false"
  >
    <a
      class="skip-link"
      href="#main-content"
      @click.prevent="$refs.mainContent?.focus()"
      >Skip to main content</a
    >
    <button
      v-if="narrow && narrowExpanded"
      type="button"
      class="shell-nav-backdrop"
      aria-label="Close sidebar"
      @click="narrowExpanded = false"
    ></button>
    <aside class="shell-sidebar" aria-label="Sidebar">
      <div class="shell-brand">
        <span class="shell-mark" aria-hidden="true">G</span>
        <span class="shell-name">Gold</span>
      </div>

      <BookSwitcher :compact="collapsed" />

      <nav id="primary-nav" class="shell-nav" aria-label="Primary">
        <a
          v-for="item in visibleNav"
          :key="item.route"
          class="shell-link"
          :href="`#${item.route}`"
          :aria-current="isActive(item.route) ? 'page' : undefined"
          :aria-label="item.label"
          :title="item.label"
          @click="narrowExpanded = false"
        >
          <Icon :name="item.icon" :size="20" />
          <span class="shell-label">{{ item.label }}</span>
        </a>
      </nav>

      <button
        type="button"
        class="shell-collapse"
        aria-controls="primary-nav"
        :aria-label="collapsed ? 'Expand sidebar' : 'Collapse sidebar'"
        :aria-expanded="!collapsed"
        @click="toggleCollapsed"
      >
        <Icon :name="collapsed ? 'chevron-right' : 'chevron-left'" :size="16" />
      </button>
    </aside>

    <div class="shell-body">
      <header class="shell-topbar">
        <button
          type="button"
          class="shell-mobile-menu"
          aria-controls="primary-nav"
          :aria-expanded="!collapsed"
          :aria-label="collapsed ? 'Expand sidebar' : 'Collapse sidebar'"
          @click="toggleCollapsed"
        >
          <Icon name="panel-left" :size="20" />
        </button>
        <h1 class="shell-title">{{ title }}</h1>
        <div class="shell-actions">
          <button
            v-if="app.lockState?.enabled"
            type="button"
            class="shell-theme"
            aria-label="Lock Gold"
            title="Lock Gold"
            @click="lockGold"
          >
            <Icon name="lock" :size="20" />
          </button>
          <RemindersMenu />
          <button
            type="button"
            class="shell-search"
            aria-label="Search (Ctrl K)"
            disabled
          >
            <Icon name="search" :size="16" />
            <kbd class="shell-kbd">Ctrl K</kbd>
          </button>
          <button
            type="button"
            class="shell-theme"
            :aria-label="themeLabel"
            @click="cycle"
          >
            <Icon :name="themeIcon" :size="20" />
          </button>
        </div>
      </header>

      <main
        id="main-content"
        ref="mainContent"
        class="shell-main"
        tabindex="-1"
        :data-route="route.path"
      >
        <RouterView />
      </main>
    </div>
  </div>
</template>

<style scoped>
.skip-link {
  position: fixed;
  top: var(--space-2);
  left: var(--space-2);
  z-index: 300;
  padding: var(--space-3);
  color: var(--text);
  background: var(--surface);
  border: 2px solid var(--accent);
  transform: translateY(-200%);
}
.skip-link:focus {
  transform: none;
}
.shell {
  display: flex;
  min-height: 100%;
}

.shell-sidebar {
  position: sticky;
  top: 0;
  display: flex;
  flex: none;
  flex-direction: column;
  gap: var(--space-4);
  width: var(--layout-sidebar);
  height: 100vh;
  padding: var(--space-4) var(--space-3);
  background: var(--surface);
  border-right: 1px solid var(--border);
}

.shell-rail .shell-sidebar {
  width: var(--layout-sidebar-rail);
  align-items: center;
}

.shell-brand {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  min-height: 36px;
  padding: 0 var(--space-2);
}

.shell-mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  color: var(--on-accent);
  font-weight: 700;
  background: var(--accent);
  border-radius: 50%;
}

.shell-name {
  font-size: 16px;
  font-weight: 700;
}

.shell-nav {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-1);
  min-height: 0;
  overflow-y: auto;
}

.shell-nav-backdrop,
.shell-mobile-menu {
  display: none;
}

.shell-link {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  min-height: 36px;
  padding: 0 var(--space-2);
  color: var(--text-muted);
  border-radius: var(--radius-s);
  transition:
    color var(--transition-fast),
    background-color var(--transition-fast);
}

.shell-link:hover {
  color: var(--text);
  text-decoration: none;
  background: var(--surface-2);
}

.shell-link[aria-current='page'] {
  color: var(--text);
  font-weight: 600;
  background: var(--accent-soft);
}

.shell-rail .shell-link {
  justify-content: center;
  width: 40px;
}

.shell-rail .shell-brand,
.shell-rail .shell-collapse {
  justify-content: center;
  padding: 0;
  margin: 0;
}

.shell-rail .shell-name,
.shell-rail .shell-label {
  display: none;
}

.shell-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shell-collapse {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  margin: 0 var(--space-2);
  color: var(--text-muted);
  border-radius: var(--radius-s);
  transition:
    color var(--transition-fast),
    background-color var(--transition-fast);
}

.shell-collapse:hover {
  color: var(--text);
  background: var(--surface-2);
}

.shell-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.shell-topbar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  gap: var(--space-4);
  align-items: center;
  justify-content: space-between;
  height: var(--layout-topbar);
  padding: 0 var(--layout-gutter);
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.shell-title {
  overflow: hidden;
  font-size: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shell-actions {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}

.shell-search {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-height: 32px;
  padding: 0 var(--space-3);
  color: var(--text-muted);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}

.shell-search:disabled {
  cursor: default;
  opacity: 0.7;
}

.shell-kbd {
  padding: 0 var(--space-1);
  font-size: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}

.shell-theme {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  color: var(--text-muted);
  border-radius: var(--radius-s);
  transition:
    color var(--transition-fast),
    background-color var(--transition-fast);
}

.shell-theme:hover {
  color: var(--text);
  background: var(--surface-2);
}

.shell-main {
  flex: 1;
  min-width: 0;
}

@media (max-width: 1120px) {
  .shell:not(.shell-narrow-expanded) .shell-sidebar {
    width: var(--layout-sidebar-rail);
    align-items: center;
  }

  .shell:not(.shell-narrow-expanded) .shell-name,
  .shell:not(.shell-narrow-expanded) .shell-label {
    display: none;
  }

  .shell:not(.shell-narrow-expanded) .shell-link {
    justify-content: center;
    width: 40px;
  }

  .shell-narrow-expanded .shell-sidebar {
    position: fixed;
    inset: 0 auto 0 0;
    z-index: 31;
    height: 100dvh;
  }

  .shell-narrow-expanded .shell-body {
    margin-left: var(--layout-sidebar-rail);
  }

  .shell-narrow-expanded .shell-nav-backdrop {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: block;
    background: color-mix(in srgb, var(--bg) 55%, transparent);
  }

  .shell-topbar {
    flex-wrap: wrap;
    height: auto;
    min-height: var(--layout-topbar);
  }

  .shell-title {
    flex: 1 1 180px;
    min-width: 0;
  }

  .shell-actions {
    flex-wrap: wrap;
    min-width: 0;
  }
}

@media (max-width: 600px) {
  .shell:not(.shell-narrow-expanded) .shell-sidebar {
    display: none;
  }

  .shell-narrow-expanded .shell-body {
    margin-left: 0;
  }

  .shell-mobile-menu {
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 32px;
    color: var(--text-muted);
    border-radius: var(--radius-s);
  }

  .shell-topbar {
    flex-wrap: nowrap;
    gap: var(--space-2);
    padding: 0 var(--layout-gutter);
  }

  .shell-title {
    flex: 1;
    min-width: 0;
  }

  .shell-search {
    display: none;
  }
}
</style>
