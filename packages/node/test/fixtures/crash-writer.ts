// Child process for the storage crash test: appends blocks and reports each fsync'd height on
// stdout; the parent SIGKILLs it at an arbitrary moment.
import { ChainStore } from '../../src/storage/store.js';
import { makeChain } from '../helpers.js';

const dir = process.argv[2] as string;
const total = Number(process.argv[3]);
const { genesis, items } = makeChain(total);
const store = ChainStore.open(dir, genesis, { snapshotInterval: 4 });
process.stdout.write(`start ${store.height}\n`);
for (let i = store.height; i < items.length; i++) {
  const it = items[i]!;
  store.append(it.block, it.commit, it.receipts, it.state);
  process.stdout.write(`h ${store.height}\n`);
}
process.stdout.write('done\n');
// stay alive until killed
setInterval(() => {}, 1000);
