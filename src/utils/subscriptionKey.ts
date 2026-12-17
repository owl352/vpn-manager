import { createCipheriv, createDecipheriv, createECDH, randomBytes } from 'node:crypto';
import { deriveNdkHkdfSha256, deriveNdkSeed, type NdkDescriptor } from './ndk.ts';
import {base58} from "@scure/base";

const CURVE = 'secp256k1';
const SALT_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SALT_CIPHER = 'aes-256-gcm';

export interface SubscriptionSaltContext {
  contractId: string;
  clientId: string;
}

// ECDH(secp256k1) shared x-coordinate; client DECRYPTION + owner ENCRYPTION keys.
export function computeSharedSecret(
  privateKey: Uint8Array,
  peerPublicKey: Uint8Array,
): Uint8Array {
  if (privateKey.length !== 32) {
    throw new Error(`secp256k1 private key must be 32 bytes, got ${privateKey.length}`);
  }
  if (peerPublicKey.length !== 33 && peerPublicKey.length !== 65) {
    throw new Error(`secp256k1 public key must be 33 or 65 bytes, got ${peerPublicKey.length}`);
  }

  const ecdh = createECDH(CURVE);
  ecdh.setPrivateKey(Buffer.from(privateKey));
  return new Uint8Array(ecdh.computeSecret(Buffer.from(peerPublicKey)));
}

function saltAad(context: SubscriptionSaltContext): Buffer {
  return Buffer.from(
    `dash-subscription-salt:v1|contract:${context.contractId}|client:${context.clientId}`,
    'utf8',
  );
}

// Blob layout: 12-byte IV || 32-byte ciphertext || 16-byte GCM tag.
// The 32-byte random salt is the client's secret; the document only carries this blob.
export function encryptSubscriptionSalt(
  salt: Uint8Array,
  sharedSecret: Uint8Array,
  context: SubscriptionSaltContext,
): Uint8Array {
  if (salt.length !== SALT_BYTES) {
    throw new Error(`Subscription salt must be ${SALT_BYTES} bytes, got ${salt.length}`);
  }
  if (sharedSecret.length !== 32) {
    throw new Error(`ECDH shared secret must be 32 bytes, got ${sharedSecret.length}`);
  }

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(SALT_CIPHER, Buffer.from(sharedSecret), iv);
  cipher.setAAD(saltAad(context));
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(salt)), cipher.final()]);
  return new Uint8Array(Buffer.concat([iv, ciphertext, cipher.getAuthTag()]));
}

export function decryptSubscriptionSalt(
  encryptedSalt: Uint8Array,
  sharedSecret: Uint8Array,
  context: SubscriptionSaltContext,
): Uint8Array {
  if (sharedSecret.length !== 32) {
    throw new Error(`ECDH shared secret must be 32 bytes, got ${sharedSecret.length}`);
  }
  if (encryptedSalt.length < IV_BYTES + SALT_BYTES + TAG_BYTES) {
    throw new Error('Encrypted subscription salt is too short');
  }

  const iv = encryptedSalt.subarray(0, IV_BYTES);
  const ciphertext = encryptedSalt.subarray(IV_BYTES, encryptedSalt.length - TAG_BYTES);
  const tag = encryptedSalt.subarray(encryptedSalt.length - TAG_BYTES);

  const decipher = createDecipheriv(SALT_CIPHER, Buffer.from(sharedSecret), Buffer.from(iv));
  decipher.setAAD(saltAad(context));
  decipher.setAuthTag(Buffer.from(tag));
  const salt = Buffer.concat([decipher.update(Buffer.from(ciphertext)), decipher.final()]);
  if (salt.length !== SALT_BYTES) {
    throw new Error(`Decrypted subscription salt must be ${SALT_BYTES} bytes`);
  }
  return new Uint8Array(salt);
}

export function subscriptionNdkDescriptor(context: SubscriptionSaltContext): NdkDescriptor {
  return {
    ndk: 1,
    subject: `dash:${context.contractId}/${context.clientId}`,
    purpose: 'vpn-subscription',
    profile: 'remnawave',
    type: 'hkdf-sha256',
  };
}

// salt -> NDK-1 seed -> hkdf-sha256 profile OKM; shortUuid = first 16 bytes hex.
export function deriveSubscriptionShortUuid(
  salt: Uint8Array,
  context: SubscriptionSaltContext,
): string {
  const seed = deriveNdkSeed(salt, subscriptionNdkDescriptor(context));
  const okm = deriveNdkHkdfSha256(seed, 32);
  return base58.encode(okm);
}
