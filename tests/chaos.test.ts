import { expect, it } from 'vitest';
import { Cluster, type Entry } from '../src/sim/raft';

// Random crashes, restarts, partitions and client requests for a minute of
// simulated time, then 40 seconds of calm. Checks Raft's safety properties the
// whole way through, and that the healed cluster converges.

const same = (a: Entry, b: Entry) => a.term === b.term && a.key === b.key && a.value === b.value;

it('stays safe under chaos and converges once healed', () => {
  const failures: string[] = [];
  const fail = (msg: string) => { if (failures.length < 10) failures.push(msg); };
  const runs = 60;
  let liveOk = 0;

  for (let run = 0; run < runs; run++) {
    const size = [3, 5, 7][run % 3];
    const c = new Cluster(size);
    const leaderOfTerm = new Map<number, number>();
    const committed: Entry[] = [];
    const committedInTerm: number[] = [];
    const chaosUntil = 60000;
    for (let t = 0; t < chaosUntil + 40000; t += 10) {
      if (t < chaosUntil) {
        const r = Math.random();
        if (r < 0.0015) { const n = c.nodes[Math.floor(Math.random() * size)]; n.alive ? c.crash(n) : c.restart(n); }
        else if (r < 0.003) { const n = c.nodes[Math.floor(Math.random() * size)]; c.setIsolated(n, !n.isolated); }
        else if (r < 0.008) c.clientRequest();
      } else if (t === chaosUntil) {
        for (const n of c.nodes) { if (!n.alive) c.restart(n); if (n.isolated) c.setIsolated(n, false); }
      } else if (t < chaosUntil + 35000 && t % 2000 === 0) c.clientRequest();
      c.step(10);

      for (const n of c.nodes) {
        if (n.role === 'leader') {
          // Election safety: one leader per term.
          const prev = leaderOfTerm.get(n.term);
          if (prev !== undefined && prev !== n.id) fail(`two leaders in term ${n.term}`);
          leaderOfTerm.set(n.term, n.id);
          // Leader completeness: a leader of a later term holds every committed entry.
          for (let i = 0; i < committed.length; i++) {
            if (n.term > committedInTerm[i] && (!n.log[i] || !same(n.log[i], committed[i]))) {
              fail(`leader ${n.name} term ${n.term} missing entry ${i + 1}`);
              break;
            }
          }
        }
        // State machine safety: no two servers commit different entries at one index.
        for (let i = 0; i < n.commitIndex; i++) {
          if (i < committed.length) {
            if (!same(n.log[i], committed[i])) { fail(`${n.name} committed a different entry at ${i + 1}`); break; }
          } else { committed.push({ ...n.log[i] }); committedInTerm.push(n.term); }
        }
      }
      // Log matching, sampled.
      if (t % 500 === 0) {
        for (const a of c.nodes) for (const b of c.nodes) {
          if (a.id >= b.id) continue;
          const len = Math.min(a.log.length, b.log.length);
          for (let i = len - 1; i >= 0; i--) {
            if (a.log[i].term !== b.log[i].term) continue;
            for (let j = 0; j <= i; j++) if (!same(a.log[j], b.log[j])) { fail(`log matching broken at ${j + 1}`); break; }
            break;
          }
        }
      }
    }
    const leaders = c.nodes.filter((n) => n.role === 'leader');
    const maxLen = Math.max(...c.nodes.map((n) => n.commitIndex));
    if (leaders.length === 1 && c.nodes.every((n) => n.commitIndex === maxLen && n.commitIndex === committed.length)) liveOk++;
  }

  expect(failures).toEqual([]);
  expect(liveOk).toBeGreaterThanOrEqual(runs * 0.95);
}, 120000);
