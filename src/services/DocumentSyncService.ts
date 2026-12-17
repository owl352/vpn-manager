import type { DocumentWASM } from 'pshenmic-dpp';
import type CursorsDAO from '../dao/CursorsDAO.ts';
import type DocumentIndexDAO from '../dao/DocumentIndexDAO.ts';
import type DocumentsDAO from '../dao/DocumentsDAO.ts';
import type { ProvisioningAction, ProvisioningResult } from '../types.ts';
import { getDocumentCreatedAtMs } from '../utils/document.ts';
import type Logger from '../utils/logger.ts';
import type ProvisioningService from './ProvisioningService.ts';

// Only purchases that granted service belong in the panel read model.
const GRANTED_ACTIONS: ReadonlySet<ProvisioningAction> = new Set([
  'created',
  'renewed',
  'duplicate',
]);

export default class DocumentSyncService {
  private readonly documents: DocumentsDAO;
  private readonly provisioning: ProvisioningService;
  private readonly cursors: CursorsDAO;
  private readonly documentIndex: DocumentIndexDAO;
  private readonly knownTypes: ReadonlySet<string>;
  private readonly logger: Logger;

  constructor(
    documents: DocumentsDAO,
    provisioning: ProvisioningService,
    cursors: CursorsDAO,
    documentIndex: DocumentIndexDAO,
    knownTypes: ReadonlySet<string>,
    logger: Logger,
  ) {
    this.documents = documents;
    this.provisioning = provisioning;
    this.cursors = cursors;
    this.documentIndex = documentIndex;
    this.knownTypes = knownTypes;
    this.logger = logger;
  }

  async syncAll(signal?: AbortSignal, stopAtMs: number | null = null): Promise<void> {
    // Re-resolve every cycle: a contract update may add new price versions.
    let queryable: string[];
    try {
      ({ queryable } = await this.documents.resolveDocumentTypes(this.knownTypes));
    } catch (error) {
      this.logger.error('failed to resolve contract document types:', error);
      return;
    }

    for (const documentType of queryable) {
      if (signal?.aborted) {
        return;
      }
      try {
        await this.syncDocumentType(documentType, signal, stopAtMs);
      } catch (error) {
        this.logger.error(`failed to sync document type ${documentType}:`, error);
      }
    }
  }

  private async syncDocumentType(
    documentType: string,
    signal?: AbortSignal,
    stopAtMs: number | null = null,
  ): Promise<void> {
    let cursor = await this.cursors.get(documentType);

    while (!signal?.aborted) {
      const documents = await this.documents.fetchPage(documentType, cursor);
      if (documents.length === 0) {
        return;
      }

      for (const document of documents) {
        if (signal?.aborted) {
          return;
        }
        // Recovery replay bound: leave the cursor at the last document at or before T.
        if (stopAtMs !== null && getDocumentCreatedAtMs(document) > stopAtMs) {
          return;
        }
        const result = await this.provisioning.processDocument(document);
        if (GRANTED_ACTIONS.has(result.action)) {
          // Before the cursor advances: a crash in between retries the upsert.
          await this.documentIndex.add(document);
        }
        cursor = {
          createdAtMs: getDocumentCreatedAtMs(document),
          documentId: document.id.base58(),
        };
        await this.cursors.set(documentType, cursor);
        this.logResult(document, result);
      }

      if (documents.length < this.documents.pageSize) {
        return;
      }
    }
  }

  private logResult(document: DocumentWASM, result: ProvisioningResult): void {
    if (result.action === 'ignored') {
      return;
    }
    this.logger.info(
      `${result.action} document=${document.id.base58()} type=${document.documentTypeName} ` +
        `owner=${document.ownerId.base58()} username=${result.user?.username ?? '-'} userId=${result.user?.id ?? '-'}` +
        (result.reason ? ` reason=${result.reason}` : ''),
    );
  }
}
