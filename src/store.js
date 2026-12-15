'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { BallotError } = require('./tally');
const electionModule = require('./election');

const GENESIS_HASH = '0'.repeat(64);

function auditHash(entry) {
  const { hash, ...unsigned } = entry;
  return crypto.createHash('sha256').update(entry.prevHash + JSON.stringify(unsigned)).digest('hex');
}

/**
 * JSON-file store with atomic writes (write temp file, then rename) and a
 * hash-chained audit log. Every state change appends an audit entry whose
 * hash covers the previous entry's hash, so editing or deleting history
 * breaks verification. Pass `null` as the path for an in-memory store.
 */
class Store {
  constructor(filePath = null) {
    this.filePath = filePath;
    this.data = { elections: {}, audit: [] };
    if (filePath && fs.existsSync(filePath)) {
      let parsed;
      try {
        parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      } catch (err) {
        throw new BallotError('STORE_CORRUPT', `cannot parse store file ${filePath}: ${err.message}`);
      }
      if (!parsed || typeof parsed !== 'object' || typeof parsed.elections !== 'object' || !Array.isArray(parsed.audit)) {
        throw new BallotError('STORE_CORRUPT', `store file ${filePath} has an unexpected shape`);
      }
      this.data = parsed;
    }
  }

  save() {
    if (!this.filePath) return;
    const dir = path.dirname(path.resolve(this.filePath));
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2) + '\n');
    fs.renameSync(tmp, this.filePath);
  }

  appendAudit(type, electionId, details = {}) {
    const prev = this.data.audit[this.data.audit.length - 1];
    const entry = {
      seq: this.data.audit.length + 1,
      at: new Date().toISOString(),
      type,
      electionId,
      details,
      prevHash: prev ? prev.hash : GENESIS_HASH,
    };
    entry.hash = auditHash(entry);
    this.data.audit.push(entry);
    return entry;
  }

  verifyAudit() {
    let prevHash = GENESIS_HASH;
    for (const entry of this.data.audit) {
      if (entry.prevHash !== prevHash) return { valid: false, brokenAtSeq: entry.seq };
      if (auditHash(entry) !== entry.hash) return { valid: false, brokenAtSeq: entry.seq };
      prevHash = entry.hash;
    }
    return { valid: true, entries: this.data.audit.length };
  }

  create(input) {
    const election = electionModule.createElection(input);
    if (this.data.elections[election.id]) {
      throw new BallotError('CONFLICT', `election already exists: ${election.id}`);
    }
    this.data.elections[election.id] = election;
    this.appendAudit('election_created', election.id, {
      title: election.title,
      method: election.method,
      candidates: election.candidates.map((c) => c.id),
    });
    this.save();
    return election;
  }

  get(id) {
    const election = this.data.elections[id];
    if (!election) throw new BallotError('NOT_FOUND', `no such election: ${id}`);
    return election;
  }

  list() {
    return Object.values(this.data.elections).map(electionModule.publicView);
  }

  open(id) {
    const election = electionModule.openElection(this.get(id));
    this.appendAudit('election_opened', id, {});
    this.save();
    return election;
  }

  close(id) {
    const election = electionModule.closeElection(this.get(id));
    this.appendAudit('election_closed', id, { ballotCount: election.ballots.length });
    this.save();
    return election;
  }

  cast(id, ballotInput) {
    const election = this.get(id);
    const ballot = electionModule.castBallot(election, ballotInput);
    this.appendAudit('ballot_cast', id, { voterHash: ballot.voterHash });
    this.save();
    return ballot;
  }

  results(id) {
    return electionModule.electionResults(this.get(id));
  }

  auditFor(id) {
    this.get(id);
    return this.data.audit.filter((entry) => entry.electionId === id);
  }
}

module.exports = { Store, GENESIS_HASH, auditHash };
