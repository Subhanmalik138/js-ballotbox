'use strict';

const crypto = require('node:crypto');
const { BallotError, validateRanking, tally, METHODS } = require('./tally');

function slugify(name) {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeCandidates(input) {
  if (!Array.isArray(input) || input.length < 2) {
    throw new BallotError('VALIDATION', 'an election needs at least two candidates');
  }
  if (input.length > 50) {
    throw new BallotError('VALIDATION', 'an election supports at most 50 candidates');
  }
  const candidates = input.map((entry) => {
    const name = typeof entry === 'string' ? entry.trim() : String(entry?.name ?? '').trim();
    if (!name) throw new BallotError('VALIDATION', 'every candidate needs a non-empty name');
    const id = typeof entry === 'object' && entry !== null && entry.id ? String(entry.id) : slugify(name);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
      throw new BallotError('VALIDATION', `candidate id must be a lowercase slug: ${id}`);
    }
    return { id, name };
  });
  const ids = new Set();
  const names = new Set();
  for (const c of candidates) {
    if (ids.has(c.id)) throw new BallotError('VALIDATION', `duplicate candidate id: ${c.id}`);
    if (names.has(c.name.toLowerCase())) {
      throw new BallotError('VALIDATION', `duplicate candidate name: ${c.name}`);
    }
    ids.add(c.id);
    names.add(c.name.toLowerCase());
  }
  return candidates;
}

function createElection({ id, title, candidates, method = 'irv', eligibleVoters = null } = {}, now = new Date()) {
  if (typeof title !== 'string' || !title.trim()) {
    throw new BallotError('VALIDATION', 'title must be a non-empty string');
  }
  if (!METHODS[method]) {
    throw new BallotError('VALIDATION', `method must be one of: ${Object.keys(METHODS).join(', ')}`);
  }
  if (eligibleVoters !== null && (!Number.isInteger(eligibleVoters) || eligibleVoters < 1)) {
    throw new BallotError('VALIDATION', 'eligibleVoters must be a positive integer or null');
  }
  const electionId = id ? String(id) : crypto.randomUUID().slice(0, 8);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(electionId)) {
    throw new BallotError('VALIDATION', 'election id must be alphanumeric, dash or underscore');
  }
  return {
    id: electionId,
    title: title.trim(),
    method,
    candidates: normalizeCandidates(candidates),
    eligibleVoters,
    status: 'draft',
    ballots: [],
    createdAt: now.toISOString(),
    openedAt: null,
    closedAt: null,
  };
}

/**
 * Voter ids are never stored in the clear. The stored hash is scoped to
 * the election, so the same voter in two elections hashes differently.
 * Note this is pseudonymity, not secrecy: anyone who knows a voter id can
 * recompute its hash. Real secret ballots need a registrar/blinding
 * scheme, which is out of scope here (see README).
 */
function hashVoter(electionId, voterId) {
  return crypto.createHash('sha256').update(`${electionId}:${voterId}`).digest('hex');
}

function requireStatus(election, status, action) {
  if (election.status !== status) {
    throw new BallotError(
      'INVALID_STATE',
      `cannot ${action} an election that is ${election.status} (must be ${status})`,
    );
  }
}

function openElection(election, now = new Date()) {
  requireStatus(election, 'draft', 'open');
  election.status = 'open';
  election.openedAt = now.toISOString();
  return election;
}

function closeElection(election, now = new Date()) {
  requireStatus(election, 'open', 'close');
  election.status = 'closed';
  election.closedAt = now.toISOString();
  return election;
}

function castBallot(election, { voterId, ranking } = {}, now = new Date()) {
  requireStatus(election, 'open', 'cast a ballot in');
  if (typeof voterId !== 'string' || !voterId.trim()) {
    throw new BallotError('VALIDATION', 'voterId must be a non-empty string');
  }
  const cleanRanking = validateRanking(ranking, election.candidates.map((c) => c.id));
  const voterHash = hashVoter(election.id, voterId.trim());
  if (election.ballots.some((b) => b.voterHash === voterHash)) {
    throw new BallotError('DUPLICATE_VOTER', 'this voter has already cast a ballot');
  }
  if (election.eligibleVoters !== null && election.ballots.length >= election.eligibleVoters) {
    throw new BallotError('ELECTION_FULL', 'ballot count has reached the eligible voter count');
  }
  const ballot = { voterHash, ranking: cleanRanking, castAt: now.toISOString() };
  election.ballots.push(ballot);
  return ballot;
}

function electionResults(election) {
  const result = tally(election.method, election.ballots, election.candidates);
  const nameOf = (id) => election.candidates.find((c) => c.id === id)?.name ?? id;
  return {
    electionId: election.id,
    title: election.title,
    status: election.status,
    ...result,
    winnerName: result.winner ? nameOf(result.winner) : null,
    turnout:
      election.eligibleVoters === null
        ? null
        : {
            eligible: election.eligibleVoters,
            cast: election.ballots.length,
            percent: Math.round((election.ballots.length / election.eligibleVoters) * 1000) / 10,
          },
  };
}

/** Public view: ballot count only, never individual ballots or voter hashes. */
function publicView(election) {
  const { ballots, ...rest } = election;
  return { ...rest, ballotCount: ballots.length };
}

module.exports = {
  slugify,
  normalizeCandidates,
  createElection,
  hashVoter,
  openElection,
  closeElection,
  castBallot,
  electionResults,
  publicView,
};
