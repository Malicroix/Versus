'use strict';
// Versus - serveur de jeu (HTTP statique + WebSocket, simulation autoritative)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const LV = require('./levels');

const PORT = process.env.PORT || 3000;

// ---- Paramètres de jeu (unités : cm) ----
const CFG = {
  W: 40,              // largeur de l'arène (cm)
  H: 22.5,            // hauteur de l'arène (cm)
  R: 0.375,           // rayon du personnage (75 % de 1 cm de diamètre)
  HIT: 0.9,           // demi-côté de la hitbox carrée (sphère + chevron)
  HUMAN_SPEED: 6,     // cm/s
  HUMAN_COOLDOWN: 0.35, // s entre deux tirs d'un joueur humain
  AI_SPEED: 2,        // cm/s
  AI_COOLDOWN: 1,     // 1 tir par seconde
  BOOST_MAX: 2.5,     // vitesse x2.5 au maximum en gardant la même direction
  BOOST_TIME: 2,      // s pour atteindre la vitesse maximale
  BOOST_TOL: 0.35,    // écart d'angle (rad) toléré pour rester « dans la même direction »
  BULLET_SPEED: 18,   // cm/s
  SEND_HZ: 30,
  COUNTDOWN: 3,       // s avant le début de la bataille
  TEAM_MAX: 5,        // personnages max par équipe (humains + IA)
};

// ---- Serveur HTTP statique ----
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
});
const wss = new WebSocketServer({ server });

// ---- Salons ----
const rooms = new Set();
let waitingRoom = null;

const send = (ws, o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };
const openHumans = (room) => room.players.filter((w) => w.readyState === 1);

function makeRoom(solo) {
  return {
    solo, players: [], state: 'waiting',
    teams: [], ai: [0, 0], ready: [], level: 0, shapes: [],
    ents: [], bullets: [], ev: [],
  };
}

function maxAi(room, team) {
  return CFG.TEAM_MAX - room.teams.filter((t) => t === team).length;
}

function broadcastSetup(room) {
  room.players.forEach((ws, i) => {
    send(ws, {
      t: 'setup', slot: i, solo: room.solo, ai: room.ai, level: room.level, maxLevel: LV.MAX_LEVEL, maxAi: [0, 1].map((t) => maxAi(room, t)),
      humans: room.players.map((p, j) => ({ name: p.pname, team: room.teams[j], ready: !!room.ready[j] })),
    });
  });
}

// retire les joueurs partis pendant l'écran de fin
function cleanRoom(room) {
  const keep = room.players.map((w, i) => (w.room === room && w.readyState === 1 ? i : -1)).filter((i) => i >= 0);
  room.players = keep.map((i) => room.players[i]);
  room.teams = keep.map((i) => room.teams[i]);
  if (room.players.length === 1) room.solo = true;
  // une équipe sans humain doit garder au moins une IA
  for (const t of [0, 1]) {
    if (!room.teams.includes(t) && room.ai[t] < 1) room.ai[t] = 1;
    room.ai[t] = Math.min(room.ai[t], maxAi(room, t));
  }
}

function destroyRoom(room) {
  rooms.delete(room);
  if (waitingRoom === room) waitingRoom = null;
  room.players.forEach((w) => { if (w.room === room) w.room = null; });
}

function leaveRoom(ws, notifyBack) {
  const room = ws.room;
  if (!room) return;
  ws.room = null;
  const idx = room.players.indexOf(ws);
  if (room.state === 'playing') {
    const e = room.ents.find((x) => x.id === ws.eid);
    if (e) { e.human = null; initAI(e); }
    if (!openHumans(room).some((w) => w.room === room)) destroyRoom(room);
    return;
  }
  if (room.state === 'over') {
    if (!room.players.some((w) => w !== ws && w.room === room)) return destroyRoom(room);
    // l'autre joueur attendait peut-être une relance : on la lance sans celui qui part
    cleanRoom(room);
    if (room.players.length && room.players.every((w) => room.votes.has(w))) startGame(room);
    return;
  }
  // waiting / choosing / setup
  if (idx >= 0) room.players.splice(idx, 1);
  if (room.state === 'waiting' || room.solo) return destroyRoom(room);
  const other = room.players[0];
  if (room.state === 'choosing' && idx === 1 && other) {
    // le nouvel arrivant est parti : l'hôte repart en attente
    room.state = 'waiting'; room.teams = []; waitingRoom = room;
    send(other, { t: 'waiting' });
    return;
  }
  if (other) send(other, { t: 'peerLeft' });
  destroyRoom(room);
}

// ---- Gestion des messages ----
wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    handle(ws, m);
  });
  ws.on('close', () => leaveRoom(ws));
  ws.on('error', () => {});
});

function handle(ws, m) {
  switch (m.t) {
    case 'join': {
      const name = String(m.name || '').toUpperCase();
      if (!/^\p{L}{3}$/u.test(name)) return;
      leaveRoom(ws);
      ws.pname = name;
      if (m.mode === 'ai') {
        const room = makeRoom(true);
        const c = Math.random() < 0.5 ? 0 : 1;
        room.players = [ws]; room.teams = [c]; room.ready = [false]; room.state = 'setup';
        room.ai = [0, 0]; room.ai[1 - c] = 1;
        ws.room = room; rooms.add(room);
        broadcastSetup(room);
      } else {
        const wr = waitingRoom;
        if (wr && wr.players[0] && wr.players[0].readyState === 1 && wr.state === 'waiting') {
          waitingRoom = null;
          wr.players.push(ws); ws.room = wr; wr.state = 'choosing';
          send(ws, { t: 'choose', host: wr.players[0].pname });
          send(wr.players[0], { t: 'peerJoining', name });
        } else {
          const room = makeRoom(false);
          room.players = [ws]; room.state = 'waiting';
          ws.room = room; rooms.add(room); waitingRoom = room;
          send(ws, { t: 'waiting' });
        }
      }
      break;
    }
    case 'choose': {
      const room = ws.room;
      if (!room || room.state !== 'choosing' || room.players[1] !== ws) return;
      if (m.side === 'same') {
        const c = Math.random() < 0.5 ? 0 : 1;
        room.teams = [c, c]; room.ai = [0, 0]; room.ai[1 - c] = 2; room.ready = [false, false];
        startGame(room);
      } else {
        room.teams = Math.random() < 0.5 ? [0, 1] : [1, 0]; room.ai = [0, 0]; room.ready = [false, false];
        room.state = 'setup';
        broadcastSetup(room);
      }
      break;
    }
    case 'setai': {
      const room = ws.room;
      if (!room || room.state !== 'setup') return;
      const slot = room.players.indexOf(ws);
      const team = m.team === 1 ? 1 : 0;
      if (room.ready[slot]) return;
      const humansIn = room.teams.filter((t) => t === team).length;
      if (room.teams[slot] !== team && humansIn > 0) return;
      const min = humansIn === 0 ? 1 : 0;
      const n = Math.max(min, Math.min(maxAi(room, team), Math.floor(Number(m.n) || 0)));
      room.ai[team] = n;
      room.ready = room.ready.map(() => false);
      broadcastSetup(room);
      break;
    }
    case 'ready': {
      const room = ws.room;
      if (!room || room.state !== 'setup') return;
      const slot = room.players.indexOf(ws);
      room.ready[slot] = true;
      if (room.ready.every(Boolean)) startGame(room); else broadcastSetup(room);
      break;
    }
    case 'input': {
      const room = ws.room;
      if (!room || room.state !== 'playing') return;
      const e = room.ents.find((x) => x.id === ws.eid);
      if (!e) return;
      const k = m.keys || {};
      e.keys = { z: !!k.z, q: !!k.q, s: !!k.s, d: !!k.d };
      if (Number.isFinite(m.mx) && Number.isFinite(m.my)) { e.mx = m.mx; e.my = m.my; }
      e.fire = !!m.fire;
      break;
    }
    case 'replay': {
      const room = ws.room;
      if (!room || room.state !== 'over') return;
      cleanRoom(room);
      room.votes.add(ws);
      if (room.players.every((w) => room.votes.has(w))) startGame(room);
      else room.players.forEach((w) => send(w, { t: 'replayWait', waiting: !room.votes.has(w) ? 'you' : 'other' }));
      break;
    }
    case 'level': {
      const room = ws.room;
      if (!room || (room.state !== 'setup' && room.state !== 'over')) return;
      const lv = Math.max(0, Math.min(LV.MAX_LEVEL, Math.floor(Number(m.level) || 0)));
      if (lv === room.level) return;
      room.level = lv;
      if (room.state === 'setup') { room.ready = room.ready.map(() => false); broadcastSetup(room); }
      else { room.votes = new Set(); room.players.forEach((w) => send(w, { t: 'level', level: lv, by: ws.pname })); }
      break;
    }
    case 'reconfig': {
      const room = ws.room;
      if (!room || room.state !== 'over') return;
      cleanRoom(room);
      room.state = 'setup'; room.ready = room.players.map(() => false);
      broadcastSetup(room);
      break;
    }
    case 'leave':
      leaveRoom(ws);
      break;
  }
}

// ---- Partie ----
function initAI(e) {
  e.cd = 0.5 + Math.random();
  e.t = 0; e.strafe = 1; e.mode = 'approach'; e.wa = 0; e.err = 0;
}

// positions aléatoires, espacées d'au moins 3 cm quand c'est possible
function randomSpots(n, shapes) {
  const pts = [], m = 1.5;
  for (let i = 0; i < n; i++) {
    let best = null, bestD = -1;
    for (let k = 0; k < 60; k++) {
      const p = [m + Math.random() * (CFG.W - 2 * m), m + Math.random() * (CFG.H - 2 * m)];
      if (LV.circleHits(shapes, p[0], p[1], CFG.HIT + 0.6)) continue;
      const d = pts.length ? Math.min(...pts.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1]))) : Infinity;
      if (d > bestD) { best = p; bestD = d; }
      if (d >= 3) break;
    }
    pts.push(best || [1, 1]);
  }
  return pts;
}

function startGame(room) {
  const byTeam = [[], []];
  room.players.forEach((ws, i) => byTeam[room.teams[i]].push({ name: ws.pname, human: ws }));
  for (let t = 0; t < 2; t++) for (let k = 0; k < room.ai[t]; k++) byTeam[t].push({ name: (t === 0 ? 'r' : 'b') + (k + 1), human: null });
  room.shapes = LV.generateLevel(room.level, CFG.W, CFG.H);
  const spots = randomSpots(byTeam[0].length + byTeam[1].length, room.shapes);

  room.ents = [];
  let id = 0;
  for (let t = 0; t < 2; t++) {
    const list = byTeam[t];
    list.forEach((c) => {
      const sp = spots.shift();
      const e = {
        id: id++, name: c.name, team: t, human: c.human,
        x: sp[0], y: sp[1],
        aim: Math.random() * Math.PI * 2, keys: {}, mx: 0, my: 0, fire: false, cd: 0, switches: 0,
      };
      initAI(e);
      room.ents.push(e);
      if (c.human) c.human.eid = e.id;
    });
  }
  room.bullets = []; room.ev = [];
  room.state = 'playing'; room.phase = 'countdown';
  room.startAt = Date.now() + CFG.COUNTDOWN * 1000;
  const obstacles = room.shapes.map((sh) => sh.pts);
  room.players.forEach((ws) => send(ws, { t: 'start', cfg: CFG, you: ws.eid, level: room.level, obstacles }));
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapDist = (d, L) => { d = Math.abs(d) % L; return Math.min(d, L - d); };

function shoot(room, e) {
  const tip = CFG.HIT;
  room.bullets.push({
    x: e.x + Math.cos(e.aim) * tip, y: e.y + Math.sin(e.aim) * tip,
    vx: Math.cos(e.aim) * CFG.BULLET_SPEED, vy: Math.sin(e.aim) * CFG.BULLET_SPEED,
    team: e.team,
  });
}

// déplace e dans la direction ang ; la vitesse augmente tant que la direction ne change pas
function moveDir(e, ang, base, dt) {
  if (ang === null) { e.run = 0; e.dir = null; return; }
  if (e.dir !== null && e.dir !== undefined) {
    let d = Math.abs(ang - e.dir) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d;
    e.run = d <= CFG.BOOST_TOL ? (e.run || 0) + dt : 0;
  } else e.run = 0;
  e.dir = ang;
  const k = 1 + (CFG.BOOST_MAX - 1) * Math.min(1, e.run / CFG.BOOST_TIME);
  e.x += Math.cos(ang) * base * k * dt;
  e.y += Math.sin(ang) * base * k * dt;
}

function aiStep(room, e, dt) {
  const foes = room.ents.filter((o) => o.team !== e.team);
  if (!foes.length) return;
  const seen = (o) => !LV.segmentBlocked(room.shapes, e.x, e.y, o.x, o.y);
  const visible = foes.filter(seen);
  const pool = visible.length ? visible : foes;
  let tg = pool[0], bd = Infinity;
  for (const o of pool) { const d = Math.hypot(o.x - e.x, o.y - e.y); if (d < bd) { bd = d; tg = o; } }
  const canSee = visible.length > 0;
  const base = Math.atan2(tg.y - e.y, tg.x - e.x);
  e.aim = base + e.err;
  e.t -= dt;
  if (e.t <= 0) {
    e.t = 1 + Math.random() * 1.5;
    e.strafe = Math.random() < 0.5 ? 1 : -1;
    e.mode = Math.random() < 0.7 ? 'approach' : 'wander';
    e.wa = Math.random() * Math.PI * 2;
  }
  let ang;
  if (e.mode === 'wander') ang = e.wa;
  else ang = bd > 7 ? base : base + (Math.PI / 2) * e.strafe;
  moveDir(e, ang, CFG.AI_SPEED, dt);
  e.cd -= dt;
  if (e.cd <= 0 && canSee) {
    shoot(room, e);
    e.cd = CFG.AI_COOLDOWN;
    e.err = (Math.random() - 0.5) * 0.14;
  }
}

function step(room, dt, now) {
  if (room.phase === 'countdown') {
    if (now < room.startAt) return;
    room.phase = 'fight';
  }
  for (const e of room.ents) {
    const ox = e.x, oy = e.y;
    if (e.human) {
      let dx = (e.keys.d ? 1 : 0) - (e.keys.q ? 1 : 0);
      let dy = (e.keys.s ? 1 : 0) - (e.keys.z ? 1 : 0);
      moveDir(e, dx || dy ? Math.atan2(dy, dx) : null, CFG.HUMAN_SPEED, dt);
      e.aim = Math.atan2(e.my - e.y, e.mx - e.x);
      e.cd -= dt;
      if (e.fire && e.cd <= 0) { shoot(room, e); e.cd = CFG.HUMAN_COOLDOWN; }
    } else {
      aiStep(room, e, dt);
    }
    // sortie d'un côté = retour par le côté opposé
    e.x = ((e.x % CFG.W) + CFG.W) % CFG.W;
    e.y = ((e.y % CFG.H) + CFG.H) % CFG.H;
    if (room.shapes.length && LV.circleHits(room.shapes, e.x, e.y, CFG.R)) {
      // on glisse le long de l'obstacle si possible, sinon on reste sur place
      if (!LV.circleHits(room.shapes, e.x, oy, CFG.R)) e.y = oy;
      else if (!LV.circleHits(room.shapes, ox, e.y, CFG.R)) e.x = ox;
      else { e.x = ox; e.y = oy; }
      e.run = 0;
      if (!e.human) { e.mode = 'wander'; e.wa = Math.random() * Math.PI * 2; e.t = 0.8 + Math.random(); }
    }
  }
  // projectiles
  const alive = [];
  for (const b of room.bullets) {
    const px = b.x, py = b.y;
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.x < 0 || b.x > CFG.W || b.y < 0 || b.y > CFG.H) continue;
    if (room.shapes.length && LV.segmentBlocked(room.shapes, px, py, b.x, b.y)) {
      room.ev.push(['o', +px.toFixed(2), +py.toFixed(2), b.team]);
      continue;
    }
    let hit = false;
    for (const e of room.ents) {
      if (e.team === b.team) continue;
      if (wrapDist(b.x - e.x, CFG.W) <= CFG.HIT && wrapDist(b.y - e.y, CFG.H) <= CFG.HIT) {
        e.team = b.team; e.switches++;
        room.ev.push(['x', +e.x.toFixed(2), +e.y.toFixed(2), b.team]);
        hit = true; break;
      }
    }
    if (!hit) alive.push(b);
  }
  room.bullets = alive;
  // victoire ?
  if (room.ents.every((e) => e.team === room.ents[0].team)) {
    snapshot(room, now);
    const min = Math.min(...room.ents.map((e) => e.switches));
    const board = room.ents.map((e) => ({ name: e.name, team: e.team, sw: e.switches })).sort((a, b) => a.sw - b.sw);
    const winners = board.filter((e) => e.sw === min).map((e) => e.name);
    room.state = 'over'; room.votes = new Set();
    room.players.forEach((ws) => send(ws, { t: 'over', winners, board, winTeam: room.ents[0].team, level: room.level, maxLevel: LV.MAX_LEVEL }));
  }
}

function snapshot(room, now) {
  const msg = {
    t: 's', ph: room.phase,
    cd: room.phase === 'countdown' ? Math.max(0, (room.startAt - now) / 1000) : 0,
    p: room.ents.map((e) => [e.id, +e.x.toFixed(2), +e.y.toFixed(2), +e.aim.toFixed(3), e.team, e.switches, e.name]),
    b: room.bullets.map((b) => [+b.x.toFixed(2), +b.y.toFixed(2), b.team, +b.vx.toFixed(2), +b.vy.toFixed(2)]),
    ev: room.ev,
  };
  room.ev = [];
  room.players.forEach((ws) => send(ws, msg));
}

let last = Date.now(), acc = 0;
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now; acc += dt;
  const doSend = acc >= 1 / CFG.SEND_HZ;
  if (doSend) acc = 0;
  for (const room of rooms) {
    if (room.state !== 'playing') continue;
    step(room, dt, now);
    if (doSend && room.state === 'playing') snapshot(room, now);
  }
}, 1000 / 60);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Versus : http://localhost:${PORT}`);
});
