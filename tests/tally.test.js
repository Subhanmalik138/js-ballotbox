'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { tallyPlurality, tallyBorda, tallyIrv, validateRanking, BallotError } = require('../src/tally');

const ABC = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
const ballots = (...rankings) => rankings.map((ranking) => ({ ranking }));

test('plurality counts first choices only', () => {
  const result = tallyPlurality(ballots(['a', 'b'], ['a', 'c'], ['b', 'a']), ABC);
  assert.deepEqual(result.counts, { a: 2, b: 1, c: 0 });
  assert.equal(result.winner, 'a');
  assert.deepEqual(result.tied, []);
});

test('plurality reports a tie instead of picking a winner', () => {
  const result = tallyPlurality(ballots(['a'], ['b']), ABC);
  assert.equal(result.winner, null);
  assert.deepEqual(result.tied, ['a', 'b']);
});

test('plurality with no ballots has no winner and no tie', () => {
  const result = tallyPlurality([], ABC);
  assert.equal(result.winner, null);
  assert.deepEqual(result.tied, []);
  assert.equal(result.totalBallots, 0);
});

test('borda awards n-1 down to 0 and unranked candidates score nothing', () => {
  // a: 2+2+0=4, b: 1+0+2=3, c: 0+1+1=2
  const result = tallyBorda(ballots(['a', 'b', 'c'], ['a', 'c'], ['b', 'c']), ABC);
  assert.deepEqual(result.scores, { a: 4, b: 3, c: 2 });
  assert.equal(result.winner, 'a');
});

test('borda can crown a different winner than plurality', () => {
  const votes = ballots(['a', 'b', 'c'], ['a', 'b', 'c'], ['c', 'b', 'a'], ['c', 'b', 'a'], ['b', 'c', 'a']);
  assert.equal(tallyPlurality(votes, ABC).tied.length, 2);
  // b is everyone's second choice: 1+1+1+1+2 = 6, a = 4, c = 5
  assert.equal(tallyBorda(votes, ABC).winner, 'b');
});

test('irv transfers ballots and can overturn the first-round leader', () => {
  const votes = ballots(
    ['a', 'c', 'b'], ['a', 'c', 'b'], ['a', 'c', 'b'], ['a', 'c', 'b'],
    ['b', 'c', 'a'], ['b', 'c', 'a'], ['b', 'c', 'a'],
    ['c', 'b', 'a'], ['c', 'b', 'a'],
  );
  const result = tallyIrv(votes, ABC);
  assert.equal(result.rounds.length, 2);
  assert.deepEqual(result.rounds[0].counts, { a: 4, b: 3, c: 2 });
  assert.equal(result.rounds[0].eliminated, 'c');
  assert.deepEqual(result.rounds[1].counts, { a: 4, b: 5 });
  assert.equal(result.winner, 'b');
});

test('irv stops in round one on an outright majority', () => {
  const result = tallyIrv(ballots(['a'], ['a'], ['b']), ABC);
  assert.equal(result.rounds.length, 1);
  assert.equal(result.winner, 'a');
});

test('irv exhausted ballots leave the majority denominator', () => {
  // c's single ballot ranks nobody else, so it exhausts; a then holds
  // 2 of 4 active ballots — not a majority — and b is eliminated next.
  const votes = ballots(['a'], ['a'], ['b', 'a'], ['b', 'a'], ['c']);
  const result = tallyIrv(votes, ABC);
  assert.equal(result.rounds[0].eliminated, 'c');
  assert.equal(result.rounds[1].exhausted, 1);
  assert.equal(result.rounds[1].active, 4);
  assert.deepEqual(result.tied, ['a', 'b']);
  assert.equal(result.winner, null);
});

test('irv final two-way tie is reported as a tie', () => {
  const result = tallyIrv(ballots(['a', 'b'], ['b', 'a']), ABC);
  assert.equal(result.winner, null);
  assert.deepEqual(result.tied, ['a', 'b']);
});

test('irv elimination tie-break looks back at earlier rounds', () => {
  const ABCD = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  // Round 1: a=3 b=2 c=2 d=1 -> d out, its ballot moves to c.
  // Round 2: a=3 b=2 c=3 -> b out. Round 3: a=3 c=4 -> c wins.
  const votes = ballots(
    ['a'], ['a'], ['a'],
    ['b', 'c'], ['b', 'c'],
    ['c'], ['c'],
    ['d', 'c'],
  );
  const result = tallyIrv(votes, ABCD);
  assert.deepEqual(result.rounds.map((r) => r.eliminated), ['d', 'b', null]);
  assert.equal(result.winner, 'c');
});

test('irv elimination with a dead-even history is deterministic', () => {
  // b and c level in round 1; lexicographically largest (c) is eliminated.
  const votes = ballots(['a'], ['a'], ['b', 'a'], ['c', 'a']);
  const result = tallyIrv(votes, ABC);
  assert.equal(result.rounds[0].eliminated, 'c');
  assert.equal(result.winner, 'a');
});

test('irv with no ballots returns no rounds', () => {
  const result = tallyIrv([], ABC);
  assert.deepEqual(result.rounds, []);
  assert.equal(result.winner, null);
});

test('validateRanking rejects empty, unknown and duplicate rankings', () => {
  assert.throws(() => validateRanking([], ['a']), BallotError);
  assert.throws(() => validateRanking(['z'], ['a']), /unknown candidate/);
  assert.throws(() => validateRanking(['a', 'a'], ['a']), /ranked twice/);
  assert.deepEqual(validateRanking(['a'], ['a', 'b']), ['a']);
});
