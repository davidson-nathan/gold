import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import {
  iconAliases,
  iconFiles,
  iconKey,
  resolveIcon,
} from '../../src/lib/icons.js';
import CurrencyIcon from '../../src/components/ui/CurrencyIcon.vue';
import Icon from '../../src/components/ui/Icon.vue';

const ROOT = process.cwd();

/** Sidebar icons of the application navigation. */
const NAV_ICONS = [
  'layout-dashboard',
  'chart-line',
  'receipt-text',
  'wallet',
  'credit-card',
  'trending-up',
  'chart-column',
  'target',
  'briefcase',
  'repeat',
  'chart-pie',
  'settings',
];

/** Shared action icons used across every view. */
const ACTION_ICONS = [
  'arrow-down',
  'arrow-left',
  'arrow-left-right',
  'arrow-right',
  'arrow-up',
  'plus',
  'pencil',
  'trash-2',
  'check',
  'x',
  'chevron-down',
  'chevron-left',
  'chevron-right',
  'chevron-up',
  'list-filter',
  'download',
  'upload',
  'copy',
  'search',
  'sun',
  'moon',
  'refresh-cw',
  'triangle-alert',
  'circle-alert',
  'circle-check',
  'info',
  'ellipsis',
  'panel-left',
  'database',
  'lock',
  'sparkles',
];

/** Outline icons offered by the account and goal pickers. */
const ACCOUNT_TYPE_ICONS = [
  'landmark',
  'piggy-bank',
  'wallet',
  'credit-card',
  'trending-up',
  'hand-coins',
  'circle-dollar-sign',
];

/** Fill-style icons offered by the account and goal pickers. */
const SOLID_ICONS = [
  'piggy-bank',
  'wallet',
  'landmark',
  'building-columns',
  'hand-holding-dollar',
  'sack-dollar',
  'money-bill-trend-up',
  'vault',
  'seedling',
  'baby',
  'dog',
  'cat',
  'graduation-cap',
  'gift',
  'shield-halved',
  'plane',
  'car',
  'bag-shopping',
  'utensils',
  'coffee',
  'dumbbell',
  'gamepad',
  'film',
  'tv',
  'music',
  'bus',
  'train-subway',
];

/** Outline variants of the Font Awesome set. */
const REGULAR_ICONS = [
  'bell',
  'star',
  'heart',
  'sun',
  'moon',
  'bookmark',
  'flag',
  'clock',
  'calendar',
  'envelope',
  'circle-question',
];

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(directory, entry.name);
    return entry.isDirectory() ? walk(fullPath) : [fullPath];
  });
}

function collectIconNames() {
  const names = new Set();
  const files = walk(join(ROOT, 'src')).filter(
    (file) => file.endsWith('.vue') || file.endsWith('.js'),
  );

  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const tag of source.matchAll(/<Icon\b[^>]*>/g)) {
      const attribute = /(?:^|\s)name\s*=\s*(["'])([^"']+)\1/.exec(tag[0]);
      if (attribute) {
        names.add(attribute[2]);
      }
    }
  }

  const navFile = join(ROOT, 'src/nav.js');
  if (existsSync(navFile)) {
    const nav = readFileSync(navFile, 'utf8');
    for (const match of nav.matchAll(/(?:^|\s)icon\s*:\s*(['"])([^'"]+)\1/g)) {
      names.add(match[2]);
    }
  }

  const categoriesFile = join(ROOT, 'server/store/default-categories.js');
  if (existsSync(categoriesFile)) {
    const categories = readFileSync(categoriesFile, 'utf8');
    const tuple =
      /\[\s*'[^']*'\s*,\s*'(?:income|expense)'\s*,\s*'[^']*'\s*,\s*'([^']+)'/g;
    for (const match of categories.matchAll(tuple)) {
      names.add(match[1]);
    }
  }

  return [...names];
}

function readManifest() {
  return JSON.parse(
    readFileSync(join(ROOT, 'scripts/icon-manifest.json'), 'utf8'),
  );
}

function manifestIds() {
  const manifest = readManifest();
  return [
    ...manifest.lucide.map((name) => `lucide:${name}`),
    ...['solid', 'regular'].flatMap((style) =>
      manifest.fontAwesome[style].map(
        (name) => `font-awesome:${style}:${name}`,
      ),
    ),
  ];
}

describe('icon registry', () => {
  it('holds the curated set across the three collections', () => {
    const paths = Object.keys(iconFiles);

    expect(paths.length).toBeGreaterThanOrEqual(80);
    expect(paths.length).toBeLessThanOrEqual(140);
    expect(paths.some((path) => path.includes('/lucide/'))).toBe(true);
    expect(paths.some((path) => path.includes('/font-awesome/solid/'))).toBe(
      true,
    );
    expect(paths.some((path) => path.includes('/font-awesome/regular/'))).toBe(
      true,
    );
    expect(paths.some((path) => path.includes('/brands/'))).toBe(false);
    expect(paths.every((path) => iconKey(path) !== null)).toBe(true);
  });

  it('normalizes project paths to icon ids', () => {
    expect(iconKey('/src/assets/icons/lucide/wallet.svg')).toBe(
      'lucide:wallet',
    );
    expect(iconKey('/src/assets/icons/font-awesome/solid/piggy-bank.svg')).toBe(
      'font-awesome:solid:piggy-bank',
    );
    expect(iconKey('/src/assets/icons/font-awesome/regular/bell.svg')).toBe(
      'font-awesome:regular:bell',
    );
    expect(iconKey('/src/assets/icons/licenses/LUCIDE-MIT.txt')).toBeNull();
    expect(iconKey('/src/assets/icons/font-awesome/brands/github.svg')).toBe(
      'font-awesome:brands:github',
    );
  });

  it('resolves every alias to a vendored file', () => {
    expect(Object.keys(iconAliases)).toEqual(
      expect.arrayContaining([
        'dashboard',
        'alert',
        'edit',
        'home',
        'chart-line',
        'chart-bar',
        'chart-pie',
        'transfer',
        'more',
      ]),
    );

    for (const [alias, target] of Object.entries(iconAliases)) {
      const icon = resolveIcon(alias);
      expect(icon, alias).not.toBeNull();
      expect(icon.key, alias).toBe(target);
    }
  });

  it('vendors every icon the design system lists', () => {
    const lucide = [...NAV_ICONS, ...ACTION_ICONS, ...ACCOUNT_TYPE_ICONS];
    const solid = SOLID_ICONS.map((name) => `font-awesome:solid:${name}`);
    const regular = REGULAR_ICONS.map((name) => `font-awesome:regular:${name}`);

    for (const id of [
      ...lucide.map((name) => `lucide:${name}`),
      ...solid,
      ...regular,
    ]) {
      expect(resolveIcon(id), id).not.toBeNull();
    }

    expect(resolveIcon('font-awesome:brands:github')).toBeNull();
  });

  it('resolves names through a full id, an alias and a bare name', () => {
    expect(resolveIcon('font-awesome:regular:bell').key).toBe(
      'font-awesome:regular:bell',
    );
    expect(resolveIcon('lucide:wallet').key).toBe('lucide:wallet');
    expect(resolveIcon('wallet').key).toBe('lucide:wallet');
    expect(resolveIcon('edit').key).toBe('lucide:pencil');
    expect(resolveIcon(' wallet ')).toEqual(resolveIcon('wallet'));
    expect(resolveIcon('lucide:not-a-vendored-icon')).toBeNull();
    expect(resolveIcon('')).toBeNull();
    expect(resolveIcon(undefined)).toBeNull();
    expect(resolveIcon(42)).toBeNull();
    expect(resolveIcon('toString')).toBeNull();
  });

  it('resolves against injected files and aliases', () => {
    const files = {
      '/src/assets/icons/lucide/spark.svg':
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><!-- note --><path d="M1 1" /></svg>',
    };

    expect(
      resolveIcon('glow', { files, aliases: { glow: 'lucide:spark' } }),
    ).toEqual({
      key: 'lucide:spark',
      viewBox: '0 0 24 24',
      markup: '<path d="M1 1" />',
    });
    expect(resolveIcon('wallet', { files, aliases: {} })).toBeNull();
  });

  it('resolves every icon name referenced by the application', () => {
    const names = collectIconNames();
    expect(names.length).toBeGreaterThan(0);

    const missing = names.filter((name) => resolveIcon(name) === null);
    expect(missing).toEqual([]);
  });

  it('lists every vendored file in the manifest and nothing else', () => {
    const declared = manifestIds();
    const vendored = Object.keys(iconFiles).map((path) => iconKey(path));

    expect(new Set(declared).size).toBe(declared.length);
    expect(vendored.filter((id) => !declared.includes(id))).toEqual([]);
    expect(declared.filter((id) => !vendored.includes(id))).toEqual([]);
  });

  it('ties every source set to a license with a vendored text', () => {
    const manifest = readManifest();
    const licenseIds = manifest.licenses.map((license) => license.id);

    expect(Object.keys(manifest.sources).sort()).toEqual([
      'font-awesome',
      'lucide',
    ]);
    expect(new Set(licenseIds).size).toBe(manifest.licenses.length);
    for (const source of Object.values(manifest.sources)) {
      expect(licenseIds, source.repository).toContain(source.license);
      expect(source.commit, source.repository).toMatch(/^[0-9a-f]{40}$/);
    }
    for (const license of manifest.licenses) {
      const file = join(ROOT, 'src/assets/icons/licenses', license.name);
      expect(existsSync(file), license.name).toBe(true);
      expect(readFileSync(file, 'utf8').trim().length).toBeGreaterThan(0);
    }
  });

  it('keeps every vendored file parseable and script free', () => {
    const vendored = walk(join(ROOT, 'src/assets/icons')).filter(
      (file) => file.endsWith('.svg') && !file.includes('/brand/'),
    );
    expect(vendored).toHaveLength(Object.keys(iconFiles).length);

    for (const [path, raw] of Object.entries(iconFiles)) {
      expect(typeof raw, path).toBe('string');
      expect(raw, path).toMatch(/viewBox\s*=\s*"[^"]+"/);
      expect(raw, path).not.toContain('<script');
      expect(resolveIcon(iconKey(path)), path).not.toBeNull();
    }
  });

  it('keeps the licenses and the third-party notice current', () => {
    const lucideLicense = readFileSync(
      join(ROOT, 'src/assets/icons/licenses/LUCIDE-MIT.txt'),
      'utf8',
    );
    const fontAwesomeLicense = readFileSync(
      join(ROOT, 'src/assets/icons/licenses/FONT-AWESOME-FREE.txt'),
      'utf8',
    );
    const notices = readFileSync(join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    const manifest = readManifest();

    expect(lucideLicense.trim().length).toBeGreaterThan(0);
    expect(lucideLicense).toContain('ISC License');
    expect(lucideLicense).toContain('Cole Bemis');
    expect(fontAwesomeLicense.trim().length).toBeGreaterThan(0);
    expect(fontAwesomeLicense).toContain('CC BY 4.0');
    expect(notices).toContain('Lucide');
    expect(notices).toContain('Font Awesome');
    expect(notices).toContain('ISC License');
    expect(notices).toContain('CC BY 4.0');
    expect(notices).toContain('Cole Bemis');
    expect(notices).toContain(manifest.sources.lucide.commit);
    expect(notices).toContain(manifest.sources['font-awesome'].commit);
    expect(notices).toContain('unmodified');
  });
});

describe('Icon component', () => {
  it('renders a Lucide icon with its viewBox and paths', () => {
    const wrapper = mount(Icon, { props: { name: 'wallet' } });
    const svg = wrapper.find('svg');

    expect(svg.attributes('viewBox')).toBe('0 0 24 24');
    expect(svg.attributes('width')).toBe('20');
    expect(svg.attributes('height')).toBe('20');
    expect(svg.attributes('aria-hidden')).toBe('true');
    expect(svg.attributes('role')).toBeUndefined();
    expect(wrapper.findAll('path').length).toBeGreaterThan(0);
  });

  it('renders a Font Awesome fill icon with the file viewBox', () => {
    const wrapper = mount(Icon, {
      props: { name: 'font-awesome:solid:piggy-bank' },
    });
    const svg = wrapper.find('svg');

    expect(svg.attributes('viewBox')).toBe('0 0 576 512');
    expect(svg.attributes('fill')).toBe('currentColor');
    expect(wrapper.findAll('path').length).toBeGreaterThan(0);
    expect(wrapper.html()).not.toContain('Font Awesome Free');
  });

  it('applies the size prop to the width and height', () => {
    for (const size of [16, 20, 24]) {
      const wrapper = mount(Icon, { props: { name: 'wallet', size } });
      const svg = wrapper.find('svg');

      expect(svg.attributes('width'), String(size)).toBe(String(size));
      expect(svg.attributes('height'), String(size)).toBe(String(size));
    }
  });

  it('exposes a title to assistive technology', () => {
    const wrapper = mount(Icon, {
      props: { name: 'info', title: 'Information' },
    });
    const svg = wrapper.find('svg');

    expect(svg.attributes('aria-hidden')).toBeUndefined();
    expect(svg.attributes('role')).toBe('img');
    expect(svg.attributes('aria-label')).toBe('Information');
  });

  it('falls back to the alert icon with one warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const wrapper = mount(Icon, { props: { name: 'not-a-vendored-icon' } });
    const svg = wrapper.find('svg');
    const fallback = mount(Icon, { props: { name: 'lucide:circle-alert' } });

    expect(svg.attributes('viewBox')).toBe('0 0 24 24');
    expect(svg.element.innerHTML).toBe(fallback.find('svg').element.innerHTML);
    expect(wrapper.findAll('circle').length).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('lucide:circle-alert');

    wrapper.unmount();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('resolves aliases and warns once per unresolved name', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const wrapper = mount(Icon, { props: { name: 'edit' } });

    expect(wrapper.find('svg').attributes('viewBox')).toBe('0 0 24 24');
    expect(warn).not.toHaveBeenCalled();

    await wrapper.setProps({ name: 'missing-one' });
    await wrapper.setProps({ size: 24 });
    expect(warn).toHaveBeenCalledTimes(1);

    await wrapper.setProps({ name: 'missing-two' });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('CurrencyIcon component', () => {
  it('renders the dollar icon for USD without a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const wrapper = mount(CurrencyIcon, { props: { currency: 'USD' } });
    const svg = wrapper.find('svg');

    expect(svg.attributes('data-currency')).toBe('USD');
    expect(svg.attributes('aria-label')).toBe('USD ($)');
    expect(svg.attributes('viewBox')).toBe('0 0 24 24');
    expect(warn).not.toHaveBeenCalled();

    warn.mockRestore();
  });

  it('renders the vendored real sign for BRL without a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const wrapper = mount(CurrencyIcon, { props: { currency: 'BRL' } });
    const svg = wrapper.find('svg');
    const realSign = resolveIcon('font-awesome:solid:brazilian-real-sign');

    expect(realSign).not.toBeNull();
    expect(svg.attributes('data-currency')).toBe('BRL');
    expect(svg.attributes('aria-label')).toBe('BRL (R$)');
    expect(svg.attributes('viewBox')).toBe(realSign.viewBox);
    const pathData = /d="([^"]+)"/.exec(realSign.markup)[1];
    expect(svg.element.innerHTML).toContain(pathData);
    expect(warn).not.toHaveBeenCalled();

    warn.mockRestore();
  });
});
