// Game rules. The server decides everything: words, timer, hints, scores.
const crypto = require('crypto');
const WORDS = require('./words');

// No 0/O or 1/I, so codes are easy to read out loud.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 5 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

const cleanName = s => String(s || '').normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16).trim() || 'PlayerName';
const nameKey = s => cleanName(s).toLowerCase();
const AVATAR_SIZES = [10, 8, 8, 8, 6]; // must match public/avatar.js

const norm = s => String(s).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
const shuffle = a => a.map(v => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map(v => v[1]);
const near = (a, b) => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
};
const RANGES = { max: [2, 12], drawtime: [15, 240], rounds: [1, 10], count: [1, 5], hints: [0, 5] };

class Room {
  constructor(code, isPublic) {
    Object.assign(this, { code, isPublic, players: [], nextId: 1, phase: 'lobby', ops: [], used: new Set(), banned: new Set(), gains: new Map(), timers: [], queue: [], round: 0, time: 0, word: '', drawer: 0 });
    this.settings = { max: 8, lang: 'en', drawtime: 80, rounds: 3, mode: 'normal', count: 3, hints: 2, custom: '', only: false };
  }
  configure(s = {}) {
    for (const [k, [lo, hi]] of Object.entries(RANGES)) if (Number.isInteger(+s[k])) this.settings[k] = Math.min(hi, Math.max(lo, +s[k]));
    if (Object.hasOwn(WORDS, s.lang)) this.settings.lang = s.lang;
    if (['normal', 'hidden', 'combo'].includes(s.mode)) this.settings.mode = s.mode;
    if (typeof s.custom === 'string') this.settings.custom = s.custom.slice(0, 20000);
    if (typeof s.only === 'boolean') this.settings.only = s.only;
  }
  full() { return this.players.length >= this.settings.max; }
  find(id) { return this.players.find(p => p.id === id); }
  host() { return this.players[0]?.id; }
  all(msg, except) { for (const p of this.players) if (p.id !== except) p.send(msg); }
  say(text, cls, sfx) { this.all({ type: 'chat', text, cls, sfx }); }
  // why this player may not join, or null if they may
  refusal(name, client) {
    if (client && this.banned.has(client)) return 'You were banned from this room.';
    if (this.full()) return 'That room is full.';
    const key = nameKey(name);
    if (this.players.some(p => nameKey(p.name) === key)) return `The name "${cleanName(name)}" is already taken in this room. Pick another one.`;
    return null;
  }
  later(ms, fn) { this.timers.push(setTimeout(fn, ms)); }
  every(ms, fn) { this.timers.push(setInterval(fn, ms)); }
  stop() { this.timers.forEach(t => { clearTimeout(t); clearInterval(t); }); this.timers = []; }

  join({ name, client, avatar, send, close }) {
    const parts = String(avatar).split(',');
    const look = AVATAR_SIZES.map((n, i) => Math.abs(parseInt(parts[i], 10) || 0) % n);
    const p = { id: this.nextId++, name: cleanName(name), client, avatar: look, score: 0, done: false, send, close };
    this.players.push(p);
    if (this.phase !== 'lobby' && this.phase !== 'over') this.queue.push(p.id);
    p.send({ type: 'you', id: p.id });
    p.send({ type: 'ops', ops: this.ops });
    this.say(p.name + ' joined', 'sys', 'join');
    this.sync();
    // public rooms have no real host, so they start on their own
    if (this.isPublic && this.phase === 'lobby' && this.players.length === 2) this.later(8000, () => this.start());
    return p.id;
  }
  // host moderation: kick removes, ban also remembers the player's browser ID
  remove(id, ban) {
    const p = this.find(id); if (!p) return;
    if (ban && p.client) this.banned.add(p.client);
    p.send({ type: 'removed', banned: ban });
    this.leave(id, ban ? 'was banned' : 'was kicked');
    p.close();
  }
  leave(id, reason = 'left') {
    const p = this.find(id); if (!p) return;
    this.players = this.players.filter(x => x !== p);
    this.queue = this.queue.filter(x => x !== id);
    this.say(`${p.name} ${reason}`, 'sys', 'leave');
    if (this.players.length < 2) {
      this.stop(); this.phase = 'lobby'; this.word = ''; this.drawer = 0; this.round = 0; this.time = 0; this.ops = [];
      this.players.forEach(x => { x.done = false; });
      this.all({ type: 'ops', ops: [] });
    } else if (id === this.drawer && (this.phase === 'choose' || this.phase === 'draw')) this.reveal();
    else this.checkAllGuessed();
    this.sync();
  }
  stateFor(p) {
    const drawing = p.id === this.drawer;
    let word = '';
    if (this.word) {
      if (drawing || p.done || this.phase === 'reveal') word = this.word;
      else if (this.settings.mode === 'hidden') word = '???';
      else word = [...this.word].map((c, i) => c === ' ' ? '  ' : this.shown.has(i) || c === '-' ? c : '_').join(' ') + '   (' + this.word.split(' ').map(w => w.length).join(', ') + ')';
    }
    const { custom, ...open } = this.settings;
    return {
      type: 'state', code: this.code, isPublic: this.isPublic, phase: this.phase, round: this.round, time: this.time, word,
      drawer: this.drawer, drawerName: this.find(this.drawer)?.name, host: this.host(),
      // custom words are secret from everyone but the host
      settings: p.id === this.host() ? this.settings : open,
      choices: drawing && this.phase === 'choose' ? this.choices : null,
      // points earned this turn, shown on the score screen
      results: this.phase === 'reveal' ? this.players.map(x => ({ name: x.name, gain: this.gains.get(x.id) || 0 })).sort((a, b) => b.gain - a.gain) : null,
      players: this.players.map(({ id, name, avatar, score, done }) => ({ id, name, avatar, score, done })),
    };
  }
  sync() { for (const p of this.players) p.send(this.stateFor(p)); }

  customWords() { return [...new Set(this.settings.custom.split(',').map(w => w.trim().slice(0, 32)).filter(Boolean))]; }
  start() {
    if (this.phase !== 'lobby' && this.phase !== 'over') return null;
    if (this.players.length < 2) return 'You need at least 2 players.';
    const n = this.customWords().length;
    if ((this.settings.only || n) && n < 10) return `Add at least 10 custom words (you have ${n}).`;
    this.stop(); this.used.clear();
    this.players.forEach(p => { p.score = 0; });
    this.round = 1; this.queue = this.players.map(p => p.id);
    this.next();
    return null;
  }
  next() {
    this.stop();
    if (!this.queue.length) {
      if (++this.round > this.settings.rounds) return this.end();
      this.queue = this.players.map(p => p.id);
    }
    this.drawer = this.queue.shift();
    this.word = ''; this.ops = []; this.phase = 'choose'; this.time = 15; this.gains.clear();
    this.players.forEach(p => { p.done = false; });
    const { only, lang, count, mode } = this.settings, custom = this.customWords();
    const pool = only ? custom : [...new Set([...WORDS[lang].split(','), ...custom])];
    let fresh = shuffle(pool.filter(w => !this.used.has(w)));
    if (fresh.length < count * 2) fresh = shuffle(pool);
    this.choices = Array.from({ length: count }, (_, i) => mode === 'combo' ? `${fresh[(2 * i) % fresh.length]} ${fresh[(2 * i + 1) % fresh.length]}` : fresh[i % fresh.length]);
    this.all({ type: 'ops', ops: [] });
    this.sync();
    this.every(1000, () => { if (--this.time <= 0) this.choose(this.choices[0]); else this.all({ type: 'time', time: this.time }); });
  }
  choose(word) {
    if (this.phase !== 'choose' || !this.choices.includes(word)) return;
    this.stop();
    this.word = word; word.split(' ').forEach(w => this.used.add(w)); this.used.add(word);
    this.phase = 'draw'; this.time = this.settings.drawtime; this.shown = new Set();
    const total = this.time;
    const letters = shuffle([...word].map((c, i) => c === ' ' || c === '-' ? -1 : i).filter(i => i >= 0));
    const hints = this.settings.mode === 'hidden' ? 0 : Math.max(0, Math.min(this.settings.hints, letters.length - 1));
    this.say(this.find(this.drawer).name + ' is drawing now', 'sys');
    this.sync();
    this.every(1000, () => {
      this.time--;
      for (let h = 1; h <= hints; h++) if (this.time === Math.floor(total * (hints - h + 1) / (hints + 2))) { this.shown.add(letters[h - 1]); this.sync(); }
      if (this.time <= 0) this.reveal(); else this.all({ type: 'time', time: this.time });
    });
  }
  guess(p, text) {
    text = String(text || '').trim().slice(0, 80);
    if (!text) return;
    if (this.phase === 'draw') {
      // people who already know the word can only chat with each other
      if (p.done || p.id === this.drawer) {
        for (const x of this.players) if (x.done || x.id === this.drawer) x.send({ type: 'chat', text: `${p.name}: ${text}`, cls: 'ok' });
        return;
      }
      if (norm(text) === norm(this.word)) {
        const points = 50 + Math.round(250 * this.time / this.settings.drawtime);
        p.done = true; p.score += points; this.gains.set(p.id, points);
        const d = this.find(this.drawer);
        if (d) {
          const share = Math.round(points / (this.players.length - 1) / 2) + 10;
          d.score += share; this.gains.set(d.id, (this.gains.get(d.id) || 0) + share);
        }
        this.say(`${p.name} guessed the word! +${points}`, 'ok', 'correct');
        this.sync();
        return this.checkAllGuessed();
      }
      if (near(norm(text), norm(this.word))) return p.send({ type: 'chat', text: `"${text}" is close!`, cls: 'sys', sfx: 'close' });
    }
    this.say(`${p.name}: ${text}`);
  }
  checkAllGuessed() { if (this.phase === 'draw' && this.players.every(p => p.done || p.id === this.drawer)) this.reveal(); }
  reveal() {
    this.stop();
    if (this.word) this.say(`The word was "${this.word}"`, 'sys');
    this.phase = 'reveal';
    this.sync();
    this.later(6000, () => this.next());
  }
  end() {
    this.stop(); this.phase = 'over'; this.word = ''; this.drawer = 0; this.round = this.settings.rounds; this.time = 0;
    this.sync();
    if (this.isPublic) this.later(12000, () => this.start());
  }
  draw(id, msg) {
    if (this.phase !== 'draw' || id !== this.drawer) return;
    if (msg.type === 'clear') this.ops = [];
    else if (msg.type === 'undo') { const g = this.ops.at(-1)?.g; while (this.ops.length && this.ops.at(-1).g === g) this.ops.pop(); }
    else {
      const o = msg.op, num = Number.isFinite;
      if (!o || this.ops.length > 20000 || !/^#[0-9a-f]{6}$/i.test(o.c) || !num(o.g)) return;
      let clean;
      if (o.t === 'f' && num(o.x) && num(o.y)) clean = { t: 'f', x: o.x, y: o.y, c: o.c, g: o.g };
      else if (o.t === 's' && num(o.w) && o.w > 0 && o.w <= 80 && Array.isArray(o.p) && o.p.length > 0 && o.p.length < 500 && o.p.every(q => Array.isArray(q) && q.length === 2 && q.every(num)))
        clean = { t: 's', p: o.p, w: o.w, c: o.c, g: o.g };
      else return;
      this.ops.push(clean);
      return this.all({ type: 'op', op: clean }, id);
    }
    this.all({ type: 'ops', ops: this.ops });
  }
  handle(id, msg) {
    const p = this.find(id); if (!p) return;
    const isHost = !this.isPublic && id === this.host();
    if (msg.type === 'guess') this.guess(p, msg.text);
    else if (msg.type === 'choose' && id === this.drawer) this.choose(msg.word);
    else if (msg.type === 'settings' && isHost && (this.phase === 'lobby' || this.phase === 'over')) { this.configure(msg.settings); this.sync(); }
    else if (msg.type === 'start' && isHost) { const error = this.start(); if (error) p.send({ type: 'chat', text: error, cls: 'sys' }); }
    else if ((msg.type === 'kick' || msg.type === 'ban') && isHost && msg.target !== id) this.remove(msg.target, msg.type === 'ban');
    else if (['op', 'undo', 'clear'].includes(msg.type)) this.draw(id, msg);
  }
}
module.exports = { Room, newCode, cleanName };
