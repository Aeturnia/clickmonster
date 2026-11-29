// `npm run test:db`: pgTAP, then the API and function tests, on the LOCAL Supabase stack, under the
// test-run lock (tests/db/lock.mjs), so only one run uses the local database at a time.
// The steps are the ones the script ran before the lock: `supabase test db`, then
// `node --test --test-concurrency=1 tests/db/*.test.mjs` (Node expands the pattern itself).
import { spawnSync } from 'node:child_process';
import { acquireDbLock, LOCK_ENV } from './lock.mjs';

try {
  acquireDbLock('npm run test:db');
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

const win = process.platform === 'win32';
const env = { ...process.env, [LOCK_ENV]: String(process.pid) };
const steps = [
  [win ? 'npx.cmd' : 'npx', ['--no-install', 'supabase', 'test', 'db'], { shell: win }],
  [process.execPath, ['--test', '--test-concurrency=1', 'tests/db/*.test.mjs'], {}],
];
for (const [cmd, args, opts] of steps) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', env, ...opts });
  if (r.error) { console.error(r.error.message); process.exit(1); }
  if (r.status !== 0) process.exit(r.status ?? 1);
}
