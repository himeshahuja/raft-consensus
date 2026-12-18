import type { Cluster } from '../sim/raft';

const fmtTime = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

export function currentLeader(cluster: Cluster) {
  const leaders = cluster.nodes.filter((n) => n.alive && n.role === 'leader' && !n.isolated);
  return leaders.sort((a, b) => b.term - a.term)[0] ?? null;
}

export function Stats({ cluster }: { cluster: Cluster }) {
  const alive = cluster.nodes.filter((n) => n.alive);
  const leader = currentLeader(cluster);
  return (
    <dl className="stats">
      <div><dt>Term</dt><dd>{Math.max(0, ...alive.map((n) => n.term))}</dd></div>
      <div><dt>Leader</dt><dd>{leader ? leader.name : 'None'}</dd></div>
      <div><dt>Committed</dt><dd>{leader ? leader.commitIndex : Math.max(0, ...alive.map((n) => n.commitIndex))}</dd></div>
      <div><dt>In flight</dt><dd>{cluster.messages.filter((m) => m.state === 'flying').length}</dd></div>
    </dl>
  );
}

export function Feed({ cluster }: { cluster: Cluster }) {
  return (
    <ol className="feed" aria-live="polite">
      {cluster.events.slice(0, 40).map((e, i) => (
        <li key={`${e.t}-${i}-${e.text}`}><time>{fmtTime(e.t)}</time><span className={`k-${e.kind}`}>{e.text}</span></li>
      ))}
    </ol>
  );
}

export function Logs({ cluster }: { cluster: Cluster }) {
  const cols = Math.max(10, ...cluster.nodes.map((n) => n.log.length));
  return (
    <table>
      <thead>
        <tr><th></th>{Array.from({ length: cols }, (_, i) => <th key={i}>{i + 1}</th>)}<th>State</th></tr>
      </thead>
      <tbody>
        {cluster.nodes.map((n) => {
          const cls = !n.alive ? 'is-down' : n.role === 'leader' ? 'is-leader' : '';
          const kv = Object.entries(cluster.state(n)).sort();
          return (
            <tr key={n.id}>
              <th className={`node ${cls}`} scope="row">{n.name}</th>
              {Array.from({ length: cols }, (_, i) => {
                const e = n.log[i];
                if (!e) return <td key={i} className="cell is-empty" />;
                return <td key={i} className={`cell ${i < n.commitIndex ? 'is-committed' : 'is-pending'}`}>{e.term}</td>;
              })}
              <td className="kv">
                {kv.length ? kv.map(([k, v], i) => <span key={k}>{i > 0 && '  '}{k} = <b>{v}</b></span>) : '–'}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
