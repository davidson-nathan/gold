<script>
import { computed, h, watch } from 'vue';
import { resolveIcon } from '../../lib/icons.js';

const FALLBACK_ICON = 'lucide:circle-alert';
const FALLBACK_SVG = Object.freeze({
  key: FALLBACK_ICON,
  viewBox: '0 0 24 24',
  markup: '',
});
const ICON_SIZES = [16, 20, 24];

/**
 * Renders one vendored SVG icon.
 *
 * The SVG markup is static repository content and never user input. The
 * component replaces the file's own width and height with `size`, keeps its
 * viewBox, and hides the icon from assistive technology unless a title is
 * provided. A name without a vendored file renders `lucide:circle-alert`
 * and logs one console warning per unresolved name.
 */
export default {
  name: 'Icon',
  props: {
    /** Icon name, alias or full id such as `font-awesome:solid:wallet`. */
    name: { type: String, required: true },
    /** Rendered square size in pixels: 16, 20 or 24. */
    size: {
      type: Number,
      default: 20,
      validator: (value) => ICON_SIZES.includes(value),
    },
    /** Accessible title; when omitted the icon is decorative. */
    title: { type: String, default: '' },
  },
  setup(props) {
    const resolved = computed(
      () =>
        resolveIcon(props.name) ?? resolveIcon(FALLBACK_ICON) ?? FALLBACK_SVG,
    );

    watch(
      () => props.name,
      (name) => {
        if (resolveIcon(name) === null) {
          console.warn(
            `Unknown icon "${name}"; using ${FALLBACK_ICON} instead.`,
          );
        }
      },
      { immediate: true },
    );

    const attributes = computed(() => {
      const icon = resolved.value;
      const fillStyle = icon.key.startsWith('font-awesome:');
      const values = {
        xmlns: 'http://www.w3.org/2000/svg',
        viewBox: icon.viewBox,
        width: props.size,
        height: props.size,
        focusable: 'false',
        innerHTML: icon.markup,
      };

      if (fillStyle) {
        values.fill = 'currentColor';
      } else {
        values.fill = 'none';
        values.stroke = 'currentColor';
        values['stroke-width'] = '2';
        values['stroke-linecap'] = 'round';
        values['stroke-linejoin'] = 'round';
      }

      if (props.title) {
        values.role = 'img';
        values['aria-label'] = props.title;
      } else {
        values['aria-hidden'] = 'true';
      }

      return values;
    });

    return () => h('svg', attributes.value);
  },
};
</script>

<style scoped>
svg {
  flex: none;
  vertical-align: middle;
}
</style>
