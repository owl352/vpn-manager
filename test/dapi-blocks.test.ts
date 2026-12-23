import assert from 'node:assert/strict';
import test from 'node:test';
import type { DashPlatformSDK } from 'dash-platform-sdk';
import { getBlocks, getOwnerTransactionsInBlock } from '../src/dapi/blocks.ts';

// Fake sdk whose pool transport round-trips messages through the declared protobuf
// reflection types, so request encoding and response decoding are both exercised.
function fakeSdk(respond: (method: any, input: any) => any) {
  const calls: Array<{ name: string; input: any }> = [];
  const client = {
    _transport: {
      mergeOptions: (options: any) => options ?? {},
      unary: (method: any, input: any) => {
        const decodedRequest = method.I.fromBinary(method.I.toBinary(input));
        calls.push({ name: method.name, input: decodedRequest });
        const response = respond(method, decodedRequest);
        return { response: Promise.resolve(method.O.fromBinary(method.O.toBinary(response))) };
      },
    },
  };
  const sdk = { grpcPool: { getClient: async () => client } } as unknown as DashPlatformSDK;
  return { sdk, calls };
}

const OWNER_BYTES = new Uint8Array(32).fill(7);

test('getOwnerTransactionsInBlock requests the height and owner, returns transitions', async () => {
  const transitionBytes = new Uint8Array([1, 2, 3]);
  const hashBytes = new Uint8Array(32).fill(9);
  const { sdk, calls } = fakeSdk(() => ({
    v0: { transactions: [{ stateTransition: transitionBytes, hash: hashBytes, code: 0 }] },
  }));

  const transactions = await getOwnerTransactionsInBlock(sdk, 42n, OWNER_BYTES);

  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.name, 'getOwnerTransactionsInBlock');
  assert.equal(calls[0]?.input.v0.height, 42n);
  assert.deepEqual(calls[0]?.input.v0.ownerId, OWNER_BYTES);
  assert.equal(calls[0]?.input.v0.prove, false);
  assert.equal(transactions.length, 1);
  assert.deepEqual(transactions[0]?.stateTransition, transitionBytes);
  assert.deepEqual(transactions[0]?.hash, hashBytes);
  assert.equal(transactions[0]?.code, 0);
});

test('getOwnerTransactionsInBlock returns an empty list for a block without owner transitions', async () => {
  const { sdk } = fakeSdk(() => ({}));
  assert.deepEqual(await getOwnerTransactionsInBlock(sdk, 1n, OWNER_BYTES), []);
});

test('getBlocks requests the range and maps blocks with their times', async () => {
  const { sdk, calls } = fakeSdk(() => ({
    v0: { blocks: [{ height: 7n, timeMs: 1234n, transactions: [] }] },
  }));

  const blocks = await getBlocks(sdk, 7n, 1);

  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.name, 'getBlocks');
  assert.equal(calls[0]?.input.v0.startHeight, 7n);
  assert.equal(calls[0]?.input.v0.count, 1);
  assert.equal(calls[0]?.input.v0.prove, false);
  assert.deepEqual(blocks, [{ height: 7n, timeMs: 1234n, transactions: [] }]);
});

test('getBlocks returns an empty list when no blocks come back', async () => {
  const { sdk } = fakeSdk(() => ({}));
  assert.deepEqual(await getBlocks(sdk, 1n, 1), []);
});
