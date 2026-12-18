import type { Cluster } from '../sim/raft';

export interface Size { w: number; h: number; dpr: number }
export type Colors = Record<'surface' | 'border' | 'ink' | 'muted' | 'faint' | 'accent' | 'vote' | 'down' | 'ground', string>;

export function readColors(): Colors {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string) => s.getPropertyValue(n).trim();
  return {
    surface: v('--surface'), border: v('--border'), ink: v('--ink'), muted: v('--muted'),
    faint: v('--faint'), accent: v('--accent'), vote: v('--vote'), down: v('--down'), ground: v('--ground'),
  };
}

/** Servers sit evenly around a circle. */
export function layout(cluster: Cluster, size: Size) {
  const cx = size.w / 2;
  const cy = size.h * 0.46;
  const R = Math.min(size.w * 0.36, size.h * 0.33);
  const r = Math.max(24, Math.min(40, R * 0.2));
  const pos = cluster.nodes.map((_, i) => {
    const a = -Math.PI / 2 + (i / cluster.size) * Math.PI * 2;
    return { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) };
  });
  return { pos, r };
}

export function draw(ctx: CanvasRenderingContext2D, cluster: Cluster, size: Size, c: Colors) {
  const { pos, r } = layout(cluster, size);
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
    const at = m.state === 'dropped' ? m.droppedAt! : now;
    const t = Math.min(1, Math.max(0, (at - m.sentAt) / (m.arriveAt - m.sentAt)));
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    if (m.state === 'dropped') {
      const fade = Math.max(0, (m.fadeUntil! - now) / 500);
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
    const entries = m.type === 'AppendEntries' ? m.body.entries!.length : 0;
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
      ctx.strokeStyle = c.ink;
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
      // The leader is the one spark on the page, edged in ink.
      ctx.fillStyle = c.accent;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = c.ink;
      ctx.stroke();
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
    ctx.font = `400 ${Math.round(r * 0.5)}px Jost, sans-serif`;
    ctx.fillText(n.name, x, y + 1);
    ctx.globalAlpha = 1;

    ctx.font = '300 15px Jost, sans-serif';
    ctx.fillStyle = n.alive ? c.muted : c.down;
    const label = !n.alive
      ? 'crashed'
      : n.role === 'candidate'
        ? `term ${n.term} · ${n.votes.size}/${cluster.majority} votes`
        : `term ${n.term}`;
    ctx.fillText(label, x, y + r + 30);
  });
}
