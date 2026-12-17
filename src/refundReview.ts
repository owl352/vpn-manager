import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { DashPlatformSDK } from 'dash-platform-sdk';
import DocumentsDAO from './dao/DocumentsDAO.ts';
import RecoveryDAO from './dao/RecoveryDAO.ts';
import RefundJournal from './dao/RefundJournal.ts';
import RefundService from './services/RefundService.ts';
import { getKnex } from './utils/db.ts';
import Logger from './utils/logger.ts';
import { parseNetwork, requireEnv } from './utils/config.ts';

/**
 * Manual moderation of backlog refunds held during recovery. The manager never
 * auto-pays refunds for documents created while it was down; an operator reviews
 * each held refund here and approves or rejects it.
 */
async function main(): Promise<void> {
  const [command, documentId] = process.argv.slice(2);
  if (
    (command !== 'list' && command !== 'approve' && command !== 'reject') ||
    ((command === 'approve' || command === 'reject') && !documentId)
  ) {
    throw new Error(
      'usage: npm run refunds -- list | approve <documentId> | reject <documentId>',
    );
  }
  const network = parseNetwork(requireEnv(process.env, 'NETWORK'));
  const contractId = requireEnv(process.env, 'CONTRACT_ID');
  const ownerTransferKeyWif = requireEnv(process.env, 'OWNER_TRANSFER_KEY_WIF');

  const sdk = new DashPlatformSDK({ network });
  const documents = new DocumentsDAO(sdk, contractId);
  const knex = getKnex();
  try {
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
