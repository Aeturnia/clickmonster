// The local database test-run lock (tests/db/lock.mjs; K2-1 review). No database is needed: each test
// uses a lock file of its own in the temporary directory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireDbLock, LOCK_ENV } from './db/lock.mjs';

const LOCK_URL = new URL('./db/lock.mjs', import.meta.url).href;
let seq = 0;
const lockFile = () => path.join(os.tmpdir(), `clickmonster-lock-test-${process.pid}-${seq++}.lock`);
const holder = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// Tries to take the lock in another process, and reports what happened.
function tryInChild(file, env = {}) {
  const code = `import { acquireDbLock } from ${JSON.stringify(LOCK_URL)};
    try { acquireDbLock('child', { file: ${JSON.stringify(file)} }); console.log('acquired'); }
    catch (e) { console.log('refused: ' + e.message); }`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, ...env } });
  return r.stdout.trim();
}

test('the lock is taken, refused to a second run while held, and released', () => {
  const file = lockFile();
  const release = acquireDbLock('first', { file, env: {} });
  try {
    assert.equal(holder(file).pid, process.pid);
    assert.equal(holder(file).label, 'first');
    const out = tryInChild(file);
    assert.match(out, /^refused: Another local database test run is in progress: first \(pid \d+/, out);
  } finally { release(); }
  assert.equal(fs.existsSync(file), false, 'released');
  assert.equal(tryInChild(file), 'acquired', 'free again once released');
  assert.equal(fs.existsSync(file), false, 'the child released it at exit');
});

test('a lock whose holder has exited is stale, and is taken over', () => {
  const file = lockFile();
  const gone = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' });
  const deadPid = Number(gone.stdout.trim());
  fs.writeFileSync(file, JSON.stringify({ pid: deadPid, label: 'killed run', since: 'then' }));
  const release = acquireDbLock('next', { file, env: {} });
  try {
    assert.equal(holder(file).pid, process.pid);
  } finally { release(); }
});

test('a test file run under `npm run test:db` proceeds: its parent holds the lock', async () => {
  const file = lockFile();
  // A long-lived parent stands in for tests/db/run.mjs.
  const parent = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    fs.writeFileSync(file, JSON.stringify({ pid: parent.pid, label: 'npm run test:db', since: 'now' }));
    assert.equal(tryInChild(file, { [LOCK_ENV]: String(parent.pid) }), 'acquired', 'the child of the holder proceeds');
    assert.match(tryInChild(file), /^refused:/, 'a run not under it is refused');
    assert.match(tryInChild(file, { [LOCK_ENV]: String(process.pid) }), /^refused:/, 'naming a process that doesn\'t hold it is refused');
    assert.equal(holder(file).pid, parent.pid, 'nobody took the lock from its holder');
  } finally {
    parent.kill();
    fs.rmSync(file, { force: true });
  }
});

test('releasing never removes a lock another process holds', () => {
  const file = lockFile();
  const release = acquireDbLock('mine', { file, env: {} });
  const other = { pid: process.ppid, label: 'other', since: 'now' };
  fs.writeFileSync(file, JSON.stringify(other));
  release();
  assert.deepEqual(holder(file), other, 'the other holder\'s lock stays');
  fs.rmSync(file, { force: true });
});
