import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { DashPlatformSDK } from 'dash-platform-sdk';
import { DEFAULT_STORAGE_FILE, PLANS } from '../constants.ts';
import { parseNetwork, requireEnv } from '../utils/config.ts';
import { parsePrice, repriceContractFlow } from './flows.ts';

function parseArgs(argv: string[]): { prices: Record<string, number>; dryRun: boolean; yes: boolean } {
  const prices: Record<string, number> = {};
  let dryRun = false;
  let yes = false;
  for (const arg of argv) {
    if (arg === '--dry-run') { dryRun = true; continue; }
    if (arg === '--yes' || arg === '-y') { yes = true; continue; }
    const eq = arg.indexOf('=');
    if (eq <= 0) throw new Error(`expected plan=credits, got: ${arg}`);
    const plan = arg.slice(0, eq);
    if (!(plan in PLANS)) throw new Error(`unknown plan: ${plan} (known: ${Object.keys(PLANS).join(', ')})`);
    prices[plan] = parsePrice(arg.slice(eq + 1));
  }
  return { prices, dryRun, yes };
}

async function main(): Promise<void> {
  const { prices, dryRun, yes } = parseArgs(process.argv.slice(2));
  const network = parseNetwork(requireEnv(process.env, 'NETWORK'));
  const contractId = requireEnv(process.env, 'CONTRACT_ID');
  const ownerId = requireEnv(process.env, 'OWNER_ID');
  const storageFile = process.env.STORAGE_FILE ?? DEFAULT_STORAGE_FILE;

  const sdk = new DashPlatformSDK({ network });
  await repriceContractFlow({ sdk, network, contractId, ownerId, storageFile, prices, dryRun, yes });
}

const entryFile = process.argv[1];
if (entryFile && import.meta.url === pathToFileURL(entryFile).href) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}