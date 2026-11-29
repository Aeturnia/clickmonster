// One local database test run at a time (K2-1 review: the test-run lock).
//
// The database tests share one local database, and some of them change it for a moment: the check-file
// tests grant a privilege, or add a constraint or policy, and undo it in a `finally`. Two runs at once
// interfere, and one run's temporary change fails the other's tests (docs/kingdoms-k2-report.md, 1.4).
//
// The lock is a file holding the holder's process id. `npm run test:db` (tests/db/run.mjs) takes it for
// the whole run and names itself to its children in CLICKMONSTER_DB_LOCK, so each test file run under
// it proceeds. A test file run directly takes the lock itself. A second run is refused at once, naming
// the run that holds it, rather than waiting.
//
// A lock whose holder has exited (a run killed outright) is stale, and is taken over. Taking over checks
// only that the process is gone, so a test process orphaned by a killed parent isn't detected; stop it
// before the next run. A run killed between a temporary change and its undo can leave the change behind:
// `npx supabase db reset` restores the database (a role is the cluster's, not the database's, so the
// check-file test drops its probe role before creating it).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LOCK_FILE = path.join(os.tmpdir(), 'clickmonster-test-db.lock');
export const LOCK_ENV = 'CLICKMONSTER_DB_LOCK';

export function isAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function holderOf(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// Takes the lock, or confirms the run named in CLICKMONSTER_DB_LOCK holds it. Returns a release
// function, which removes the file only while this process holds it. Throws if another live run does.
export function acquireDbLock(label, { file = LOCK_FILE, env = process.env } = {}) {
  const named = Number(env[LOCK_ENV]);
  if (named) {
    const holder = holderOf(file);
    if (holder && holder.pid === named && isAlive(named)) return () => {};
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, label, since: new Date().toISOString() }));
      fs.closeSync(fd);
      const release = () => {
        const holder = holderOf(file);
        if (holder && holder.pid === process.pid) fs.rmSync(file, { force: true });
      };
      process.once('exit', release);
      return release;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const holder = holderOf(file);
      if (holder && holder.pid !== process.pid && isAlive(holder.pid)) {
        throw new Error(`Another local database test run is in progress: ${holder.label} (pid ${holder.pid}, since ${holder.since}). `
          + 'The database tests share one local database, so wait for it to finish, or stop it. '
          + `If no such run exists, remove ${file}.`);
      }
      // The holder has exited (or the file is unreadable): the lock is stale.
      fs.rmSync(file, { force: true });
    }
  }
  throw new Error(`Couldn't take the local database test lock at ${file}.`);
}
