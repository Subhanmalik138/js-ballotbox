#!/usr/bin/env node
'use strict';

const { Store } = require('./store');
const { createServer } = require('./server');
const { publicView } = require('./election');
const { BallotError } = require('./tally');

const USAGE = `ballotbox — ranked-choice elections (IRV, Borda, plurality)

Usage:
  ballotbox demo [--json]
  ballotbox create --title <title> --candidates <a,b,c> [--method irv|borda|plurality] [--eligible <n>] [--id <id>]
  ballotbox list
  ballotbox show <election-id>
  ballotbox open <election-id>
  ballotbox close <election-id>
  ballotbox cast <election-id> --voter <voter-id> --ranking <id,id,...>
  ballotbox results <election-id>
  ballotbox audit <election-id>
  ballotbox verify
  ballotbox serve [--port <n>]

Global flags:
  --db <path>   store file (default: ballotbox.json)
  --json        machine-readable output

Exit codes: 0 ok, 1 error, 2 usage.`;

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (key === 'json' || key === 'help') flags[key] = true;
      else {
        if (i + 1 >= argv.length) throw new BallotError('VALIDATION', `--${key} needs a value`);
        flags[key] = argv[i + 1];
        i += 1;
      }
    } else positional.push(arg);
  }
  return { positional, flags };
}

function print(flags, value, human) {
  if (flags.json) console.log(JSON.stringify(value, null, 2));
  else console.log(human);
}

function formatResults(result) {
  const lines = [
    `${result.title} (${result.method}, ${result.totalBallots} ballots)`,
  ];
  if (result.rounds) {
    for (const round of result.rounds) {
      const counts = Object.entries(round.counts)
        .map(([id, n]) => `${id}=${n}`)
        .join(' ');
      let note = '';
      if (round.eliminated) note = ` -> eliminate ${round.eliminated}`;
      if (round.winner) note = ` -> winner ${round.winner}`;
      lines.push(`  round ${round.round}: ${counts} (exhausted ${round.exhausted})${note}`);
    }
  } else {
    const scores = result.counts ?? result.scores;
    for (const [id, n] of Object.entries(scores)) lines.push(`  ${id}: ${n}`);
  }
  if (result.winner) lines.push(`Winner: ${result.winnerName} (${result.winner})`);
  else if (result.tied.length) lines.push(`Tie between: ${result.tied.join(', ')}`);
  else lines.push('No winner (no ballots cast)');
  if (result.turnout) {
    lines.push(`Turnout: ${result.turnout.cast}/${result.turnout.eligible} (${result.turnout.percent}%)`);
  }
  return lines.join('\n');
}

function runDemo(flags) {
  const store = new Store(null);
  const election = store.create({
    id: 'demo',
    title: 'Best programming language',
    candidates: ['Ada', 'Ben', 'Cid'],
    method: 'irv',
    eligibleVoters: 12,
  });
  store.open(election.id);
  // Ada leads on first choices, but Cid's voters prefer Ben, so the
  // transfer in round 2 flips the result — the classic IRV story.
  const ballots = [
    ...Array(4).fill(['ada', 'cid', 'ben']),
    ...Array(3).fill(['ben', 'cid', 'ada']),
    ...Array(2).fill(['cid', 'ben', 'ada']),
  ];
  ballots.forEach((ranking, i) => store.cast(election.id, { voterId: `voter-${i + 1}`, ranking }));
  store.close(election.id);
  const result = store.results(election.id);
  print(flags, result, formatResults(result));
  return 0;
}

async function main(argv) {
  const { positional, flags } = parseArgs(argv);
  const [command, arg] = positional;
  if (!command || command === 'help' || flags.help) {
    console.log(USAGE);
    return command ? 0 : 2;
  }
  if (command === 'demo') return runDemo(flags);

  const store = new Store(flags.db ?? 'ballotbox.json');
  switch (command) {
    case 'create': {
      if (!flags.title || !flags.candidates) {
        console.error('create needs --title and --candidates');
        return 2;
      }
      const election = store.create({
        id: flags.id,
        title: flags.title,
        candidates: flags.candidates.split(',').map((s) => s.trim()).filter(Boolean),
        method: flags.method ?? 'irv',
        eligibleVoters: flags.eligible ? Number(flags.eligible) : null,
      });
      print(flags, publicView(election), `Created ${election.id}: ${election.title} (${election.method}, draft)`);
      return 0;
    }
    case 'list': {
      const elections = store.list();
      print(
        flags,
        { elections },
        elections.length
          ? elections.map((e) => `${e.id}  ${e.status.padEnd(6)}  ${e.ballotCount} ballots  ${e.title}`).join('\n')
          : 'No elections yet.',
      );
      return 0;
    }
    case 'show': {
      const view = publicView(store.get(arg));
      print(flags, view, JSON.stringify(view, null, 2));
      return 0;
    }
    case 'open':
      print(flags, publicView(store.open(arg)), `Opened ${arg}`);
      return 0;
    case 'close':
      print(flags, publicView(store.close(arg)), `Closed ${arg}`);
      return 0;
    case 'cast': {
      if (!flags.voter || !flags.ranking) {
        console.error('cast needs --voter and --ranking');
        return 2;
      }
      store.cast(arg, { voterId: flags.voter, ranking: flags.ranking.split(',').map((s) => s.trim()) });
      print(flags, { accepted: true }, 'Ballot accepted.');
      return 0;
    }
    case 'results': {
      const result = store.results(arg);
      print(flags, result, formatResults(result));
      return 0;
    }
    case 'audit': {
      const entries = store.auditFor(arg);
      print(
        flags,
        { entries },
        entries.map((e) => `#${e.seq} ${e.at} ${e.type} ${e.hash.slice(0, 12)}…`).join('\n') || 'No audit entries.',
      );
      return 0;
    }
    case 'verify': {
      const outcome = store.verifyAudit();
      print(flags, outcome, outcome.valid ? `Audit chain valid (${outcome.entries} entries).` : `Audit chain BROKEN at seq ${outcome.brokenAtSeq}.`);
      return outcome.valid ? 0 : 1;
    }
    case 'serve': {
      const port = Number(flags.port ?? 3000);
      const server = createServer(store);
      await new Promise((resolve) => server.listen(port, resolve));
      console.log(`ballotbox listening on http://localhost:${port}`);
      return new Promise(() => {}); // serve until killed
    }
    default:
      console.error(`unknown command: ${command}\n\n${USAGE}`);
      return 2;
  }
}

if (require.main === module) {
  main(process.argv.slice(2))
    .then((code) => {
      if (typeof code === 'number') process.exitCode = code;
    })
    .catch((err) => {
      if (err instanceof BallotError) console.error(`error [${err.code}]: ${err.message}`);
      else console.error(`error: ${err.message}`);
      process.exitCode = 1;
    });
}

module.exports = { main, parseArgs, formatResults, USAGE };
