import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { DashPlatformSDK } from 'dash-platform-sdk';
import type { Knex } from 'knex';
import DocumentsDAO from './dao/DocumentsDAO.ts';
import RecoveryDAO from './dao/RecoveryDAO.ts';
import RefundJournal from './dao/RefundJournal.ts';
import RefundService from './services/RefundService.ts';
import { getKnex } from './utils/db.ts';
import Logger from './utils/logger.ts';
import { parseNetwork, requireEnv } from './utils/config.ts';

/**
 * DB-only historical-sync check: problematic ledger documents (invalid / refunded)
 * with a detected on-chain refund (refund_transfers) are confirmed paid; the rest
 * stay suspicious, held for manual review. Never downgrades done or skipped.
 */
export async function runRefundCheck(knex: Knex): Promise<{ confirmed: number; suspicious: string[] }> {
  const journal = new RefundJournal(knex);
  const problematic = await knex('documents')
    .whereIn('outcome', ['invalid', 'refunded'])
    .select('id', 'document_id');
  let confirmed = 0;
  const suspicious: string[] = [];
  for (const doc of problematic) {
    const status = await journal.get(doc.document_id);
    if (status === 'done' || status === 'skipped') continue;
    const detection = await knex('refund_transfers').where({ document_id: doc.id }).first();
    if (detection) {
      await journal.markDone(doc.document_id);
      confirmed++;
    } else {
      suspicious.push(doc.document_id);
    }
  }
  return { confirmed, suspicious };
}

/**
 * Refund tooling: `check` confirms detected refunds from the DB; `list`/`approve`/
 * `reject` manually moderate backlog refunds held during recovery (never auto-paid).
 */
async function main(): Promise<void> {
  const [command, documentId] = process.argv.slice(2);
  const knex = getKnex();
  try {
    if (command === 'check') {
      const { confirmed, suspicious } = await runRefundCheck(knex);
      console.log(`confirmed refunds: ${confirmed}; suspicious (manual review): ${suspicious.length}`);
      for (const id of suspicious) console.log(`suspicious document=${id}`);
      return;
    }
    if (
      (command !== 'list' && command !== 'approve' && command !== 'reject') ||
      ((command === 'approve' || command === 'reject') && !documentId)
    ) {
      throw new Error(
        'usage: npm run refunds -- list | approve <documentId> | reject <documentId> | check',
      );
    }
    const network = parseNetwork(requireEnv(process.env, 'NETWORK'));
    const contractId = requireEnv(process.env, 'CONTRACT_ID');
    const ownerTransferKeyWif = requireEnv(process.env, 'OWNER_TRANSFER_KEY_WIF');

    const sdk = new DashPlatformSDK({ network });
    const documents = new DocumentsDAO(sdk, contractId);
    const ownerId = await documents.getOwnerId();
    const refunds = await RefundService.create({
      sdk,
      ownerId,
      ownerTransferKeyWif,
      documents,
      logger: new Logger(),
      journal: new RefundJournal(knex),
      moderationCutoffMs: await new RecoveryDAO(knex).getModerationCutoff(),
    });

    if (command === 'list') {
      const reviews = await refunds.listReviews();
      if (reviews.length === 0) {
        console.log('No refunds pending moderation.');
        return;
      }
      for (const review of reviews) {
        console.log(`${review.documentId}  owner=${review.ownerId}  amount=${review.amount} credits`);
      }
      return;
    }
    if (command === 'approve' && documentId) {
      const amount = await refunds.approveReview(documentId);
      console.log(`Refunded ${amount} credits for ${documentId}.`);
      return;
    }
    if (command === 'reject' && documentId) {
      await refunds.rejectReview(documentId);
      console.log(`Rejected refund for ${documentId}.`);
    }
  } finally {
    await knex.destroy();
  }
}

const entryFile = process.argv[1];
if (entryFile && import.meta.url === pathToFileURL(entryFile).href) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
