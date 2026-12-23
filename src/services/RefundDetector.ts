import type { DashPlatformSDK } from 'dash-platform-sdk';
import { IdentifierWASM, type DocumentWASM } from 'pshenmic-dpp';
import { MIN_CREDIT_TRANSFER_CREDITS, REFUND_SCAN_WINDOW_MS, REFUND_TRANSFER_FEE_CREDITS } from '../constants.ts';
import { getBlocks, getOwnerTransactionsInBlock, type OwnerTransaction } from '../dapi/blocks.ts';
import { decodeCreditTransfer, type CreditTransfer } from '../dapi/transfers.ts';
import type DocumentIndexDAO from '../dao/DocumentIndexDAO.ts';
import type DocumentsDAO from '../dao/DocumentsDAO.ts';
import type RefundTransfersDAO from '../dao/RefundTransfersDAO.ts';
import { getDocumentCreatedAtMs } from '../utils/document.ts';
import type Logger from '../utils/logger.ts';

/** Records on-chain refund transfers matched to ledger documents. Observational: never marks or pays. */
export default class RefundDetector {
  private readonly sdk: DashPlatformSDK;
  private readonly ownerId: string;
  private readonly documents: DocumentsDAO;
  private readonly ledger: DocumentIndexDAO;
  private readonly transfers: RefundTransfersDAO;
  private readonly logger: Logger;
  private chainSample: { tip: bigint; timeMs: bigint; intervalMs: number } | null = null;

  constructor(
    sdk: DashPlatformSDK,
    ownerId: string,
    documents: DocumentsDAO,
    ledger: DocumentIndexDAO,
    transfers: RefundTransfersDAO,
    logger: Logger,
  ) {
    this.sdk = sdk;
    this.ownerId = ownerId;
    this.documents = documents;
    this.ledger = ledger;
    this.transfers = transfers;
    this.logger = logger;
  }

  async detect(document: DocumentWASM): Promise<void> {
    const documentId = document.id.base58();
    try {
      const amount = (await this.documents.getCreateActionFee(document)) - REFUND_TRANSFER_FEE_CREDITS;
      if (amount < MIN_CREDIT_TRANSFER_CREDITS) return; // impossible refund: nothing was paid
      const transfer = await this.findTransfer(document.ownerId.base58(), amount, getDocumentCreatedAtMs(document));
      if (!transfer) return;
      const id = await this.ledger.idOf(documentId);
      if (id === null) return;
      await this.transfers.record(transfer.hash, id, amount);
      this.logger.info(`refund detected document=${documentId} tx=${transfer.hash} amount=${amount} credits`);
    } catch (error) {
      // Observational: a detection failure must not block the provisioning queue.
      this.logger.error(`refund detection failed document=${documentId}:`, error);
    }
  }

  // A matching executed transfer within the window after the document's creation.
  private async findTransfer(recipientId: string, amount: bigint, createdAtMs: number): Promise<CreditTransfer | null> {
    const start = await this.heightAtMs(createdAtMs);
    const { intervalMs } = await this.chain();
    const windowBlocks = BigInt(Math.ceil(REFUND_SCAN_WINDOW_MS / intervalMs)) + 10n; // headroom for estimate drift
    const ownerBytes = IdentifierWASM.fromBase58(this.ownerId).bytes();
    for (let height = start; height < start + windowBlocks; height++) {
      let transactions: OwnerTransaction[];
      try {
        transactions = await getOwnerTransactionsInBlock(this.sdk, height, ownerBytes);
      } catch (error: any) {
        if (error?.code === 'NOT_FOUND') return null; // pruned blocks: unverifiable
        throw error;
      }
      for (const transaction of transactions) {
        const transfer = decodeCreditTransfer(transaction);
        if (!transfer || transfer.code !== 0 || transfer.senderId !== this.ownerId) continue;
        if (transfer.recipientId === recipientId && transfer.amount === amount) return transfer;
      }
    }
    return null;
  }

  // Estimates height from the average block time; walks back while the block is after the target.
  private async heightAtMs(targetMs: number): Promise<bigint> {
    const { tip, timeMs, intervalMs } = await this.chain();
    let height = tip - BigInt(Math.max(0, Math.round((Number(timeMs) - targetMs) / intervalMs)));
    if (height < 1n) height = 1n;
    for (let step = 1000n; height > 1n; step *= 2n) {
      const [block] = await getBlocks(this.sdk, height, 1);
      if (!block) throw new Error(`block ${height} not returned by getBlocks`);
      if (block.timeMs <= BigInt(targetMs)) break;
      height = height > step ? height - step : 1n;
    }
    return height;
  }

  private async chain(): Promise<{ tip: bigint; timeMs: bigint; intervalMs: number }> {
    if (this.chainSample) return this.chainSample;
    const status = await this.sdk.node.status();
    const tip = BigInt(status.chain?.latestBlockHeight ?? 0);
    const earliest = BigInt(status.chain?.earliestBlockHeight ?? 1);
    const sampleHeight = tip - 1000n > earliest ? tip - 1000n : earliest;
    if (tip <= sampleHeight) throw new Error('chain too short to estimate block time');
    const [latest] = await getBlocks(this.sdk, tip, 1);
    const [sample] = await getBlocks(this.sdk, sampleHeight, 1);
    if (!latest || !sample) throw new Error('chain samples not returned by getBlocks');
    const intervalMs = Number(latest.timeMs - sample.timeMs) / Number(tip - sampleHeight);
    if (!(intervalMs > 0)) throw new Error('cannot estimate block time from chain samples');
    this.chainSample = { tip, timeMs: latest.timeMs, intervalMs };
    return this.chainSample;
  }
}
