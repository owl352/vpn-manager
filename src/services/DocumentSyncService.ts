import type { DocumentWASM } from 'pshenmic-dpp';
import type DocumentIndexDAO from '../dao/DocumentIndexDAO.ts';
import type DocumentsDAO from '../dao/DocumentsDAO.ts';
import type { ProvisioningResult } from '../types.ts';
import { getDocumentCreatedAtMs } from '../utils/document.ts';
import type Logger from '../utils/logger.ts';
import type ProvisioningService from './ProvisioningService.ts';
import type RefundDetector from './RefundDetector.ts';

export default class DocumentSyncService {
  private readonly documents: DocumentsDAO;
  private readonly provisioning: ProvisioningService;
  private readonly ledger: DocumentIndexDAO;
  private readonly knownTypes: ReadonlySet<string>;
  private readonly logger: Logger;
  private readonly refundDetector: RefundDetector | null;

  constructor(
    documents: DocumentsDAO,
    provisioning: ProvisioningService,
    ledger: DocumentIndexDAO,
    knownTypes: ReadonlySet<string>,
    logger: Logger,
    refundDetector: RefundDetector | null = null,
  ) {
    this.documents = documents;
    this.provisioning = provisioning;
    this.ledger = ledger;
    this.knownTypes = knownTypes;
    this.logger = logger;
    this.refundDetector = refundDetector;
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
    // The ledger is the cursor: provisioning records each document as it applies it.
    let cursor = await this.ledger.lastCursor(documentType);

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
        if (result.action === 'invalid' || result.action === 'refunded') {
          await this.refundDetector?.detect(document);
        }
        cursor = {
          createdAtMs: getDocumentCreatedAtMs(document),
          documentId: document.id.base58(),
        };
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
