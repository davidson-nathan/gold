import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({
  settings: { get: vi.fn(), update: vi.fn() },
  data: {
    info: vi.fn(),
    backups: vi.fn(),
    verifyBackup: vi.fn(),
    restoreBackup: vi.fn(),
    export: vi.fn(),
    import: vi.fn(),
    reset: vi.fn(),
    demo: vi.fn(),
    demoProfiles: vi.fn(),
  },
  accounts: { list: vi.fn() },
  categories: { list: vi.fn() },
  reference: {
    fxObservations: vi.fn(),
    createFxObservation: vi.fn(),
    updateFxObservation: vi.fn(),
    removeFxObservation: vi.fn(),
    previewFxConversion: vi.fn(),
    indexObservations: vi.fn(),
    createIndexObservation: vi.fn(),
    updateIndexObservation: vi.fn(),
    removeIndexObservation: vi.fn(),
  },
}));

vi.mock('../../src/api/index.js', () => ({ default: api, api }));

import {
  resetToastState,
  resolveConfirm,
  toastState,
} from '../../src/composables/useToast.js';
import { useAppStore } from '../../src/stores/app.js';
import { useReferenceStore } from '../../src/stores/reference.js';
import CurrencyRatesSettings from '../../src/components/settings/CurrencyRatesSettings.vue';
import IndexDataSettings from '../../src/components/settings/IndexDataSettings.vue';
import DataManagementPanel from '../../src/components/settings/DataManagementPanel.vue';
import DemoAccountPanel from '../../src/components/settings/DemoAccountPanel.vue';
import WelcomeDialog from '../../src/components/onboarding/WelcomeDialog.vue';
import SettingsView from '../../src/views/SettingsView.vue';

const SETTINGS = {
  currency: 'USD',
  fxRates: { USD: 1, BRL: 5.4 },
  locale: 'en-US',
  theme: 'dark',
  accent: 'gold',
  firstDayOfWeek: 0,
  onboarded: true,
};

const DATA_INFO = {
  dataDir: '/home/dev/.config/Gold/data',
  backups: [{ file: 'gold-2026-12-15.db' }, { file: 'gold-2026-12-16.db' }],
};

async function mountSettings(path = '/settings') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/settings', name: 'settings', component: SettingsView }],
  });
  await router.push(path);
  await router.isReady();

  const wrapper = mount(SettingsView, {
    attachTo: document.body,
    global: { plugins: [router] },
  });
  await flushPromises();
  return { wrapper, router };
}

async function mountSection(component) {
  const wrapper = mount(component);
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  setActivePinia(createPinia());
  const app = useAppStore();
  app.settings = { ...SETTINGS };

  vi.clearAllMocks();
  api.settings.get.mockResolvedValue({ ...SETTINGS });
  api.settings.update.mockImplementation(async (partial) => ({
    ...SETTINGS,
    ...partial,
  }));
  api.data.info.mockResolvedValue(DATA_INFO);
  api.data.backups.mockResolvedValue({ backups: [] });
  api.data.demoProfiles.mockResolvedValue({
    current: 'usd',
    profiles: [
      {
        id: 'usd',
        name: 'Dollar only',
        description: 'All accounts use dollars.',
        baseCurrency: 'USD',
      },
      {
        id: 'brl',
        name: 'Real only',
        description: 'All accounts use reais.',
        baseCurrency: 'BRL',
      },
      {
        id: 'mixed',
        name: 'Real with dollar',
        description: 'A mix of reais and dollars.',
        baseCurrency: 'BRL',
      },
    ],
  });
  api.data.demo.mockResolvedValue({});
  api.data.reset.mockResolvedValue({});
  api.accounts.list.mockResolvedValue({ items: [] });
  api.categories.list.mockResolvedValue({ items: [] });
  api.reference.fxObservations.mockResolvedValue({
    items: [],
    gaps: {
      cadence: 'daily',
      observedFrom: null,
      observedTo: null,
      missing: [],
    },
    freshness: { latestObservationDate: null, asOf: '2026-12-19', stale: true },
  });
  api.reference.indexObservations.mockResolvedValue({
    items: [],
    gaps: {
      cadence: 'monthly',
      observedFrom: null,
      observedTo: null,
      missing: [],
    },
    freshness: { latestObservationDate: null, asOf: '2026-12-19', stale: true },
  });
  api.reference.createFxObservation.mockResolvedValue({});
  api.reference.updateFxObservation.mockResolvedValue({});
  api.reference.removeFxObservation.mockResolvedValue({});
  api.reference.createIndexObservation.mockResolvedValue({});
  api.reference.updateIndexObservation.mockResolvedValue({});
  api.reference.removeIndexObservation.mockResolvedValue({});
  api.reference.previewFxConversion.mockResolvedValue({
    rate: '5.400000',
    source: 'manual',
    observationDate: '2026-12-01',
    fallback: false,
    convertedMinor: 540,
    rounding: 'half-up to target minor units',
  });
  globalThis.window.gold = undefined;
});

afterEach(() => {
  resetToastState();
});

describe('SettingsView', () => {
  it('follows the section route query', async () => {
    const { wrapper } = await mountSettings('/settings?section=currency');

    expect(wrapper.get('[data-settings-section="currency"]').isVisible()).toBe(
      true,
    );
    expect(wrapper.get('[data-settings-section="general"]').isVisible()).toBe(
      false,
    );
    wrapper.unmount();
  });
});

describe('CurrencyRatesSettings', () => {
  it('renders the base currency select and the rate field', async () => {
    const wrapper = await mountSection(CurrencyRatesSettings);

    expect(wrapper.find('select').exists()).toBe(true);
    expect(wrapper.find('[data-field="fx-brl"]').exists()).toBe(true);
    expect(wrapper.find('[data-field="fx-jpy"]').exists()).toBe(true);
  });

  it('rejects zero and seven decimals client side and saves a valid rate', async () => {
    const wrapper = await mountSection(CurrencyRatesSettings);
    const input = wrapper.get('[data-field="fx-brl"]');
    const save = wrapper.get('[data-action="save-rate"]');

    await input.setValue('0');
    await save.trigger('click');
    expect(api.settings.update).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('greater than 0');

    await input.setValue('5.1234567');
    await save.trigger('click');
    expect(api.settings.update).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('6 decimal');

    await input.setValue('5.4');
    await save.trigger('click');
    await flushPromises();
    expect(api.settings.update).toHaveBeenCalledWith({
      fxRates: { USD: 1, BRL: 5.4, JPY: 150 },
    });
  });

  it('saves a positive JPY-per-USD rate', async () => {
    const wrapper = await mountSection(CurrencyRatesSettings);
    await wrapper.get('[data-field="fx-jpy"]').setValue('155.25');
    await wrapper.get('[data-action="save-jpy-rate"]').trigger('click');
    await flushPromises();
    expect(api.settings.update).toHaveBeenCalledWith({
      fxRates: { USD: 1, BRL: 5.4, JPY: 155.25 },
    });
  });

  it('previews both conversions at the typed rate', async () => {
    const wrapper = await mountSection(CurrencyRatesSettings);

    await wrapper.get('[data-field="fx-brl"]').setValue('5.4');

    expect(wrapper.get('[data-preview="usd-to-brl"]').text()).toContain(
      'R$5.40',
    );
    expect(wrapper.get('[data-preview="brl-to-usd"]').text()).toContain(
      '$18.52',
    );
  });

  it('loads, creates, updates and deletes dated FX observations', async () => {
    api.reference.fxObservations.mockResolvedValue({
      items: [
        {
          id: 'fx-1',
          currency: 'BRL',
          date: '2026-12-01',
          rate: '5.400000',
          source: 'official',
        },
      ],
      freshness: {
        latestObservationDate: '2026-12-01',
        asOf: '2026-12-19',
        stale: true,
      },
    });
    const wrapper = await mountSection(CurrencyRatesSettings);
    expect(api.reference.fxObservations).toHaveBeenCalled();
    expect(wrapper.text()).toContain('Stale');
    expect(wrapper.find('[data-edit-fx="fx-1"]').exists()).toBe(true);
    await wrapper.get('[data-action="add-fx-observation"]').trigger('click');
    await wrapper
      .get('[role="dialog"] input[type="date"]')
      .setValue('2026-12-19');
    const fields = wrapper.findAll('input[type="text"]');
    await fields[fields.length - 1].setValue('5.500000');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.reference.createFxObservation).toHaveBeenCalledWith({
      currency: 'BRL',
      date: '2026-12-19',
      rate: '5.500000',
      source: 'manual',
    });
    await wrapper.get('[data-edit-fx="fx-1"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.reference.updateFxObservation).toHaveBeenCalled();
    await wrapper.get('[data-delete-fx="fx-1"]').trigger('click');
    expect(api.reference.removeFxObservation).not.toHaveBeenCalled();
    await wrapper.get('[data-confirm-delete-fx]').trigger('click');
    await flushPromises();
    expect(api.reference.removeFxObservation).toHaveBeenCalledWith('fx-1');
  });

  it('reports fallback and rounding in the dated preview', async () => {
    api.reference.previewFxConversion.mockResolvedValue({
      rate: '5.400000',
      source: 'settings',
      observationDate: null,
      fallback: true,
      convertedMinor: 540,
      rounding: 'half-up to target minor units',
    });
    const wrapper = await mountSection(CurrencyRatesSettings);
    const dates = wrapper.findAll('input[type="date"]');
    await dates[0].setValue('2026-12-19');
    await wrapper.get('[data-action="dated-preview"]').trigger('click');
    await flushPromises();
    expect(api.reference.previewFxConversion).toHaveBeenCalled();
    expect(wrapper.get('[data-dated-preview]').text()).toContain(
      'source: settings',
    );
    expect(wrapper.get('[data-dated-preview]').text()).toContain(
      'Fallback to settings rate',
    );
    expect(wrapper.get('[data-dated-preview]').text()).toContain('half-up');
  });
});

describe('IndexDataSettings', () => {
  it('renders gaps and creates a negative IPCA observation', async () => {
    api.reference.indexObservations.mockResolvedValue({
      items: [],
      gaps: {
        cadence: 'monthly',
        observedFrom: '2026-01-01',
        observedTo: '2026-03-01',
        missing: ['2026-02'],
      },
      freshness: {
        latestObservationDate: '2026-03-01',
        asOf: '2026-12-19',
        stale: true,
      },
    });
    const wrapper = await mountSection(IndexDataSettings);
    await wrapper.get('select').setValue('IPCA');
    await flushPromises();
    expect(wrapper.text()).toContain('2026-02');
    await wrapper.get('[data-action="add-index-observation"]').trigger('click');
    await wrapper.get('input[type="date"]').setValue('2026-12-01');
    await wrapper.get('input[type="text"]').setValue('-0.12000000');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.reference.createIndexObservation).toHaveBeenCalledWith({
      index: 'IPCA',
      date: '2026-12-01',
      value: '-0.12000000',
      source: 'manual',
    });
  });

  it('shows inline validation, empty and API error states', async () => {
    const wrapper = await mountSection(IndexDataSettings);
    await wrapper.get('[data-action="add-index-observation"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    await wrapper.get('button[aria-label="Close dialog"]').trigger('click');
    expect(wrapper.text()).toContain('No observations');
    api.reference.indexObservations.mockRejectedValueOnce(
      new Error('Unavailable'),
    );
    await wrapper.get('select').setValue('IPCA');
    await flushPromises();
    expect(wrapper.text()).toContain('Unavailable');
  });
});

describe('DataManagementPanel', () => {
  it('shows the offline note without any market data wording', async () => {
    const wrapper = await mountSection(DataManagementPanel);

    const note = wrapper.get('[data-offline-note]');
    expect(note.text()).toMatch(/never accesses the internet/i);
    expect(wrapper.text()).not.toMatch(/auto-refresh|price provider|stooq/i);
  });

  it('shows the data directory and backup count and confirms before resetting', async () => {
    const wrapper = await mountSection(DataManagementPanel);

    expect(wrapper.text()).toContain(DATA_INFO.dataDir);
    expect(wrapper.text()).toContain('2 backups');

    await wrapper.get('[data-action="reset"]').trigger('click');
    await flushPromises();

    expect(api.data.reset).not.toHaveBeenCalled();
    expect(toastState.confirm).not.toBeNull();
    expect(toastState.confirm.danger).toBe(true);
  });

  it('does not render a demo data action', async () => {
    const wrapper = await mountSection(DataManagementPanel);

    expect(wrapper.find('[data-action="demo"]').exists()).toBe(false);
  });
});

describe('DemoAccountPanel', () => {
  it('shows the current account name and the profile cards', async () => {
    const wrapper = await mountSection(DemoAccountPanel);

    expect(wrapper.get('[data-current-demo]').text()).toContain('Dollar only');
    expect(wrapper.findAll('[data-action="demo-switch"]')).toHaveLength(3);
    expect(wrapper.get('[data-action="start-fresh"]').exists()).toBe(true);
  });

  it('shows no active demo account and hides start fresh when current is null', async () => {
    api.data.demoProfiles.mockResolvedValue({
      current: null,
      profiles: [
        {
          id: 'usd',
          name: 'Dollar only',
          description: 'All accounts use dollars.',
          baseCurrency: 'USD',
        },
      ],
    });
    const wrapper = await mountSection(DemoAccountPanel);

    expect(wrapper.get('[data-current-demo]').text()).toContain(
      'No demo account',
    );
    expect(wrapper.find('[data-action="start-fresh"]').exists()).toBe(false);
  });

  it('confirms a profile switch and refreshes application data before refetching profiles', async () => {
    const app = useAppStore();
    const reference = useReferenceStore();
    const reloadSettings = vi.spyOn(app, 'reloadSettings');
    const applyAppearance = vi.spyOn(app, 'applyAppearance');
    const refreshReference = vi.spyOn(reference, 'refresh');
    reloadSettings.mockResolvedValue({ ...SETTINGS });
    refreshReference.mockResolvedValue(undefined);
    const wrapper = await mountSection(DemoAccountPanel);
    api.data.demoProfiles.mockClear();

    await wrapper.findAll('[data-action="demo-switch"]')[2].trigger('click');
    await flushPromises();
    expect(toastState.confirm.message).toMatch(/replaces the current data/i);
    expect(toastState.confirm.message).toMatch(/backup is written first/i);
    expect(toastState.confirm.message).toMatch(/base currency becomes BRL/i);
    resolveConfirm(true);
    await flushPromises();

    expect(api.data.demo).toHaveBeenCalledWith('mixed');
    expect(reloadSettings).toHaveBeenCalledTimes(1);
    expect(applyAppearance).toHaveBeenCalledTimes(1);
    expect(refreshReference).toHaveBeenCalledTimes(1);
    expect(api.data.demoProfiles).toHaveBeenCalledTimes(1);
    expect(api.data.demo.mock.invocationCallOrder[0]).toBeLessThan(
      reloadSettings.mock.invocationCallOrder[0],
    );
    expect(reloadSettings.mock.invocationCallOrder[0]).toBeLessThan(
      applyAppearance.mock.invocationCallOrder[0],
    );
    expect(applyAppearance.mock.invocationCallOrder[0]).toBeLessThan(
      refreshReference.mock.invocationCallOrder[0],
    );
    expect(refreshReference.mock.invocationCallOrder[0]).toBeLessThan(
      api.data.demoProfiles.mock.invocationCallOrder[0],
    );
  });

  it('does not perform a profile switch when confirmation is cancelled', async () => {
    const app = useAppStore();
    const reference = useReferenceStore();
    const reloadSettings = vi.spyOn(app, 'reloadSettings');
    const applyAppearance = vi.spyOn(app, 'applyAppearance');
    const refreshReference = vi.spyOn(reference, 'refresh');
    const wrapper = await mountSection(DemoAccountPanel);
    api.data.demoProfiles.mockClear();

    await wrapper.find('[data-action="demo-switch"]').trigger('click');
    resolveConfirm(false);
    await flushPromises();

    expect(api.data.demo).not.toHaveBeenCalled();
    expect(reloadSettings).not.toHaveBeenCalled();
    expect(applyAppearance).not.toHaveBeenCalled();
    expect(refreshReference).not.toHaveBeenCalled();
    expect(api.data.demoProfiles).not.toHaveBeenCalled();
  });

  it('confirms start fresh as a danger action and refreshes app state', async () => {
    const app = useAppStore();
    const reference = useReferenceStore();
    const reloadSettings = vi.spyOn(app, 'reloadSettings');
    const applyAppearance = vi.spyOn(app, 'applyAppearance');
    const refreshReference = vi.spyOn(reference, 'refresh');
    reloadSettings.mockResolvedValue({ ...SETTINGS });
    refreshReference.mockResolvedValue(undefined);
    const wrapper = await mountSection(DemoAccountPanel);
    api.data.demoProfiles.mockClear();

    await wrapper.get('[data-action="start-fresh"]').trigger('click');
    await flushPromises();
    expect(toastState.confirm.danger).toBe(true);
    resolveConfirm(true);
    await flushPromises();

    expect(api.data.reset).toHaveBeenCalledTimes(1);
    expect(reloadSettings).toHaveBeenCalledTimes(1);
    expect(applyAppearance).toHaveBeenCalledTimes(1);
    expect(refreshReference).toHaveBeenCalledTimes(1);
    expect(api.data.reset.mock.invocationCallOrder[0]).toBeLessThan(
      reloadSettings.mock.invocationCallOrder[0],
    );
    expect(reloadSettings.mock.invocationCallOrder[0]).toBeLessThan(
      applyAppearance.mock.invocationCallOrder[0],
    );
    expect(applyAppearance.mock.invocationCallOrder[0]).toBeLessThan(
      refreshReference.mock.invocationCallOrder[0],
    );
    expect(api.data.demoProfiles).toHaveBeenCalledTimes(1);
  });
});

describe('WelcomeDialog', () => {
  it('renders every currency option while onboarding and hides afterwards', async () => {
    const app = useAppStore();
    app.ready = true;
    app.settings = { ...SETTINGS, onboarded: false };

    const wrapper = mount(WelcomeDialog);
    await flushPromises();

    const select = wrapper.get(
      '[data-dialog="welcome"] [data-field="currency"]',
    );
    const values = [...select.element.options].map((option) => option.value);
    expect(values).toEqual(['USD', 'BRL', 'JPY']);

    app.settings = { ...SETTINGS, onboarded: true };
    await flushPromises();
    expect(wrapper.find('[data-dialog="welcome"]').exists()).toBe(false);
  });

  it('sends the settings update on Start fresh', async () => {
    const app = useAppStore();
    app.ready = true;
    app.settings = { ...SETTINGS, onboarded: false };
    api.settings.update.mockResolvedValue({ ...SETTINGS, onboarded: true });

    const wrapper = mount(WelcomeDialog);
    await flushPromises();

    await wrapper.get('[data-welcome-action="start-fresh"]').trigger('click');
    await flushPromises();

    expect(api.settings.update).toHaveBeenCalledWith({
      currency: 'USD',
      onboarded: true,
    });
  });

  it('calls the demo endpoint on Explore with demo data', async () => {
    const app = useAppStore();
    app.ready = true;
    app.settings = { ...SETTINGS, onboarded: false };
    api.data.demo.mockResolvedValue({ counts: {}, settings: SETTINGS });
    api.settings.get.mockResolvedValue({ ...SETTINGS, onboarded: true });

    const wrapper = mount(WelcomeDialog);
    await flushPromises();

    await wrapper.get('[data-welcome-action="demo"]').trigger('click');
    await flushPromises();

    expect(api.data.demo).toHaveBeenCalled();
  });
});
