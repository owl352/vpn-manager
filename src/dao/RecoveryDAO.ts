import type { Knex } from 'knex';

/** Recovery must not run on top of a live instance: replaying would reprocess history. */
export async function assertFreshInstance(knex: Knex): Promise<void> {
  const row = await knex('documents').first();
  if (row) {
    throw new Error(
      'documents ledger is not empty: recovery expects a fresh database, not an existing instance',
    );
  }
}

interface RecoveryRow {
  id: number;
  // pg returns bigint columns as strings
  moderation_cutoff_ms: string;
}

export default class RecoveryDAO {
  private readonly knex: Knex;

  constructor(knex: Knex) {
    this.knex = knex;
  }

  async getModerationCutoff(): Promise<number | null> {
    const row = await this.knex<RecoveryRow>('recovery').where({ id: 1 }).first();
    return row ? Number(row.moderation_cutoff_ms) : null;
  }

  async setModerationCutoff(timestampMs: number): Promise<void> {
    await this.knex('recovery')
      .insert({ id: 1, moderation_cutoff_ms: timestampMs })
      .onConflict('id')
      .merge();
  }
}
