import type { IdentityPublicKeyWASM, PrivateKeyWASM } from 'pshenmic-dpp';
import { CREATED_AT_INDEX } from '../constants.ts';
import type { ContractSchema } from '../types.ts';
import { hasCreatedAtIndex } from './hasCreatedAtIndex.ts';

export function withCreatedAtIndex(schema: ContractSchema): ContractSchema {
  if (hasCreatedAtIndex(schema)) return schema;
  return {
    ...schema,
    indices: [...(schema.indices ?? []), CREATED_AT_INDEX],
  };
}

// Price updates add `<plan>_v<contractVersion>` types; v1 types are unsuffixed.
export function versionedTypeName(plan: string, version: number): string {
  return version <= 1 ? plan : `${plan}_v${version}`;
}

export function basePlanName(documentType: string): string {
  return documentType.replace(/_v\d+$/, '');
}

function typeVersion(documentType: string): number {
  const match = /_v(\d+)$/.exec(documentType);
  return match ? Number(match[1]) : 1;
}

export const DEPRECATED_PROPERTY = 'deprecated';

/**
 * Retires a document type on-chain: action fees are immutable, so the only way
 * to stop new documents at the old price is a required property no value can
 * satisfy (minimum > maximum). Consensus then rejects every create, while
 * `requiredSince` keeps documents created under earlier versions valid.
 */
export function deprecateSchema(schema: ContractSchema, version: number): ContractSchema {
  const properties = schema.properties ?? {};
  if (DEPRECATED_PROPERTY in properties) return schema;
  const position = Math.max(-1, ...Object.values(properties).map((p) => p.position ?? -1)) + 1;
  return {
    ...schema,
    properties: {
      ...properties,
      [DEPRECATED_PROPERTY]: { type: 'integer', minimum: 1, maximum: 0, position, requiredSince: version },
    },
    required: [...(schema.required ?? []), DEPRECATED_PROPERTY],
  };
}

/**
 * A contract update cannot modify existing document types (including their
 * indices), so on-chain schemas are kept as is. Only new local document types
 * are appended; they get a `$createdAt` index if the local schema lacks one.
 * Adding `<plan>_vN` also retires every older variant of that plan.
 */
export function buildTargetSchemas(
  onChainSchemas: Record<string, ContractSchema>,
  localSchemas: Record<string, ContractSchema>,
  newVersion = 1,
): Record<string, ContractSchema> {
  const target: Record<string, ContractSchema> = { ...onChainSchemas };

  for (const [name, schema] of Object.entries(localSchemas)) {
    if (name in target) continue;
    target[name] = withCreatedAtIndex(schema);

    const addedVersion = typeVersion(name);
    if (addedVersion <= 1) continue;
    const plan = basePlanName(name);
    for (const [older, olderSchema] of Object.entries(target)) {
      if (older !== name && basePlanName(older) === plan && typeVersion(older) < addedVersion) {
        target[older] = deprecateSchema(olderSchema, newVersion);
      }
    }
  }

  return target;
}

/** Highest-version present variant of a plan (`month1_v3` > `month1_v2` > `month1`). */
export function latestPlanVariant(
  schemas: Record<string, ContractSchema>,
  plan: string,
  maxVersion: number,
): { name: string; schema: ContractSchema } | null {
  for (let version = maxVersion; version >= 1; version--) {
    const name = versionedTypeName(plan, version);
    const schema = schemas[name];
    if (schema) return { name, schema };
  }
  return null;
}

/** The fixed create fee paid to the owner, in credits, or null if absent/invalid. */
export function createOwnerFee(schema: ContractSchema): number | null {
  const owner = schema.actionFees?.create?.owner;
  if (typeof owner === 'number') {
    return Number.isSafeInteger(owner) && owner >= 0 ? owner : null;
  }
  if (typeof owner === 'bigint') {
    return owner >= 0n && owner <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(owner) : null;
  }
  if (typeof owner === 'string' && /^\d+$/.test(owner)) {
    const value = Number(owner);
    return Number.isSafeInteger(value) ? value : null;
  }
  return null;
}

/**
 * A fresh active price variant: same shape as the source type but without the
 * deprecation marker, and with the new create fee.
 */
export function asNewPriceVariant(schema: ContractSchema, fee: number): ContractSchema {
  const properties = { ...(schema.properties ?? {}) };
  delete properties[DEPRECATED_PROPERTY];
  return {
    ...schema,
    properties,
    required: (schema.required ?? []).filter((name) => name !== DEPRECATED_PROPERTY),
    actionFees: {
      ...(schema.actionFees ?? {}),
      pricing: 'fixed',
      create: { ...(schema.actionFees?.create ?? {}), owner: fee },
    },
  };
}

export interface RepriceChange {
  plan: string;
  from: number | null;
  to: number;
  name: string;
}

/**
 * Generates a price update: for each plan whose new price differs from its latest
 * on-chain variant, adds `<plan>_v<contractVersion+1>` carrying the new fee and
 * retires the older variants. Plans absent from the contract or unchanged are skipped.
 */
export function buildRepriceUpdate(
  onChain: Record<string, ContractSchema>,
  newPrices: Record<string, number>,
  contractVersion: number,
): {
  target: Record<string, ContractSchema>;
  newTypes: Record<string, ContractSchema>;
  repriced: RepriceChange[];
} {
  const newVersion = contractVersion + 1;
  const newTypes: Record<string, ContractSchema> = {};
  const repriced: RepriceChange[] = [];

  for (const [plan, fee] of Object.entries(newPrices)) {
    const latest = latestPlanVariant(onChain, plan, contractVersion);
    if (!latest) continue;
    const from = createOwnerFee(latest.schema);
    if (from === fee) continue;
    const name = versionedTypeName(plan, newVersion);
    newTypes[name] = asNewPriceVariant(latest.schema, fee);
    repriced.push({ plan, from, to: fee, name });
  }

  const target = buildTargetSchemas(onChain, newTypes, newVersion);
  return { target, newTypes, repriced };
}

export function findSigningKey(
  publicKeys: IdentityPublicKeyWASM[],
  privateKey: PrivateKeyWASM,
  expectedKeyId: number | null,
): IdentityPublicKeyWASM {
  const publicKeyHash = privateKey.getPublicKeyHash();
  const signingKey = publicKeys.find((key) => key.getPublicKeyHash() === publicKeyHash);

  if (!signingKey) {
    throw new Error('Identity has no public key matching PRIVATE_KEY_WIF');
  }
  if (expectedKeyId !== null && signingKey.keyId !== expectedKeyId) {
    throw new Error(
      `PRIVATE_KEY_ID=${expectedKeyId} does not match key id ${signingKey.keyId} of PRIVATE_KEY_WIF`,
    );
  }
  if (signingKey.disabledAt !== undefined) {
    throw new Error(`Identity key ${signingKey.keyId} is disabled`);
  }

  return signingKey;
}
