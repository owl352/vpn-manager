import type { DashNetwork } from './types.ts';

// Config defaults
export const DEFAULT_NETWORK: DashNetwork = 'testnet';
export const DEFAULT_REMNAWAVE_URL = 'http://127.0.0.1:3000';
export const DEFAULT_SQUAD_NAME = 'Default-Squad';
export const DEFAULT_POLL_INTERVAL_MS = 10_000;
export const MIN_POLL_INTERVAL_MS = 1000;
// Legacy JSON state, imported into SQL once on startup.
export const LEGACY_STATE_FILE = '.data/manager-state.json';
export const DEFAULT_MAX_USERS = 0;

// Manager runtime
export const SHUTDOWN_SIGNALS = ['SIGINT', 'SIGTERM'] as const;
export const LOG_PREFIX = '[manager]';
export const MS_PER_DAY = 86_400_000;

// Dash Platform
export const DOCUMENTS_PAGE_SIZE = 100;
export const DASH_CREATED_AT_FIELD = '$createdAt';
export const DASH_SORT_ASC = 'asc';

// Remnawave
export const METADATA_OWNER_ID = 'dashOwnerId';
export const METADATA_PLAN = 'dashPlan';
export const METADATA_DOCUMENTS = 'dashDocuments';
export const SUBSCRIPTION_DEVICE_LIMIT = 3;
export const DOCUMENT_MARKER_PREFIX = 'dash-document:';
export const USERNAME_PREFIX = 'dash_';
export const USERNAME_HASH_LENGTH = 24;

// Network fee for the owner identity -> user identity credit transfer.
export const REFUND_TRANSFER_FEE_CREDITS = 2_930_940n;
// Drive rejects credit transfers below this amount.
export const MIN_CREDIT_TRANSFER_CREDITS = 100_000n;

// Subscription plans: document type -> duration in days
export const PLANS: Readonly<Record<string, number>> = {
  trialWeek: 7,
  month1: 30,
  month2: 60,
  month3: 90,
};

// Contracts
export const DEFAULT_STORAGE_FILE = 'contracts/storage.json';
export const CREATED_AT_INDEX = {
  name: 'createdAt',
  properties: [{ $createdAt: 'asc' }],
};
