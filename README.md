# Raft, live

A Raft consensus cluster running in the browser. Every message is drawn in flight, and any server can be crashed, restarted or cut off from the network.

**Try it:** https://himeshahuja.github.io/raft-consensus/

![A cut-off leader still believes it leads term 2 while the rest of the cluster has elected a new leader in term 4](docs/screenshot.jpg)

## What you can do

- **Client request** adds an entry at the leader. Watch it replicate and commit once a majority has it.
- Click a server to **crash** or **restart** it, **cut it off** from the network, or make it **start an election**.
- Switch between 3, 5 and 7 servers, change the speed, or pause.

Each server shows its role, term and election timer (the arc around it). The log grid shows every server's log: filled entries are committed, outlined ones are not yet. The last column is the key/value state each server reaches by applying its committed entries.

## What it implements

The core of the Raft paper (Ongaro and Ousterhout, *In Search of an Understandable Consensus Algorithm*, 2014), in simulated time (`js/raft.js`):

- Randomised election timeouts, RequestVote with the "log at least as up to date" check, one vote per term.
- AppendEntries with the log-matching check, conflict truncation, batching and a back-off hint.
- Commitment by majority, only for entries from the leader's current term (§5.4.2).
- Crashes keep the term, vote and log (as if on disk) and lose the commit index.
- A cut-off server's messages are dropped, so an old leader can keep accepting writes it can never commit.

Not modelled: membership changes, log compaction and snapshots, and client retries.

## Checked

A chaos test runs 300 clusters of 3, 5 and 7 servers through a minute of random crashes, restarts, network cuts and client writes, checking Raft's safety properties after every 10 ms step:

- election safety (one leader per term)
- log matching
- state machine safety (no two servers commit different entries at the same index)
- leader completeness (later leaders hold every committed entry)

Result: 0 violations, and after healing every run elected one leader and converged to the same committed log.

Run it with `node tests/chaos.mjs`.

No build step. To run locally:

```sh
python3 -m http.server 8000
```
