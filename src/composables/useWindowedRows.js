import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';

const ESTIMATE = 64;
const OVERSCAN = 5;
const positions = new Map();
const CONTROLS =
  'a[href], button:not([disabled]), input:not([disabled]), [tabindex="0"]';

function remember(key, top, sizes) {
  if (!key) return;
  positions.delete(key);
  positions.set(key, { top, sizes: new Map(sizes) });
  if (positions.size > 32) positions.delete(positions.keys().next().value);
}

/** Window a bounded server page while measuring variable-height table rows. */
export function useWindowedRows(props) {
  const viewport = ref(null);
  const top = ref(0);
  const height = ref(560);
  const headerHeight = ref(40);
  const sizes = shallowRef(new Map());
  const announcement = ref('');
  let observer;
  const offsets = computed(() => {
    const result = [0];
    for (const item of props.items)
      result.push(result.at(-1) + (sizes.value.get(item.id) ?? ESTIMATE));
    return result;
  });
  function indexAt(pixel) {
    let low = 0;
    let high = props.items.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (offsets.value[mid + 1] <= pixel) low = mid + 1;
      else high = mid;
    }
    return low;
  }
  const start = computed(() =>
    props.windowed ? Math.max(0, indexAt(top.value) - OVERSCAN) : 0,
  );
  const end = computed(() =>
    props.windowed
      ? Math.min(
          props.items.length,
          indexAt(top.value + height.value) + OVERSCAN + 1,
        )
      : props.items.length,
  );
  const rows = computed(() =>
    props.items
      .slice(start.value, end.value)
      .map((item, index) => ({ item, index: index + start.value })),
  );
  const before = computed(() => offsets.value[start.value] ?? 0);
  const after = computed(
    () => offsets.value.at(-1) - (offsets.value[end.value] ?? 0),
  );

  function onScroll() {
    if (!props.windowed || !viewport.value || !props.items.length) return;
    top.value = viewport.value.scrollTop;
    remember(props.scrollKey, top.value, sizes.value);
  }
  function measure(entries) {
    const anchor = indexAt(top.value);
    const oldOffset = offsets.value[anchor] ?? 0;
    const next = new Map(sizes.value);
    let changed = false;
    for (const entry of entries) {
      if (entry.target === viewport.value) {
        height.value = entry.contentRect.height || 560;
        headerHeight.value =
          viewport.value.querySelector('thead')?.getBoundingClientRect()
            .height || 40;
        continue;
      }
      const id = entry.target.dataset.transactionId;
      const size = Math.ceil(
        entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height,
      );
      if (id && size > 0 && next.get(id) !== size) {
        next.set(id, size);
        changed = true;
      }
    }
    if (changed) {
      sizes.value = next;
      const delta = (offsets.value[anchor] ?? 0) - oldOffset;
      if (delta && viewport.value) {
        viewport.value.scrollTop += delta;
        top.value = viewport.value.scrollTop;
      }
      remember(props.scrollKey, top.value, sizes.value);
    }
  }
  const vMeasure = {
    mounted(el) {
      if (props.windowed) observer?.observe(el);
    },
    unmounted(el) {
      observer?.unobserve(el);
    },
  };
  onMounted(() => {
    if (typeof ResizeObserver !== 'undefined' && props.windowed) {
      observer = new ResizeObserver(measure);
      if (viewport.value) {
        observer.observe(viewport.value);
        viewport.value
          .querySelectorAll('[data-transaction-id]')
          .forEach((el) => observer.observe(el));
      }
    }
    if (props.windowed && viewport.value) viewport.value.scrollTop = top.value;
  });
  onBeforeUnmount(() => observer?.disconnect());
  watch(
    () => props.scrollKey,
    async () => {
      const saved = positions.get(props.scrollKey);
      sizes.value = new Map(saved?.sizes ?? []);
      top.value = saved?.top ?? 0;
      await nextTick();
      if (viewport.value && props.items.length)
        viewport.value.scrollTop = top.value;
    },
    { immediate: true },
  );
  watch(
    () => props.items,
    async () => {
      await nextTick();
      if (props.windowed && viewport.value && props.items.length)
        viewport.value.scrollTop = top.value;
    },
  );

  // Keep focus in a predictable place when a pointer scroll removes a row.
  watch(
    [start, end],
    ([first, last]) => {
      const active = document.activeElement?.closest?.('[data-row-index]');
      if (active && viewport.value?.contains(active)) {
        const index = Number(active.dataset.rowIndex);
        if (index < first || index >= last) {
          viewport.value.focus({ preventScroll: true });
          announcement.value = 'The focused transaction left the visible list.';
        }
      }
    },
    { flush: 'sync' },
  );

  async function focusRow(index, last = false) {
    if (!viewport.value || index < 0 || index >= props.items.length) return;
    viewport.value.scrollTop = Math.max(
      0,
      offsets.value[index] - headerHeight.value,
    );
    onScroll();
    await nextTick();
    const row = viewport.value?.querySelector(`[data-row-index="${index}"]`);
    const controls = row?.querySelectorAll(CONTROLS);
    (last ? controls?.[controls.length - 1] : controls?.[0])?.focus();
  }
  function onKeydown(event) {
    if (!props.windowed) return;
    const row = event.target.closest?.('[data-row-index]');
    if (!row) {
      if (
        event.target === viewport.value &&
        ['ArrowDown', 'ArrowUp'].includes(event.key)
      ) {
        event.preventDefault();
        focusRow(Math.min(props.items.length - 1, indexAt(top.value)));
      }
      return;
    }
    const index = Number(row.dataset.rowIndex);
    const controls = [...row.querySelectorAll(CONTROLS)];
    if (
      event.key === 'Tab' &&
      event.shiftKey &&
      event.target === controls[0] &&
      index === start.value &&
      index > 0
    ) {
      event.preventDefault();
      focusRow(index - 1, true);
    } else if (
      event.key === 'Tab' &&
      !event.shiftKey &&
      event.target === controls.at(-1) &&
      index === end.value - 1 &&
      index < props.items.length - 1
    ) {
      event.preventDefault();
      focusRow(index + 1);
    }
  }
  return {
    viewport,
    rows,
    before,
    after,
    vMeasure,
    onScroll,
    onKeydown,
    announcement,
  };
}
