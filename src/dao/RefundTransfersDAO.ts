import type { Knex } from 'knex';

/** Detected on-chain refund transfers: one row per transfer, one refund per document. */
export default class RefundTransfersDAO {
  private readonly knex: Knex;

  constructor(knex: Knex) {
    this.knex = knex;
  }

  async record(txid: string, documentId: number, amount: bigint): Promise<void> {
    await this.knex('refund_transfers')
      .insert({ txid, document_id: documentId, amount: amount.toString() })
      .onConflict('txid')
      .ignore();
  }
}
