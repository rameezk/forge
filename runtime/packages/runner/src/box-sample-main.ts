import { join } from 'node:path';
import { boxReadingOf, errorMessage, Store, type BoxReading } from '@forge/shared';
import { stateDirOf } from './workload.ts';

export interface BoxSampleSeams {
  reading?: BoxReading;
  now?: () => string;
}

const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;

export const main = async (env: NodeJS.ProcessEnv, { reading = boxReadingOf(), now = () => new Date().toISOString() }: BoxSampleSeams = {}): Promise<number> => {
  const store = Store.open(join(stateDirOf(env), 'forge.db'));
  try {
    const sampledAt = now();
    store.box.recordSample({ sampledAt, ...reading() });
    store.box.deleteSamplesBefore(new Date(Date.parse(sampledAt) - KEPT_FOR_MS).toISOString());
    return 0;
  } finally {
    store.close();
  }
};

if (import.meta.filename === process.argv[1]) {
  main(process.env)
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(errorMessage(error));
      process.exit(1);
    });
}
