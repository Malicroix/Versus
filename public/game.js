'use strict';
const $ = (id) => document.getElementById(id);
const COLORS = ['#ff5a5a', '#4da6ff'];
const TEAM_NAMES = ['ROUGE', 'BLEU'];

// ---- Connexion ----
const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
const sendMsg = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
ws.onopen = () => updateMenuButtons();
ws.onclose = () => { show('menu'); $('menuMsg').textContent = 'Connexion au serveur perdue. Rechargez la page.'; $('btnOnline').disabled = $('btnAI').disabled = true; inGame = false; };
ws.onmessage = (ev) => onMessage(JSON.parse(ev.data));

// ---- Écrans ----
const SCREENS = ['menu', 'waiting', 'choose', 'setup', 'over'];
function show(name) {
  SCREENS.forEach((s) => $(s).classList.toggle('hidden', s !== name));
}

// ---- Menu ----
const pseudo = $('pseudo');
pseudo.value = (localStorage.getItem('versus.pseudo') || '').slice(0, 3).toUpperCase();
const validName = () => /^\p{L}{3}$/u.test(pseudo.value);
function updateMenuButtons() {
  $('btnOnline').disabled = $('btnAI').disabled = !(validName() && ws.readyState === 1);
}
pseudo.addEventListener('input', () => {
  pseudo.value = pseudo.value.replace(/[^\p{L}]/gu, '').toUpperCase().slice(0, 3);
  updateMenuButtons();
});
pseudo.addEventListener('keydown', (e) => e.stopPropagation());
function join(mode) {
  if (!validName()) return;
  localStorage.setItem('versus.pseudo', pseudo.value);
  $('menuMsg').textContent = '';
  sendMsg({ t: 'join', name: pseudo.value, mode });
}
$('btnOnline').onclick = () => join('online');
$('btnAI').onclick = () => join('ai');
const leave = () => { sendMsg({ t: 'leave' }); show('menu'); };
$('btnCancelWait').onclick = leave;
$('btnCancelChoose').onclick = leave;
$('btnCancelSetup').onclick = leave;
$('btnReplay').onclick = () => { $('btnReplay').disabled = true; sendMsg({ t: 'replay' }); };
$('btnReconfig').onclick = () => sendMsg({ t: 'reconfig' });
$('btnSame').onclick = () => sendMsg({ t: 'choose', side: 'same' });
$('btnOpp').onclick = () => sendMsg({ t: 'choose', side: 'opp' });
$('btnReady').onclick = () => sendMsg({ t: 'ready' });
updateMenuButtons();

// ---- Messages serveur ----
let cfg = null, myId = -1, inGame = false, phase = 'countdown', countdown = 0;
let ents = new Map(), bullets = [], snapT = 0, explosions = [];
let level = 0, obstacles = [], obstaclePaths = [];
let fightAt = null;          // instant (performance.now) du « GO ! »
const BORDER_PX = 9;         // épaisseur du contour de l'arène (pixels écran)

const LEVEL_TEXT = ['aucun obstacle', '1 forme au centre', '2 formes', '3 formes', '4 formes', '5 formes'];
function renderLevels(id, current, max, enabled) {
  const el = $(id); el.innerHTML = '';
  for (let i = 0; i <= max; i++) {
    const b = document.createElement('button');
    b.textContent = i; b.title = 'Niveau ' + i + ' : ' + LEVEL_TEXT[i];
    if (i === current) b.classList.add('on');
    b.disabled = !enabled;
    b.onclick = () => sendMsg({ t: 'level', level: i });
    el.appendChild(b);
  }
}

function onMessage(m) {
  switch (m.t) {
    case 'waiting': show('waiting'); break;
    case 'peerJoining': $('waiting').querySelector('h2').textContent = 'Un joueur (' + m.name + ') arrive…'; break;
    case 'choose': $('hostName').textContent = m.host; show('choose'); break;
    case 'peerLeft': show('menu'); $('menuMsg').textContent = 'L\'autre joueur a quitté.'; break;
    case 'setup': renderSetup(m); show('setup'); break;
    case 'start':
      cfg = m.cfg; myId = m.you; inGame = true; ents = new Map(); bullets = []; explosions = []; fightAt = null;
      level = m.level || 0; obstacles = m.obstacles || [];
      obstaclePaths = obstacles.map((pts) => { const p = new Path2D(); pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath(); return p; });
      document.querySelectorAll('.panel').forEach((p) => p.classList.add('hidden'));
      $('hud').classList.remove('hidden');
      break;
    case 's': onSnapshot(m); break;
    case 'over': onOver(m); break;
    case 'level':
      renderLevels('overLevels', m.level, 5, true);
      $('levelHint').textContent = 'Niveau ' + m.level + ' (' + LEVEL_TEXT[m.level] + '), choisi par ' + m.by;
      $('btnReplay').disabled = false; $('replayMsg').textContent = '';
      break;
    case 'replayWait':
      $('replayMsg').textContent = m.waiting === 'other' ? 'En attente de l\'autre joueur…' : 'L\'autre joueur veut relancer la partie.';
      break;
  }
  if (m.t === 'waiting') $('waiting').querySelector('h2').textContent = 'En attente d\'un autre joueur…';
}

function renderSetup(m) {
  const me = m.humans[m.slot];
  [0, 1].forEach((t) => {
    const el = $(t === 0 ? 'teamA' : 'teamB');
    el.className = 'team ' + (t === 0 ? 'A' : 'B');
    el.innerHTML = '';
    const h = document.createElement('h3'); h.textContent = 'ÉQUIPE ' + TEAM_NAMES[t]; el.appendChild(h);
    m.humans.forEach((p) => {
      if (p.team !== t) return;
      const d = document.createElement('div'); d.className = 'human' + (p.ready ? ' ready' : ''); d.textContent = p.name; el.appendChild(d);
    });
    const humansIn = m.humans.filter((p) => p.team === t).length;
    const editable = !me.ready && (me.team === t || humansIn === 0);
    const min = humansIn === 0 ? 1 : 0;
    const st = document.createElement('div'); st.className = 'stepper';
    const minus = document.createElement('button'); minus.textContent = '−';
    const plus = document.createElement('button'); plus.textContent = '+';
    const lab = document.createElement('span'); lab.textContent = m.ai[t] + ' IA';
    minus.disabled = !editable || m.ai[t] <= min;
    plus.disabled = !editable || m.ai[t] >= m.maxAi[t];
    minus.onclick = () => sendMsg({ t: 'setai', team: t, n: m.ai[t] - 1 });
    plus.onclick = () => sendMsg({ t: 'setai', team: t, n: m.ai[t] + 1 });
    st.append(minus, lab, plus); el.appendChild(st);
  });
  renderLevels('setupLevels', m.level, m.maxLevel, !me.ready);
  $('btnReady').disabled = me.ready;
  $('btnReady').textContent = me.ready ? (m.solo ? 'PRÊT !' : 'En attente de l\'adversaire…') : 'PRÊT !';
}

function onSnapshot(m) {
  if (m.ph === 'fight' && fightAt === null) fightAt = performance.now();
  phase = m.ph; countdown = m.cd; snapT = performance.now();
  const seen = new Set();
  for (const [id, x, y, aim, team, sw, name] of m.p) {
    seen.add(id);
    let e = ents.get(id);
    if (!e) { e = { id, rx: x, ry: y, raim: aim }; ents.set(id, e); }
    Object.assign(e, { x, y, aim, team, sw, name });
  }
  for (const id of ents.keys()) if (!seen.has(id)) ents.delete(id);
  bullets = m.b;
  for (const [kind, x, y, team] of m.ev) explosions.push({ x, y, team, small: kind === 'o', t0: performance.now() });
  const counts = [0, 0];
  ents.forEach((e) => counts[e.team]++);
  const me = ents.get(myId);
  $('hud').innerHTML = '<span class="A-c">ROUGE ' + counts[0] + '</span> — <span class="B-c">' + counts[1] + ' BLEU</span>' +
    (me ? ' &nbsp;|&nbsp; ' + me.name + ' · changements : ' + me.sw : '') + ' &nbsp;|&nbsp; niveau ' + level;
  const cdEl = $('countdown');
  if (phase === 'countdown') { cdEl.classList.remove('hidden'); cdEl.textContent = Math.ceil(countdown); }
  else if (!cdEl.classList.contains('hidden')) {
    cdEl.textContent = 'GO !';
    setTimeout(() => cdEl.classList.add('hidden'), 600);
  }
}

function onOver(m) {
  inGame = false; // on garde la dernière image affichée
  $('hud').classList.add('hidden');
  $('overTitle').textContent = (m.winners.length > 1 ? 'Victoire partagée : ' : 'Victoire : ') + m.winners.join(', ');
  const b = $('board'); b.innerHTML = '';
  const min = m.board[0].sw;
  m.board.forEach((r) => {
    const d = document.createElement('div'); d.className = 'row' + (r.sw === min ? ' win' : '');
    d.innerHTML = '<span class="' + (r.team ? 'B' : 'A') + '-c">' + r.name + '</span><span>' + r.sw + ' changement' + (r.sw > 1 ? 's' : '') + ' de camp</span>';
    b.appendChild(d);
  });
  $('btnReplay').disabled = false; $('replayMsg').textContent = '';
  renderLevels('overLevels', m.level, m.maxLevel, true);
  $('levelHint').textContent = 'Niveau ' + m.level + ' (' + LEVEL_TEXT[m.level] + ') - changez-le pour rejouer avec les mêmes équipes';
  show('over');
  overFrozen = true;
}
let overFrozen = false;

// ---- Entrées ----
const keys = { z: false, q: false, s: false, d: false };
let mouse = { x: 0, y: 0 }, firing = false;
const canvas = $('game'), ctx = canvas.getContext('2d');
let view = { s: 1, ox: 0, oy: 0 };

addEventListener('keydown', (e) => { const k = e.key.toLowerCase(); if (k in keys) { keys[k] = true; e.preventDefault(); } });
addEventListener('keyup', (e) => { const k = e.key.toLowerCase(); if (k in keys) keys[k] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; firing = false; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousemove', (e) => setMouse(e));
canvas.addEventListener('mousedown', (e) => { if (e.button === 0) { setMouse(e); firing = true; pushInput(); } });
addEventListener('mouseup', (e) => { if (e.button === 0) { firing = false; pushInput(); } });
function setMouse(e) {
  mouse.x = (e.clientX - view.ox) / view.s;
  mouse.y = (e.clientY - view.oy) / view.s;
}
function pushInput() {
  if (inGame) sendMsg({ t: 'input', keys, mx: mouse.x, my: mouse.y, fire: firing });
}
setInterval(pushInput, 33);

// ---- Rendu ----
function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resize); resize();

// Couleurs dérivées pour l'effet verre
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f));
  return 'rgb(' + c.join(',') + ')';
}
function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
}

// Demi-sphère de verre
function drawGlassSphere(x, y, r, col, isMe, label) {
  const s = view.s;
  // ombre portée douce
  ctx.beginPath(); ctx.ellipse(x + r * 0.15, y + r * 0.25, r * 1.05, r * 0.95, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill();
  // corps : dégradé radial décalé (lumière en haut à gauche)
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.05, x, y, r);
  g.addColorStop(0, shade(col, 0.55));
  g.addColorStop(0.45, rgba(col, 0.92));
  g.addColorStop(0.85, shade(col, -0.35));
  g.addColorStop(1, shade(col, -0.6));
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
  // reflet de bord (lumière réfractée en bas à droite)
  const rim = ctx.createRadialGradient(x + r * 0.3, y + r * 0.35, r * 0.2, x + r * 0.3, y + r * 0.35, r * 0.9);
  rim.addColorStop(0, 'rgba(255,255,255,0.25)'); rim.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = rim; ctx.fill();
  // nom gravé dans le verre (sous les reflets)
  if (label) {
    const fs = r * (label.length > 2 ? 0.62 : 0.8);
    ctx.font = '700 ' + fs + 'px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = fs * 0.22; ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.strokeText(label, x, y + fs * 0.05);
    ctx.fillStyle = '#ffffff'; ctx.fillText(label, x, y + fs * 0.05);
    ctx.textBaseline = 'alphabetic';
  }
  // reflet spéculaire principal
  ctx.beginPath(); ctx.ellipse(x - r * 0.32, y - r * 0.42, r * 0.42, r * 0.24, -0.6, 0, Math.PI * 2);
  const sp = ctx.createLinearGradient(x - r * 0.6, y - r * 0.7, x - r * 0.1, y - r * 0.2);
  sp.addColorStop(0, 'rgba(255,255,255,0.95)'); sp.addColorStop(1, 'rgba(255,255,255,0.1)');
  ctx.fillStyle = sp; ctx.fill();
  // petit point de brillance
  ctx.beginPath(); ctx.arc(x + r * 0.38, y + r * 0.4, r * 0.08, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fill();
  // liseré
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(0.8 / s, r * 0.08); ctx.strokeStyle = isMe ? '#ffffff' : 'rgba(255,255,255,0.35)'; ctx.stroke();
}

// Chevron de verre : deux segments de longueur r, séparés de la sphère de r/2
function drawGlassChevron(x, y, r, aim, col) {
  const s = view.s, half = 0.6;                 // demi-angle d'ouverture (rad)
  const back = r + r / 2;                       // distance centre -> base du chevron
  const tip = back + r * Math.cos(half);        // distance centre -> pointe
  const w = Math.max(1.6 / s, r * 0.32);        // épaisseur
  ctx.save(); ctx.translate(x, y); ctx.rotate(aim);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(back, -r * Math.sin(half)); ctx.lineTo(tip, 0); ctx.lineTo(back, r * Math.sin(half));
  };
  // ombre
  ctx.save(); ctx.translate(r * 0.08, r * 0.12); path(); ctx.lineWidth = w; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.stroke(); ctx.restore();
  // corps en dégradé
  const g = ctx.createLinearGradient(back, -r, back, r);
  g.addColorStop(0, shade(col, 0.5)); g.addColorStop(0.5, col); g.addColorStop(1, shade(col, -0.5));
  path(); ctx.lineWidth = w; ctx.strokeStyle = g; ctx.stroke();
  // reflet spéculaire le long des segments
  ctx.save(); ctx.translate(-w * 0.12, -w * 0.18); path();
  ctx.lineWidth = w * 0.35; ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.stroke(); ctx.restore();
  ctx.restore();
}

// Halo clignotant autour de son propre personnage pendant le compte à rebours
function drawHalo(e, now) {
  if (fightAt !== null) return;   // disparaît dès le début du combat
  const x = e.rx, y = e.ry, r = cfg.R, col = COLORS[e.team];
  const blink = 0.5 + 0.5 * Math.sin(now / 1000 * Math.PI * 2 * 2.5);   // 2,5 clignotements/s
  // lueur diffuse
  const g = ctx.createRadialGradient(x, y, r, x, y, r * 4.5);
  g.addColorStop(0, 'rgba(255,255,255,' + 0.55 * blink + ')');
  g.addColorStop(0.4, rgba(col, 0.35 * blink));
  g.addColorStop(1, rgba(col, 0));
  ctx.beginPath(); ctx.arc(x, y, r * 4.5, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
  // anneau blanc qui pulse
  ctx.beginPath(); ctx.arc(x, y, r * (2.4 + 0.5 * blink), 0, Math.PI * 2);
  ctx.lineWidth = Math.max(2.5 / view.s, r * 0.18); ctx.strokeStyle = 'rgba(255,255,255,' + ((0.4 + 0.6 * blink)) + ')'; ctx.stroke();
  // onde qui s'élargit
  const p = (now % 900) / 900;
  ctx.beginPath(); ctx.arc(x, y, r * (1.5 + p * 4), 0, Math.PI * 2);
  ctx.lineWidth = 1.5 / view.s; ctx.strokeStyle = 'rgba(255,255,255,' + ((1 - p) * 0.7) + ')'; ctx.stroke();
}

function drawChar(e, isMe) {
  const x = e.rx, y = e.ry, col = COLORS[e.team];
  const aim = isMe && inGame ? Math.atan2(mouse.y - y, mouse.x - x) : e.raim;
  drawGlassChevron(x, y, cfg.R, aim, col);
  drawGlassSphere(x, y, cfg.R, col, isMe, e.name);
}

// Contour glossy de l'arène, à la couleur du joueur
function drawArenaBorder(col) {
  const s = view.s, b = BORDER_PX / s, W = cfg.W, H = cfg.H;
  const rect = (o) => { ctx.beginPath(); ctx.rect(-o, -o, W + 2 * o, H + 2 * o); };
  ctx.save(); ctx.lineJoin = 'round';
  // lueur colorée
  ctx.shadowColor = rgba(col, 0.7); ctx.shadowBlur = BORDER_PX * 1.6;
  rect(b / 2); ctx.lineWidth = b; ctx.strokeStyle = shade(col, -0.45); ctx.stroke();
  ctx.shadowBlur = 0;
  // corps : dégradé lumière en haut à gauche
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, shade(col, 0.4)); g.addColorStop(0.45, col); g.addColorStop(1, shade(col, -0.35));
  rect(b / 2); ctx.lineWidth = b * 0.8; ctx.strokeStyle = g; ctx.stroke();
  // reflet spéculaire le long du bord extérieur
  const h = ctx.createLinearGradient(0, 0, W, H);
  h.addColorStop(0, 'rgba(255,255,255,0.85)'); h.addColorStop(0.5, 'rgba(255,255,255,0.45)'); h.addColorStop(1, 'rgba(255,255,255,0.2)');
  rect(b * 0.68); ctx.lineWidth = b * 0.22; ctx.strokeStyle = h; ctx.stroke();
  // fine arête sombre côté arène
  rect(0); ctx.lineWidth = 1 / s; ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.stroke();
  ctx.restore();
}

// Obstacles : blocs de verre fumé
function drawObstacles() {
  const s = view.s;
  obstaclePaths.forEach((path, i) => {
    const pts = obstacles[i];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    // ombre portée
    ctx.save(); ctx.translate(0.15, 0.22); ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fill(path); ctx.restore();
    // corps
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, '#4a5a70'); g.addColorStop(0.5, '#2a3444'); g.addColorStop(1, '#161c26');
    ctx.fillStyle = g; ctx.fill(path);
    // reflet diffus en haut à gauche
    ctx.save(); ctx.clip(path);
    const h = ctx.createRadialGradient(x0 + (x1 - x0) * 0.3, y0 + (y1 - y0) * 0.25, 0, x0 + (x1 - x0) * 0.3, y0 + (y1 - y0) * 0.25, Math.max(x1 - x0, y1 - y0) * 0.6);
    h.addColorStop(0, 'rgba(255,255,255,0.22)'); h.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = h; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    // liseré lumineux intérieur
    ctx.translate(-0.06, -0.06); ctx.lineWidth = 3 / s; ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.stroke(path);
    ctx.restore();
    // contour
    ctx.lineJoin = 'round'; ctx.lineWidth = 1.5 / s; ctx.strokeStyle = '#7d8ca3'; ctx.stroke(path);
  });
}

let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000); lastFrame = now;
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  if (cfg && (inGame || overFrozen)) {
    const margin = BORDER_PX * 2.5;   // place pour le contour et sa lueur
    view.s = Math.min((innerWidth - 2 * margin) / cfg.W, (innerHeight - 2 * margin) / cfg.H);
    view.ox = (innerWidth - cfg.W * view.s) / 2; view.oy = (innerHeight - cfg.H * view.s) / 2;
    ctx.save();
    ctx.translate(view.ox, view.oy); ctx.scale(view.s, view.s);
    // arène
    ctx.fillStyle = '#10161e'; ctx.fillRect(0, 0, cfg.W, cfg.H);
    const meB = ents.get(myId);
    drawArenaBorder(meB ? COLORS[meB.team] : '#3a4656');
    drawObstacles();
    // lissage des positions
    const k = Math.min(1, dt * 22);
    ents.forEach((e) => {
      if (Math.abs(e.x - e.rx) > cfg.W / 2) e.rx = e.x;
      if (Math.abs(e.y - e.ry) > cfg.H / 2) e.ry = e.y;
      e.rx += (e.x - e.rx) * k; e.ry += (e.y - e.ry) * k;
      let da = e.aim - e.raim; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      e.raim += da * Math.min(1, dt * 30);
    });
    // projectiles (extrapolés)
    const since = Math.min(0.1, (performance.now() - snapT) / 1000);
    for (const [bx, by, team, vx, vy] of bullets) {
      // petit tiret orienté dans le sens du tir
      const px = bx + vx * since, py = by + vy * since, sp = Math.hypot(vx, vy) || 1;
      const ux = vx / sp, uy = vy / sp, L = 0.22;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(px - ux * L, py - uy * L); ctx.lineTo(px + ux * L, py + uy * L);
      ctx.strokeStyle = COLORS[team]; ctx.lineWidth = Math.max(2 / view.s, 0.09); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(px - ux * L * 0.4, py - uy * L * 0.4); ctx.lineTo(px + ux * L, py + uy * L);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = Math.max(0.8 / view.s, 0.035); ctx.stroke();
    }
    const meE = ents.get(myId);
    if (meE && inGame) drawHalo(meE, now);
    ents.forEach((e) => drawChar(e, e.id === myId));
    // explosions
    explosions = explosions.filter((x) => performance.now() - x.t0 < 600);
    for (const x of explosions) {
      const p = (performance.now() - x.t0) / 600;
      if (x.small) {
        if (p > 0.5) continue;
        ctx.beginPath(); ctx.arc(x.x, x.y, 0.08 + p * 0.6, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,' + (1 - p * 2) + ')'; ctx.lineWidth = 1.5 / view.s; ctx.stroke();
        continue;
      }
      ctx.beginPath(); ctx.arc(x.x, x.y, 0.3 + p * 2.2, 0, Math.PI * 2);
      ctx.fillStyle = COLORS[x.team] + Math.floor((1 - p) * 120).toString(16).padStart(2, '0'); ctx.fill();
      ctx.strokeStyle = 'rgba(255,220,120,' + (1 - p) + ')'; ctx.lineWidth = 3 * (1 - p) / view.s + 0.02; ctx.stroke();
    }
    ctx.restore();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Quand on revient au menu après une partie, on arrête d'afficher l'arène
const _show = show;
show = function (name) { if (name !== 'over') overFrozen = false; _show(name); };
