import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compileNdkLabels,
  deriveNdkHkdfSha256,
  deriveNdkSeed,
  validateNdkDescriptor,
  type NdkDescriptor,
} from '../src/utils/ndk.ts';

const BASELINE_DESCRIPTOR: NdkDescriptor = {
  ndk: 1,
  subject: 'github:Patternity/ndk',
  purpose: 'donations',
  profile: 'dash:mainnet',
  type: 'bip32-seed',
};

test('NDK-1 baseline vector derives the normative seed', () => {
  const master = Buffer.from(
    '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
    'hex',
  );
  const seed = deriveNdkSeed(master, BASELINE_DESCRIPTOR);

  assert.deepEqual(compileNdkLabels(BASELINE_DESCRIPTOR), [
    'ndk:1',
    'subject:github:Patternity/ndk',
    'purpose:donations',
    'profile:dash:mainnet',
    'type:bip32-seed',
  ]);
  assert.equal(
    Buffer.from(seed).toString('hex'),
    '1f39b1280a22d78b72f3b670768fdcd586d21d1a09315147b490845f231ff239',
  );
});

test('NDK hkdf-sha256 profile matches the specification vector', () => {
  const seed = Buffer.from(
    '5ce6c26cac0585bc415f0e962e8df0a09a93c492801641d506910667b4b1ece5',
    'hex',
  );
  assert.equal(
    Buffer.from(deriveNdkHkdfSha256(seed)).toString('hex'),
    '490b59e6dde3f0cce7bda5bf930b9bc71563ded92b5af0c83517d0093f0f1eb3',
  );
});

test('NDK rejects invalid descriptors', () => {
  const invalidDescriptors = [
    { ...BASELINE_DESCRIPTOR, extra: 1 },
    { ...BASELINE_DESCRIPTOR, ndk: 2 },
    { ...BASELINE_DESCRIPTOR, subject: 'no-scheme' },
    { ...BASELINE_DESCRIPTOR, subject: ' github:Patternity/ndk' },
    { ...BASELINE_DESCRIPTOR, subject: 'github:Patternity/ndk\u0000' },
    { ...BASELINE_DESCRIPTOR, purpose: 'Donations' },
    { ...BASELINE_DESCRIPTOR, profile: 'dash/mainnet' },
    { ...BASELINE_DESCRIPTOR, type: 'bip32_seed' },
  ];

  for (const descriptor of invalidDescriptors) {
    assert.throws(() => validateNdkDescriptor(descriptor as NdkDescriptor));
  }
});
