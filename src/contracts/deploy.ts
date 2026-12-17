import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { DashPlatformSDK } from 'dash-platform-sdk';
import { DEFAULT_STORAGE_FILE } from '../constants.ts';
import { parseExpectedKeyId, parseNetwork, requireEnv } from '../utils/config.ts';
import { createContractFlow } from './flows.ts';

async function main(): Promise<void> {
  const network = parseNetwork(requireEnv(process.env, 'NETWORK'));
  const ownerId = requireEnv(process.env, 'OWNER_ID');
  const privateKeyWif = requireEnv(process.env, 'PRIVATE_KEY_WIF');
  const storageFile = process.env.STORAGE_FILE ?? DEFAULT_STORAGE_FILE;
  const yes = process.argv.includes('--yes') || process.argv.includes('-y');

  const sdk = new DashPlatformSDK({ network });
  await createContractFlow({
    sdk,
    network,
    ownerId,
    privateKeyWif,
    expectedKeyId: parseExpectedKeyId(process.env.PRIVATE_KEY_ID),
    storageFile,
    yes,
  });
}

const entryFile = process.argv[1];
if (entryFile && import.meta.url === pathToFileURL(entryFile).href) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}