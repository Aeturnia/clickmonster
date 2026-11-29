// One local database test run at a time (K2-1 review: the test-run lock; K2-DB04).
//
// The database tests share one local database, and some of them change it for a moment: the check-file
// tests grant a privilege, or add a constraint, policy or trigger, and undo it in a `finally`. Two runs
// at once interfere, and one run's temporary change fails the other's tests (docs/kingdoms-k2-report.md,
// 1.4).
//
// The lock is a file holding its holder's process id, label and start time. `npm run test:db`
// (tests/db/run.mjs) takes it for the whole run and names itself to its children in
// CLICKMONSTER_DB_LOCK, so each test file run under it proceeds. A test file run directly takes the lock
// itself.
//
// It fails closed (K2-DB04):
//   - the lock is created whole: the holder's details are written to a file of this process's own, which
//     is then hard-linked to the lock's name. The link fails if the lock exists, so exactly one process
//     can create it, and it never exists half-written;
//   - an existing lock always refuses a new run: a live holder, a holder that has exited, or a file that
//     can't be read. Nothing removes a lock but its holder. A lock left by a run that was killed outright
//     is removed by hand, after checking that no database test process remains (the message names the
//     file).
//
// Its limits: a test process orphaned by a killed parent isn't detected, so check for one before
// removing a stale lock. A run killed between a temporary change and its undo can leave the change
// behind: `npx supabase db reset` restores the database (a role is the cluster's, not the database's,
// so the check-file test drops its probe role before creating it).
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

function refusal(file, holder) {
  const remove = `Remove ${file} only after checking that no database test process remains.`;
  if (!holder || !Number.isSafeInteger(holder.pid)) {
    return `The local database test lock ${file} exists but can't be read. Another run may hold it. ${remove}`;
  }
  if (isAlive(holder.pid)) {
    return `Another local database test run is in progress: ${holder.label} (pid ${holder.pid}, since ${holder.since}). `
      + 'The database tests share one local database, so wait for it to finish, or stop it.';
  }
  return `The local database test lock was left by ${holder.label} (pid ${holder.pid}, since ${holder.since}), which has exited. ${remove}`;
}

// Takes the lock, or confirms that the run named in CLICKMONSTER_DB_LOCK holds it. Returns a release
// function, which removes the lock only while this process holds it. Throws if the lock exists.
export function acquireDbLock(label, { file = LOCK_FILE, env = process.env } = {}) {
  const named = Number(env[LOCK_ENV]);
  if (named) {
    const holder = holderOf(file);
    if (holder && holder.pid === named && isAlive(named)) return () => {};
  }
  const mine = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(mine, JSON.stringify({ pid: process.pid, label, since: new Date().toISOString() }));
  try {
    fs.linkSync(mine, file);
  } catch (e) {
    if (e.code === 'EEXIST') throw new Error(refusal(file, holderOf(file)));
    throw e;
  } finally {
    fs.rmSync(mine, { force: true });
  }
  const release = () => {
    // Only the holder removes the lock, and while it holds it nobody else can create one.
    const holder = holderOf(file);
    if (holder && holder.pid === process.pid) fs.rmSync(file, { force: true });
  };
  process.once('exit', release);
  return release;
}
