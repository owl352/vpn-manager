import assert from 'node:assert/strict';
import test from 'node:test';
import type { DashPlatformSDK } from 'dash-platform-sdk';
import { IdentifierWASM } from 'pshenmic-dpp';
import DocumentsDAO from '../src/dao/DocumentsDAO.ts';
import type { Cursor } from '../src/types.ts';

const VALID_ID = 'BiUpAWPxPC6QGBTcPt8xjqRJMw77zHmf8upE8jc71Gdz';

test('resolves indexed plan types and queries with an indexed cursor', async () => {
  const schemas = {
    month1: { indices: [{ properties: [{ $createdAt: 'asc' }] }] },
    month2: { indices: [{ properties: [{ $ownerId: 'asc' }] }] },
    month3: {
      indices: [{ properties: [{ $ownerId: 'asc' }, { $createdAt: 'asc' }] }],
    },
  };
  const contract = {
    version: 1,
    getSchemas: () => schemas,
  };
  let contractFetches = 0;
  const queryCalls: unknown[][] = [];
  const networkDocument = {
    id: { base58: () => 'doc-id' },
    ownerId: { base58: () => 'owner-id' },
    documentTypeName: 'month1',
    createdAt: 456n,
  };
  const sdk = {
    dataContracts: {
      async getDataContractByIdentifier() {
        contractFetches++;
        return contract;
      },
    },
    documents: {
      async query(...args: unknown[]) {
        queryCalls.push(args);
        return [networkDocument];
      },
    },
  } as unknown as DashPlatformSDK;

  const dao = new DocumentsDAO(sdk, 'contract-id');
  const resolution = await dao.resolveDocumentTypes(
    new Set(['month1', 'month2', 'month3', 'trialWeek']),
  );
  assert.deepEqual(resolution, {
    queryable: ['month1'],
    unindexed: ['month2', 'month3'],
    missing: ['trialWeek'],
  });

  const page = await dao.fetchPage('month1', { createdAtMs: 123, documentId: VALID_ID } satisfies Cursor);
  assert.equal(contractFetches, 1);
  assert.equal(page[0], networkDocument);

  const [contractArg, type, where, orderBy, limit, startAt, startAfter] =
    queryCalls[0] ?? [];
  assert.equal(contractArg, contract);
  assert.equal(type, 'month1');
  assert.deepEqual(where, [['$createdAt', '>=', 123]]);
  assert.deepEqual(orderBy, [['$createdAt', 'asc']]);
  assert.equal(limit, 100);
  assert.equal(startAt, undefined);
  assert.ok(startAfter instanceof IdentifierWASM);
  assert.equal((startAfter as IdentifierWASM).base58(), VALID_ID);
});

test('restores the queried type name on proof-verified documents', async () => {
  const contract = { version: 1, getSchemas: () => ({}) };
  const networkDocument = {
    id: { base58: () => 'doc-id' },
    ownerId: { base58: () => 'owner-id' },
    documentTypeName: '',
    createdAt: 456n,
  };
  const sdk = {
    dataContracts: {
      async getDataContractByIdentifier() {
        return contract;
      },
    },
    documents: {
      async query() {
        return [networkDocument];
      },
    },
  } as unknown as DashPlatformSDK;

  const dao = new DocumentsDAO(sdk, 'contract-id');
  const page = await dao.fetchPage('trialWeek', null);
  assert.equal(page[0].documentTypeName, 'trialWeek');
});

test('expands plans across contract versions and re-fetches the contract on each resolve', async () => {
  const indexed = { indices: [{ properties: [{ $createdAt: 'asc' }] }] };
  let contract = {
    version: 2,
    getSchemas: () => ({ month1: indexed, month1_v2: indexed, month2_v2: {} }),
  };
  let contractFetches = 0;
  const sdk = {
    dataContracts: {
      async getDataContractByIdentifier() {
        contractFetches++;
        return contract;
      },
    },
  } as unknown as DashPlatformSDK;

  const dao = new DocumentsDAO(sdk, 'contract-id');
  const resolution = await dao.resolveDocumentTypes(new Set(['month1', 'month2', 'trialWeek']));
  assert.deepEqual(resolution, {
    queryable: ['month1', 'month1_v2'],
    unindexed: ['month2_v2'],
    missing: ['trialWeek'],
  });
  assert.equal(contractFetches, 1);

  // A price update lands on-chain: the next resolve sees it without a restart.
  contract = {
    version: 3,
    getSchemas: () => ({ month1: indexed, month1_v2: indexed, month1_v3: indexed, month2_v2: {} }),
  };
  const next = await dao.resolveDocumentTypes(new Set(['month1']));
  assert.deepEqual(next.queryable, ['month1', 'month1_v2', 'month1_v3']);
  assert.equal(contractFetches, 2);
});
