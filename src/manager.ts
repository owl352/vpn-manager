import { DashPlatformSDK } from 'dash-platform-sdk';
import type { Knex } from 'knex';
import { RemnawaveClient } from 'simple-remnawave-client';
import { fileURLToPath } from 'node:url';
import { DASH_CREATED_AT_FIELD, PLANS } from './constants.ts';
import type { ManagerConfig } from './types.ts';
import DocumentIndexDAO from './dao/DocumentIndexDAO.ts';
import DocumentsDAO from './dao/DocumentsDAO.ts';
import IdentitiesDAO from './dao/IdentitiesDAO.ts';
import RecoveryDAO, { assertFreshInstance } from './dao/RecoveryDAO.ts';
import RefundJournal from './dao/RefundJournal.ts';
import RefundTransfersDAO from './dao/RefundTransfersDAO.ts';
import UsersDAO from './dao/UsersDAO.ts';
import { getKnex, migrateKnex } from './utils/db.ts';
import DocumentSyncService from './services/DocumentSyncService.ts';
import ProvisioningService from './services/ProvisioningService.ts';
import RefundDetector from './services/RefundDetector.ts';
import RefundService from './services/RefundService.ts';
import SubscriptionKeyService from './services/SubscriptionKeyService.ts';
import Logger from './utils/logger.ts';
import { sleep } from './utils/sleep.ts';

// One manager instance per contract: the state database and provisioning assume
// there is no concurrent writer.
export default class Manager {
  private readonly config: ManagerConfig;
  private readonly logger: Logger;
  private readonly abortController: AbortController;
  private readonly sdk: DashPlatformSDK;
  private readonly remnawave: RemnawaveClient;
  private readonly knex: Knex;
  private readonly users: UsersDAO;
  private readonly documents: DocumentsDAO;
  private readonly identities: IdentitiesDAO;
  private readonly documentIndex: DocumentIndexDAO;
  private sync: DocumentSyncService | null = null;

  constructor(config: ManagerConfig) {
    this.config = config;
    this.logger = new Logger();
    this.abortController = new AbortController();
    this.sdk = new DashPlatformSDK({ network: config.network, grpc: {poolLimit: 30} });
    this.remnawave = new RemnawaveClient({
      baseUrl: config.remnawaveUrl,
      token: config.remnawaveToken,
    });
    this.knex = getKnex();
    this.users = new UsersDAO(this.remnawave);
    this.documents = new DocumentsDAO(this.sdk, config.contractId);
    this.identities = new IdentitiesDAO(this.sdk);
    this.documentIndex = new DocumentIndexDAO(this.knex);
  }

  stop(): void {
    this.abortController.abort();
  }

  async run(): Promise<void> {
    await migrateKnex(this.knex, fileURLToPath(new URL('../migrations', import.meta.url)));

    try {
      while (!this.abortController.signal.aborted) {
        if (!this.sync) {
          try {
            this.sync = await this.createSyncService();
          } catch (error) {
            this.logger.error('startup failed, retrying:', error);
            await sleep(this.config.dashPollIntervalMs, this.abortController.signal);
            continue;
          }
        }

        await this.sync.syncAll(this.abortController.signal);
        if (!this.abortController.signal.aborted) {
          await sleep(this.config.dashPollIntervalMs, this.abortController.signal);
        }
      }

      this.logger.info('stopped');
    } finally {
      await this.knex.destroy();
    }
  }

  /**
   * Rebuild a fresh instance identical to the dead one at time T: reset the Remnawave
   * projection, then replay the chain from the start up to T, reprovisioning users and
   * the ledger. Pre-T refunds are trusted as already paid (recorded, never re-broadcast).
   * Afterwards the live manager continues from T; refunds for the outage backlog (T..now)
   * are held for manual moderation.
   */
  async recover(timestampMs: number): Promise<void> {
    await migrateKnex(this.knex, fileURLToPath(new URL('../migrations', import.meta.url)));
    await assertFreshInstance(this.knex);
    try {
      // Clean slate: incremental replay must not stack on top of an existing projection.
      await this.users.resetProjection();
      const sync = await this.createSyncService(timestampMs);
      await sync.syncAll(this.abortController.signal, timestampMs);
      const recoveryMomentMs = Date.now();
      await new RecoveryDAO(this.knex).setModerationCutoff(recoveryMomentMs);
      this.logger.info(
        `recovery complete up to ${timestampMs}; moderation cutoff set to ${recoveryMomentMs}`,
      );
    } finally {
      await this.knex.destroy();
    }
  }

  private async createSyncService(trustCutoffMs: number | null = null): Promise<DocumentSyncService> {
    const squadUuid = this.config.remnawaveSquadName
      ? await this.remnawave.squads.uuid(this.config.remnawaveSquadName)
      : null;
    const { queryable, unindexed, missing } = await this.documents.resolveDocumentTypes(
      new Set(Object.keys(PLANS)),
    );

    if (unindexed.length > 0) {
      this.logger.info(`skipping types without ${DASH_CREATED_AT_FIELD} index: ${unindexed.join(',')}`);
    }
    if (missing.length > 0) {
      this.logger.info(`types not found in contract: ${missing.join(',')}`);
    }
    const ownerId = await this.documents.getOwnerId();
    const subscriptionKeys = await SubscriptionKeyService.create({
      identities: this.identities,
      contractId: this.config.contractId,
      ownerId,
      ownerEncryptionKeyWif: this.config.ownerEncryptionKeyWif,
    });
    const refunds = await this.createRefundService(ownerId, trustCutoffMs);
    this.logger.info(
      `started network=${this.config.network} contract=${this.config.contractId} ` +
        `types=${queryable.join(',') || 'none'} squad=${squadUuid ?? 'none'} ` +
        `maxUsers=${this.config.maxUsers}`,
    );

    // Recovery replays history deterministically: a zero clock removes `now` from
    // max(now, expireAt, createdAt), so expiry is a pure function of the documents
    // (createdAt stacking). A wiped Remnawave is then rebuilt identically to the
    // dead instance instead of re-anchoring to the recovery moment and over-granting.
    const now = trustCutoffMs !== null ? () => 0 : Date.now;
    const provisioning = new ProvisioningService(
      this.users,
      squadUuid,
      subscriptionKeys,
      this.documentIndex,
      now,
      this.config.maxUsers,
      refunds,
    );
    return new DocumentSyncService(
      this.documents,
      provisioning,
      this.documentIndex,
      new Set(Object.keys(PLANS)),
      this.logger,
      new RefundDetector(
        this.sdk,
        ownerId,
        this.documents,
        this.documentIndex,
        new RefundTransfersDAO(this.knex),
        this.logger,
      ),
    );
  }

  private async createRefundService(
    ownerId: string,
    trustCutoffMs: number | null = null,
  ): Promise<RefundService | null> {
    if (this.config.maxUsers === 0) {
      return null;
    }
    if (!this.config.ownerTransferKeyWif) {
      throw new Error('OWNER_TRANSFER_KEY_WIF is required when MAX_USERS is greater than 0');
    }
    const moderationCutoffMs = await new RecoveryDAO(this.knex).getModerationCutoff();
    return await RefundService.create({
      sdk: this.sdk,
      ownerId,
      ownerTransferKeyWif: this.config.ownerTransferKeyWif,
      documents: this.documents,
      logger: this.logger,
      journal: new RefundJournal(this.knex),
      moderationCutoffMs,
      trustCutoffMs,
    });
  }
}

export function createManager(config: ManagerConfig): Manager {
  return new Manager(config);
}
