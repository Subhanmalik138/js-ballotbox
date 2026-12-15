'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createElection, openElection, closeElection, castBallot,
  electionResults, publicView, hashVoter, slugify,
} = require('../src/election');

function openSample(overrides = {}) {
  const election = createElection({
    id: 'sample',
    title: 'Sample',
    candidates: ['Ada Lovelace', 'Ben', 'Cid'],
    ...overrides,
  });
  openElection(election);
  return election;
}

test('candidate names are slugified into ids', () => {
  assert.equal(slugify('Ada Lovelace'), 'ada-lovelace');
  assert.equal(slugify('  Zoë  Smith! '), 'zoe-smith');
  const election = openSample();
  assert.deepEqual(election.candidates.map((c) => c.id), ['ada-lovelace', 'ben', 'cid']);
});

test('createElection validates title, method, candidates and eligible count', () => {
  assert.throws(() => createElection({ title: '', candidates: ['A', 'B'] }), /title/);
  assert.throws(() => createElection({ title: 'T', candidates: ['Only'] }), /at least two/);
  assert.throws(
    () => createElection({ title: 'T', candidates: [{ id: 'x', name: 'Ada' }, { id: 'y', name: 'ADA' }] }),
    /duplicate candidate name/,
  );
  assert.throws(
    () => createElection({ title: 'T', candidates: [{ id: 'x', name: 'A' }, { id: 'x', name: 'B' }] }),
    /duplicate candidate id/,
  );
  assert.throws(() => createElection({ title: 'T', candidates: ['A', 'B'], method: 'coin-flip' }), /method/);
  assert.throws(
    () => createElection({ title: 'T', candidates: ['A', 'B'], eligibleVoters: 0 }),
    /eligibleVoters/,
  );
});

test('lifecycle transitions are enforced', () => {
  const election = createElection({ id: 'e1', title: 'T', candidates: ['A', 'B'] });
  assert.throws(() => castBallot(election, { voterId: 'v1', ranking: ['a'] }), /cannot cast/);
  assert.throws(() => closeElection(election), /cannot close/);
  openElection(election);
  assert.throws(() => openElection(election), /cannot open/);
  closeElection(election);
  assert.throws(() => castBallot(election, { voterId: 'v1', ranking: ['a'] }), /cannot cast/);
  assert.equal(election.status, 'closed');
  assert.ok(election.openedAt && election.closedAt);
});

test('one ballot per voter, stored as an election-scoped hash', () => {
  const election = openSample();
  const ballot = castBallot(election, { voterId: 'alice', ranking: ['ben', 'cid'] });
  assert.equal(ballot.voterHash, hashVoter('sample', 'alice'));
  assert.ok(!JSON.stringify(election).includes('alice'));
  assert.throws(
    () => castBallot(election, { voterId: 'alice', ranking: ['cid'] }),
    (err) => err.code === 'DUPLICATE_VOTER',
  );
  assert.notEqual(hashVoter('sample', 'alice'), hashVoter('other', 'alice'));
});

test('eligible voter cap rejects ballots beyond the roll', () => {
  const election = openSample({ eligibleVoters: 1 });
  castBallot(election, { voterId: 'v1', ranking: ['ben'] });
  assert.throws(
    () => castBallot(election, { voterId: 'v2', ranking: ['ben'] }),
    (err) => err.code === 'ELECTION_FULL',
  );
});

test('results include winner name and turnout', () => {
  const election = openSample({ eligibleVoters: 4 });
  castBallot(election, { voterId: 'v1', ranking: ['ben', 'cid', 'ada-lovelace'] });
  castBallot(election, { voterId: 'v2', ranking: ['ben', 'ada-lovelace'] });
  castBallot(election, { voterId: 'v3', ranking: ['cid', 'ben'] });
  closeElection(election);
  const result = electionResults(election);
  assert.equal(result.winner, 'ben');
  assert.equal(result.winnerName, 'Ben');
  assert.deepEqual(result.turnout, { eligible: 4, cast: 3, percent: 75 });
});

test('publicView hides ballots and voter hashes', () => {
  const election = openSample();
  castBallot(election, { voterId: 'v1', ranking: ['ben'] });
  const view = publicView(election);
  assert.equal(view.ballotCount, 1);
  assert.equal(view.ballots, undefined);
  assert.ok(!JSON.stringify(view).includes('voterHash'));
});
