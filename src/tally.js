'use strict';

/**
 * Tally engines for the three supported counting methods.
 *
 * A ballot is an ordered ranking of candidate ids, most preferred first.
 * Partial rankings are allowed: a voter may rank only some candidates.
 * All functions are pure and deterministic — the same ballots always
 * produce the same result, including tie handling.
 */

class BallotError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BallotError';
    this.code = code;
  }
}

function validateRanking(ranking, candidateIds) {
  if (!Array.isArray(ranking) || ranking.length === 0) {
    throw new BallotError('VALIDATION', 'ranking must be a non-empty array of candidate ids');
  }
  const known = candidateIds instanceof Set ? candidateIds : new Set(candidateIds);
  const seen = new Set();
  for (const id of ranking) {
    if (typeof id !== 'string' || !known.has(id)) {
      throw new BallotError('VALIDATION', `unknown candidate in ranking: ${String(id)}`);
    }
    if (seen.has(id)) {
      throw new BallotError('VALIDATION', `candidate ranked twice: ${id}`);
    }
    seen.add(id);
  }
  return [...ranking];
}

function zeroCounts(candidates) {
  const counts = {};
  for (const c of candidates) counts[c.id] = 0;
  return counts;
}

function winnersFromScores(scores) {
  let best = -Infinity;
  for (const value of Object.values(scores)) best = Math.max(best, value);
  const tied = Object.keys(scores).filter((id) => scores[id] === best).sort();
  return { winner: tied.length === 1 ? tied[0] : null, tied: tied.length === 1 ? [] : tied };
}

/** First-choice counting: the candidate ranked first most often wins. */
function tallyPlurality(ballots, candidates) {
  const counts = zeroCounts(candidates);
  for (const ballot of ballots) counts[ballot.ranking[0]] += 1;
  const { winner, tied } = ballots.length ? winnersFromScores(counts) : { winner: null, tied: [] };
  return { method: 'plurality', totalBallots: ballots.length, counts, winner, tied };
}

/**
 * Borda count: with n candidates, a first-place rank scores n-1 points,
 * second n-2, and so on. Unranked candidates score 0 from that ballot.
 */
function tallyBorda(ballots, candidates) {
  const scores = zeroCounts(candidates);
  const n = candidates.length;
  for (const ballot of ballots) {
    ballot.ranking.forEach((id, index) => {
      scores[id] += n - 1 - index;
    });
  }
  const { winner, tied } = ballots.length ? winnersFromScores(scores) : { winner: null, tied: [] };
  return { method: 'borda', totalBallots: ballots.length, scores, winner, tied };
}

/**
 * Pick which of the lowest-scoring candidates to eliminate.
 * Tie-break: look back through earlier rounds (most recent first) and
 * eliminate whoever had fewer votes in the first round where they differ;
 * if they were level in every round, eliminate the lexicographically
 * largest id. Arbitrary, but documented and reproducible.
 */
function pickElimination(lowest, rounds) {
  let pool = [...lowest];
  for (let r = rounds.length - 2; r >= 0 && pool.length > 1; r -= 1) {
    const counts = rounds[r].counts;
    const min = Math.min(...pool.map((id) => counts[id] ?? 0));
    const narrowed = pool.filter((id) => (counts[id] ?? 0) === min);
    if (narrowed.length < pool.length) pool = narrowed;
  }
  pool.sort();
  return pool[pool.length - 1];
}

/**
 * Instant-runoff voting: count first choices; if nobody holds a majority
 * of the ballots still in play, eliminate the lowest candidate and move
 * each of their ballots to its next ranked candidate still standing.
 * Ballots with no standing candidate left are exhausted and drop out of
 * the majority denominator. A final two-way tie is reported as a tie.
 */
function tallyIrv(ballots, candidates) {
  const standing = new Set(candidates.map((c) => c.id));
  const rounds = [];
  let winner = null;
  let tied = [];

  if (ballots.length === 0) {
    return { method: 'irv', totalBallots: 0, rounds, winner: null, tied: [] };
  }

  for (let round = 1; ; round += 1) {
    const counts = {};
    for (const id of standing) counts[id] = 0;
    let exhausted = 0;
    for (const ballot of ballots) {
      const choice = ballot.ranking.find((id) => standing.has(id));
      if (choice === undefined) exhausted += 1;
      else counts[choice] += 1;
    }
    const active = ballots.length - exhausted;
    const entry = { round, counts, active, exhausted, eliminated: null, winner: null };
    rounds.push(entry);

    const leader = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || (a < b ? -1 : 1))[0];
    if (active > 0 && counts[leader] > active / 2) {
      winner = leader;
      entry.winner = leader;
      break;
    }
    if (standing.size === 1) {
      winner = leader;
      entry.winner = leader;
      break;
    }
    if (standing.size === 2) {
      const [a, b] = [...standing];
      if (counts[a] === counts[b]) {
        tied = [a, b].sort();
        break;
      }
      winner = counts[a] > counts[b] ? a : b;
      entry.winner = winner;
      break;
    }
    if (active === 0) {
      tied = [...standing].sort();
      break;
    }

    const min = Math.min(...Object.values(counts));
    const lowest = Object.keys(counts).filter((id) => counts[id] === min);
    const eliminated = lowest.length === 1 ? lowest[0] : pickElimination(lowest, rounds);
    entry.eliminated = eliminated;
    standing.delete(eliminated);
  }

  return { method: 'irv', totalBallots: ballots.length, rounds, winner, tied };
}

const METHODS = {
  plurality: tallyPlurality,
  borda: tallyBorda,
  irv: tallyIrv,
};

function tally(method, ballots, candidates) {
  const fn = METHODS[method];
  if (!fn) throw new BallotError('VALIDATION', `unknown counting method: ${method}`);
  return fn(ballots, candidates);
}

module.exports = { BallotError, validateRanking, tallyPlurality, tallyBorda, tallyIrv, tally, METHODS };
