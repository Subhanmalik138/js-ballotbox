# BallotBox

A ranked-choice election engine in plain Node.js — instant-runoff (IRV),
Borda and plurality counting, with a hash-chained audit log, an HTTP API
and a CLI. Zero dependencies.

Most "voting app" demos stop at first-past-the-post counters. BallotBox
models the parts that make real ranked elections interesting: partial
rankings, ballot transfers, exhausted ballots, deterministic tie-breaking,
one-ballot-per-voter enforcement, turnout against an eligible roll, and an
audit trail you can verify after the fact.

## Quick start

```sh
node src/cli.js demo
```

```
Best programming language (irv, 9 ballots)
  round 1: ada=4 ben=3 cid=2 (exhausted 0) -> eliminate cid
  round 2: ada=4 ben=5 (exhausted 0) -> winner ben
Winner: Ben (ben)
Turnout: 9/12 (75%)
```

Ada leads on first choices, but Cid's voters prefer Ben — so the transfer
flips the result. That is the whole point of ranked-choice counting.

## Run an election from the CLI

```sh
node src/cli.js create --id lunch --title "Team lunch" \
  --candidates "Pizza,Sushi,Tacos" --method irv --eligible 12
node src/cli.js open lunch
node src/cli.js cast lunch --voter alice --ranking pizza,tacos,sushi
node src/cli.js cast lunch --voter bob   --ranking sushi,tacos
node src/cli.js close lunch
node src/cli.js results lunch          # add --json anywhere for JSON
node src/cli.js audit lunch            # hash-chained event log
node src/cli.js verify                 # re-check the whole chain
```

State lives in `ballotbox.json` by default (`--db <path>` to change it).
Exit codes: `0` ok, `1` error, `2` usage.

## HTTP API

```sh
node src/cli.js serve --port 3000
```

| Route | Description |
|---|---|
| `GET /health` | Liveness check |
| `POST /elections` | Create an election (starts as `draft`) |
| `GET /elections` | List elections (public views, no ballots) |
| `GET /elections/:id` | One election's public view |
| `POST /elections/:id/open` | Open voting |
| `POST /elections/:id/ballots` | Cast `{ voterId, ranking: [candidateId, ...] }` |
| `POST /elections/:id/close` | Close voting |
| `GET /elections/:id/results` | Results (closed only, or `?preview=1`) |
| `GET /elections/:id/audit` | Audit entries for the election |
| `GET /audit/verify` | Verify the audit hash chain |

Errors are JSON with a stable code: `{ "error": { "code": "DUPLICATE_VOTER", "message": "..." } }`
mapped to 400/404/409 as appropriate.

## Counting methods

- **IRV (instant-runoff)** — count first choices; without a majority of
  ballots still in play, eliminate the lowest candidate and transfer each
  of their ballots to its next ranked candidate still standing. Ballots
  whose ranked candidates are all eliminated are *exhausted* and leave
  the majority denominator. Results include every round.
- **Borda** — with *n* candidates, first place scores *n−1*, second
  *n−2*, and so on; unranked candidates score 0 from that ballot.
- **Plurality** — first choices only, for comparison.

Partial rankings are allowed in all methods. Ties are reported as ties,
never silently broken — with one documented exception: when IRV must
eliminate one of several candidates tied for last, it looks back through
earlier rounds (whoever had fewer votes in the first round where they
differ goes), and if they were level in every round, the
lexicographically largest id is eliminated. Arbitrary, but reproducible:
the same ballots always produce the same result.

## Design decisions

- **Pure tally core.** `src/tally.js` knows nothing about storage or
  HTTP; it takes ballots and candidates and returns rounds and a winner.
  That is what makes the counting rules unit-testable against
  hand-computed elections.
- **Voter ids are never stored.** Only `sha256(electionId:voterId)` is
  kept, which enforces one ballot per voter without writing the roll to
  disk, and scopes the hash so the same voter hashes differently in
  different elections. Be clear about the limit: this is pseudonymity,
  not a secret ballot — anyone who knows a voter id can recompute its
  hash and find that ballot. A real secret ballot needs a registrar with
  blind signatures or a mixnet; that is out of scope for a counting
  engine, and pretending otherwise would be worse than saying so.
- **Hash-chained audit log.** Every create/open/cast/close appends an
  entry whose SHA-256 covers the previous entry's hash. Editing or
  deleting history breaks `verify`. Ballot entries record the voter
  hash, never the ranking, so the log proves *that* ballots were cast
  without publishing *how* anyone voted.
- **Atomic JSON store.** Writes go to a temp file and rename over the
  store, so a crash mid-write cannot truncate the election. A corrupt
  store file fails loudly instead of silently resetting to empty.
- **Results stay hidden until close** (HTTP 409, unless `?preview=1`),
  so early tallies cannot bandwagon later voters.

## Project layout

```
src/
  tally.js     counting methods + ranking validation (pure)
  election.js  election lifecycle, ballot casting, results, public view
  store.js     atomic JSON store + hash-chained audit log
  server.js    HTTP API over a store
  cli.js       command-line interface (demo, create, cast, results, ...)
  index.js     library exports
tests/         node:test suites for each layer
```

## Tests

```sh
npm test
```

Covers hand-computed IRV transfers and exhausted ballots, Borda vs
plurality divergence, lifecycle and duplicate-voter rules, audit-chain
tamper detection, store persistence across reloads, the full HTTP flow,
and CLI round-trips through a real db file.

## Tech stack

Node.js ≥ 18, standard library only (`node:http`, `node:crypto`,
`node:test`). No dependencies to install.

## License

MIT
