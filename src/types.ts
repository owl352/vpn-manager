import type User from './models/User.ts';

// Config
export type DashNetwork = 'testnet' | 'mainnet';

export interface ManagerConfig {
  network: DashNetwork;
  contractId: string;
  dashPollIntervalMs: number;
  maxUsers: number;
  remnawaveUrl: string;
  remnawaveToken: string;
  remnawaveSquadName: string | null;
  ownerEncryptionKeyWif: string;
  ownerTransferKeyWif: string | null;
}

// Dash Platform
export type IndexedSchema = {
  indices?: Array<{ properties: Array<Record<string, string>> }>;
};

export type DocumentTypeResolution = {
  queryable: string[];
  unindexed: string[];
  missing: string[];
};

// Provisioning
export type ProvisioningAction = 'created' | 'renewed' | 'duplicate' | 'ignored' | 'refunded' | 'invalid';

export interface ProvisioningResult {
  action: ProvisioningAction;
  user: User | null;
  reason?: string;
}

// Cursors
export interface Cursor {
  createdAtMs: number;
  documentId: string;
}

export type CursorMap = Record<string, Cursor>;

// Contracts
export interface ContractSchema {
  indices?: Array<{
    name: string;
    properties: Array<Record<string, string>>;
  }>;
  actionFees?: {
    pricing?: string;
    create?: {
      owner?: unknown;
      moderators?: unknown;
    };
  };
  properties?: Record<string, { position?: number; [key: string]: unknown }>;
  required?: string[];
  [key: string]: unknown;
}

// Local contract definition file: config + document schemas (DPP sibling fields).
export interface ContractDefinition {
  config: object;
  documentSchemas: Record<string, ContractSchema>;
}
