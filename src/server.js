'use strict';

const http = require('node:http');
const { BallotError } = require('./tally');
const { publicView } = require('./election');

const MAX_BODY_BYTES = 64 * 1024;

const STATUS_BY_CODE = {
  VALIDATION: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INVALID_STATE: 409,
  DUPLICATE_VOTER: 409,
  ELECTION_FULL: 409,
  RESULTS_NOT_READY: 409,
  STORE_CORRUPT: 500,
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new BallotError('VALIDATION', `request body exceeds ${MAX_BODY_BYTES} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new BallotError('VALIDATION', 'request body must be valid JSON'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * HTTP API over a Store. Routes:
 *   GET  /health
 *   POST /elections                 create (draft)
 *   GET  /elections                 list
 *   GET  /elections/:id             public view (no ballots)
 *   POST /elections/:id/open
 *   POST /elections/:id/close
 *   POST /elections/:id/ballots     { voterId, ranking: [candidateId, ...] }
 *   GET  /elections/:id/results     closed only, unless ?preview=1
 *   GET  /elections/:id/audit
 *   GET  /audit/verify
 */
function createServer(store) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      const method = req.method;

      if (method === 'GET' && parts.length === 1 && parts[0] === 'health') {
        return sendJson(res, 200, { status: 'ok' });
      }
      if (method === 'GET' && parts.length === 2 && parts[0] === 'audit' && parts[1] === 'verify') {
        return sendJson(res, 200, store.verifyAudit());
      }
      if (parts[0] === 'elections' && parts.length === 1) {
        if (method === 'GET') return sendJson(res, 200, { elections: store.list() });
        if (method === 'POST') {
          const election = store.create(await readBody(req));
          return sendJson(res, 201, publicView(election));
        }
      }
      if (parts[0] === 'elections' && parts.length >= 2) {
        const id = parts[1];
        if (parts.length === 2 && method === 'GET') {
          return sendJson(res, 200, publicView(store.get(id)));
        }
        if (parts.length === 3 && method === 'POST' && parts[2] === 'open') {
          return sendJson(res, 200, publicView(store.open(id)));
        }
        if (parts.length === 3 && method === 'POST' && parts[2] === 'close') {
          return sendJson(res, 200, publicView(store.close(id)));
        }
        if (parts.length === 3 && method === 'POST' && parts[2] === 'ballots') {
          const body = await readBody(req);
          const ballot = store.cast(id, body);
          return sendJson(res, 201, { accepted: true, castAt: ballot.castAt });
        }
        if (parts.length === 3 && method === 'GET' && parts[2] === 'results') {
          const election = store.get(id);
          if (election.status !== 'closed' && url.searchParams.get('preview') !== '1') {
            throw new BallotError(
              'RESULTS_NOT_READY',
              'results are available after the election closes (or pass ?preview=1)',
            );
          }
          return sendJson(res, 200, store.results(id));
        }
        if (parts.length === 3 && method === 'GET' && parts[2] === 'audit') {
          return sendJson(res, 200, { entries: store.auditFor(id) });
        }
      }
      return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `no route for ${method} ${url.pathname}` } });
    } catch (err) {
      if (err instanceof BallotError) {
        return sendJson(res, STATUS_BY_CODE[err.code] ?? 400, { error: { code: err.code, message: err.message } });
      }
      return sendJson(res, 500, { error: { code: 'INTERNAL', message: 'internal server error' } });
    }
  });
}

module.exports = { createServer };
