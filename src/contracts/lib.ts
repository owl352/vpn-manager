import { DashPlatformSDK } from 'dash-platform-sdk';
import {
  DataContractWASM,
  PlatformVersionWASM,
  PrivateKeyWASM,
  type StateTransitionWASM,
} from 'pshenmic-dpp';
import type { ContractSchema } from '../types.ts';
import { parseExpectedKeyId, requireEnv } from '../utils/config.ts';
import { findSigningKey } from '../utils/contract.ts';

const PLATFORM_VERSION = PlatformVersionWASM.PLATFORM_V15;

export interface DeployContractOptions {
  ownerId: string;
  schemas: Record<string, ContractSchema>;
  privateKeyWif: string;
  expectedKeyId: number | null;
  config?: object;
}

/** Creates, signs and broadcasts a brand-new data contract; returns its id. */
export async function deployContract(
  sdk: DashPlatformSDK,
  options: DeployContractOptions,
): Promise<string> {
  const identityNonce = (await sdk.identities.getIdentityNonce(options.ownerId)) + 1n;
  // storage.json omits $formatVersion; the SDK fills in the default.
  const dataContract = sdk.dataContracts.create(
    options.ownerId,
    identityNonce,
    options.schemas,
    undefined,
    undefined,
    options.config as Parameters<DashPlatformSDK['dataContracts']['create']>[5],
  );
  const transition: StateTransitionWASM = sdk.dataContracts.createStateTransition(
    dataContract,
    'create',
    identityNonce,
  );

  const privateKey = PrivateKeyWASM.fromWIF(options.privateKeyWif);
  const publicKeys = await sdk.identities.getIdentityPublicKeys(options.ownerId);
  const signingKey = findSigningKey(publicKeys, privateKey, options.expectedKeyId);

  transition.sign(privateKey, signingKey);
  await sdk.stateTransitions.broadcast(transition);
  await sdk.stateTransitions.waitForStateTransitionResult(transition);
  return dataContract.id.base58();
}

/**
 * Signs and broadcasts a data contract update to `existingContract.version + 1`.
 * Shared by update.ts (apply storage.json) and reprice.ts (generated price update).
 */
export async function broadcastContractUpdate(
  sdk: DashPlatformSDK,
  contractId: string,
  ownerId: string,
  schemas: Record<string, ContractSchema>,
  existingContract: DataContractWASM,
  contractNonce: bigint,
): Promise<void> {
  // fromValue, not create: requiredSince must be validated against the version
  // this update creates, and full validation here avoids paying for a refused
  // transition.
  const updatedContract = DataContractWASM.fromValue(
    {
      ...existingContract.toValue(PLATFORM_VERSION),
      id: contractId,
      version: existingContract.version + 1,
      documentSchemas: schemas,
    },
    true,
    PLATFORM_VERSION,
  );

  const transition: StateTransitionWASM = sdk.dataContracts.createStateTransition(
    updatedContract,
    'update',
    contractNonce + 1n,
  );

  const privateKey = PrivateKeyWASM.fromWIF(requireEnv(process.env, 'PRIVATE_KEY_WIF'));
  const publicKeys = await sdk.identities.getIdentityPublicKeys(ownerId);
  const signingKey = findSigningKey(
    publicKeys,
    privateKey,
    parseExpectedKeyId(process.env.PRIVATE_KEY_ID),
  );

  transition.sign(privateKey, signingKey);
  await sdk.stateTransitions.broadcast(transition);
  await sdk.stateTransitions.waitForStateTransitionResult(transition);
}