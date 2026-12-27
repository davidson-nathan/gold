/**
 * Vendored icon registry.
 *
 * The SVGs under `src/assets/icons` are static repository content that Vite
 * inlines as raw strings. Nothing here reads user input, and no icon is
 * fetched at runtime.
 */

/**
 * Raw SVG sources keyed by their project path.
 */
export const iconFiles = import.meta.glob(
  ['/src/assets/icons/lucide/*.svg', '/src/assets/icons/font-awesome/**/*.svg'],
  {
    eager: true,
    query: '?raw',
    import: 'default',
  },
);

/**
 * Short UI names mapped to vendored icon ids.
 */
export const iconAliases = Object.freeze({
  car: 'font-awesome:solid:car',
  'table-2': 'lucide:table',
  dashboard: 'lucide:layout-dashboard',
  alert: 'lucide:triangle-alert',
  edit: 'lucide:pencil',
  home: 'lucide:house',
  'chart-line': 'lucide:chart-line',
  'chart-bar': 'lucide:chart-bar',
  'chart-pie': 'lucide:chart-pie',
  transfer: 'lucide:arrow-left-right',
  more: 'lucide:ellipsis',
});

/**
 * Normalizes a vendored SVG path to an icon id.
 *
 * @param {string} path project path such as `/src/assets/icons/lucide/wallet.svg`
 * @returns {string|null} `lucide:<name>`, `font-awesome:<style>:<name>` or null
 */
export function iconKey(path) {
  const match = /(?:^|\/)assets\/icons\/(.+)\.svg$/i.exec(String(path));
  if (!match) {
    return null;
  }

  const parts = match[1].split('/');
  if (parts.length === 2 && parts[0] === 'lucide') {
    return `lucide:${parts[1]}`;
  }
  if (parts.length === 3 && parts[0] === 'font-awesome') {
    return `font-awesome:${parts[1]}:${parts[2]}`;
  }
  return null;
}

function readSource(raw) {
  if (typeof raw === 'string') {
    return raw;
  }
  if (raw && typeof raw === 'object' && typeof raw.default === 'string') {
    return raw.default;
  }
  return null;
}

function parseSvg(key, raw) {
  const source = readSource(raw);
  if (!source) {
    return null;
  }

  const match = /<svg\b([^>]*)>([\s\S]*)<\/svg>/i.exec(source);
  if (!match) {
    return null;
  }

  const viewBox = /viewBox\s*=\s*["']([^"']+)["']/i.exec(match[1]);
  if (!viewBox) {
    return null;
  }

  return {
    key,
    viewBox: viewBox[1],
    markup: match[2].replace(/<!--[\s\S]*?-->/g, '').trim(),
  };
}

const registryCache = new WeakMap();

/**
 * Builds an id to icon lookup table from raw SVG sources.
 *
 * @param {Record<string, string>} [files] raw sources keyed by path
 * @returns {Map<string, { key: string, viewBox: string, markup: string }>}
 */
export function buildIconRegistry(files = iconFiles) {
  const registry = new Map();

  for (const [path, raw] of Object.entries(files)) {
    const key = iconKey(path);
    if (!key) {
      continue;
    }
    const icon = parseSvg(key, raw);
    if (icon) {
      registry.set(key, icon);
    }
  }

  return registry;
}

/**
 * Resolves an icon name or alias to its vendored SVG parts.
 *
 * A name without a collection prefix resolves as `lucide:<name>` after the
 * alias table. A full id such as `font-awesome:regular:bell` is used as is.
 * The parsed registry is cached per `files` object, so repeated lookups
 * during rendering never re-parse the vendored markup.
 *
 * @param {string} name icon name, alias or full id
 * @param {{ files?: Record<string, string>, aliases?: Record<string, string> }} [options]
 * @returns {{ key: string, viewBox: string, markup: string }|null}
 */
export function resolveIcon(
  name,
  { files = iconFiles, aliases = iconAliases } = {},
) {
  if (typeof name !== 'string') {
    return null;
  }

  const trimmed = name.trim();
  if (!trimmed) {
    return null;
  }

  const target = Object.hasOwn(aliases, trimmed) ? aliases[trimmed] : trimmed;
  if (typeof target !== 'string') {
    return null;
  }
  const key = target.includes(':') ? target : `lucide:${target}`;

  let registry = registryCache.get(files);
  if (!registry) {
    registry = buildIconRegistry(files);
    registryCache.set(files, registry);
  }

  return registry.get(key) ?? null;
}
