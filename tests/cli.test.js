'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLI = path.join(__dirname, '..', 'src', 'cli.js');

function run(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, stdout, stderr });
    });
  });
}

test('demo shows the IRV transfer flipping the leader', async () => {
  const { code, stdout } = await run(['demo']);
  assert.equal(code, 0);
  assert.match(stdout, /round 1: ada=4 ben=3 cid=2/);
  assert.match(stdout, /Winner: Ben/);

  const json = await run(['demo', '--json']);
  assert.equal(JSON.parse(json.stdout).winner, 'ben');
});

test('create, cast, close and results round-trip through a db file', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ballotbox-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = path.join(dir, 'db.json');
  const base = ['--db', db];

  let out = await run([...base, 'create', '--id', 'lunch', '--title', 'Lunch', '--candidates', 'Pizza,Sushi', '--method', 'plurality']);
  assert.equal(out.code, 0, out.stderr);
  assert.equal((await run([...base, 'open', 'lunch'])).code, 0);
  assert.equal((await run([...base, 'cast', 'lunch', '--voter', 'v1', '--ranking', 'pizza,sushi'])).code, 0);
  assert.equal((await run([...base, 'cast', 'lunch', '--voter', 'v2', '--ranking', 'pizza'])).code, 0);

  const duplicate = await run([...base, 'cast', 'lunch', '--voter', 'v1', '--ranking', 'sushi']);
  assert.equal(duplicate.code, 1);
  assert.match(duplicate.stderr, /DUPLICATE_VOTER/);

  assert.equal((await run([...base, 'close', 'lunch'])).code, 0);
  out = await run([...base, 'results', 'lunch', '--json']);
  assert.equal(JSON.parse(out.stdout).winner, 'pizza');

  out = await run([...base, 'verify']);
  assert.equal(out.code, 0);
  assert.match(out.stdout, /Audit chain valid/);
});

test('usage errors exit 2 and unknown elections exit 1', async () => {
  assert.equal((await run([])).code, 2);
  assert.equal((await run(['frobnicate'])).code, 2);
  const missing = await run(['show', 'nope', '--db', path.join(os.tmpdir(), 'ballotbox-missing-db.json')]);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /NOT_FOUND/);
});
