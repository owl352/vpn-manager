import 'dotenv/config';
import {
  DEFAULT_MAX_USERS,
  DEFAULT_NETWORK,
  DEFAULT_REMNAWAVE_URL,
} from './constants.ts';
import type { ManagerConfig } from './types.ts';
import {
  parseMaxUsers,
  parseNetwork,
  parsePollInterval,
  parseSquadName,
  requireEnv,
} from './utils/config.ts';

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ManagerConfig {
  return {
    network: parseNetwork(env.NETWORK ?? DEFAULT_NETWORK),
    contractId: requireEnv(env, 'CONTRACT_ID'),
    dashPollIntervalMs: parsePollInterval(env.POLL_INTERVAL_MS),
    maxUsers: env.MAX_USERS === undefined ? DEFAULT_MAX_USERS : parseMaxUsers(env.MAX_USERS),
    remnawaveUrl: env.REMNAWAVE_URL ?? DEFAULT_REMNAWAVE_URL,
    remnawaveToken: requireEnv(env, 'REMNAWAVE_TOKEN'),
    remnawaveSquadName: parseSquadName(env.REMNAWAVE_SQUAD),
    ownerEncryptionKeyWif: requireEnv(env, 'OWNER_ENCRYPTION_KEY_WIF'),
    ownerTransferKeyWif: env.OWNER_TRANSFER_KEY_WIF?.trim() || null,
  };
}
