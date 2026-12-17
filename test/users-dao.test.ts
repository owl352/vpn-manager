import assert from 'node:assert/strict';
import test from 'node:test';
import type { RemnawaveClient } from 'simple-remnawave-client';
import type { DocumentWASM } from 'pshenmic-dpp';
import UsersDAO from '../src/dao/UsersDAO.ts';

const document = {
  id: { base58: () => 'doc1' },
  ownerId: { base58: () => 'owner1' },
  documentTypeName: 'month1',
  createdAt: BigInt(1_800_000_000_000),
} as unknown as DocumentWASM;

test('sets a fixed 3-device limit on user create and update', async () => {
  let createdInput: Record<string, unknown> | undefined;
  let updatePatch: Record<string, unknown> | undefined;
  const expireAt = new Date(1_800_000_000_000);

  const client = {
    users: {
      async create(input: Record<string, unknown>) {
        createdInput = input;
        return {
          id: 1,
          username: input.username,
          expireAt: input.expireAt,
          description: input.description,
        };
      },
      async update(_id: number, patch: Record<string, unknown>) {
        updatePatch = patch;
        return {
          id: 1,
          username: 'dash_user',
          expireAt: patch.expireAt,
          description: patch.description,
        };
      },
      async find() {
        return null;
      },
      async list() {
        return { users: [], total: 42 };
      },
    },
    metadata: {
      async get() {
        return {};
      },
      async patch() {
        return {};
      },
    },
  } as unknown as RemnawaveClient;

  const dao = new UsersDAO(client);
  assert.equal(await dao.count(), 42);

  const created = await dao.create('dash_user', expireAt, null, document, 'a'.repeat(32));
  assert.equal(createdInput?.hwidDeviceLimit, 3);
  assert.equal(createdInput?.shortUuid, 'a'.repeat(32));
  assert.deepEqual(created.processedWatermark, {
    createdAtMs: 1_800_000_000_000,
    documentId: 'doc1',
  });

  const updated = await dao.updateExpiry(
    1,
    new Date(expireAt.getTime() + 86_400_000),
    document,
  );
  assert.equal(updatePatch?.hwidDeviceLimit, 3);
  assert.deepEqual(updated.processedWatermark, {
    createdAtMs: 1_800_000_000_000,
    documentId: 'doc1',
  });
});
