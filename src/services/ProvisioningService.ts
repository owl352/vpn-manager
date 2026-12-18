import type { DocumentWASM } from 'pshenmic-dpp';
import { PLANS, MS_PER_DAY } from '../constants.ts';
import type DocumentIndexDAO from '../dao/DocumentIndexDAO.ts';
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
  private readonly ledger: DocumentIndexDAO;
  private readonly now: () => number;
  private readonly maxUsers: number;
  private readonly refunds: RefundService | null;

  constructor(
    users: UsersDAO,
    squadUuid: string | null,
    subscriptionKeys: SubscriptionKeyService,
    ledger: DocumentIndexDAO,
    now: () => number = Date.now,
    maxUsers = 0,
    refunds: RefundService | null = null,
  ) {
    this.users = users;
    this.squadUuid = squadUuid;
    this.subscriptionKeys = subscriptionKeys;
    this.ledger = ledger;
    this.now = now;
    this.maxUsers = maxUsers;
    this.refunds = refunds;
  }

  async processDocument(document: DocumentWASM): Promise<ProvisioningResult> {
    const username = buildRemnawaveUsername(document);
    // Ledger dedup: a recorded document was already applied; skip without touching
    // keys (which may have been rotated or disabled since) or refunding again.
    if (await this.ledger.has(document.id.base58())) {
      return { action: 'duplicate', user: await this.users.findByUsername(username) };
    }
    return this.provision(document);
  }

  private async provision(document: DocumentWASM): Promise<ProvisioningResult> {
    const durationDays = PLANS[basePlanName(document.documentTypeName)];
    if (!durationDays) {
      return { action: 'ignored', user: null };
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
      await this.ledger.add(document, 'invalid');
      return {
        action: 'invalid',
        user: null,
        reason: error instanceof Error ? error.message : String(error),
      };
    }

    const username = buildRemnawaveUsername(document);
    const existingUser = await this.users.findByUsername(username);
    if (existingUser) {
      return this.renewSubscription(existingUser, document, durationDays);
    }
    if (this.maxUsers > 0 && (await this.users.count()) >= this.maxUsers) {
      if (!this.refunds) {
        throw new Error('User limit reached but refund service is not configured');
      }
      await this.refunds.refund(document);
      await this.ledger.add(document, 'refunded');
      return { action: 'refunded', user: null };
    }
    return this.createSubscription(document, durationDays, username, shortUuid);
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
      shortUuid,
    );
    // Record right after the irreversible side effect so a retry dedups instead of
    // granting twice.
    await this.ledger.add(document, 'created');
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
    );
    await this.ledger.add(document, 'renewed');
    return { action: 'renewed', user };
  }

  private expiresAt(startMs: number, durationDays: number): Date {
    return new Date(startMs + durationDays * MS_PER_DAY);
  }
}
