import { loadConfig } from './config.ts';
import { SHUTDOWN_SIGNALS } from './constants.ts';
import { createManager } from './manager.ts';

const manager = createManager(loadConfig());

for (const signal of SHUTDOWN_SIGNALS) {
  process.on(signal, () => manager.stop());
}

await manager.run();
