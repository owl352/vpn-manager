import type { DashPlatformSDK } from 'dash-platform-sdk';
import {
  IdentifierWASM,
  type DataContractWASM,
  type DocumentWASM,
} from 'pshenmic-dpp';
import {
  DASH_CREATED_AT_FIELD,
  DASH_SORT_ASC,
  DOCUMENTS_PAGE_SIZE,
} from '../constants.ts';
import type {
  ContractSchema,
  Cursor,
  DocumentTypeResolution,
  IndexedSchema,
} from '../types.ts';
import { hasCreatedAtIndex } from '../utils/hasCreatedAtIndex.ts';
import { versionedTypeName } from '../utils/contract.ts';

function parseCredits(value: unknown): bigint | null {
  if (typeof value === 'bigint') {
    return value >= 0n ? value : null;
  }
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    return BigInt(value);
  }
  return null;
}

export default class DocumentsDAO {
  readonly pageSize = DOCUMENTS_PAGE_SIZE;
  private readonly sdk: DashPlatformSDK;
  private readonly contractId: string;
  private contract: DataContractWASM | null = null;

  constructor(sdk: DashPlatformSDK, contractId: string) {
    this.sdk = sdk;
    this.contractId = contractId;
  }

  /**
   * Splits known plan types into indexed, unindexed and absent contract types.
   * Each plan expands to every price version present on-chain (`month1`,
   * `month1_v2`, ... up to the contract version), so documents created under
   * older prices are still synced. Re-fetches the contract to pick up updates.
   */
  async resolveDocumentTypes(knownTypes: ReadonlySet<string>): Promise<DocumentTypeResolution> {
    const contract = await this.refreshContract();
    const schemas = contract.getSchemas() as Record<string, IndexedSchema>;
    const queryable: string[] = [];
    const unindexed: string[] = [];
    const missing: string[] = [];

    for (const type of knownTypes) {
      let found = false;
      for (let version = 1; version <= contract.version; version++) {
        const name = versionedTypeName(type, version);
        const schema = schemas[name];
        if (!schema) continue;
        found = true;
        if (hasCreatedAtIndex(schema)) {
          queryable.push(name);
        } else {
          unindexed.push(name);
        }
      }
      if (!found) {
        missing.push(type);
      }
    }

    return { queryable, unindexed, missing };
  }

  async fetchPage(documentType: string, cursor: Cursor | null): Promise<DocumentWASM[]> {
    const contract = await this.getContract();
    const where: Parameters<DashPlatformSDK['documents']['query']>[2] = cursor
      ? [[DASH_CREATED_AT_FIELD, '>=', cursor.createdAtMs]]
      : undefined;
    const startAfter = cursor ? new IdentifierWASM(cursor.documentId) : undefined;

    const documents = await this.sdk.documents.query(
      contract,
      documentType,
      where,
      [[DASH_CREATED_AT_FIELD, DASH_SORT_ASC]],
      this.pageSize,
      undefined,
      startAfter,
    );
    // Proof-verified query results come back with an empty type name; restore the queried type.
    for (const document of documents) {
      if (!document.documentTypeName) {
        document.documentTypeName = documentType;
      }
    }
    return documents;
  }

  async getOwnerId(): Promise<string> {
    const contract = await this.getContract();
    return contract.ownerId.base58();
  }

  async getCreateActionFee(document: DocumentWASM): Promise<bigint> {
    const contract = await this.getContract();
    const schema = (contract.getSchemas() as Record<string, ContractSchema>)[
      document.documentTypeName
    ];
    const actionFees = schema?.actionFees;
    if (!actionFees || actionFees.pricing !== 'fixed') {
      throw new Error(
        `Document type ${document.documentTypeName} has no fixed create action fee`,
      );
    }
    const fee = parseCredits(actionFees.create?.owner);
    if (fee === null || fee <= 0n) {
      throw new Error(
        `Document type ${document.documentTypeName} has invalid create action fee`,
      );
    }
    return fee;
  }

  private async refreshContract(): Promise<DataContractWASM> {
    this.contract = await this.sdk.dataContracts.getDataContractByIdentifier(
      this.contractId,
    );
    return this.contract;
  }

  private async getContract(): Promise<DataContractWASM> {
    return this.contract ?? this.refreshContract();
  }
}
