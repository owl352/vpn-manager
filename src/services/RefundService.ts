import type { DashPlatformSDK } from 'dash-platform-sdk';
import {
  IdentifierWASM,
  PrivateKeyWASM,
  Purpose,
  type DocumentWASM,
  type IdentityPublicKeyWASM,
} from 'pshenmic-dpp';
import { MIN_CREDIT_TRANSFER_CREDITS, REFUND_TRANSFER_FEE_CREDITS } from '../constants.ts';
import type DocumentsDAO from '../dao/DocumentsDAO.ts';
import type RefundJournal from '../dao/RefundJournal.ts';
import type { RefundReview } from '../dao/RefundJournal.ts';
import { findSigningKey } from '../utils/contract.ts';
import { getDocumentCreatedAtMs } from '../utils/document.ts';
import type Logger from '../utils/logger.ts';

export interface RefundServiceOptions {
  sdk: DashPlatformSDK;
  ownerId: string;
  ownerTransferKeyWif: string;
  documents: DocumentsDAO;
  logger: Logger;
  journal?: RefundJournal | null;
  moderationCutoffMs?: number | null;
  trustCutoffMs?: number | null;
}

export default class RefundService {
  private readonly sdk: DashPlatformSDK;
  private readonly ownerId: string;
  private readonly privateKey: PrivateKeyWASM;
  private readonly signingKey: IdentityPublicKeyWASM;
  private readonly documents: DocumentsDAO;
  private readonly logger: Logger;
  private readonly journal: RefundJournal | null;
  private readonly moderationCutoffMs: number | null;
  private readonly trustCutoffMs: number | null;

  constructor(
    sdk: DashPlatformSDK,
    ownerId: string,
    privateKey: PrivateKeyWASM,
    signingKey: IdentityPublicKeyWASM,
    documents: DocumentsDAO,
    logger: Logger,
    journal: RefundJournal | null = null,
    moderationCutoffMs: number | null = null,
    trustCutoffMs: number | null = null,
  ) {
    this.sdk = sdk;
    this.ownerId = ownerId;
    this.privateKey = privateKey;
    this.signingKey = signingKey;
    this.documents = documents;
    this.logger = logger;
    this.journal = journal;
    this.moderationCutoffMs = moderationCutoffMs;
    this.trustCutoffMs = trustCutoffMs;
  }

  static async create(options: RefundServiceOptions): Promise<RefundService> {
    const privateKey = PrivateKeyWASM.fromWIF(options.ownerTransferKeyWif);
    const publicKeys = await options.sdk.identities.getIdentityPublicKeys(
      options.ownerId,
    );
    const signingKey = findSigningKey(publicKeys, privateKey, null);
    if (signingKey.purposeNumber !== Purpose.TRANSFER) {
      throw new Error(
        `OWNER_TRANSFER_KEY_WIF matches key ${signingKey.keyId} with purpose ` +
          `${signingKey.purpose}, expected ${Purpose[Purpose.TRANSFER]}`,
      );
    }
    return new RefundService(
      options.sdk,
      options.ownerId,
      privateKey,
      signingKey,
      options.documents,
      options.logger,
      options.journal ?? null,
      options.moderationCutoffMs ?? null,
      options.trustCutoffMs ?? null,
    );
  }

  async refund(document: DocumentWASM): Promise<bigint> {
    const documentId = document.id.base58();
    const status = await this.journal?.get(documentId);
    if (status === 'done' || status === 'skipped' || status === 'review') {
      return 0n;
    }
    if (status === 'pending') {
      throw new Error(
        `Refund for document ${documentId} is pending manual reconciliation`,
      );
    }

    const actionFee = await this.documents.getCreateActionFee(document);
    // The owner refunds only what they received (create action fee), minus the transfer cost.
    const amount = actionFee - REFUND_TRANSFER_FEE_CREDITS;
    if (amount < MIN_CREDIT_TRANSFER_CREDITS) {
      // Impossible refund: record it and shout, but don't block the queue.
      await this.journal?.markSkipped(documentId);
      this.logger.error(
        `refund skipped document=${documentId} actionFee=${actionFee} ` +
          `transferFee=${REFUND_TRANSFER_FEE_CREDITS} amount=${amount} ` +
          `min=${MIN_CREDIT_TRANSFER_CREDITS}`,
      );
      return 0n;
    }

    if (this.trustCutoffMs !== null || this.moderationCutoffMs !== null) {
      const createdAtMs = getDocumentCreatedAtMs(document);
      // Recovery replay: hold pre-T refunds for the DB-backed check (refunds -- check);
      // never blind-trust them as paid.
      if (this.trustCutoffMs !== null && createdAtMs <= this.trustCutoffMs) {
        await this.journal?.markReview(documentId, document.ownerId.base58(), amount);
        this.logger.info(
          `refund held for verification document=${documentId} owner=${document.ownerId.base58()} ` +
            `amount=${amount} credits`,
        );
        return 0n;
      }
      // Backlog accumulated during the outage: hold for manual approval, never auto-pay.
      if (this.moderationCutoffMs !== null && createdAtMs <= this.moderationCutoffMs) {
        await this.journal?.markReview(documentId, document.ownerId.base58(), amount);
        this.logger.info(
          `refund held for moderation document=${documentId} owner=${document.ownerId.base58()} ` +
            `amount=${amount} credits`,
        );
        return 0n;
      }
    }

    await this.journal?.markPending(documentId);
    await this.broadcastTransfer(document.ownerId, amount);
    await this.journal?.markDone(documentId);
    this.logger.info(
      `refunded document=${documentId} owner=${document.ownerId.base58()} ` +
        `amount=${amount} credits`,
    );
    return amount;
  }

  async listReviews(): Promise<RefundReview[]> {
    return (await this.journal?.listReviews()) ?? [];
  }

  /** Manually approve a held backlog refund and broadcast the transfer. */
  async approveReview(documentId: string): Promise<bigint> {
    const review = await this.journal?.getReview(documentId);
    if (!review) {
      throw new Error(`No refund held for moderation for document ${documentId}`);
    }
    await this.journal?.markPending(documentId);
    await this.broadcastTransfer(new IdentifierWASM(review.ownerId), review.amount);
    await this.journal?.markDone(documentId);
    this.logger.info(
      `refund approved document=${documentId} owner=${review.ownerId} amount=${review.amount} credits`,
    );
    return review.amount;
  }

  /** Manually reject a held backlog refund; it will never be paid. */
  async rejectReview(documentId: string): Promise<void> {
    const review = await this.journal?.getReview(documentId);
    if (!review) {
      throw new Error(`No refund held for moderation for document ${documentId}`);
    }
    await this.journal?.markSkipped(documentId);
    this.logger.info(`refund rejected document=${documentId}`);
  }

  private async broadcastTransfer(recipientId: IdentifierWASM, amount: bigint): Promise<void> {
    const identityNonce =
      (await this.sdk.identities.getIdentityNonce(this.ownerId)) + 1n;
    const transition = this.sdk.identities.createStateTransition(
      'creditTransfer',
      {
        identityId: this.ownerId,
        amount,
        recipientId,
        identityNonce,
      },
    );
    transition.sign(this.privateKey, this.signingKey);
    await this.sdk.stateTransitions.broadcast(transition);
    await this.sdk.stateTransitions.waitForStateTransitionResult(transition);
  }
}
