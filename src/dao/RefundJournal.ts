import type { Knex } from 'knex';

export type RefundStatus = 'pending' | 'done' | 'skipped' | 'review';

export interface RefundReview {
  documentId: string;
  ownerId: string;
  amount: bigint;
}

interface RefundRow {
  document_id: string;
  status: RefundStatus;
  owner_id: string | null;
  // pg returns bigint columns as strings
  amount: string | null;
}

export default class RefundJournal {
  private readonly knex: Knex;

  constructor(knex: Knex) {
    this.knex = knex;
  }

  async get(documentId: string): Promise<RefundStatus | null> {
    const row = await this.knex<RefundRow>('refunds')
      .where({ document_id: documentId })
      .first();
    return row?.status ?? null;
  }

  async markPending(documentId: string): Promise<void> {
    await this.mark(documentId, 'pending');
  }

  async markDone(documentId: string): Promise<void> {
    await this.mark(documentId, 'done');
  }

  async markSkipped(documentId: string): Promise<void> {
    await this.mark(documentId, 'skipped');
  }

  /** Hold a backlog refund for manual moderation; no transfer is broadcast. */
  async markReview(documentId: string, ownerId: string, amount: bigint): Promise<void> {
    await this.knex('refunds')
      .insert({
        document_id: documentId,
        status: 'review',
        owner_id: ownerId,
        amount: amount.toString(),
      })
      .onConflict('document_id')
      .merge();
  }

  async getReview(documentId: string): Promise<RefundReview | null> {
    const row = await this.knex<RefundRow>('refunds')
      .where({ document_id: documentId, status: 'review' })
      .first();
    return row ? this.toReview(row) : null;
  }

  async listReviews(): Promise<RefundReview[]> {
    const rows = await this.knex<RefundRow>('refunds')
      .where({ status: 'review' })
      .orderBy('document_id');
    return rows.map((row) => this.toReview(row));
  }

  private toReview(row: RefundRow): RefundReview {
    return {
      documentId: row.document_id,
      ownerId: row.owner_id ?? '',
      amount: BigInt(row.amount ?? '0'),
    };
  }

  private async mark(documentId: string, status: RefundStatus): Promise<void> {
    await this.knex('refunds')
      .insert({ document_id: documentId, status })
      .onConflict('document_id')
      .merge();
  }
}
