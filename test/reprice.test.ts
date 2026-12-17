import assert from 'node:assert/strict';
import test from 'node:test';
import {
  asNewPriceVariant,
  buildRepriceUpdate,
  createOwnerFee,
  DEPRECATED_PROPERTY,
  latestPlanVariant,
} from '../src/utils/contract.ts';
import type { ContractSchema } from '../src/types.ts';

function planSchema(fee: number): ContractSchema {
  return {
    type: 'object',
    documentsMutable: false,
    canBeDeleted: false,
    indices: [{ name: 'createdAt', properties: [{ $createdAt: 'asc' }] }],
    properties: {
      encryptedSalt: { type: 'array', byteArray: true, minItems: 60, maxItems: 256, position: 0 },
      clientKeyId: { type: 'integer', minimum: 0, position: 1 },
      ownerKeyId: { type: 'integer', minimum: 0, position: 2 },
    },
    required: ['encryptedSalt', 'clientKeyId', 'ownerKeyId', '$createdAt', '$updatedAt'],
    additionalProperties: false,
    actionFees: { pricing: 'fixed', create: { owner: fee } },
  };
}

test('latestPlanVariant picks the highest present version', () => {
  const schemas = { month1: planSchema(100), month1_v2: planSchema(200), month1_v4: planSchema(400) };
  assert.equal(latestPlanVariant(schemas, 'month1', 5)?.name, 'month1_v4');
  assert.equal(latestPlanVariant(schemas, 'month1', 3)?.name, 'month1_v2');
  assert.equal(latestPlanVariant(schemas, 'month1', 1)?.name, 'month1');
  assert.equal(latestPlanVariant(schemas, 'trialWeek', 5), null);
});

test('createOwnerFee parses credits and rejects invalid values', () => {
  assert.equal(createOwnerFee(planSchema(1000000)), 1000000);
  assert.equal(createOwnerFee({ actionFees: { create: { owner: 250000n } } }), 250000);
  assert.equal(createOwnerFee({ actionFees: { create: { owner: '300' } } }), 300);
  assert.equal(createOwnerFee({ actionFees: { create: { owner: -5 } } }), null);
  assert.equal(createOwnerFee({ actionFees: { create: { owner: 1.5 } } }), null);
  assert.equal(createOwnerFee({}), null);
});

test('asNewPriceVariant sets the fee and strips the deprecation marker', () => {
  const deprecated = planSchema(100);
  deprecated.properties![DEPRECATED_PROPERTY] = { type: 'integer', minimum: 1, maximum: 0, position: 3, requiredSince: 2 };
  deprecated.required = [...deprecated.required!, DEPRECATED_PROPERTY];

  const variant = asNewPriceVariant(deprecated, 999);
  assert.equal(createOwnerFee(variant), 999);
  assert.equal(variant.properties![DEPRECATED_PROPERTY], undefined);
  assert.ok(!variant.required!.includes(DEPRECATED_PROPERTY));
  // shape preserved
  assert.ok(variant.properties!.encryptedSalt);
  assert.deepEqual(variant.indices, deprecated.indices);
  assert.equal(variant.actionFees!.pricing, 'fixed');
});

test('buildRepriceUpdate adds versioned types and blocks older variants', () => {
  const onChain = { month1: planSchema(1000000), month2: planSchema(2000000) };
  const { target, newTypes, repriced } = buildRepriceUpdate(onChain, { month1: 1500000 }, 1);

  assert.deepEqual(repriced, [{ plan: 'month1', from: 1000000, to: 1500000, name: 'month1_v2' }]);
  assert.deepEqual(Object.keys(newTypes), ['month1_v2']);
  assert.equal(createOwnerFee(target.month1_v2), 1500000);
  // old month1 is blocked, its fee untouched
  assert.ok(target.month1.properties![DEPRECATED_PROPERTY]);
  assert.equal(target.month1.properties![DEPRECATED_PROPERTY].requiredSince, 2);
  assert.equal(createOwnerFee(target.month1), 1000000);
  // untouched plan stays as-is
  assert.equal(target.month2, onChain.month2);
});

test('buildRepriceUpdate skips unchanged and absent plans', () => {
  const onChain = { month1: planSchema(1000000) };
  const { repriced, newTypes } = buildRepriceUpdate(
    onChain,
    { month1: 1000000, trialWeek: 250000 },
    1,
  );
  assert.deepEqual(repriced, []);
  assert.deepEqual(newTypes, {});
});

test('buildRepriceUpdate re-enables a fully deprecated plan without inheriting the marker', () => {
  const blocked = planSchema(250000);
  blocked.properties![DEPRECATED_PROPERTY] = { type: 'integer', minimum: 1, maximum: 0, position: 3, requiredSince: 2 };
  blocked.required = [...blocked.required!, DEPRECATED_PROPERTY];
  const onChain = { trialWeek: blocked };

  const { target, repriced } = buildRepriceUpdate(onChain, { trialWeek: 300000 }, 2);
  assert.deepEqual(repriced.map((r) => r.name), ['trialWeek_v3']);
  assert.equal(createOwnerFee(target.trialWeek_v3), 300000);
  assert.equal(target.trialWeek_v3.properties![DEPRECATED_PROPERTY], undefined);
  assert.ok(!target.trialWeek_v3.required!.includes(DEPRECATED_PROPERTY));
});

test('buildRepriceUpdate uses the latest variant as the price source', () => {
  const onChain = { month1: planSchema(100), month1_v2: planSchema(200) };
  const { repriced, target } = buildRepriceUpdate(onChain, { month1: 300 }, 2);
  assert.deepEqual(repriced, [{ plan: 'month1', from: 200, to: 300, name: 'month1_v3' }]);
  // both older variants get blocked
  assert.ok(target.month1.properties![DEPRECATED_PROPERTY]);
  assert.ok(target.month1_v2.properties![DEPRECATED_PROPERTY]);
  assert.equal(createOwnerFee(target.month1_v3), 300);
});