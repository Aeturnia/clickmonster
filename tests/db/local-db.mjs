// Running SQL, and the read-only check files in supabase/checks/, on the LOCAL Supabase stack only.
// Shared by the check-file tests (kingdom-checks.test.mjs, resource-ledger-checks.test.mjs). Moved
// from kingdom-checks.test.mjs in K2-1, unchanged except that the local URL check is a function here
// (connectLocal(), which also takes the test-run lock), and query() refuses to run before it.
//
// pgTAP can't read supabase/checks/ (its container mounts only supabase/tests), so these tests run
// each check file exactly as it is, through `supabase db query`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireDbLock } from './lock.mjs';

const RUN = `t${Date.now()}`;
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
let DB_URL;

// The local database's URL, checked before it is kept: nothing here can target any other database.
// It also takes the test-run lock (lock.mjs), unless `npm run test:db` already holds it for this run,
// so a test file run directly can't overlap another run.
export function connectLocal() {
  acquireDbLock(`node --test ${path.basename(process.argv[1] || 'a test file')}`);
  const out = execFileSync(npx, ['--no-install', 'supabase', 'status', '-o', 'json'], { encoding: 'utf8', shell: process.platform === 'win32' });
  const s = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
  assert.match(s.DB_URL, /@127\.0\.0\.1:\d+\//, 'local database only');
  DB_URL = s.DB_URL;
  return DB_URL;
}

// Runs one SQL statement, or a whole check file, on the local database and returns its rows. The
// SQL goes through a file, so no shell ever sees it (npx runs through the shell on Windows).
export function query({ sql, file }) {
  assert.ok(DB_URL, 'connectLocal() first');
  const tmp = sql === undefined ? null : path.join(os.tmpdir(), `${RUN}-local-db.sql`);
  if (tmp) fs.writeFileSync(tmp, sql);
  try {
    const out = execFileSync(npx, ['--no-install', 'supabase', 'db', 'query', '--db-url', DB_URL,
      '--output-format', 'json', '--file', tmp || file],
      { encoding: 'utf8', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    // Two shapes seen from the same CLI version: a bare array of rows (on CI), or an object with a
    // `rows` array (on the laptop, where the CLI wraps results it prints for an AI agent).
    const result = jsonValues(out).map((v) => (Array.isArray(v) ? { rows: v } : v)).find((o) => Array.isArray(o?.rows));
    // An insert, update or delete prints only its command tag ("INSERT 0 5"). A query, and every
    // check file, must print its rows.
    const wantsRows = file !== undefined || /^\s*select\b/i.test(sql);
    if (!result && wantsRows) throw new Error(`supabase db query printed no result rows:\n${out.slice(0, 2000)}`);
    return result ? result.rows : [];
  } finally { if (tmp) fs.rmSync(tmp, { force: true }); }
}

// Every top-level JSON object or array in the CLI's output, which may also hold other text, so the
// output is scanned rather than sliced from its first bracket to its last.
function jsonValues(text) {
  const found = [];
  let depth = 0, start = -1, inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"' && depth > 0) inString = true;
    else if (c === '{' || c === '[') { if (depth++ === 0) start = i; }
    else if ((c === '}' || c === ']') && depth > 0 && --depth === 0) {
      try { found.push(JSON.parse(text.slice(start, i + 1))); } catch { /* not JSON: skip it */ }
    }
  }
  return found;
}

export const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
export const CHECKS = path.resolve('supabase/checks');
