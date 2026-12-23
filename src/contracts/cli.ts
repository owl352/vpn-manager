import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { select } from '@inquirer/prompts';
import { DashPlatformSDK } from 'dash-platform-sdk';
import { DEFAULT_STORAGE_FILE, PLANS } from '../constants.ts';
import { parseExpectedKeyId, parseNetwork, requireEnv } from '../utils/config.ts';
import { createContractFlow, parsePrice, repriceContractFlow, updateContractFlow } from './flows.ts';

type Action = 'reprice' | 'update' | 'create' | 'exit';

function parseRepriceArgs(argv: string[]): { prices: Record<string, number>; dryRun: boolean } {
  const prices: Record<string, number> = {};
  let dryRun = false;
  for (const arg of argv) {
    if (arg === '--dry-run') { dryRun = true; continue; }
    if (arg === '--yes' || arg === '-y') continue;
    const eq = arg.indexOf('=');
    if (eq <= 0) throw new Error(`expected plan=credits, got: ${arg}`);
    const plan = arg.slice(0, eq);
    if (!(plan in PLANS)) throw new Error(`unknown plan: ${plan} (known: ${Object.keys(PLANS).join(', ')})`);
    prices[plan] = parsePrice(arg.slice(eq + 1));
  }
  return { prices, dryRun };
}

async function main(): Promise<void> {
  const network = parseNetwork(requireEnv(process.env, 'NETWORK'));
  const storageFile = process.env.STORAGE_FILE ?? DEFAULT_STORAGE_FILE;
  const sdk = new DashPlatformSDK({ network });
  const [command, ...rest] = process.argv.slice(2);
  const yes = rest.includes('--yes') || rest.includes('-y');

  // Non-interactive subcommands: create | update | reprice [plan=credits ...] [--dry-run] [--yes]
  if (command === 'create') {
    await createContractFlow({
      sdk, network, storageFile, yes,
      ownerId: requireEnv(process.env, 'OWNER_ID'),
      privateKeyWif: requireEnv(process.env, 'PRIVATE_KEY_WIF'),
      expectedKeyId: parseExpectedKeyId(process.env.PRIVATE_KEY_ID),
    });
    return;
  }
  if (command === 'update' || command === 'reprice') {
    const contractId = requireEnv(process.env, 'CONTRACT_ID');
    const ownerId = requireEnv(process.env, 'OWNER_ID');
    if (command === 'update') {
      await updateContractFlow({ sdk, network, contractId, ownerId, storageFile, yes });
    } else {
      const { prices, dryRun } = parseRepriceArgs(rest);
      await repriceContractFlow({ sdk, network, contractId, ownerId, storageFile, prices, dryRun, yes });
    }
    return;
  }
  if (command !== undefined) {
    throw new Error('usage: node src/contracts/cli.ts [create|update|reprice] [--yes] [--dry-run] [plan=credits ...]');
  }

  // Interactive menu.
  const ownerId = requireEnv(process.env, 'OWNER_ID');
  const privateKeyWif = requireEnv(process.env, 'PRIVATE_KEY_WIF');
  const expectedKeyId = parseExpectedKeyId(process.env.PRIVATE_KEY_ID);
  for (;;) {
    const action = await select<Action>({
      message: `Contract tool — ${network} — owner ${ownerId}`,
      choices: [
        { name: 'Reprice: change prices, block old types', value: 'reprice' },
        { name: 'Update: apply storage.json to the contract', value: 'update' },
        { name: 'Create: deploy a new contract', value: 'create' },
        { name: 'Exit', value: 'exit' },
      ],
    });
    if (action === 'exit') return;

    try {
      if (action === 'create') {
        await createContractFlow({ sdk, network, ownerId, privateKeyWif, expectedKeyId, storageFile, yes: false });
      } else {
        const contractId = requireEnv(process.env, 'CONTRACT_ID');
        if (action === 'update') {
          await updateContractFlow({ sdk, network, contractId, ownerId, storageFile, yes: false });
        } else {
          await repriceContractFlow({ sdk, network, contractId, ownerId, storageFile, prices: {}, dryRun: false, yes: false });
        }
      }
    } catch (error) {
      console.error(error);
    }
    console.log('');
  }
}

const entryFile = process.argv[1];
if (entryFile && import.meta.url === pathToFileURL(entryFile).href) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
