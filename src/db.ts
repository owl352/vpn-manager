import 'dotenv/config';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dropKnex, getKnex, migrateKnex } from './utils/db.ts';

const migrationsPath = fileURLToPath(new URL('../migrations', import.meta.url));

/** Test-database management: `node src/db.ts migrate|drop` (POSTGRES_DB must be a test db). */
async function main(): Promise<void> {
  const command = process.argv[2];
  const database = process.env.POSTGRES_DB;
  if (!database?.includes('test')) {
    throw new Error('db scripts require POSTGRES_DB containing "test"');
  }
  const knex = getKnex();
  try {
    if (command === 'migrate') {
      await migrateKnex(knex, migrationsPath);
      console.log(`migrated ${database}`);
    } else if (command === 'drop') {
      await dropKnex(knex);
      console.log(`dropped ${database}`);
    } else {
      throw new Error('usage: node src/db.ts migrate|drop');
    }
  } finally {
    await knex.destroy();
  }
}

const entryFile = process.argv[1];
if (entryFile && import.meta.url === pathToFileURL(entryFile).href) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
