import assert from 'node:assert/strict';
import test from 'node:test';
import type { DashPlatformSDK } from 'dash-platform-sdk';
import {
  IdentityPublicKeyWASM,
  KeyType,
  PrivateKeyWASM,
  Purpose,
  SecurityLevel,
} from 'pshenmic-dpp';
import { deployContract } from '../src/contracts/lib.ts';

const OWNER_WIF = 'cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy';
const OWNER_ID = 'HEAmUtC72dPcZ59yyLUgfS8pfrEWqzYfDPzTofgWxXRr';
const SIGNING_KEY_ID = 3;

test('deploys a fresh contract using the next identity nonce', async () => {
  const ownerKey = PrivateKeyWASM.fromWIF(OWNER_WIF);
  const publicKey = new IdentityPublicKeyWASM(
    SIGNING_KEY_ID,
    Purpose.AUTHENTICATION,
    SecurityLevel.HIGH,
    KeyType.ECDSA_SECP256K1,
    false,
    Buffer.from(ownerKey.getPublicKey().bytes()).toString('hex'),
  );
  const schemas = {
    month1: {
      type: 'object',
      properties: {
        clientKeyId: { type: 'integer', minimum: 0, position: 0 },
        ownerKeyId: { type: 'integer', minimum: 0, position: 1 },
      },
    },
  };

  const createCalls: unknown[][] = [];
  const transitionCalls: unknown[][] = [];
  const events: string[] = [];
  const signature = { privateKey: undefined as unknown, keyId: undefined as unknown };
  const fakeContract = { id: { base58: () => 'NewContractId' } };
  const fakeTransition = {
    sign(privateKey: unknown, signingKey: IdentityPublicKeyWASM) {
      events.push('sign');
      signature.privateKey = privateKey;
      signature.keyId = signingKey.keyId;
    },
  };

  const sdk = {
    identities: {
      async getIdentityNonce(identityId: string) {
        assert.equal(identityId, OWNER_ID);
        return 41n;
      },
      async getIdentityPublicKeys(identityId: string) {
        assert.equal(identityId, OWNER_ID);
        return [publicKey];
      },
    },
    dataContracts: {
      create(ownerId: string, nonce: bigint, contractSchemas: unknown) {
        createCalls.push([ownerId, nonce, contractSchemas]);
        return fakeContract;
      },
      createStateTransition(contract: unknown, type: string, nonce: bigint) {
        transitionCalls.push([contract, type, nonce]);
        return fakeTransition;
      },
    },
    stateTransitions: {
      async broadcast(transition: unknown) {
        assert.equal(transition, fakeTransition);
        events.push('broadcast');
      },
      async waitForStateTransitionResult(transition: unknown) {
        assert.equal(transition, fakeTransition);
        events.push('wait');
      },
    },
  } as unknown as DashPlatformSDK;

  const contractId = await deployContract(sdk, {
    ownerId: OWNER_ID,
    schemas,
    privateKeyWif: OWNER_WIF,
    expectedKeyId: SIGNING_KEY_ID,
  });

  assert.equal(contractId, 'NewContractId');
  assert.deepEqual(createCalls, [[OWNER_ID, 42n, schemas]]);
  assert.deepEqual(transitionCalls, [[fakeContract, 'create', 42n]]);
  assert.equal(signature.keyId, SIGNING_KEY_ID);
  assert.deepEqual(events, ['sign', 'broadcast', 'wait']);
  assert.ok(signature.privateKey instanceof PrivateKeyWASM);
});
