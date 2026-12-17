import {
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_SQUAD_NAME,
  MIN_POLL_INTERVAL_MS,
} from '../constants.ts';
import type { DashNetwork } from '../types.ts';

export function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function parseNetwork(value: string): DashNetwork {
  if (value !== 'testnet' && value !== 'mainnet') {
    throw new Error(`NETWORK must be testnet or mainnet, got: ${value}`);
  }
  return value;
}

export function parsePollInterval(value: string | undefined): number {
  const interval = value === undefined ? DEFAULT_POLL_INTERVAL_MS : Number(value);
  if (!Number.isFinite(interval) || interval < MIN_POLL_INTERVAL_MS) {
    throw new Error(`POLL_INTERVAL_MS must be a number >= ${MIN_POLL_INTERVAL_MS}`);
  }
  return interval;
}

export function parseExpectedKeyId(value: string | undefined): number | null {
  if (value === undefined || value === '') return null;
  const keyId = Number(value);
  if (!Number.isInteger(keyId) || keyId < 0) {
    throw new Error(`PRIVATE_KEY_ID must be a non-negative integer, got: ${value}`);
  }
  return keyId;
}

export function parseSquadName(value: string | undefined): string | null {
  if (value === undefined) {
    return DEFAULT_SQUAD_NAME;
  }
  const name = value.trim();
  return name === '' ? null : name;
}

export function parseMaxUsers(value: string | undefined): number {
  if (value === undefined || value.trim() === '') {
    return 0;
  }
  const maxUsers = Number(value);
  if (!Number.isSafeInteger(maxUsers) || maxUsers < 0) {
    throw new Error(`MAX_USERS must be a non-negative integer, got: ${value}`);
  }
  return maxUsers;
}
