import { useEffect, useReducer, useRef, useState } from 'react';
import { Cluster, type Node } from './sim/raft';
import { type Size, draw, layout, readColors } from './view/draw';
import { Feed, Logs, Stats, currentLeader } from './components/Panel';

const SPEEDS = [0.25, 0.5, 1, 2, 4];

interface Menu { node: Node; left: number; top: number }

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const cluster = useRef(new Cluster(5));
  const sim = useRef({ running: true, speed: 1, autopilot: true, nextAuto: 4000 });
  const size = useRef<Size>({ w: 0, h: 0, dpr: 1 });
  const [clusterSize, setClusterSize] = useState(5);
  const [running, setRunning] = useState(true);
  const [speedIndex, setSpeedIndex] = useState(2);
  const [menu, setMenu] = useState<Menu | null>(null);
  // The panel and logs redraw a few times a second; the canvas every frame.
  const [, tick] = useReducer((x: number) => x + 1, 0);

  sim.current.running = running;
  sim.current.speed = SPEEDS[speedIndex];

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext('2d')!;
    let colors = readColors();
    const resize = () => {
      const rect = c.getBoundingClientRect();
      size.current = { w: rect.width, h: rect.height, dpr: Math.min(window.devicePixelRatio || 1, 2) };
      c.width = Math.round(size.current.w * size.current.dpr);
      c.height = Math.round(size.current.h * size.current.dpr);
      ctx.setTransform(size.current.dpr, 0, 0, size.current.dpr, 0, 0);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(c);
    resize();
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => { colors = readColors(); };
    scheme.addEventListener('change', onScheme);
    document.fonts.ready.then(onScheme);

    let last = performance.now();
    let panelAt = 0;
    let raf = 0;
    const frame = (t: number) => {
      const dt = Math.min(64, t - last);
      last = t;
      const s = sim.current;
      const cl = cluster.current;
      if (s.running) {
        let left = dt * s.speed;
        while (left > 0) {
          const d = Math.min(20, left);
          cl.step(d);
          left -= d;
        }
        // Client requests arrive on their own until the user takes over.
        if (s.autopilot && cl.now >= s.nextAuto) {
          if (currentLeader(cl)) cl.clientRequest();
          s.nextAuto = cl.now + 3500;
        }
      }
      draw(ctx, cl, size.current, colors);
      if (t - panelAt > 120) { panelAt = t; tick(); }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      scheme.removeEventListener('change', onScheme);
    };
  }, []);

  // Escape, or a press anywhere else, closes the server menu.
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as globalThis.Node) && e.target !== canvas.current) setMenu(null);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [menu]);

  // Keep the menu inside the stage once its size is known.
  useEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    const stage = canvas.current!.getBoundingClientRect();
    el.style.left = `${Math.min(stage.width - el.offsetWidth - 8, Math.max(8, menu.left + 16))}px`;
    el.style.top = `${Math.min(stage.height - el.offsetHeight - 8, Math.max(8, menu.top - el.offsetHeight / 2))}px`;
  }, [menu]);

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvas.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { pos, r } = layout(cluster.current, size.current);
    const hit = pos.findIndex((p) => Math.hypot(p.x - x, p.y - y) <= r + 12);
    if (hit < 0) { setMenu(null); return; }
    sim.current.autopilot = false;
    setMenu({ node: cluster.current.nodes[hit], left: pos[hit].x, top: pos[hit].y });
  };

  const act = (fn: (cl: Cluster, n: Node) => void) => {
    if (!menu) return;
    fn(cluster.current, menu.node);
    setMenu(null);
    tick();
  };

  const cl = cluster.current;

  return (
    <>
      <header className="bar">
        <div>
          <h1>Raft</h1>
          <p className="sub">How a cluster of servers agrees on one log, even when some crash or the network splits.</p>
        </div>
        <a className="code-link" href="https://github.com/himeshahuja/raft-consensus" target="_blank" rel="noreferrer">Code</a>
      </header>

      <main className="layout">
        <section className="stage" aria-label="Cluster">
          <canvas ref={canvas} className="cluster" role="img" aria-label="The servers in the cluster and the messages between them" onClick={onCanvasClick} />
          {menu && (
            <div className="menu" ref={menuRef}>
              <p className="menu__title">{menu.node.name} · {menu.node.alive ? menu.node.role : 'crashed'}</p>
              <button type="button" onClick={() => act((c, n) => (n.alive ? c.crash(n) : c.restart(n)))}>
                {menu.node.alive ? 'Crash' : 'Restart'}
              </button>
              <button type="button" onClick={() => act((c, n) => c.setIsolated(n, !n.isolated))}>
                {menu.node.isolated ? 'Reconnect to network' : 'Cut off from network'}
              </button>
              <button
                type="button"
                disabled={!menu.node.alive || menu.node.role === 'leader'}
                onClick={() => act((c, n) => c.timeoutNow(n))}
              >
                Start an election
              </button>
            </div>
          )}
          <ul className="legend" aria-label="Legend">
            <li><i className="sw sw--leader" />Leader</li>
            <li><i className="sw sw--candidate" />Candidate</li>
            <li><i className="sw sw--follower" />Follower</li>
            <li><i className="sw sw--down" />Crashed</li>
            <li><i className="dot dot--vote" />Votes</li>
            <li><i className="dot dot--append" />Heartbeats and entries</li>
          </ul>
        </section>

        <aside className="panel">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => { sim.current.autopilot = false; cl.clientRequest(); tick(); }}
          >
            Client request
          </button>

          <div className="row">
            <button type="button" className="btn play" aria-label={running ? 'Pause' : 'Play'} onClick={() => setRunning((r) => !r)}>
              {running ? 'Pause' : 'Play'}
            </button>
            <div className="segmented" role="group" aria-label="Cluster size">
              {[3, 5, 7].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={clusterSize === n ? 'is-on' : ''}
                  onClick={() => {
                    cluster.current = new Cluster(n);
                    sim.current.nextAuto = 4000;
                    setClusterSize(n);
                    setMenu(null);
                  }}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <label className="speed">
            <span>Speed <b>{SPEEDS[speedIndex]}×</b></span>
            <input
              type="range" min="0" max="4" step="1" value={speedIndex} aria-label="Simulation speed"
              onChange={(e) => setSpeedIndex(Number(e.target.value))}
            />
          </label>

          <Stats cluster={cl} />
          <Feed cluster={cl} />
        </aside>

        <section className="logs" aria-labelledby="logs-title">
          <h2 id="logs-title">Logs</h2>
          <div className="logs__scroll"><Logs cluster={cl} /></div>
        </section>
      </main>
    </>
  );
}
