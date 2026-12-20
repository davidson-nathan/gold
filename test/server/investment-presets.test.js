import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HOLDING_SCHEMA } from '../../server/store/schema.js';
import {
  PRESETS,
  PRESET_IDS,
  REDEMPTION_LABELS,
  listPresets,
} from '../../src/lib/investment-presets.js';

const PRODUCT_TYPES = new Set(HOLDING_SCHEMA.productType.enum);
const TERMS_FIELDS = new Set(Object.keys(HOLDING_SCHEMA.terms.schema));
const CREDENTIAL_KEYS = Object.freeze(['password', 'token', 'secret', 'login']);

const NUBANK_INSTITUTIONS = Object.freeze(['Nubank', 'Nu Invest']);
const INTER_INSTITUTIONS = Object.freeze([
  'Banco Inter',
  'Inter Global Account',
  'Inter Securities',
]);

function presetTypes(presets) {
  return new Set(presets.map((preset) => preset.productType));
}

function collectKeys(value, keys = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectKeys(item, keys);
    }
    return keys;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      keys.add(key.toLowerCase());
      collectKeys(child, keys);
    }
  }
  return keys;
}

describe('investment presets', () => {
  it('has unique ids in the declared order', () => {
    const ids = PRESETS.map((preset) => preset.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual([...PRESET_IDS], ids);
    assert.ok(ids.every((id) => typeof id === 'string' && id.length > 0));
  });

  it('uses only schema product types and holding terms fields', () => {
    for (const preset of PRESETS) {
      assert.ok(
        PRODUCT_TYPES.has(preset.productType),
        `${preset.id} has an unknown product type ${preset.productType}`,
      );
      assert.ok(
        HOLDING_SCHEMA.assetClass.enum.includes(preset.assetClass),
        `${preset.id} has an unknown asset class ${preset.assetClass}`,
      );
      for (const key of Object.keys(preset.fields)) {
        assert.ok(
          TERMS_FIELDS.has(key),
          `${preset.id} uses a terms field outside the schema: ${key}`,
        );
      }
    }
  });

  it('covers the required Nubank and Nu Invest products', () => {
    const presets = PRESETS.filter((preset) =>
      NUBANK_INSTITUTIONS.includes(preset.institution),
    );
    const types = presetTypes(presets);
    for (const type of ['rdb', 'fund', 'cdb', 'stock', 'etf', 'fii']) {
      assert.ok(types.has(type), `missing Nubank product ${type}`);
    }
    assert.ok(
      ['tesouro-selic', 'tesouro-prefixado', 'tesouro-ipca'].some((type) =>
        types.has(type),
      ),
      'missing a Nubank Treasury product',
    );
    assert.ok(presets.some((preset) => preset.institution === 'Nubank'));
    assert.ok(presets.some((preset) => preset.institution === 'Nu Invest'));
  });

  it('covers the required Inter, Inter Global and Inter Securities products', () => {
    const presets = PRESETS.filter((preset) =>
      INTER_INSTITUTIONS.includes(preset.institution),
    );
    const types = presetTypes(presets);
    for (const type of [
      'cdb',
      'lci',
      'lca',
      'coe',
      'fund',
      'stock',
      'etf',
      'cash',
      'cd',
      'time-deposit',
      'bond',
      'international-stock',
      'reit',
    ]) {
      assert.ok(types.has(type), `missing Inter product ${type}`);
    }
    assert.ok(
      ['tesouro-selic', 'tesouro-prefixado', 'tesouro-ipca'].some((type) =>
        types.has(type),
      ),
      'missing an Inter Treasury product',
    );

    const global = PRESETS.filter(
      (preset) => preset.institution === 'Inter Global Account',
    );
    const globalTypes = presetTypes(global);
    assert.ok(globalTypes.has('cash'));
    assert.ok(globalTypes.has('cd') || globalTypes.has('time-deposit'));
    assert.ok(globalTypes.has('bond'));

    const securities = PRESETS.filter(
      (preset) => preset.institution === 'Inter Securities',
    );
    const securitiesTypes = presetTypes(securities);
    for (const type of ['international-stock', 'etf', 'reit', 'fund']) {
      assert.ok(securitiesTypes.has(type), `missing Inter Securities ${type}`);
    }
  });

  it('keeps exchange costs and withholding in separate fields', () => {
    const international = PRESETS.filter(
      (preset) =>
        preset.institution === 'Inter Global Account' ||
        preset.institution === 'Inter Securities',
    );
    assert.ok(international.length > 0);
    for (const preset of international) {
      assert.ok(
        preset.fields.fees.some((fee) => fee.kind === 'exchange'),
        `${preset.id} has no exchange fee field`,
      );
      assert.ok(
        Object.hasOwn(preset.fields, 'taxMode'),
        `${preset.id} has no withholding tax field`,
      );
    }
  });

  it('records the optional Meu Porquinho grouping and transfer warning', () => {
    assert.ok(
      PRESETS.some(
        (preset) =>
          /porquinho/i.test(preset.label) ||
          preset.notes.some((note) => /porquinho/i.test(note)),
      ),
    );
    const inter = PRESETS.filter((preset) =>
      INTER_INSTITUTIONS.includes(preset.institution),
    );
    assert.ok(
      inter.some((preset) =>
        preset.notes.some((note) => /not profit/i.test(note)),
      ),
    );
  });

  it('contains no credential-like keys', () => {
    for (const preset of PRESETS) {
      const keys = collectKeys(preset);
      for (const credential of CREDENTIAL_KEYS) {
        assert.ok(
          !keys.has(credential),
          `${preset.id} contains a credential-like key: ${credential}`,
        );
      }
    }
  });

  it('filters by institution and product', () => {
    assert.deepEqual(listPresets(), [...PRESETS]);

    const nubank = listPresets({ institution: 'nubank' });
    assert.ok(nubank.length > 0);
    assert.ok(nubank.every((preset) => preset.institution === 'Nubank'));

    const cdb = listPresets({ product: 'cdb' });
    assert.ok(cdb.length > 0);
    assert.ok(cdb.every((preset) => preset.productType === 'cdb'));

    const combined = listPresets({ institution: 'Nubank', product: 'cdb' });
    assert.ok(combined.length > 0);
    assert.ok(
      combined.every(
        (preset) =>
          preset.institution === 'Nubank' && preset.productType === 'cdb',
      ),
    );

    const byId = listPresets({ product: 'nubank-caixinha-rdb' });
    assert.equal(byId.length, 1);
    assert.equal(byId[0].id, 'nubank-caixinha-rdb');

    assert.deepEqual(listPresets({ institution: 'Unknown bank' }), []);
    assert.deepEqual(listPresets({ product: 'unknown-product' }), []);
  });

  it('uses the documented redemption labels', () => {
    const labels = new Set(Object.values(REDEMPTION_LABELS));
    assert.deepEqual([...labels].sort(), ['Daily', 'Immediate', 'Planned']);

    for (const preset of PRESETS) {
      if (preset.fields.liquidity) {
        assert.ok(
          labels.has(preset.fields.liquidity),
          `${preset.id} uses an unknown redemption label`,
        );
      }
    }

    const nubankLabels = new Set(
      PRESETS.filter((preset) =>
        NUBANK_INSTITUTIONS.includes(preset.institution),
      ).map((preset) => preset.fields.liquidity),
    );
    for (const label of labels) {
      assert.ok(nubankLabels.has(label), `Nubank presets miss ${label}`);
    }
  });

  it('describes every preset as editable and user-confirmed', () => {
    for (const preset of PRESETS) {
      assert.match(preset.description, /confirmed by the user/i);
      assert.match(preset.description, /editable/i);
    }
  });

  it('freezes the exports and nested preset data', () => {
    assert.ok(Object.isFrozen(PRESETS));
    assert.ok(Object.isFrozen(PRESET_IDS));
    assert.ok(Object.isFrozen(REDEMPTION_LABELS));
    for (const preset of PRESETS) {
      assert.ok(Object.isFrozen(preset));
      assert.ok(Object.isFrozen(preset.fields));
      assert.ok(Object.isFrozen(preset.notes));
      if (preset.fields.fees) {
        assert.ok(Object.isFrozen(preset.fields.fees));
        for (const fee of preset.fields.fees) {
          assert.ok(Object.isFrozen(fee));
        }
      }
    }
  });
});
