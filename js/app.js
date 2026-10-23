import { Cluster } from './raft.js';

const SPEEDS = [0.25, 0.5, 1, 2, 4];
const $ = (id) => document.getElementById(id);

const canvas = $('cluster');
const ctx = canvas.getContext('2d');
const menu = $('menu');

let cluster = new Cluster(5);
let running = true;
let speed = 1;
let autopilot = true; // sends client requests until the user takes over
let nextAuto = 4000;
let menuNode = null;
let colors = readColors();
let size = { w: 0, h: 0, dpr: 1 };

function readColors() {
  const s = getComputedStyle(document.documentElement);
  const v = (n) => s.getPropertyValue(n).trim();
  return {
    surface: v('--surface'), border: v('--border'), ink: v('--ink'), muted: v('--muted'),
    faint: v('--faint'), accent: v('--accent'), vote: v('--vote'), down: v('--down'), ground: v('--ground'),
  };
}

// --- Geometry -----------------------------------------------------------------

function resize() {
  const rect = canvas.getBoundingClientRect();
  size = { w: rect.width, h: rect.height, dpr: Math.min(window.devicePixelRatio || 1, 2) };
  canvas.width = Math.round(size.w * size.dpr);
  canvas.height = Math.round(size.h * size.dpr);
  ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
}

function layout() {
  const cx = size.w / 2;
  const cy = size.h * 0.46;
  const R = Math.min(size.w * 0.36, size.h * 0.33);
  const r = Math.max(24, Math.min(40, R * 0.2));
  const pos = cluster.nodes.map((n, i) => {
    const a = -Math.PI / 2 + (i / cluster.size) * Math.PI * 2;
    return { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) };
  });
  return { pos, r };
}

// --- Drawing -------------------------------------------------------------------

function draw() {
  const { pos, r } = layout();
  const c = colors;
  const now = cluster.now;
  ctx.clearRect(0, 0, size.w, size.h);

  // The network: a faint line between every pair, dashed red to a cut-off server.
  for (let i = 0; i < cluster.size; i++) {
    for (let j = i + 1; j < cluster.size; j++) {
      const cut = cluster.nodes[i].isolated || cluster.nodes[j].isolated;
      ctx.beginPath();
      ctx.moveTo(pos[i].x, pos[i].y);
      ctx.lineTo(pos[j].x, pos[j].y);
      ctx.strokeStyle = cut ? c.down : c.border;
      ctx.globalAlpha = cut ? 0.35 : 1;
      ctx.setLineDash(cut ? [4, 6] : []);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  // Messages in flight.
  for (const m of cluster.messages) {
    const a = pos[m.from];
    const b = pos[m.to];
    const at = m.state === 'dropped' ? m.droppedAt : now;
    const t = Math.min(1, Math.max(0, (at - m.sentAt) / (m.arriveAt - m.sentAt)));
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    if (m.state === 'dropped') {
      const fade = Math.max(0, (m.fadeUntil - now) / 500);
      ctx.globalAlpha = fade;
      ctx.strokeStyle = c.down;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - 5, y - 5); ctx.lineTo(x + 5, y + 5);
      ctx.moveTo(x + 5, y - 5); ctx.lineTo(x - 5, y + 5);
      ctx.stroke();
      ctx.globalAlpha = 1;
      continue;
    }
    const isVote = m.type === 'RequestVote' || m.type === 'Vote';
    const isReply = m.type === 'Vote' || m.type === 'AppendReply';
    const entries = m.type === 'AppendEntries' ? m.body.entries.length : 0;
    const rad = isReply ? 3 : 4 + Math.min(4, entries) * 1.2;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    if (isReply) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = isVote ? c.vote : c.ink;
      ctx.stroke();
      if (m.type === 'Vote' && m.body.granted) { ctx.fillStyle = c.vote; ctx.fill(); }
    } else {
      ctx.fillStyle = isVote ? c.vote : c.ink;
      ctx.fill();
    }
  }

  // Servers.
  cluster.nodes.forEach((n, i) => {
    const { x, y } = pos[i];

    // Election timer: the arc runs down until this server stands for election.
    if (n.alive && n.role !== 'leader') {
      const left = Math.max(0, Math.min(1, (n.deadline - now) / n.timeout));
      ctx.beginPath();
      ctx.arc(x, y, r + 8, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2);
      ctx.strokeStyle = n.role === 'candidate' ? c.vote : c.muted;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // A leader's heartbeat ripples outward each time it sends one.
    if (n.alive && n.role === 'leader') {
      const since = 1 - Math.max(0, (n.heartbeatAt - now) / cluster.opts.heartbeat);
      ctx.beginPath();
      ctx.arc(x, y, r + 4 + since * 26, 0, Math.PI * 2);
      ctx.strokeStyle = c.accent;
      ctx.globalAlpha = Math.max(0, 0.6 * (1 - since));
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    if (n.isolated) {
      ctx.beginPath();
      ctx.arc(x, y, r + 18, 0, Math.PI * 2);
      ctx.setLineDash([3, 5]);
      ctx.strokeStyle = c.down;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.globalAlpha = n.alive ? 1 : 0.55;
    if (n.alive && n.role === 'leader') {
      ctx.fillStyle = c.accent;
      ctx.fill();
    } else {
      ctx.fillStyle = c.surface;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = !n.alive ? c.down : n.role === 'candidate' ? c.vote : c.ink;
      ctx.setLineDash(!n.alive ? [2, 4] : n.role === 'candidate' ? [6, 4] : []);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = n.alive && n.role === 'leader' ? c.ground : c.ink;
    ctx.font = `700 ${Math.round(r * 0.5)}px "Bricolage Grotesque", "Inter Tight", sans-serif`;
    ctx.fillText(n.name, x, y + 1);
    ctx.globalAlpha = 1;

    ctx.font = '500 12px "Inter Tight", sans-serif';
    ctx.fillStyle = n.alive ? c.muted : c.down;
    const label = !n.alive
      ? 'crashed'
      : n.role === 'candidate'
        ? `term ${n.term} · ${n.votes.size}/${cluster.majority} votes`
        : `term ${n.term}`;
    ctx.fillText(label, x, y + r + 30);
  });
}

// --- Panel and logs ----------------------------------------------------------------

const fmtTime = (ms) => `${(ms / 1000).toFixed(1)}s`;

function currentLeader() {
  const leaders = cluster.nodes.filter((n) => n.alive && n.role === 'leader' && !n.isolated);
  return leaders.sort((a, b) => b.term - a.term)[0] ?? null;
}

function renderPanel() {
  const alive = cluster.nodes.filter((n) => n.alive);
  const leader = currentLeader();
  $('s-term').textContent = Math.max(0, ...alive.map((n) => n.term));
  $('s-leader').textContent = leader ? leader.name : 'None';
  $('s-commit').textContent = leader ? leader.commitIndex : Math.max(0, ...alive.map((n) => n.commitIndex));
  $('s-flight').textContent = cluster.messages.filter((m) => m.state === 'flying').length;

  const feed = $('feed');
  const html = cluster.events
    .slice(0, 40)
    .map((e) => `<li><time>${fmtTime(e.t)}</time><span class="k-${e.kind}">${e.text}</span></li>`)
    .join('');
  if (feed.dataset.html !== html) {
    feed.innerHTML = html;
    feed.dataset.html = html;
  }
}

function renderLogs() {
  const cols = Math.max(10, ...cluster.nodes.map((n) => n.log.length));
  const head = `<thead><tr><th></th>${Array.from({ length: cols }, (_, i) => `<th>${i + 1}</th>`).join('')}<th>State</th></tr></thead>`;
  const rows = cluster.nodes.map((n) => {
    const cls = !n.alive ? 'is-down' : n.role === 'leader' ? 'is-leader' : '';
    const cells = Array.from({ length: cols }, (_, i) => {
      const e = n.log[i];
      if (!e) return '<td class="cell is-empty"></td>';
      const state = i < n.commitIndex ? 'is-committed' : 'is-pending';
      return `<td class="cell ${state}">${e.term}</td>`;
    }).join('');
    const kv = Object.entries(cluster.state(n)).sort().map(([k, v]) => `${k} = <b>${v}</b>`).join('  ') || '–';
    return `<tr><th class="node ${cls}" scope="row">${n.name}</th>${cells}<td class="kv">${kv}</td></tr>`;
  }).join('');
  const html = head + `<tbody>${rows}</tbody>`;
  const table = $('logs');
  if (table.dataset.html !== html) {
    table.innerHTML = html;
    table.dataset.html = html;
  }
}

// --- Server menu ------------------------------------------------------------------------

function openMenu(node, x, y) {
  menuNode = node;
  $('menu-title').textContent = `${node.name} · ${node.alive ? node.role : 'crashed'}`;
  const [power, net, timeout] = menu.querySelectorAll('button');
  power.textContent = node.alive ? 'Crash' : 'Restart';
  net.textContent = node.isolated ? 'Reconnect to network' : 'Cut off from network';
  timeout.disabled = !node.alive || node.role === 'leader';
  menu.hidden = false;
  const stage = canvas.getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  menu.style.left = `${Math.min(stage.width - mw - 8, Math.max(8, x + 16))}px`;
  menu.style.top = `${Math.min(stage.height - mh - 8, Math.max(8, y - mh / 2))}px`;
}

function closeMenu() {
  menu.hidden = true;
  menuNode = null;
}

canvas.addEventListener('click', (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const { pos, r } = layout();
  const hit = pos.findIndex((p) => Math.hypot(p.x - x, p.y - y) <= r + 12);
  if (hit < 0) return closeMenu();
  autopilot = false;
  openMenu(cluster.nodes[hit], pos[hit].x, pos[hit].y);
});

menu.addEventListener('click', (e) => {
  const act = e.target.closest('button')?.dataset.act;
  if (!act || !menuNode) return;
  if (act === 'power') (menuNode.alive ? cluster.crash(menuNode) : cluster.restart(menuNode));
  if (act === 'net') cluster.setIsolated(menuNode, !menuNode.isolated);
  if (act === 'timeout') cluster.timeoutNow(menuNode);
  closeMenu();
  renderPanel();
});

document.addEventListener('keydown', (e) => e.key === 'Escape' && closeMenu());
document.addEventListener('pointerdown', (e) => {
  if (!menu.hidden && !menu.contains(e.target) && e.target !== canvas) closeMenu();
});

// --- Controls ------------------------------------------------------------------------------

$('request').addEventListener('click', () => {
  autopilot = false;
  cluster.clientRequest();
  renderPanel();
});

$('play').addEventListener('click', () => {
  running = !running;
  $('play').textContent = running ? 'Pause' : 'Play';
  $('play').setAttribute('aria-label', running ? 'Pause' : 'Play');
});

document.querySelectorAll('[data-size]').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('[data-size]').forEach((x) => x.classList.toggle('is-on', x === b));
    cluster = new Cluster(Number(b.dataset.size));
    nextAuto = 4000;
    closeMenu();
  });
});

$('speed').addEventListener('input', (e) => {
  speed = SPEEDS[Number(e.target.value)];
  $('speed-val').textContent = `${speed}×`;
});

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { colors = readColors(); });

// --- Loop ------------------------------------------------------------------------------------

let last = performance.now();
let panelAt = 0;

function frame(t) {
  const dt = Math.min(64, t - last);
  last = t;
  if (running) {
    let left = dt * speed;
    while (left > 0) {
      const d = Math.min(20, left);
      cluster.step(d);
      left -= d;
    }
    if (autopilot && cluster.now >= nextAuto) {
      if (currentLeader()) cluster.clientRequest();
      nextAuto = cluster.now + 3500;
    }
  }
  draw();
  if (t - panelAt > 120) {
    panelAt = t;
    renderPanel();
    renderLogs();
  }
  requestAnimationFrame(frame);
}

new ResizeObserver(resize).observe(canvas);
resize();
document.fonts.ready.then(() => { colors = readColors(); });
requestAnimationFrame(frame);
