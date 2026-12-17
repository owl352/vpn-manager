import type {
  Metadata,
  RemnawaveClient,
  User as RemnawaveUser,
} from 'simple-remnawave-client';
import type { DocumentWASM } from 'pshenmic-dpp';
import {
  METADATA_DOCUMENTS,
  METADATA_OWNER_ID,
  METADATA_PLAN,
  SUBSCRIPTION_DEVICE_LIMIT,
} from '../constants.ts';
import User from '../models/User.ts';
import { encodeDocumentMarker, parseDocumentMarker } from '../utils/documentMarker.ts';
import { getDocumentCreatedAtMs } from '../utils/document.ts';

export default class UsersDAO {
  private readonly client: RemnawaveClient;

  constructor(client: RemnawaveClient) {
    this.client = client;
  }

  async findByUsername(username: string): Promise<User | null> {
    const user = await this.client.users.find(username);
    return user ? this.toUser(user) : null;
  }

  async count(): Promise<number> {
    const { total } = await this.client.users.list({ start: 0, size: 1 });
    return total;
  }

  async create(
    username: string,
    expireAt: Date,
    squadUuid: string | null,
    document: DocumentWASM,
    shortUuid: string,
  ): Promise<User> {
    const user = await this.client.users.create({
      username,
      expireAt,
      shortUuid,
      hwidDeviceLimit: SUBSCRIPTION_DEVICE_LIMIT,
      description: encodeDocumentMarker(getDocumentCreatedAtMs(document), document.id.base58()),
      ...(squadUuid ? { activeInternalSquads: [squadUuid] } : {}),
    });
    return this.toUser(user);
  }

  async updateExpiry(userId: number, expireAt: Date, document: DocumentWASM): Promise<User> {
    const user = await this.client.users.update(userId, {
      expireAt,
      hwidDeviceLimit: SUBSCRIPTION_DEVICE_LIMIT,
      description: encodeDocumentMarker(getDocumentCreatedAtMs(document), document.id.base58()),
    });
    return this.toUser(user);
  }

  async getProcessedDocumentIds(userId: number): Promise<string[]> {
    const metadata = await this.client.metadata.get(userId);
    const documents = metadata[METADATA_DOCUMENTS];
    return Array.isArray(documents)
      ? documents.filter((value): value is string => typeof value === 'string')
      : [];
  }

  async setProcessedDocuments(
    userId: number,
    document: DocumentWASM,
    documentIds: string[],
  ): Promise<void> {
    const metadata: Metadata = {
      [METADATA_OWNER_ID]: document.ownerId.base58(),
      [METADATA_PLAN]: document.documentTypeName,
      [METADATA_DOCUMENTS]: documentIds,
    };
    await this.client.metadata.patch(userId, metadata);
  }

  private toUser(user: RemnawaveUser): User {
    return new User(
      user.id,
      user.username,
      user.expireAt instanceof Date ? user.expireAt : new Date(user.expireAt),
      parseDocumentMarker(user.description ?? null),
    );
  }
}
