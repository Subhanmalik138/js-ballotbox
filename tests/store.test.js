'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/store');

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ballotbox-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'db.json');
}

function seed(store) {
  store.create({ id: 'e1', title: 'Lunch', candidates: ['Pizza', 'Sushi'], method: 'plurality' });
  store.open('e1');
  store.cast('e1', { voterId: 'v1', ranking: ['pizza'] });
  store.cast('e1', { voterId: 'v2', ranking: ['pizza', 'sushi'] });
  store.close('e1');
}

test('store persists elections and audit across reloads', (t) => {
  const file = tempStore(t);
  seed(new Store(file));
  const reloaded = new Store(file);
  assert.equal(reloaded.results('e1').winner, 'pizza');
  assert.equal(reloaded.list()[0].ballotCount, 2);
  assert.deepEqual(reloaded.verifyAudit(), { valid: true, entries: 5 });
});

test('audit log records every state change in order', () => {
  const store = new Store(null);
  seed(store);
  assert.deepEqual(
    store.auditFor('e1').map((e) => e.type),
    ['election_created', 'election_opened', 'ballot_cast', 'ballot_cast', 'election_closed'],
  );
  // Ballot entries carry the voter hash, never the voter id.
  const cast = store.auditFor('e1')[2];
  assert.match(cast.details.voterHash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(store.data.audit).includes('"v1"'));
});

test('tampering with history breaks audit verification', (t) => {
  const file = tempStore(t);
  seed(new Store(file));
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.audit[2].details.voterHash = 'f'.repeat(64);
  fs.writeFileSync(file, JSON.stringify(data));
  const outcome = new Store(file).verifyAudit();
  assert.equal(outcome.valid, false);
  assert.equal(outcome.brokenAtSeq, 3);
});

test('deleting an audit entry breaks the chain', () => {
  const store = new Store(null);
  seed(store);
  store.data.audit.splice(1, 1);
  assert.equal(store.verifyAudit().valid, false);
});

test('duplicate election ids and unknown ids are rejected', () => {
  const store = new Store(null);
  store.create({ id: 'e1', title: 'T', candidates: ['A', 'B'] });
  assert.throws(
    () => store.create({ id: 'e1', title: 'T2', candidates: ['A', 'B'] }),
    (err) => err.code === 'CONFLICT',
  );
  assert.throws(() => store.get('nope'), (err) => err.code === 'NOT_FOUND');
});

test('corrupt store file fails loudly instead of resetting data', (t) => {
  const file = tempStore(t);
  fs.writeFileSync(file, '{not json');
  assert.throws(() => new Store(file), (err) => err.code === 'STORE_CORRUPT');
  fs.writeFileSync(file, '{"hello":true}');
  assert.throws(() => new Store(file), (err) => err.code === 'STORE_CORRUPT');
});
