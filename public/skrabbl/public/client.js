const GAME_NAME = 'SKRABBL';
const $ = id => document.getElementById(id);
const canvas = $('canvas'), ctx = canvas.getContext('2d');
const form = Object.fromEntries([...$('settings').querySelectorAll('[name]')].map(e => [e.name, e]));

let stream = null, key = null, me = 0, state = {}, ops = [];
let tool = 'pen', color = '#000000', size = 8;
let avatar;

// browser storage is only a convenience
const load = k => { try { return localStorage.getItem(k); } catch { return null; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

function el(tag, text = '', cls = '') { const e = document.createElement(tag); e.textContent = text; e.className = cls; return e; }
function face(look, px) {
  const holder = el('span');
  holder.innerHTML = avatarSVG(look, px); // built only from clamped numbers
  return holder.firstChild;
}

// A random ID for this browser, used by the host's ban list.
const clientId = load('clientId') || Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(36)).join('');
save('clientId', clientId);

/* ---------- home screen ---------- */
document.title = GAME_NAME;
$('title').append(GAME_NAME.slice(0, -1), el('b', GAME_NAME.slice(-1)));
$('name').value = load('name') || '';
avatar = normalizeAvatar((load('avatar') || '0,1,0,0,0').split(','));
function showAvatar() { $('preview').replaceChildren(face(avatar, 120)); save('avatar', avatar); }
AVATAR_PARTS.forEach(([label, count], i) => {
  const row = el('div', '', 'part');
  const arrow = (text, step, word) => {
    const b = el('button', text); b.type = 'button'; b.setAttribute('aria-label', `${word} ${label}`);
    b.onclick = () => { avatar[i] = (avatar[i] + step) % count; showAvatar(); };
    return b;
  };
  row.append(arrow('<', count - 1, 'Previous'), el('span', label), arrow('>', 1, 'Next'));
  $('parts').append(row);
});
$('dice').onclick = () => { avatar = AVATAR_PARTS.map(([, n]) => Math.random() * n | 0); showAvatar(); };
showAvatar();

// Opening an invite link turns the main button into "join that room".
let invited = (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 5);
function showInvite() {
  $('invitedNote').hidden = !invited;
  $('invitedNote').textContent = invited ? `You're invited to room ${invited}. Pick a name and join.` : '';
  $('play').textContent = invited ? 'Join game!' : 'Play!';
  $('joinCode').value = invited;
}
showInvite();
// the address the server says other devices can use
let shareBase = location.origin;
fetch('/info').then(r => r.json()).then(info => {
  if (info.base) shareBase = info.base;
  else if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && info.lan) shareBase = info.lan;
  if (state.code) render();
}).catch(() => {});

function showError(message = '') {
  const nameProblem = message.includes('already taken');
  $('nameError').hidden = !nameProblem;
  $('nameError').textContent = nameProblem ? message : '';
  $('name').classList.toggle('bad', nameProblem);
  $('homeError').textContent = nameProblem ? '' : message;
  if (nameProblem) $('name').focus();
}
$('name').oninput = () => showError();
const who = () => new URLSearchParams({ name: $('name').value, client: clientId });
async function enter(url, options) {
  showError();
  try {
    const res = await fetch(url, options), data = await res.json();
    if (!res.ok) throw new Error(data.error);
    connect(data.code);
  } catch (e) { showError(e instanceof TypeError ? 'Cannot reach the server. Is it running?' : e.message); }
}
$('play').onclick = () => invited
  ? enter(`/check?room=${encodeURIComponent(invited)}&${who()}`)
  : enter(`/play?lang=${$('homeLang').value}&${who()}`, { method: 'POST' });
$('name').onkeydown = e => { if (e.key === 'Enter') $('play').click(); };
$('create').onclick = () => enter('/create', { method: 'POST' });
$('joinForm').onsubmit = e => { e.preventDefault(); enter(`/check?room=${encodeURIComponent($('joinCode').value.trim())}&${who()}`); };

/* ---------- connection ---------- */
function connect(code) {
  disconnect();
  save('name', $('name').value);
  const wantedLang = $('homeLang').value;
  let configured = false;
  state = {}; ops = []; shownPhase = null; resetCanvas(); $('log').replaceChildren(); form.custom.value = '';
  $('home').hidden = true; $('game').hidden = false; $('lobby').hidden = true; $('overlay').hidden = true;
  history.replaceState(null, '', '?room=' + code);
  document.body.classList.add('playing');
  stream = new EventSource('/events?' + new URLSearchParams({ room: code, name: $('name').value, avatar, client: clientId }));
  stream.onmessage = e => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'refused' || msg.type === 'removed') {
      disconnect();
      goHome(msg.type === 'refused' ? msg.error : msg.banned ? 'The host banned you from that room.' : 'The host kicked you from that room.');
      if (msg.type === 'refused') { invited = code; showInvite(); }
      return;
    }
    if (msg.type === 'key') key = msg.key; else receive(msg);
    // the host of a new private room starts with the language picked on the home screen
    if (msg.type === 'state' && !configured) {
      configured = true;
      if (!msg.isPublic && msg.players.length === 1) send({ type: 'settings', settings: { lang: wantedLang } });
    }
  };
  stream.onerror = () => { disconnect(); goHome('Connection lost, or the room is full.'); };
}
function disconnect() { stream?.close(); stream = null; key = null; stroke = null; confirming = ''; }
function goHome(message = '') {
  $('game').hidden = true; $('home').hidden = false; showError(message);
  history.replaceState(null, '', '/');
  document.body.classList.remove('playing');
  invited = ''; showInvite();
}
$('leave').onclick = () => { disconnect(); goHome(); };
// One request in flight at a time keeps strokes in order. Everything drawn while
// waiting goes out together in the next request, so a slow connection never builds a backlog.
let outbox = [], sending = false;
function send(msg) {
  if (!key) return;
  outbox.push({ key, msg });
  flushOutbox();
}
async function flushOutbox() {
  if (sending || !outbox.length) return;
  sending = true;
  const owner = outbox[0].key;
  let count = 0, size = 0;
  while (count < outbox.length && count < 100 && outbox[count].key === owner) {
    size += JSON.stringify(outbox[count].msg).length;
    if (count && size > 60000) break; // stay under the server's request limit
    count++;
  }
  const batch = outbox.splice(0, count).map(item => item.msg);
  try { await fetch('/act', { method: 'POST', body: JSON.stringify({ key: owner, batch }) }); } catch {}
  sending = false;
  flushOutbox();
}

const SPEAKER = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/>';
function showSound() {
  $('sound').innerHTML = SPEAKER + (Sound.muted ? '<path d="M16 9l6 6M22 9l-6 6"/></svg>' : '<path d="M16 9q3 3 0 6M19 6q6 6 0 12"/></svg>');
  $('sound').setAttribute('aria-label', Sound.muted ? 'Unmute sound' : 'Mute sound');
  $('sound').title = $('sound').getAttribute('aria-label');
}
$('sound').onclick = () => { Sound.toggle(); showSound(); };
showSound();

function receive(msg) {
  if (msg.type === 'you') me = msg.id;
  else if (msg.type === 'state') {
    const before = state.phase;
    if (msg.phase !== before) {
      stroke = null;
      if (before && msg.phase === 'draw') Sound.play('start');
      if (msg.phase === 'reveal' || (msg.phase === 'over' && before !== 'reveal')) Sound.play('over');
    }
    state = msg; render();
  } else if (msg.type === 'time') {
    state.time = msg.time; $('time').textContent = msg.time;
    if (state.phase === 'draw' && msg.time <= 10 && msg.time > 0) Sound.play('tick');
  } else if (msg.type === 'op') { ops.push(msg.op); paintQueue.push(msg.op); schedule(); }
  else if (msg.type === 'ops') { ops = msg.ops; redraw(); }
  else if (msg.type === 'chat') { $('log').append(el('p', msg.text, msg.cls)); $('log').scrollTop = $('log').scrollHeight; if (msg.sfx) Sound.play(msg.sfx); }
}

/* ---------- screen ---------- */
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const choices = { max: range(2, 12), drawtime: [15, 30, 45, 60, 80, 100, 120, 150, 180, 240], rounds: range(1, 10), count: range(1, 5), hints: range(0, 5) };
for (const [name, list] of Object.entries(choices)) form[name].append(...list.map(v => new Option(v, v)));
for (const input of Object.values(form)) input.onchange = () => send({ type: 'settings', settings: { [input.name]: input.type === 'checkbox' ? input.checked : input.value } });

const myTurn = () => state.phase === 'draw' && state.drawer === me;
// Kick/Ban need a second click so nobody is removed by accident.
let confirming = '';
function modButtons(player) {
  const row = el('div', '', 'mod');
  for (const [type, label] of [['kick', 'Kick'], ['ban', 'Ban']]) {
    const id = type + player.id, b = el('button', confirming === id ? `Confirm ${label}` : label, confirming === id ? 'sure' : '');
    b.type = 'button'; b.dataset.mod = id; b.setAttribute('aria-label', `${label} ${player.name}`);
    b.onclick = () => {
      if (confirming === id) { confirming = ''; send({ type, target: player.id }); }
      else {
        confirming = id; render();
        setTimeout(() => { if (confirming === id) { confirming = ''; render(); } }, 3000);
      }
    };
    row.append(b);
  }
  return row;
}
/* ---------- animations ---------- */
let shownPhase = null; // animate only when the phase changes, not on every update
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(.2,.9,.3,1.25)'; // slight overshoot
function move(node, frames, duration, delay = 0, easing = EASE) {
  return node.animate(frames, { duration, delay, easing, fill: 'backwards' });
}
const rise = (node, delay) => move(node, [{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }], 380, delay);
function countUp(cell, total, delay) {
  const start = performance.now() + delay;
  cell.textContent = '+0';
  const step = now => {
    const t = Math.max(0, Math.min(1, (now - start) / 600));
    cell.textContent = '+' + Math.round(total * t);
    if (t < 1 && cell.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function animatePhase(from, to) {
  const overlay = $('overlay');
  overlay.getAnimations().forEach(a => a.cancel());
  overlay.style.pointerEvents = '';
  if (to === 'draw') {
    // joining mid-turn, or reduced motion: no transition
    if (from !== 'choose' || calm.matches) { overlay.hidden = true; return; }
    overlay.hidden = false;
    overlay.style.pointerEvents = 'none'; // the drawer can start right away
    move(overlay, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(1.06)' }], 350, 0, 'ease-in')
      .onfinish = () => { if (state.phase === 'draw') overlay.hidden = true; };
    move($('word'), [{ opacity: 0, transform: 'scale(.5)' }, { opacity: 1, transform: 'scale(1)' }], 450, 150);
    return;
  }
  if (calm.matches || overlay.hidden) return;
  if (from === 'draw' || from === 'lobby') move(overlay, [{ opacity: 0 }, { opacity: 1 }], 250, 0, 'ease-out');
  move($('overTitle'), [{ opacity: 0, transform: 'translateY(-30px)' }, { opacity: 1, transform: 'none' }], 400);
  // word buttons, or the final ranking, one after another
  if (to !== 'reveal') [...$('overBody').children].forEach((node, i) => rise(node, 150 + i * 100));
  // turn results: rows slide in, then points count up
  $('overBody').querySelectorAll('tr').forEach((row, i) => {
    const delay = 200 + i * 130, points = row.cells[1];
    rise(row, delay);
    countUp(points, +points.textContent, delay + 150);
  });
}

function render() {
  const s = state, host = s.host === me && !s.isPublic, mine = s.drawer === me;
  const ranked = [...s.players].sort((a, b) => b.score - a.score);
  $('time').textContent = s.time;
  $('round').textContent = s.round ? `Round ${s.round} of ${s.settings.rounds}` : 'Waiting';
  $('word').textContent = s.phase === 'draw' ? s.word : s.phase === 'lobby' ? 'WAITING' : '';
  $('tools').style.visibility = myTurn() ? 'visible' : 'hidden';
  $('players').replaceChildren(...ranked.map((p, i) => {
    const li = el('li', '', p.done ? 'done' : ''), info = el('div');
    info.append(el('b', p.name + (p.id === me ? ' (you)' : '')), el('small', `${p.score} points${p.id === s.host && !s.isPublic ? ', host' : ''}${p.id === s.drawer ? ', drawing' : ''}`));
    if (host && p.id !== me) info.append(modButtons(p));
    li.append(el('b', '#' + (i + 1)), info, face(p.avatar, 46));
    return li;
  }));

  const lobby = s.phase === 'lobby' && !s.isPublic;
  $('lobby').hidden = !lobby;
  for (const [name, input] of Object.entries(form)) {
    input.disabled = !host;
    if (input === document.activeElement || s.settings[name] === undefined) continue;
    if (input.type === 'checkbox') input.checked = s.settings[name]; else input.value = s.settings[name];
  }
  form.custom.parentElement.hidden = !host;
  $('code').textContent = s.code;
  $('link').value = `${shareBase}/?room=${s.code}`;
  $('start').hidden = !host;
  $('start').disabled = s.players.length < 2;

  const from = shownPhase;
  shownPhase = s.phase;
  if (s.phase === 'draw') { if (from !== 'draw') animatePhase(from, 'draw'); return; } // keep old content while it fades
  $('overlay').hidden = lobby;
  const body = $('overBody'); body.replaceChildren();
  let heading = '';
  if (s.phase === 'lobby') { heading = 'Waiting for players'; body.append(el('p', `Room code ${s.code}. The game starts soon after a second player joins.`)); }
  if (s.phase === 'choose') {
    heading = mine ? 'Choose a word' : `${s.drawerName} is choosing a word`;
    if (mine) body.append(...s.choices.map(w => { const b = el('button', w); b.onclick = () => send({ type: 'choose', word: w }); return b; }));
  }
  if (s.phase === 'reveal') {
    heading = s.word ? `The word was ${s.word}` : 'Turn skipped';
    const table = el('table');
    for (const r of s.results) {
      const row = table.insertRow();
      row.insertCell().textContent = r.name;
      const points = row.insertCell();
      points.textContent = '+' + r.gain; points.className = r.gain ? 'plus' : 'zero';
    }
    body.append(table);
  }
  if (s.phase === 'over') {
    heading = 'Final scores';
    body.append(...ranked.map((p, i) => el('p', `${i + 1}. ${p.name}: ${p.score}`)));
    if (host) { const b = el('button', 'Play again', 'green'); b.onclick = () => send({ type: 'start' }); body.append(b); }
  }
  $('overTitle').textContent = heading;
  if (from !== s.phase) animatePhase(from, s.phase);
}
$('start').onclick = () => { send({ type: 'settings', settings: { custom: form.custom.value } }); send({ type: 'start' }); };
$('copy').onclick = async () => {
  let done = false;
  try { await navigator.clipboard.writeText($('link').value); done = true; }
  catch { $('link').select(); done = document.execCommand('copy'); } // plain http on a network address
  $('copy').textContent = done ? 'Copied!' : 'Press Ctrl+C to copy';
  setTimeout(() => { $('copy').textContent = 'Copy invite link'; }, 1500);
};
$('say').onsubmit = e => { e.preventDefault(); send({ type: 'guess', text: $('message').value }); $('message').value = ''; };

/* ---------- drawing ----------
   Coordinates are always on an 800x600 sheet; the backing store is scaled for sharp lines.
   A stroke piece p draws quadratic curves from mid(p0,p1) through each point to the next
   midpoint. Pieces overlap by two points, so they join into one continuous curve. */
let stroke = null;      // the stroke being drawn right now
let paintQueue = [];    // pieces waiting for the next animation frame
let frameId = 0;

const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
function paint(o) {
  if (o.t === 'f') return fill(o);
  const p = o.p;
  ctx.strokeStyle = ctx.fillStyle = o.c; ctx.lineWidth = o.w; ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  if (p.every(q => q[0] === p[0][0] && q[1] === p[0][1])) { ctx.arc(p[0][0], p[0][1], o.w / 2, 0, Math.PI * 2); return ctx.fill(); }
  if (p.length < 3) { ctx.moveTo(...p[0]); ctx.lineTo(...p.at(-1)); }
  else {
    ctx.moveTo(...mid(p[0], p[1]));
    for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(...p[i], ...mid(p[i], p[i + 1]));
  }
  ctx.stroke();
}
function fill({ x, y, c }) {
  const W = canvas.width, H = canvas.height;
  x = Math.floor(x * W / 800); y = Math.floor(y * H / 600);
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const image = ctx.getImageData(0, 0, W, H), d = image.data, at = (y * W + x) * 4;
  const from = [d[at], d[at + 1], d[at + 2]], to = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  const seen = new Uint8Array(W * H), todo = [y * W + x], edge = []; seen[todo[0]] = 1;
  const paintPixel = i => { d[i] = to[0]; d[i + 1] = to[1]; d[i + 2] = to[2]; d[i + 3] = 255; };
  while (todo.length) {
    const p = todo.pop(), i = p * 4;
    if (Math.abs(d[i] - from[0]) + Math.abs(d[i + 1] - from[1]) + Math.abs(d[i + 2] - from[2]) > 90) { edge.push(p); continue; }
    paintPixel(i);
    for (const n of [p % W ? p - 1 : -1, p % W < W - 1 ? p + 1 : -1, p - W, p + W])
      if (n >= 0 && n < W * H && !seen[n]) { seen[n] = 1; todo.push(n); }
  }
  edge.forEach(p => paintPixel(p * 4)); // cover the soft rim so no pale halo is left
  ctx.putImageData(image, 0, 0);
}
function resetCanvas() {
  paintQueue = []; stroke = null;
  ctx.setTransform(canvas.width / 800, 0, 0, canvas.height / 600, 0, 0);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 800, 600);
}
// replay everything (after undo, clear, or a resize)
function redraw() {
  const active = stroke;
  resetCanvas();
  ops.forEach(paint);
  stroke = active;
  if (stroke && stroke.net.length > 2) paint(piece(stroke.net));
}
function fitCanvas() {
  const width = Math.round(canvas.clientWidth * (window.devicePixelRatio || 1));
  if (!width || width === canvas.width) return;
  canvas.width = width; canvas.height = Math.round(width * 3 / 4);
  redraw();
}
new ResizeObserver(fitCanvas).observe(canvas);
addEventListener('resize', fitCanvas); // also fires when the window moves to a screen with another pixel ratio

const piece = p => ({ t: 's', p, w: stroke.w, c: stroke.c, g: stroke.g });
const point = e => {
  const r = canvas.getBoundingClientRect();
  return [Math.round((e.clientX - r.left) * 8000 / r.width) / 10, Math.round((e.clientY - r.top) * 6000 / r.height) / 10];
};
function schedule() { frameId ||= requestAnimationFrame(frame); }
function frame() {
  frameId = 0;
  paintQueue.splice(0).forEach(paint);
  if (!stroke) return;
  if (stroke.view.length > 2) { paint(piece(stroke.view)); stroke.view = stroke.view.slice(-2); }
  if (performance.now() - stroke.sentAt > 40) sendPiece();
}
// network pieces are batched separately from screen frames
function sendPiece() {
  while (stroke.net.length > 2) {
    const op = piece(stroke.net.slice(0, 400));
    stroke.net = stroke.net.slice(op.p.length - 2);
    ops.push(op); send({ type: 'op', op });
  }
  stroke.sentAt = performance.now();
}
function addPoint(p) { stroke.view.push(p); stroke.net.push(p); stroke.last = p; }

function onPointerDown(e) {
  if (!myTurn() || stroke || e.button !== 0) return;
  e.preventDefault();
  const p = point(e), g = Date.now();
  if (tool === 'fill') {
    const op = { t: 'f', x: p[0], y: p[1], c: color, g };
    ops.push(op); paintQueue.push(op); schedule();
    return send({ type: 'op', op });
  }
  canvas.setPointerCapture(e.pointerId);
  stroke = { pointer: e.pointerId, g, c: tool === 'erase' ? '#ffffff' : color, w: tool === 'erase' ? size * 2 : size, view: [], net: [], last: p, sentAt: 0 };
  const dot = piece([p, p, p]);
  ops.push(dot); paintQueue.push(dot); send({ type: 'op', op: dot });
  stroke.view = [p, p]; stroke.net = [p, p];
  schedule();
}
function onPointerMove(e) {
  if (!stroke || e.pointerId !== stroke.pointer) return;
  const events = e.getCoalescedEvents?.() || [];
  for (const ev of events.length ? events : [e]) addPoint(point(ev));
  schedule();
}
function onPointerUp(e) {
  if (!stroke || e.pointerId !== stroke.pointer) return;
  if (myTurn()) {
    if (e.type === 'pointerup') addPoint(point(e));
    addPoint(stroke.last); // repeat the end point so the curve reaches it
    paintQueue.push(piece(stroke.view));
    sendPiece();
  }
  stroke = null;
  schedule();
}
canvas.addEventListener('pointerdown', onPointerDown);
canvas.addEventListener('pointermove', onPointerMove);
canvas.addEventListener('pointerup', onPointerUp);
canvas.addEventListener('pointercancel', onPointerUp);
$('undo').onclick = () => send({ type: 'undo' });
$('clear').onclick = () => send({ type: 'clear' });

function marks() {
  for (const b of $('tools').querySelectorAll('button')) {
    const { color: c, size: s, tool: t } = b.dataset;
    if (c || s || t) b.setAttribute('aria-pressed', c ? c === color : s ? +s === size : t === tool);
  }
}
for (const c of ['#ffffff', '#c1c1c1', '#ef130b', '#ff7100', '#ffe400', '#00cc00', '#00b2ff', '#231fd3', '#a300ba', '#df69a7', '#a0522d', '#000000', '#505050', '#740b07', '#c23800', '#e8a200', '#005510', '#00569e', '#0e0865', '#550069', '#873554', '#63300d']) {
  const b = el('button'); b.dataset.color = c; b.style.background = c; b.setAttribute('aria-label', 'Colour ' + c);
  b.onclick = () => { color = c; if (tool === 'erase') tool = 'pen'; marks(); };
  $('colors').append(b);
}
for (const s of [4, 8, 18, 36]) {
  const b = el('button'), dot = el('span'); b.dataset.size = s; b.setAttribute('aria-label', 'Brush size ' + s);
  dot.style.width = dot.style.height = 4 + s / 1.5 + 'px'; b.append(dot);
  b.onclick = () => { size = s; marks(); };
  $('sizes').append(b);
}
for (const b of document.querySelectorAll('[data-tool]')) b.onclick = () => { tool = b.dataset.tool; marks(); };
marks(); resetCanvas();
