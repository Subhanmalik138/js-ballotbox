'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Store } = require('../src/store');
const { createServer } = require('../src/server');

async function withServer(t) {
  const server = createServer(new Store(null));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, route, body) => {
    const res = await fetch(base + route, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return call;
}

test('full election flow over HTTP', async (t) => {
  const call = await withServer(t);
  assert.deepEqual((await call('GET', '/health')).body, { status: 'ok' });

  const created = await call('POST', '/elections', {
    id: 'lunch', title: 'Lunch', candidates: ['Pizza', 'Sushi', 'Tacos'], eligibleVoters: 3,
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.status, 'draft');
  assert.equal(created.body.ballots, undefined);

  const early = await call('POST', '/elections/lunch/ballots', { voterId: 'v1', ranking: ['pizza'] });
  assert.equal(early.status, 409);
  assert.equal(early.body.error.code, 'INVALID_STATE');

  assert.equal((await call('POST', '/elections/lunch/open')).status, 200);
  assert.equal((await call('POST', '/elections/lunch/ballots', { voterId: 'v1', ranking: ['pizza', 'tacos'] })).status, 201);
  assert.equal((await call('POST', '/elections/lunch/ballots', { voterId: 'v2', ranking: ['sushi', 'tacos'] })).status, 201);
  assert.equal((await call('POST', '/elections/lunch/ballots', { voterId: 'v3', ranking: ['tacos', 'pizza'] })).status, 201);

  const duplicate = await call('POST', '/elections/lunch/ballots', { voterId: 'v1', ranking: ['sushi'] });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'DUPLICATE_VOTER');

  const hidden = await call('GET', '/elections/lunch/results');
  assert.equal(hidden.status, 409);
  assert.equal(hidden.body.error.code, 'RESULTS_NOT_READY');
  assert.equal((await call('GET', '/elections/lunch/results?preview=1')).status, 200);

  assert.equal((await call('POST', '/elections/lunch/close')).status, 200);
  const results = await call('GET', '/elections/lunch/results');
  assert.equal(results.status, 200);
  assert.equal(results.body.totalBallots, 3);
  assert.equal(results.body.turnout.percent, 100);

  const audit = await call('GET', '/elections/lunch/audit');
  assert.equal(audit.body.entries.length, 6);
  const verify = await call('GET', '/audit/verify');
  assert.deepEqual(verify.body, { valid: true, entries: 6 });
});

test('validation and routing errors carry codes and statuses', async (t) => {
  const call = await withServer(t);
  const bad = await call('POST', '/elections', { title: 'T', candidates: ['Only'] });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'VALIDATION');

  const missing = await call('GET', '/elections/nope');
  assert.equal(missing.status, 404);

  const noRoute = await call('DELETE', '/elections');
  assert.equal(noRoute.status, 404);

  await call('POST', '/elections', { id: 'e1', title: 'T', candidates: ['A', 'B'] });
  await call('POST', '/elections/e1/open');
  const unknownCandidate = await call('POST', '/elections/e1/ballots', { voterId: 'v1', ranking: ['zzz'] });
  assert.equal(unknownCandidate.status, 400);
});

test('list endpoint returns public views only', async (t) => {
  const call = await withServer(t);
  await call('POST', '/elections', { id: 'e1', title: 'One', candidates: ['A', 'B'] });
  await call('POST', '/elections', { id: 'e2', title: 'Two', candidates: ['A', 'B'], method: 'borda' });
  const list = await call('GET', '/elections');
  assert.equal(list.body.elections.length, 2);
  assert.ok(list.body.elections.every((e) => e.ballots === undefined && e.ballotCount === 0));
});
