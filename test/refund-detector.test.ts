import assert from 'node:assert/strict';
import test from 'node:test';
import type { DashPlatformSDK } from 'dash-platform-sdk';
import type { DocumentWASM } from 'pshenmic-dpp';
import { REFUND_TRANSFER_FEE_CREDITS } from '../src/constants.ts';
import type DocumentIndexDAO from '../src/dao/DocumentIndexDAO.ts';
import type DocumentsDAO from '../src/dao/DocumentsDAO.ts';
import type RefundTransfersDAO from '../src/dao/RefundTransfersDAO.ts';
import RefundDetector from '../src/services/RefundDetector.ts';
import type Logger from '../src/utils/logger.ts';
import { fakeChain } from './utils/fakeChain.ts';
import { creditTransferTransaction } from './utils/transitions.ts';

const OWNER = 'BiUpAWPxPC6QGBTcPt8xjqRJMw77zHmf8upE8jc71Gdz';
const RECIPIENT = '8s4RiWoDggWntdavkU7yoetzaswP9ANsoZXuc4nnZQUt';
const ACTION_FEE = 100_000_000n;
const AMOUNT = ACTION_FEE - REFUND_TRANSFER_FEE_CREDITS;

const document = {
  id: { base58: () => 'doc1' },
  ownerId: { base58: () => RECIPIENT },
  documentTypeName: 'month1',
  createdAt: 1_000n,
} as unknown as DocumentWASM;

function createDetector(chain: ReturnType<typeof fakeChain>, actionFee = ACTION_FEE) {
  const recorded: Array<{ txid: string; documentId: number; amount: bigint }> = [];
  const errors: string[] = [];
  const sdk = { node: chain.node, grpcPool: chain.grpcPool } as unknown as DashPlatformSDK;
  const documents = { getCreateActionFee: async () => actionFee } as unknown as DocumentsDAO;
  const ledger = { idOf: async (id: string) => (id === 'doc1' ? 7 : null) } as unknown as DocumentIndexDAO;
  const transfers = {
    async record(txid: string, documentId: number, amount: bigint) {
      if (!recorded.some((row) => row.txid === txid)) recorded.push({ txid, documentId, amount });
    },
  } as unknown as RefundTransfersDAO;
  const logger = { info: () => {}, error: (message: string) => errors.push(message) } as unknown as Logger;
  const detector = new RefundDetector(sdk, OWNER, documents, ledger, transfers, logger);
  return { detector, recorded, errors };
}

function paidChain() {
  return fakeChain(new Map([[2n, [creditTransferTransaction(OWNER, RECIPIENT, AMOUNT)]]]));
}

test('records a matching on-chain transfer with the numeric document id', async () => {
  const { detector, recorded } = createDetector(paidChain());

  await detector.detect(document);

  assert.equal(recorded.length, 1);
  assert.equal(recorded[0]?.documentId, 7);
  assert.equal(recorded[0]?.amount, AMOUNT);
  assert.match(recorded[0]?.txid ?? '', /^[0-9a-f]{64}$/);
});

test('records nothing when no transfer is found', async () => {
  const { detector, recorded } = createDetector(fakeChain(new Map()));
  await detector.detect(document);
  assert.deepEqual(recorded, []);
});

test('ignores failed and mismatched transfers', async () => {
  const chain = fakeChain(new Map([[2n, [
    creditTransferTransaction(OWNER, RECIPIENT, AMOUNT, 1n, 10101),
    creditTransferTransaction(OWNER, OWNER, AMOUNT),
    creditTransferTransaction(OWNER, RECIPIENT, AMOUNT + 1n),
    creditTransferTransaction(RECIPIENT, RECIPIENT, AMOUNT),
  ]]]));
  const { detector, recorded } = createDetector(chain);
  await detector.detect(document);
  assert.deepEqual(recorded, []);
});

test('skips impossible refunds without scanning the chain', async () => {
  const chain = fakeChain(new Map(), new Error('must not scan'));
  const { detector, recorded, errors } = createDetector(chain, REFUND_TRANSFER_FEE_CREDITS + 1n);
  await detector.detect(document);
  assert.deepEqual(recorded, []);
  assert.deepEqual(errors, []);
});

test('a detection failure is logged, not thrown', async () => {
  const { detector, recorded, errors } = createDetector(fakeChain(new Map(), new Error('node down')));
  await detector.detect(document);
  assert.deepEqual(recorded, []);
  assert.equal(errors.length, 1);
});

test('one transfer is recorded once even if two documents match it', async () => {
  const second = { ...document, id: { base58: () => 'doc2' } } as unknown as DocumentWASM;
  const { detector, recorded } = createDetector(paidChain());
  await detector.detect(document);
  await detector.detect(second);
  assert.equal(recorded.length, 1);
});

test('a document absent from the ledger is not recorded', async () => {
  const unknown = { ...document, id: { base58: () => 'unknown' } } as unknown as DocumentWASM;
  const { detector, recorded } = createDetector(paidChain());
  await detector.detect(unknown);
  assert.deepEqual(recorded, []);
});
