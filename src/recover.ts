import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { confirm, input } from '@inquirer/prompts';
import { loadConfig } from './config.ts';
import { createManager } from './manager.ts';

/**
 * Recovery for a manager instance whose state is gone for good (not a restart on
 * top of an existing one). Given the point T up to which the old instance worked,
 * replay the chain from the start to T, rebuilding users, the document index and
 * cursors so the fresh instance matches the dead one at T. Pre-T refunds are held
 * for verification (npm run refunds -- check confirms the ones paid on-chain); the
 * outage backlog (T..now) is held for manual moderation.
 *
 * T is taken from RECOVERY_END (epoch ms or ISO 8601); if unset, it is prompted.
 * Run: RECOVERY_END=2026-12-17T00:00:00Z npm run recover [--yes]
 */
export function parseRecoveryTimestamp(value: string): number {
  const ms = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
  if (!Number.isSafeInteger(ms) || ms < 0) {
    throw new Error(`invalid recovery timestamp: ${value} (use epoch ms or ISO 8601)`);
  }
  return ms;
}

async function main(): Promise<void> {
  const yes = process.argv.includes('--yes') || process.argv.includes('-y');
  // RECOVERY_END wins; otherwise ask interactively (same convention as the contract tools).
  let timestampArg = process.env.RECOVERY_END?.trim();
  if (!timestampArg) {
    timestampArg = await input({
      message: 'Recovery end point (epoch ms or ISO 8601)',
      validate: (v) => {
        try {
          parseRecoveryTimestamp(v);
          return true;
        } catch (e) {
          return (e as Error).message;
        }
      },
    });
  }
  const timestampMs = parseRecoveryTimestamp(timestampArg);
  const manager = createManager(loadConfig());

  console.log(`Recovery: replay the chain up to ${new Date(timestampMs).toISOString()} (${timestampMs}).`);
  console.log('Rebuilds users, the document index and cursors to match the dead instance at that point.');
  console.log(
    'Pre-T refunds are held for verification (npm run refunds -- check); refunds for documents created ' +
      'after T up to now require manual moderation (npm run refunds -- list).',
  );
  if (!yes && !(await confirm({ message: 'Run recovery on the fresh database?', default: false }))) {
    console.log('Aborted.');
    return;
  }
  await manager.recover(timestampMs);
  console.log('Recovery complete. Run npm run refunds -- check, then start the manager (npm start) to continue live.');
}

const entryFile = process.argv[1];
if (entryFile && import.meta.url === pathToFileURL(entryFile).href) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
