// A Raft cluster simulated in virtual time. Messages take real (simulated)
// time to cross the network, so the UI can draw them in flight.
//
// Follows the Raft paper (Ongaro & Ousterhout, 2014): randomised election
// timeouts, RequestVote with the log up-to-date check, AppendEntries with the
// log matching check and conflict truncation, and commit by majority for
// entries from the leader's own term.

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const KEYS = ['x', 'y', 'z'];

export type Role = 'follower' | 'candidate' | 'leader';
export type MessageType = 'RequestVote' | 'Vote' | 'AppendEntries' | 'AppendReply';
export type EventKind = 'info' | 'election' | 'leader' | 'commit' | 'stepdown' | 'warn' | 'request' | 'fault';

export interface Entry { term: number; key: string; value: number }

export interface Node {
  id: number;
  name: string;
  role: Role;
  term: number;
  votedFor: number | null;
  log: Entry[];
  commitIndex: number;
  alive: boolean;
  isolated: boolean;
  leaderId: number | null;
  votes: Set<number>;
  nextIndex: number[];
  matchIndex: number[];
  heartbeatAt: number;
  deadline: number;
  timeout: number;
}

/** Every field any message type carries; each type uses its own subset. */
export interface Body {
  term: number;
  lastLogIndex?: number;
  lastLogTerm?: number;
  granted?: boolean;
  prevIndex?: number;
  prevTerm?: number;
  entries?: Entry[];
  leaderCommit?: number;
  success?: boolean;
  hint?: number;
  match?: number;
}

export interface Message {
  id: number;
  from: number;
  to: number;
  type: MessageType;
  body: Body;
  sentAt: number;
  arriveAt: number;
  dropAt: number | null;
  droppedAt?: number;
  fadeUntil?: number;
  state: 'flying' | 'done' | 'dropped';
}

export interface LogEvent { t: number; text: string; kind: EventKind }

export const DEFAULTS = {
  electionMin: 1800, // ms of simulated time
  electionMax: 3400,
  heartbeat: 700,
  latencyMin: 380,
  latencyMax: 620,
  batch: 4, // entries per AppendEntries
};

export type Options = typeof DEFAULTS;

export class Cluster {
  opts: Options;
  now: number;
  messages: Message[];
  events: LogEvent[];
  delivered: number;
  nextMsgId: number;
  nextValue: number;
  nodes: Node[];

  constructor(size: number, opts: Partial<Options> = {}) {
    this.opts = { ...DEFAULTS, ...opts };
    this.now = 0;
    this.messages = [];
    this.events = [];
    this.delivered = 0;
    this.nextMsgId = 1;
    this.nextValue = 1;
    this.nodes = Array.from({ length: size }, (_, id) => this.makeNode(id));
  }

  get size() { return this.nodes.length; }
  get majority() { return Math.floor(this.size / 2) + 1; }

  makeNode(id: number): Node {
    const node: Node = {
      id,
      name: `S${id + 1}`,
      role: 'follower',
      term: 0,
      votedFor: null,
      log: [], // { term, key, value }
      commitIndex: 0,
      alive: true,
      isolated: false,
      leaderId: null,
      votes: new Set(),
      nextIndex: [],
      matchIndex: [],
      heartbeatAt: 0,
      deadline: 0,
      timeout: 1,
    };
    this.resetTimer(node);
    return node;
  }

  log(text: string, kind: EventKind = 'info') {
    this.events.unshift({ t: this.now, text, kind });
    if (this.events.length > 60) this.events.pop();
  }

  resetTimer(node: Node) {
    node.timeout = rand(this.opts.electionMin, this.opts.electionMax);
    node.deadline = this.now + node.timeout;
  }

  // --- Time -------------------------------------------------------------------

  step(dt: number) {
    this.now += dt;

    for (const node of this.nodes) {
      if (!node.alive) continue;
      if (node.role !== 'leader' && this.now >= node.deadline) this.startElection(node);
      else if (node.role === 'leader' && this.now >= node.heartbeatAt) this.broadcastAppend(node);
    }

    for (const m of this.messages) {
      if (m.state === 'flying' && m.dropAt !== null && this.now >= m.dropAt) this.drop(m);
      if (m.state === 'flying' && this.now >= m.arriveAt) {
        const to = this.nodes[m.to];
        const from = this.nodes[m.from];
        if (!to.alive || to.isolated || from.isolated) this.drop(m);
        else {
          m.state = 'done';
          this.delivered++;
          this.receive(to, m);
        }
      }
    }
    this.messages = this.messages.filter((m) => m.state === 'flying' || (m.state === 'dropped' && this.now < m.fadeUntil!));
  }

  drop(m: Message) {
    m.state = 'dropped';
    m.droppedAt = this.now;
    m.fadeUntil = this.now + 500;
  }

  send(from: number, to: number, type: MessageType, body: Body) {
    const sentAt = this.now;
    const arriveAt = sentAt + rand(this.opts.latencyMin, this.opts.latencyMax);
    const cut = this.nodes[from].isolated || this.nodes[to].isolated;
    this.messages.push({
      id: this.nextMsgId++,
      from,
      to,
      type,
      body,
      sentAt,
      arriveAt,
      // A message into or out of an isolated server dies halfway across.
      dropAt: cut ? sentAt + (arriveAt - sentAt) * 0.5 : null,
      state: 'flying',
    });
  }

  peers(node: Node) {
    return this.nodes.filter((n) => n.id !== node.id);
  }

  // --- Elections ----------------------------------------------------------------

  startElection(node: Node) {
    node.term++;
    node.role = 'candidate';
    node.votedFor = node.id;
    node.leaderId = null;
    node.votes = new Set([node.id]);
    this.resetTimer(node);
    this.log(`${node.name} timed out and started term ${node.term}`, 'election');
    const lastLogIndex = node.log.length;
    const lastLogTerm = lastLogIndex ? node.log[lastLogIndex - 1].term : 0;
    for (const p of this.peers(node)) {
      this.send(node.id, p.id, 'RequestVote', { term: node.term, lastLogIndex, lastLogTerm });
    }
  }

  becomeLeader(node: Node) {
    node.role = 'leader';
    node.leaderId = node.id;
    node.nextIndex = this.nodes.map(() => node.log.length + 1);
    node.matchIndex = this.nodes.map(() => 0);
    const voters = [...node.votes].map((id) => this.nodes[id].name).join(', ');
    this.log(`${node.name} won term ${node.term} with votes from ${voters}`, 'leader');
    this.broadcastAppend(node);
  }

  // --- Replication ------------------------------------------------------------------

  sendAppend(leader: Node, peerId: number) {
    const prevIndex = leader.nextIndex[peerId] - 1;
    const prevTerm = prevIndex ? leader.log[prevIndex - 1].term : 0;
    const entries = leader.log.slice(prevIndex, prevIndex + this.opts.batch).map((e) => ({ ...e }));
    this.send(leader.id, peerId, 'AppendEntries', {
      term: leader.term,
      prevIndex,
      prevTerm,
      entries,
      leaderCommit: leader.commitIndex,
    });
  }

  broadcastAppend(leader: Node) {
    for (const p of this.peers(leader)) this.sendAppend(leader, p.id);
    leader.heartbeatAt = this.now + this.opts.heartbeat;
  }

  advanceCommit(leader: Node) {
    for (let n = leader.log.length; n > leader.commitIndex; n--) {
      // Only entries from the leader's own term are committed by counting (Raft §5.4.2).
      if (leader.log[n - 1].term !== leader.term) continue;
      const copies = 1 + this.peers(leader).filter((p) => leader.matchIndex[p.id] >= n).length;
      if (copies >= this.majority) {
        const from = leader.commitIndex + 1;
        leader.commitIndex = n;
        this.log(
          from === n ? `Entry ${n} committed on ${copies} of ${this.size} servers` : `Entries ${from}–${n} committed on ${copies} of ${this.size} servers`,
          'commit'
        );
        return;
      }
    }
  }

  // --- Receiving ------------------------------------------------------------------------

  receive(node: Node, m: Message) {
    const b = m.body;
    if (b.term > node.term) {
      if (node.role === 'leader') this.log(`${node.name} saw term ${b.term} and stepped down`, 'stepdown');
      node.term = b.term;
      node.role = 'follower';
      node.votedFor = null;
      node.leaderId = null;
    }

    switch (m.type) {
      case 'RequestVote': {
        const lastIndex = node.log.length;
        const lastTerm = lastIndex ? node.log[lastIndex - 1].term : 0;
        const upToDate = b.lastLogTerm! > lastTerm || (b.lastLogTerm === lastTerm && b.lastLogIndex! >= lastIndex);
        const granted = b.term === node.term && (node.votedFor === null || node.votedFor === m.from) && upToDate;
        if (granted) {
          node.votedFor = m.from;
          this.resetTimer(node);
        }
        this.send(node.id, m.from, 'Vote', { term: node.term, granted });
        break;
      }

      case 'Vote': {
        if (node.role !== 'candidate' || b.term !== node.term || !b.granted) break;
        node.votes.add(m.from);
        if (node.votes.size >= this.majority) this.becomeLeader(node);
        break;
      }

      case 'AppendEntries': {
        const prevIndex = b.prevIndex!, prevTerm = b.prevTerm!, entries = b.entries!, leaderCommit = b.leaderCommit!;
        if (b.term < node.term) {
          this.send(node.id, m.from, 'AppendReply', { term: node.term, success: false, hint: node.log.length });
          break;
        }
        // A current leader exists: candidates give up, everyone resets their timer.
        if (node.role === 'candidate') node.role = 'follower';
        node.leaderId = m.from;
        this.resetTimer(node);

        const mismatch =
          prevIndex > node.log.length || (prevIndex > 0 && node.log[prevIndex - 1].term !== prevTerm);
        if (mismatch) {
          this.send(node.id, m.from, 'AppendReply', {
            term: node.term,
            success: false,
            hint: Math.min(node.log.length, prevIndex - 1),
          });
          break;
        }

        let i = prevIndex;
        for (const e of entries) {
          if (node.log.length > i && node.log[i].term !== e.term) node.log.length = i; // conflict: drop the rest
          if (node.log.length <= i) node.log.push(e);
          i++;
        }
        const lastNew = prevIndex + entries.length;
        if (leaderCommit > node.commitIndex) node.commitIndex = Math.max(node.commitIndex, Math.min(leaderCommit, lastNew));
        this.send(node.id, m.from, 'AppendReply', { term: node.term, success: true, match: lastNew });
        break;
      }

      case 'AppendReply': {
        if (node.role !== 'leader' || b.term !== node.term) break;
        if (b.success) {
          node.matchIndex[m.from] = Math.max(node.matchIndex[m.from], b.match!);
          node.nextIndex[m.from] = node.matchIndex[m.from] + 1;
          this.advanceCommit(node);
          if (node.nextIndex[m.from] <= node.log.length) this.sendAppend(node, m.from); // more to send
        } else {
          node.nextIndex[m.from] = Math.max(1, Math.min(node.nextIndex[m.from] - 1, b.hint! + 1));
          this.sendAppend(node, m.from);
        }
        break;
      }
    }
  }

  // --- Things the user can do ----------------------------------------------------------------

  clientRequest(): Node | null {
    const leaders = this.nodes.filter((n) => n.alive && n.role === 'leader');
    if (!leaders.length) {
      this.log('No leader right now, so the request was refused', 'warn');
      return null;
    }
    // Prefer a leader that can actually reach the others.
    leaders.sort((a, b) => Number(a.isolated) - Number(b.isolated) || b.term - a.term);
    const leader = leaders[0];
    const entry = { term: leader.term, key: KEYS[Math.floor(Math.random() * KEYS.length)], value: this.nextValue++ };
    leader.log.push(entry);
    this.log(`${leader.name} accepted ${entry.key} = ${entry.value} as entry ${leader.log.length}`, 'request');
    this.broadcastAppend(leader);
    return leader;
  }

  crash(node: Node) {
    node.alive = false;
    node.role = 'follower';
    node.votes = new Set();
    node.leaderId = null;
    this.log(`${node.name} crashed`, 'fault');
  }

  restart(node: Node) {
    // The term, vote and log are on disk; the commit index is not.
    node.alive = true;
    node.role = 'follower';
    node.commitIndex = 0;
    node.leaderId = null;
    node.votes = new Set();
    this.resetTimer(node);
    this.log(`${node.name} restarted with ${node.log.length} log ${node.log.length === 1 ? 'entry' : 'entries'}`, 'fault');
  }

  setIsolated(node: Node, isolated: boolean) {
    node.isolated = isolated;
    this.log(isolated ? `${node.name} was cut off from the network` : `${node.name} reconnected`, 'fault');
  }

  timeoutNow(node: Node) {
    if (node.alive && node.role !== 'leader') node.deadline = this.now;
  }

  // The key/value state a server reaches by applying its committed entries.
  state(node: Node): Record<string, number> {
    const kv: Record<string, number> = {};
    for (let i = 0; i < node.commitIndex; i++) kv[node.log[i].key] = node.log[i].value;
    return kv;
  }
}
