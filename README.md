<p align="center">
  <img src="public/favicon.svg" alt="" width="72">
</p>

<h1 align="center">Raft Consensus</h1>

<p align="center">A Raft cluster you can crash and partition, drawn message by message.</p>

<p align="center">
  <a href="https://himeshahuja.github.io/raft-consensus/"><img src="https://img.shields.io/badge/live_demo-open-CDEB3B?style=flat-square&labelColor=1F3D2B" alt="Live demo"></a>
  <img src="https://img.shields.io/badge/React-1F3D2B?style=flat-square" alt="React">
  <img src="https://img.shields.io/badge/TypeScript-1F3D2B?style=flat-square" alt="TypeScript">
  <img src="https://img.shields.io/badge/tests-chaos_tested-3A6B4A?style=flat-square" alt="Chaos tested with Vitest">
</p>

<p align="center">
  <img src="docs/demo.gif" alt="The leader of a five-server cluster is crashed, its followers' election timers run down, and a new leader is elected in the next term" width="100%">
</p>

## Usage

- **Client request** adds an entry at the leader. Watch it replicate and commit once a majority has it.
- **Click a server** to crash or restart it, cut it off from the network, or make it start an election.
- **3 / 5 / 7** switches the cluster size; **Speed** and **Pause** control the simulation.
- The leader is filled in spark. Each server shows its role, term and election timer (the arc around it). Votes travel as moss dots, heartbeats and entries as ink dots.
- **Logs** shows every server's log: filled entries are committed, outlined ones are not yet. The last column is the key/value state each server reaches by applying its committed entries.

## Implementation

The core of the Raft paper (Ongaro and Ousterhout, *In Search of an Understandable Consensus Algorithm*, 2014), in simulated time (`src/sim/raft.ts`):

- **Elections:** randomised election timeouts, RequestVote with the "log at least as up to date" check, one vote per term.
- **Replication:** AppendEntries with the log-matching check, conflict truncation, batching and a back-off hint.
- **Commitment:** by majority, and only for entries from the leader's current term (§5.4.2).
- **Crashes:** a crashed server keeps its term, vote and log (as if on disk) and loses its commit index.
- **Partitions:** a cut-off server's messages are dropped, so an old leader can keep accepting writes it can never commit.
- **Rendering:** the canvas (`src/view/draw.ts`) reads its colours from the design tokens, so the cluster, the panel and the logs share one palette.

Not modelled: membership changes, log compaction and snapshots, and client retries.

### Checked

A chaos test runs clusters of 3, 5 and 7 servers through a minute of random crashes, restarts, network cuts and client writes, checking Raft's safety properties after every 10 ms step:

- election safety (one leader per term)
- log matching
- state machine safety (no two servers commit different entries at the same index)
- leader completeness (later leaders hold every committed entry)

It passes only with no violations, and only if the clusters elect one leader and converge on the same committed log once healed.

## Development

```sh
npm install
npm run dev     # local dev server
npm test        # the chaos test
npm run build   # type check, then a production build in dist/
```

| Path | What it holds |
| --- | --- |
| `src/sim/raft.ts` | the cluster, in simulated time |
| `src/view/draw.ts` | draws the servers and messages on a canvas |
| `src/components/Panel.tsx` | stats, event feed and the log grid |
| `src/App.tsx` | controls, the server menu and the animation loop |
| `src/design/` | the Cardstock & Forest components |

Every push to `main` runs the tests, builds the site and publishes it to GitHub Pages.
