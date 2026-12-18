import assert from 'node:assert/strict';
import test from 'node:test';
import type { RemnawaveClient } from 'simple-remnawave-client';
import UsersDAO from '../src/dao/UsersDAO.ts';

function createClient(overrides: {
  onCreate?: (input: Record<string, unknown>) => void;
  onUpdate?: (patch: Record<string, unknown>) => void;
  users?: Array<{ id: number; username: string }>;
  deleted?: number[];
}) {
  const all = overrides.users ?? [];
  return {
    users: {
      async create(input: Record<string, unknown>) {
        overrides.onCreate?.(input);
        return { id: 1, username: input.username, expireAt: input.expireAt, description: input.description };
      },
      async update(_id: number, patch: Record<string, unknown>) {
        overrides.onUpdate?.(patch);
        return { id: 1, username: 'dash_user', expireAt: patch.expireAt, description: patch.description };
      },
      async find() {
        return null;
      },
      async list(query: { start?: number; size?: number } = {}) {
        const start = query.start ?? 0;
        const size = query.size ?? 25;
        return {
          users: all.slice(start, start + size).map((u) => ({ ...u, expireAt: new Date() })),
          total: all.length,
        };
      },
      async delete(id: number) {
        overrides.deleted?.push(id);
      },
    },
  } as unknown as RemnawaveClient;
}

test('create and update set the device limit without a watermark marker', async () => {
  let createdInput: Record<string, unknown> | undefined;
  let updatePatch: Record<string, unknown> | undefined;
  const expireAt = new Date(1_800_000_000_000);
  const client = createClient({
    onCreate: (input) => { createdInput = input; },
    onUpdate: (patch) => { updatePatch = patch; },
  });
  const dao = new UsersDAO(client);

  const created = await dao.create('dash_user', expireAt, null, 'a'.repeat(32));
  assert.equal(createdInput?.hwidDeviceLimit, 3);
  assert.equal(createdInput?.shortUuid, 'a'.repeat(32));
  assert.equal(createdInput?.description, undefined);
  assert.equal(created.expireAt.getTime(), expireAt.getTime());
  assert.equal('processedWatermark' in created, false);

  const updated = await dao.updateExpiry(1, new Date(expireAt.getTime() + 86_400_000));
  assert.equal(updatePatch?.hwidDeviceLimit, 3);
  assert.equal(updatePatch?.description, undefined);
  assert.equal('processedWatermark' in updated, false);
});

test('resetProjection deletes only dash_ users across pages', async () => {
  const deleted: number[] = [];
  const users = [
    { id: 1, username: 'dash_a' },
    { id: 2, username: 'someone_else' },
    { id: 3, username: 'dash_b' },
    { id: 4, username: 'dash_c' },
  ];
  const client = createClient({ users, deleted });
  const dao = new UsersDAO(client);

  await dao.resetProjection();

  assert.deepEqual(deleted.sort((a, b) => a - b), [1, 3, 4]);
});
