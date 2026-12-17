import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { confirm, input } from '@inquirer/prompts';
import type { DashPlatformSDK } from 'dash-platform-sdk';
import { PLANS } from '../constants.ts';
import type { ContractDefinition, ContractSchema } from '../types.ts';
import {
  buildRepriceUpdate,
  buildTargetSchemas,
  createOwnerFee,
  DEPRECATED_PROPERTY,
  latestPlanVariant,
} from '../utils/contract.ts';
import { broadcastContractUpdate, deployContract } from './lib.ts';

// actionFees refuse an all-zero price, so a new price must be a positive integer.
export function parsePrice(value: string): number {
  const fee = Number(value);
  if (!Number.isSafeInteger(fee) || fee < 1) {
    throw new Error(`price must be a positive integer (credits), got: ${value}`);
  }
  return fee;
}

async function approve(message: string, yes: boolean): Promise<boolean> {
  if (yes) return true;
  return confirm({ message, default: false });
}

function newlyBlocked(
  onChain: Record<string, ContractSchema>,
  target: Record<string, ContractSchema>,
): string[] {
  return Object.keys(onChain).filter(
    (type) =>
      target[type]?.properties?.[DEPRECATED_PROPERTY] &&
      !onChain[type]?.properties?.[DEPRECATED_PROPERTY],
  );
}

export interface CreateOptions {
  sdk: DashPlatformSDK;
  network: string;
  ownerId: string;
  privateKeyWif: string;
  expectedKeyId: number | null;
  storageFile: string;
  yes: boolean;
}

/** Deploy a brand-new contract from storage.json. */
export async function createContractFlow(o: CreateOptions): Promise<void> {
  const definition = JSON.parse(readFileSync(o.storageFile, 'utf8')) as ContractDefinition;
  const schemas = buildTargetSchemas({}, definition.documentSchemas);
  if (Object.keys(schemas).length === 0) {
    throw new Error(`No document types found in ${o.storageFile}`);
  }

  console.log(`Deploy a NEW contract on ${o.network} for ${o.ownerId}`);
  console.log(`Document types (${Object.keys(schemas).length}): ${Object.keys(schemas).join(', ')}`);
  if (!(await approve('Deploy this new contract?', o.yes))) {
    console.log('Aborted.');
    return;
  }

  const contractId = await deployContract(o.sdk, {
    ownerId: o.ownerId,
    schemas,
    privateKeyWif: o.privateKeyWif,
    expectedKeyId: o.expectedKeyId,
    config: definition.config,
  });
  console.log(`Contract deployed: ${contractId}`);
  console.log(`Set CONTRACT_ID=${contractId} in .env`);
}

export interface UpdateOptions {
  sdk: DashPlatformSDK;
  network: string;
  contractId: string;
  ownerId: string;
  storageFile: string;
  yes: boolean;
}

/** Apply storage.json (new types + deprecations) to the existing contract. */
export async function updateContractFlow(o: UpdateOptions): Promise<void> {
  const contract = await o.sdk.dataContracts.getDataContractByIdentifier(o.contractId);
  const onChain = contract.getSchemas() as Record<string, ContractSchema>;
  const local = (JSON.parse(readFileSync(o.storageFile, 'utf8')) as ContractDefinition).documentSchemas;
  const newVersion = contract.version + 1;
  const target = buildTargetSchemas(onChain, local, newVersion);

  if (isDeepStrictEqual(onChain, target)) {
    console.log('Contract is already up to date.');
    return;
  }

  const added = Object.keys(target).filter((type) => !(type in onChain));
  const blocked = newlyBlocked(onChain, target);
  console.log(`Update ${o.contractId} v${contract.version} -> v${newVersion} (${o.network})`);
  for (const type of added) console.log(`  add type: ${type}`);
  for (const type of blocked) console.log(`  block old type: ${type}`);
  if (!(await approve('Broadcast this update?', o.yes))) {
    console.log('Aborted.');
    return;
  }

  const contractNonce = await o.sdk.identities.getIdentityContractNonce(o.ownerId, o.contractId);
  await broadcastContractUpdate(o.sdk, o.contractId, o.ownerId, target, contract, contractNonce);
  console.log(`Contract updated to v${newVersion}: ${Object.keys(target).length} document types`);
}

export interface RepriceOptions {
  sdk: DashPlatformSDK;
  network: string;
  contractId: string;
  ownerId: string;
  storageFile: string;
  prices: Record<string, number>;
  dryRun: boolean;
  yes: boolean;
}

/** Change prices: add <plan>_vN with the new fee and block the old variants. */
export async function repriceContractFlow(o: RepriceOptions): Promise<void> {
  const contract = await o.sdk.dataContracts.getDataContractByIdentifier(o.contractId);
  const onChain = contract.getSchemas() as Record<string, ContractSchema>;
  const newVersion = contract.version + 1;

  console.log(`Contract ${o.contractId} v${contract.version} (${o.network})`);
  console.log('Current prices (credits):');
  const current: Record<string, number | null> = {};
  for (const plan of Object.keys(PLANS)) {
    const latest = latestPlanVariant(onChain, plan, contract.version);
    current[plan] = latest ? createOwnerFee(latest.schema) : null;
    console.log(`  ${plan}: ${current[plan] ?? '(missing)'}${latest ? `  [${latest.name}]` : ''}`);
  }

  // Provided prices win; otherwise ask per plan (Enter keeps the current price).
  const newPrices: Record<string, number> = { ...o.prices };
  if (Object.keys(o.prices).length === 0) {
    for (const plan of Object.keys(PLANS)) {
      if (current[plan] == null) continue;
      const answer = await input({
        message: `${plan} new price (credits)`,
        default: String(current[plan]),
        validate: (v) => {
          try { parsePrice(v); return true; } catch (e) { return (e as Error).message; }
        },
      });
      newPrices[plan] = parsePrice(answer);
    }
  }

  const { target, newTypes, repriced } = buildRepriceUpdate(onChain, newPrices, contract.version);
  if (repriced.length === 0) {
    console.log('No price changes; nothing to do.');
    return;
  }

  const blocked = newlyBlocked(onChain, target);
  console.log(`\nProposed update v${contract.version} -> v${newVersion}:`);
  for (const r of repriced) console.log(`  ${r.plan}: ${r.from} -> ${r.to} credits  (new type ${r.name})`);
  for (const type of blocked) console.log(`  block old type: ${type}`);

  if (o.dryRun) {
    console.log('\n--dry-run: nothing written or broadcast.');
    return;
  }
  if (!(await approve(`Broadcast this update to ${o.network}?`, o.yes))) {
    console.log('Aborted.');
    return;
  }

  // Keep storage.json the source of truth: add the new price variants.
  const definition = JSON.parse(readFileSync(o.storageFile, 'utf8')) as ContractDefinition;
  definition.documentSchemas = { ...definition.documentSchemas, ...newTypes };
  writeFileSync(o.storageFile, `${JSON.stringify(definition, null, 2)}\n`);
  console.log(`storage.json: added ${Object.keys(newTypes).join(', ')}`);

  const contractNonce = await o.sdk.identities.getIdentityContractNonce(o.ownerId, o.contractId);
  await broadcastContractUpdate(o.sdk, o.contractId, o.ownerId, target, contract, contractNonce);
  console.log(
    `Contract updated to v${newVersion}. Repriced: ${repriced.map((r) => r.plan).join(', ')}. ` +
      `Blocked: ${blocked.join(', ') || 'none'}.`,
  );
}