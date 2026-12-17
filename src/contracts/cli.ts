import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { select } from '@inquirer/prompts';
import { DashPlatformSDK } from 'dash-platform-sdk';
import { DEFAULT_STORAGE_FILE } from '../constants.ts';
import { parseExpectedKeyId, parseNetwork, requireEnv } from '../utils/config.ts';
import { createContractFlow, repriceContractFlow, updateContractFlow } from './flows.ts';

type Action = 'reprice' | 'update' | 'create' | 'exit';

async function main(): Promise<void> {
  const network = parseNetwork(requireEnv(process.env, 'NETWORK'));
  const ownerId = requireEnv(process.env, 'OWNER_ID');
  const privateKeyWif = requireEnv(process.env, 'PRIVATE_KEY_WIF');
  const expectedKeyId = parseExpectedKeyId(process.env.PRIVATE_KEY_ID);
  const storageFile = process.env.STORAGE_FILE ?? DEFAULT_STORAGE_FILE;
  const sdk = new DashPlatformSDK({ network });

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