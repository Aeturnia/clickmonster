// The local database test-run lock (tests/db/lock.mjs; K2-1 review, K2-DB04). No database is needed:
// each test uses a lock file of its own in the temporary directory.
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

test('a lock whose holder has exited is refused, named, and left for a person to remove (fail closed)', () => {
  const file = lockFile();
  const gone = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' });
  const deadPid = Number(gone.stdout.trim());
  const stale = { pid: deadPid, label: 'killed run', since: 'then' };
  fs.writeFileSync(file, JSON.stringify(stale));
  try {
    assert.throws(() => acquireDbLock('next', { file, env: {} }),
      (e) => e.message.includes(`left by killed run (pid ${deadPid}, since then), which has exited`) && e.message.includes(`Remove ${file} only after checking`));
    assert.deepEqual(holder(file), stale, 'the stale lock is left exactly as it was');
  } finally { fs.rmSync(file, { force: true }); }
});

test('a lock that can\'t be read is refused and left alone (fail closed)', () => {
  const file = lockFile();
  fs.writeFileSync(file, '');
  try {
    assert.throws(() => acquireDbLock('next', { file, env: {} }), /exists but can't be read\. Another run may hold it/);
    assert.equal(fs.readFileSync(file, 'utf8'), '', 'left exactly as it was');
  } finally { fs.rmSync(file, { force: true }); }
});

test('a test file run under `npm run test:db` proceeds: its parent holds the lock', () => {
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

// K2-DB04: several processes trying at the same instant. Each waits for a shared start time, then tries
// once; one that gets the lock holds it for 0.7 s, so every other try overlaps it.
// The lock from before K2-DB04 gave more than one holder in each of 30 such rounds (report 1.9).
const RACERS = 8;
const ROUNDS = 6;
async function race(file) {
  const start = Date.now() + 2500;
  const code = `import { acquireDbLock } from ${JSON.stringify(LOCK_URL)};
    const late = Date.now() > ${start};
    while (Date.now() < ${start}) {}
    try {
      const release = acquireDbLock('racer', { file: ${JSON.stringify(file)}, env: {} });
      console.log(late ? 'late acquired' : 'acquired');
      setTimeout(release, 700);
    } catch (e) { console.log(late ? 'late refused' : 'refused'); }`;
  const runs = Array.from({ length: RACERS }, () => new Promise((resolve) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', () => resolve(out.trim()));
  }));
  return Promise.all(runs);
}

test(`${RACERS} processes starting at once: exactly one takes the lock, in each of ${ROUNDS} rounds`, async () => {
  for (let round = 0; round < ROUNDS; round++) {
    const file = lockFile();
    try {
      const results = await race(file);
      assert.ok(results.every((r) => !r.startsWith('late')), `every racer was waiting before the start: ${results}`);
      assert.equal(results.filter((r) => r === 'acquired').length, 1, `round ${round}: ${results}`);
      assert.equal(results.filter((r) => r === 'refused').length, RACERS - 1, `round ${round}: ${results}`);
      assert.equal(fs.existsSync(file), false, 'the winner released it');
      assert.equal(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(path.basename(file)) && f.endsWith('.tmp')).length, 0,
        'no racer left its own file behind');
    } finally { fs.rmSync(file, { force: true }); }
  }
});
