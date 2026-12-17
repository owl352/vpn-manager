import type { DocumentWASM } from 'pshenmic-dpp';
import { PLANS, MS_PER_DAY } from '../constants.ts';
import type UsersDAO from '../dao/UsersDAO.ts';
import type { ProvisioningResult } from '../types.ts';
import type User from '../models/User.ts';
import { buildRemnawaveUsername } from '../utils/buildRemnawaveUsername.ts';
import { basePlanName } from '../utils/contract.ts';
import { getDocumentCreatedAtMs } from '../utils/document.ts';
import type RefundService from './RefundService.ts';
import type SubscriptionKeyService from './SubscriptionKeyService.ts';

export default class ProvisioningService {
  private readonly users: UsersDAO;
  private readonly squadUuid: string | null;
  private readonly subscriptionKeys: SubscriptionKeyService;
  private readonly now: () => number;
  private readonly maxUsers: number;
  private readonly refunds: RefundService | null;

  constructor(
    users: UsersDAO,
    squadUuid: string | null,
    subscriptionKeys: SubscriptionKeyService,
    now: () => number = Date.now,
    maxUsers = 0,
    refunds: RefundService | null = null,
  ) {
    this.users = users;
    this.squadUuid = squadUuid;
    this.subscriptionKeys = subscriptionKeys;
    this.now = now;
    this.maxUsers = maxUsers;
    this.refunds = refunds;
  }

  async processDocument(document: DocumentWASM): Promise<ProvisioningResult> {
    const durationDays = PLANS[basePlanName(document.documentTypeName)];
    if (!durationDays) {
      return { action: 'ignored', user: null };
    }

    const username = buildRemnawaveUsername(document);
    const existingUser = await this.users.findByUsername(username);
    // Watermark check before derivation: processed documents must be skipped
    // without touching keys, which may have been rotated or disabled since.
    if (existingUser && (await this.isProcessed(existingUser, document))) {
      await this.repairProcessedDocuments(existingUser, document);
      return { action: 'duplicate', user: existingUser };
    }

    // Validate before any renewal/creation: an invalid document must never grant service.
    let shortUuid: string;
    try {
      shortUuid = await this.subscriptionKeys.deriveShortUuid(document);
    } catch (error) {
      // Refund when configured and skip it, so it can't block the queue.
      if (this.refunds) {
        await this.refunds.refund(document);
      }
      return {
        action: 'invalid',
        user: null,
        reason: error instanceof Error ? error.message : String(error),
      };
    }

    if (existingUser) {
      return this.renewSubscription(existingUser, document, durationDays);
    }
    if (this.maxUsers > 0 && (await this.users.count()) >= this.maxUsers) {
      if (!this.refunds) {
        throw new Error('User limit reached but refund service is not configured');
      }
      await this.refunds.refund(document);
      return { action: 'refunded', user: null };
    }
    return this.createSubscription(document, durationDays, username, shortUuid);
  }

  private async isProcessed(user: User, document: DocumentWASM): Promise<boolean> {
    const watermark = user.processedWatermark;
    if (!watermark) {
      return false;
    }
    const documentId = document.id.base58();
    if (watermark.createdAtMs !== null) {
      const createdAtMs = getDocumentCreatedAtMs(document);
      return (
        createdAtMs < watermark.createdAtMs ||
        (createdAtMs === watermark.createdAtMs && documentId <= watermark.documentId)
      );
    }
    // Legacy marker without a timestamp: fall back to the processed-documents list.
    if (watermark.documentId === documentId) {
      return true;
    }
    const processedIds = await this.users.getProcessedDocumentIds(user.id);
    return processedIds.includes(documentId);
  }

  // The metadata list is written after the atomic expiry+watermark update, so a
  // crash in between leaves only the watermark document missing from the list.
  private async repairProcessedDocuments(user: User, document: DocumentWASM): Promise<void> {
    const documentId = document.id.base58();
    if (user.processedWatermark?.documentId !== documentId) {
      return;
    }
    const processedIds = await this.users.getProcessedDocumentIds(user.id);
    if (!processedIds.includes(documentId)) {
      await this.users.setProcessedDocuments(user.id, document, [...processedIds, documentId]);
    }
  }

  private async createSubscription(
    document: DocumentWASM,
    durationDays: number,
    username: string,
    shortUuid: string,
  ): Promise<ProvisioningResult> {
    const startMs = Math.max(this.now(), getDocumentCreatedAtMs(document));
    const user = await this.users.create(
      username,
      this.expiresAt(startMs, durationDays),
      this.squadUuid,
      document,
      shortUuid,
    );
    await this.users.setProcessedDocuments(user.id, document, [
      document.id.base58(),
    ]);
    return { action: 'created', user };
  }

  private async renewSubscription(
    existingUser: User,
    document: DocumentWASM,
    durationDays: number,
  ): Promise<ProvisioningResult> {
    const startMs = Math.max(
      this.now(),
      existingUser.expireAt.getTime(),
      getDocumentCreatedAtMs(document),
    );
    const user = await this.users.updateExpiry(
      existingUser.id,
      this.expiresAt(startMs, durationDays),
      document,
    );
    const processedIds = await this.users.getProcessedDocumentIds(user.id);
    await this.users.setProcessedDocuments(user.id, document, [
      ...processedIds,
      document.id.base58(),
    ]);
    return { action: 'renewed', user };
  }

  private expiresAt(startMs: number, durationDays: number): Date {
    return new Date(startMs + durationDays * MS_PER_DAY);
  }
}
