import { createHash } from 'node:crypto';
import type { DocumentWASM } from 'pshenmic-dpp';
import { USERNAME_HASH_LENGTH, USERNAME_PREFIX } from '../constants.ts';

/** Remnawave usernames are 3-36 chars: letters, digits, underscores and dashes. */
export function buildRemnawaveUsername(document: DocumentWASM): string {
  const hash = createHash('sha256').update(document.ownerId.base58()).digest('hex');
  return `${USERNAME_PREFIX}${hash.slice(0, USERNAME_HASH_LENGTH)}`;
}
