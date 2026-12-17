import type { DocumentWASM, IdentityPublicKeyWASM } from 'pshenmic-dpp';
import { KeyType, PrivateKeyWASM, Purpose } from 'pshenmic-dpp';
import type IdentitiesDAO from '../dao/IdentitiesDAO.ts';
import {
  computeSharedSecret,
  decryptSubscriptionSalt,
  deriveSubscriptionShortUuid,
} from '../utils/subscriptionKey.ts';

export interface SubscriptionKeyServiceOptions {
  identities: IdentitiesDAO;
  contractId: string;
  ownerId: string;
  ownerEncryptionKeyWif: string;
}

function assertKey(
  key: IdentityPublicKeyWASM,
  purpose: Purpose,
  purposeName: string,
  label: string,
): void {
  if (key.purposeNumber !== purpose) {
    throw new Error(`${label} has purpose ${key.purpose}, expected ${purposeName}`);
  }
  if (key.keyTypeNumber !== KeyType.ECDSA_SECP256K1) {
    throw new Error(`${label} has key type ${key.keyType}, expected ECDSA_SECP256K1`);
  }
  if (key.disabledAt !== undefined) {
    throw new Error(`${label} is disabled`);
  }
}

function readKeyId(properties: Record<string, unknown>, name: string): number {
  const value = properties[name];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid ${name} in subscription document`);
  }
  return value;
}

function readEncryptedSalt(properties: Record<string, unknown>): Uint8Array {
  const value = properties.encryptedSalt;
  if (value instanceof Uint8Array) {
    return value;
  }
  if (
    Array.isArray(value) &&
    value.every(
      (byte) => typeof byte === 'number' && Number.isInteger(byte) && byte >= 0 && byte <= 255,
    )
  ) {
    return Uint8Array.from(value);
  }
  throw new Error('Invalid encryptedSalt in subscription document');
}

export default class SubscriptionKeyService {
  private readonly identities: IdentitiesDAO;
  private readonly ownerPrivateKey: PrivateKeyWASM;
  private readonly contractId: string;
  private readonly ownerKeyId: number;

  constructor(
    identities: IdentitiesDAO,
    ownerPrivateKey: PrivateKeyWASM,
    contractId: string,
    ownerKeyId: number,
  ) {
    this.identities = identities;
    this.ownerPrivateKey = ownerPrivateKey;
    this.contractId = contractId;
    this.ownerKeyId = ownerKeyId;
  }

  static async create(options: SubscriptionKeyServiceOptions): Promise<SubscriptionKeyService> {
    const ownerPrivateKey = PrivateKeyWASM.fromWIF(options.ownerEncryptionKeyWif);
    const publicKeyHash = ownerPrivateKey.getPublicKeyHash();
    const ownerKeys = await options.identities.getPublicKeys(options.ownerId);
    const ownerKey = ownerKeys.find((key) => key.getPublicKeyHash() === publicKeyHash);

    if (!ownerKey) {
      throw new Error('Contract owner identity has no public key matching OWNER_ENCRYPTION_KEY_WIF');
    }
    assertKey(ownerKey, Purpose.ENCRYPTION, 'ENCRYPTION', `Owner key ${ownerKey.keyId}`);

    return new SubscriptionKeyService(
      options.identities,
      ownerPrivateKey,
      options.contractId,
      ownerKey.keyId,
    );
  }

  async deriveShortUuid(document: DocumentWASM): Promise<string> {
    const properties: unknown = document.properties;
    if (!properties || typeof properties !== 'object' || Array.isArray(properties)) {
      throw new Error(`Subscription document ${document.id.base58()} has invalid properties`);
    }
    const fields = properties as Record<string, unknown>;
    const encryptedSalt = readEncryptedSalt(fields);
    const clientKeyId = readKeyId(fields, 'clientKeyId');
    const ownerKeyId = readKeyId(fields, 'ownerKeyId');

    if (ownerKeyId !== this.ownerKeyId) {
      throw new Error(
        `Subscription document ${document.id.base58()} references owner key ${ownerKeyId}, ` +
          `configured owner key is ${this.ownerKeyId}`,
      );
    }

    const clientId = document.ownerId.base58();
    const clientKeys = await this.identities.getPublicKeys(clientId, [clientKeyId]);
    const clientKey = clientKeys.find((key) => key.keyId === clientKeyId);
    if (!clientKey) {
      throw new Error(`Identity ${clientId} has no key ${clientKeyId}`);
    }
    assertKey(clientKey, Purpose.DECRYPTION, 'DECRYPTION', `Client key ${clientKeyId}`);

    const context = { contractId: this.contractId, clientId };
    const publicKeyBytes = new Uint8Array(Buffer.from(clientKey.data, 'hex'));
    const sharedSecret = computeSharedSecret(this.ownerPrivateKey.bytes(), publicKeyBytes);
    const salt = decryptSubscriptionSalt(encryptedSalt, sharedSecret, context);
    return deriveSubscriptionShortUuid(salt, context);
  }
}
