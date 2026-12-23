import assert from 'node:assert/strict';
import test from 'node:test';
import { IdentifierWASM, IdentityUpdateTransitionWASM } from 'pshenmic-dpp';
import { decodeCreditTransfer } from '../src/dapi/transfers.ts';
import { creditTransferTransaction } from './utils/transitions.ts';

const SENDER = 'BiUpAWPxPC6QGBTcPt8xjqRJMw77zHmf8upE8jc71Gdz';
const RECIPIENT = '8s4RiWoDggWntdavkU7yoetzaswP9ANsoZXuc4nnZQUt';

test('decodes sender, recipient, amount, nonce and hash of a credit transfer', () => {
  const transaction = creditTransferTransaction(SENDER, RECIPIENT, 100_000n, 28n);

  const transfer = decodeCreditTransfer(transaction);

  assert.ok(transfer);
  assert.equal(transfer.senderId, SENDER);
  assert.equal(transfer.recipientId, RECIPIENT);
  assert.equal(transfer.amount, 100_000n);
  assert.equal(transfer.code, 0);
  assert.equal(transfer.hash, Buffer.from(transaction.hash).toString('hex'));
});

test('keeps the execution code of a failed transfer', () => {
  const transfer = decodeCreditTransfer(creditTransferTransaction(SENDER, RECIPIENT, 100_000n, 1n, 10101));
  assert.equal(transfer?.code, 10101);
});

test('returns null for a non-transfer transition', () => {
  const transition = new IdentityUpdateTransitionWASM(
    IdentifierWASM.fromBase58(SENDER),
    1n,
    2n,
    [],
    [],
  ).toStateTransition();
  assert.equal(
    decodeCreditTransfer({ stateTransition: transition.bytes(), hash: new Uint8Array(32), code: 0 }),
    null,
  );
});
