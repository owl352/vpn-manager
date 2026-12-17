import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PLANS } from '../src/constants.ts';
import {
  basePlanName,
  buildTargetSchemas,
  DEPRECATED_PROPERTY,
  versionedTypeName,
} from '../src/utils/contract.ts';

test('contract update preserves existing types and adds indexed new types', () => {
  const onChain = {
    answer: { required: ['h'], properties: { h: { type: 'array' } } },
    legacyMonth: { required: ['$createdAt'], properties: {} },
  };
  const local = {
    answer: { required: ['h', 'changed'], properties: {} },
    month1: { required: ['$createdAt'], properties: {} },
    month2: {
      indices: [{ name: 'createdAt', properties: [{ $createdAt: 'asc' }] }],
      properties: {},
    },
  };

  const target = buildTargetSchemas(onChain, local, 2);

  assert.deepEqual(target.answer, onChain.answer);
  assert.deepEqual(target.legacyMonth, onChain.legacyMonth);
  assert.deepEqual(target.month1.indices, [
    { name: 'createdAt', properties: [{ $createdAt: 'asc' }] },
  ]);
  assert.equal(target.month2.indices?.length, 1);
});

test('adding a versioned plan retires older variants with an unsatisfiable required property', () => {
  const month1 = {
    properties: {
      encryptedSalt: { type: 'array', position: 0 },
      clientKeyId: { type: 'integer', position: 1 },
      ownerKeyId: { type: 'integer', position: 2 },
    },
    required: ['encryptedSalt', 'clientKeyId', 'ownerKeyId'],
    actionFees: { pricing: 'fixed', create: { owner: 1000000 } },
  };
  const local = {
    month1_v2: { ...month1, actionFees: { pricing: 'fixed', create: { owner: 1500000 } } },
  };

  const target = buildTargetSchemas({ month1 }, local, 2);

  const deprecated = target.month1.properties?.[DEPRECATED_PROPERTY];
  assert.ok(deprecated);
  assert.equal(deprecated.type, 'integer');
  assert.ok((deprecated.minimum as number) > (deprecated.maximum as number));
  assert.equal(deprecated.position, 3);
  assert.equal(deprecated.requiredSince, 2);
  assert.ok(target.month1.required?.includes(DEPRECATED_PROPERTY));
  // Old fee stays untouched; the new variant carries the new fee.
  assert.deepEqual(target.month1.actionFees, month1.actionFees);
  assert.equal(target.month1_v2.actionFees?.create?.owner, 1500000);
  assert.equal(target.month1_v2.properties?.[DEPRECATED_PROPERTY], undefined);
});

test('deprecation is idempotent and only touches older variants of the same plan', () => {
  const plain = { properties: { a: { type: 'integer', position: 0 } }, required: ['a'] };
  const alreadyDeprecated = {
    properties: {
      a: { type: 'integer', position: 0 },
      [DEPRECATED_PROPERTY]: { type: 'integer', minimum: 1, maximum: 0, position: 1, requiredSince: 2 },
    },
    required: ['a', DEPRECATED_PROPERTY],
  };
  const onChain = { month1: alreadyDeprecated, month1_v2: plain, month2: plain };
  const local = { month1_v3: plain };

  const target = buildTargetSchemas(onChain, local, 3);

  assert.equal(target.month1, alreadyDeprecated);
  assert.equal(target.month1_v2.properties?.[DEPRECATED_PROPERTY]?.requiredSince, 3);
  assert.equal(target.month2.properties?.[DEPRECATED_PROPERTY], undefined);
  assert.ok(target.month1_v3);
});

test('plan type naming helpers', () => {
  assert.equal(versionedTypeName('month1', 1), 'month1');
  assert.equal(versionedTypeName('month1', 2), 'month1_v2');
  assert.equal(basePlanName('month1'), 'month1');
  assert.equal(basePlanName('month1_v2'), 'month1');
  assert.equal(basePlanName('trialWeek_v12'), 'trialWeek');
});

test('local contract storage defines only keyed subscription plan schemas', () => {
  const storage = (JSON.parse(
    readFileSync(new URL('../contracts/storage.json', import.meta.url), 'utf8'),
  ) as {
    documentSchemas: Record<string, {
      required: string[];
      properties: Record<string, unknown>;
    }>;
  }).documentSchemas;

  assert.deepEqual(Object.keys(storage).sort(), Object.keys(PLANS).sort());
  for (const type of Object.keys(PLANS)) {
    const schema = storage[type];
    assert.ok(schema);
    assert.deepEqual(schema.required.slice(0, 3), [
      'encryptedSalt',
      'clientKeyId',
      'ownerKeyId',
    ]);
    assert.ok(schema.properties.encryptedSalt);
    assert.ok(schema.properties.clientKeyId);
    assert.ok(schema.properties.ownerKeyId);
  }
});
