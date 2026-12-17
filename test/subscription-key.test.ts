import assert from 'node:assert/strict';
import { createECDH } from 'node:crypto';
import test from 'node:test';
import {
  IdentityPublicKeyWASM,
  KeyType,
  PrivateKeyWASM,
  Purpose,
  SecurityLevel,
  type DocumentWASM,
} from 'pshenmic-dpp';
import type IdentitiesDAO from '../src/dao/IdentitiesDAO.ts';
import SubscriptionKeyService from '../src/services/SubscriptionKeyService.ts';
import {
  computeSharedSecret,
  decryptSubscriptionSalt,
  deriveSubscriptionShortUuid,
  encryptSubscriptionSalt,
} from '../src/utils/subscriptionKey.ts';

const OWNER_WIF = 'cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy';
const CONTRACT_ID = 'GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec';
const OWNER_ID = 'HEAmUtC72dPcZ59yyLUgfS8pfrEWqzYfDPzTofgWxXRr';
const CLIENT_ID = 'BiUpAWPxPC6QGBTcPt8xjqRJMw77zHmf8upE8jc71Gdz';
const CLIENT_KEY_ID = 2;
const OWNER_KEY_ID = 0;

function keyPair(fill: number) {
  const privateKey = Buffer.alloc(32, fill);
  const ecdh = createECDH('secp256k1');
  ecdh.setPrivateKey(privateKey);
  return { privateKey, publicKey: ecdh.getPublicKey() };
}

function publicKeyWasm(
  keyId: number,
  purpose: Purpose,
  publicKey: Uint8Array,
  disabledAt?: number,
): IdentityPublicKeyWASM {
  return new IdentityPublicKeyWASM(
    keyId,
    purpose,
    SecurityLevel.MEDIUM,
    KeyType.ECDSA_SECP256K1,
    false,
    Buffer.from(publicKey).toString('hex'),
    disabledAt,
  );
}

function createIdentities(keys: Record<string, IdentityPublicKeyWASM[]>) {
  const calls: Array<{ identityId: string; keyIds: number[] | undefined }> = [];
  const identities = {
    async getPublicKeys(identityId: string, keyIds?: number[]) {
      calls.push({ identityId, keyIds });
      const all = keys[identityId] ?? [];
      return keyIds ? all.filter((key) => keyIds.includes(key.keyId)) : all;
    },
  } as unknown as IdentitiesDAO;
  return { identities, calls };
}

function createDocument(properties: unknown) {
  return {
    id: { base58: () => 'doc1' },
    ownerId: { base58: () => CLIENT_ID },
    properties,
  } as unknown as DocumentWASM;
}

const ownerKey = PrivateKeyWASM.fromWIF(OWNER_WIF);
const ownerPublicKey = ownerKey.getPublicKey().bytes();
const client = keyPair(7);
const context = { contractId: CONTRACT_ID, clientId: CLIENT_ID };
const salt = Buffer.alloc(32, 5);

function clientSharedSecret(): Uint8Array {
  return computeSharedSecret(client.privateKey, ownerPublicKey);
}

test('salt encrypted by the client decrypts by the owner via ECDH', () => {
  const fromOwner = computeSharedSecret(ownerKey.bytes(), client.publicKey);
  const fromClient = computeSharedSecret(client.privateKey, ownerPublicKey);
  assert.deepEqual(fromOwner, fromClient);

  const encryptedSalt = encryptSubscriptionSalt(salt, fromClient, context);
  assert.equal(encryptedSalt.length, 60);
  assert.deepEqual(decryptSubscriptionSalt(encryptedSalt, fromOwner, context), new Uint8Array(salt));
});

test('encrypted salt rejects wrong AAD, tampering and wrong keys', () => {
  const encryptedSalt = encryptSubscriptionSalt(salt, clientSharedSecret(), context);
  const ownerSecret = computeSharedSecret(ownerKey.bytes(), client.publicKey);

  assert.throws(() =>
    decryptSubscriptionSalt(encryptedSalt, ownerSecret, {
      ...context,
      clientId: OWNER_ID,
    }),
  );

  const tampered = Uint8Array.from(encryptedSalt);
  tampered[20] = (tampered[20] ?? 0) ^ 1;
  assert.throws(() => decryptSubscriptionSalt(tampered, ownerSecret, context));

  const wrongKey = computeSharedSecret(keyPair(9).privateKey, client.publicKey);
  assert.throws(() => decryptSubscriptionSalt(encryptedSalt, wrongKey, context));
});

test('both sides derive the same NDK shortUuid from the salt', () => {
  const ownerUuid = deriveSubscriptionShortUuid(salt, context);
  const clientUuid = deriveSubscriptionShortUuid(
    decryptSubscriptionSalt(
      encryptSubscriptionSalt(salt, clientSharedSecret(), context),
      computeSharedSecret(ownerKey.bytes(), client.publicKey),
      context,
    ),
    context,
  );

  assert.equal(ownerUuid, clientUuid);
  assert.match(ownerUuid, /^[0-9a-f]{32}$/);
  assert.notEqual(ownerUuid, deriveSubscriptionShortUuid(salt, { ...context, clientId: OWNER_ID }));
  assert.notEqual(
    ownerUuid,
    deriveSubscriptionShortUuid(salt, { ...context, contractId: OWNER_ID }),
  );
  assert.notEqual(ownerUuid, deriveSubscriptionShortUuid(Buffer.alloc(32, 6), context));
});

test('creates a key service from the contract owner encryption key', async () => {
  const owner = publicKeyWasm(OWNER_KEY_ID, Purpose.ENCRYPTION, ownerPublicKey);
  const { identities } = createIdentities({ [OWNER_ID]: [owner] });
  const service = await SubscriptionKeyService.create({
    identities,
    contractId: CONTRACT_ID,
    ownerId: OWNER_ID,
    ownerEncryptionKeyWif: OWNER_WIF,
  });
  assert.ok(service);
});

test('rejects a WIF that does not match an owner identity key', async () => {
  const other = keyPair(9);
  const otherKey = publicKeyWasm(0, Purpose.ENCRYPTION, other.publicKey);
  const { identities } = createIdentities({ [OWNER_ID]: [otherKey] });

  await assert.rejects(
    () =>
      SubscriptionKeyService.create({
        identities,
        contractId: CONTRACT_ID,
        ownerId: OWNER_ID,
        ownerEncryptionKeyWif: OWNER_WIF,
      }),
    /no public key matching OWNER_ENCRYPTION_KEY_WIF/,
  );
});

test('rejects an owner key with wrong purpose', async () => {
  const owner = publicKeyWasm(OWNER_KEY_ID, Purpose.DECRYPTION, ownerPublicKey);
  const { identities } = createIdentities({ [OWNER_ID]: [owner] });

  await assert.rejects(
    () =>
      SubscriptionKeyService.create({
        identities,
        contractId: CONTRACT_ID,
        ownerId: OWNER_ID,
        ownerEncryptionKeyWif: OWNER_WIF,
      }),
    /expected ENCRYPTION/,
  );
});

test('derives shortUuid from encryptedSalt and client decryption key', async () => {
  const owner = publicKeyWasm(OWNER_KEY_ID, Purpose.ENCRYPTION, ownerPublicKey);
  const clientKey = publicKeyWasm(CLIENT_KEY_ID, Purpose.DECRYPTION, client.publicKey);
  const { identities, calls } = createIdentities({
    [OWNER_ID]: [owner],
    [CLIENT_ID]: [clientKey],
  });
  const service = await SubscriptionKeyService.create({
    identities,
    contractId: CONTRACT_ID,
    ownerId: OWNER_ID,
    ownerEncryptionKeyWif: OWNER_WIF,
  });

  const encryptedSalt = encryptSubscriptionSalt(salt, clientSharedSecret(), context);
  const shortUuid = await service.deriveShortUuid(
    createDocument({
      encryptedSalt,
      clientKeyId: CLIENT_KEY_ID,
      ownerKeyId: OWNER_KEY_ID,
    }),
  );

  assert.equal(shortUuid, deriveSubscriptionShortUuid(salt, context));
  assert.deepEqual(
    calls.find((call) => call.identityId === CLIENT_ID),
    { identityId: CLIENT_ID, keyIds: [CLIENT_KEY_ID] },
  );
});

test('rejects invalid subscription documents and client keys', async () => {
  const owner = publicKeyWasm(OWNER_KEY_ID, Purpose.ENCRYPTION, ownerPublicKey);
  const clientKey = publicKeyWasm(CLIENT_KEY_ID, Purpose.DECRYPTION, client.publicKey);
  const { identities } = createIdentities({
    [OWNER_ID]: [owner],
    [CLIENT_ID]: [clientKey],
  });
  const service = await SubscriptionKeyService.create({
    identities,
    contractId: CONTRACT_ID,
    ownerId: OWNER_ID,
    ownerEncryptionKeyWif: OWNER_WIF,
  });
  const encryptedSalt = encryptSubscriptionSalt(salt, clientSharedSecret(), context);

  await assert.rejects(
    () => service.deriveShortUuid(createDocument(null)),
    /invalid properties/,
  );
  await assert.rejects(
    () => service.deriveShortUuid(createDocument({ ownerKeyId: OWNER_KEY_ID })),
    /Invalid encryptedSalt/,
  );
  await assert.rejects(
    () =>
      service.deriveShortUuid(
        createDocument({ encryptedSalt, clientKeyId: 0, ownerKeyId: 99 }),
      ),
    /references owner key 99/,
  );
  await assert.rejects(
    () =>
      service.deriveShortUuid(
        createDocument({ encryptedSalt, clientKeyId: 99, ownerKeyId: OWNER_KEY_ID }),
      ),
    /has no key 99/,
  );
  await assert.rejects(
    () =>
      service.deriveShortUuid(
        createDocument({
          encryptedSalt: new Uint8Array(10),
          clientKeyId: CLIENT_KEY_ID,
          ownerKeyId: OWNER_KEY_ID,
        }),
      ),
    /too short/,
  );

  const wrongPurpose = publicKeyWasm(CLIENT_KEY_ID, Purpose.ENCRYPTION, client.publicKey);
  const wrongPurposeService = await SubscriptionKeyService.create({
    identities: createIdentities({
      [OWNER_ID]: [owner],
      [CLIENT_ID]: [wrongPurpose],
    }).identities,
    contractId: CONTRACT_ID,
    ownerId: OWNER_ID,
    ownerEncryptionKeyWif: OWNER_WIF,
  });
  await assert.rejects(
    () =>
      wrongPurposeService.deriveShortUuid(
        createDocument({ encryptedSalt, clientKeyId: CLIENT_KEY_ID, ownerKeyId: OWNER_KEY_ID }),
      ),
    /expected DECRYPTION/,
  );

  const disabled = publicKeyWasm(
    CLIENT_KEY_ID,
    Purpose.DECRYPTION,
    client.publicKey,
    1_800_000_000_000,
  );
  const disabledService = await SubscriptionKeyService.create({
    identities: createIdentities({
      [OWNER_ID]: [owner],
      [CLIENT_ID]: [disabled],
    }).identities,
    contractId: CONTRACT_ID,
    ownerId: OWNER_ID,
    ownerEncryptionKeyWif: OWNER_WIF,
  });
  await assert.rejects(
    () =>
      disabledService.deriveShortUuid(
        createDocument({ encryptedSalt, clientKeyId: CLIENT_KEY_ID, ownerKeyId: OWNER_KEY_ID }),
      ),
    /is disabled/,
  );
});
