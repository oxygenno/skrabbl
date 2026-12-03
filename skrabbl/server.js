// HTTP server: serves public/, hands out room codes, relays live events (SSE) and actions (POST).
const os = require('os'), http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { Room, newCode, cleanName } = require('./room');
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0'; // reachable on your network. HOST=127.0.0.1 for this computer only.

// This computer's Wi-Fi/Ethernet address, so invite links work on other devices.
function lanUrl() {
  if (HOST !== '0.0.0.0') return null;
  const found = Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => list.map(a => ({ name, ...a })))
    .filter(a => (a.family === 'IPv4' || a.family === 4) && !a.internal && /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address));
  // prefer real adapters over virtual ones (VPN, Docker, virtual machines)
  const virtual = a => /vethernet|virtual|vmware|vbox|docker|wsl|^br-|^veth|^utun|^tun/i.test(a.name) ? 1 : 0;
  found.sort((a, b) => virtual(a) - virtual(b) || b.address.startsWith('192.168') - a.address.startsWith('192.168'));
  return found.length ? `http://${found[0].address}:${PORT}` : null;
}
const FILES = { '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'], '/client.js': ['client.js', 'text/javascript'], '/avatar.js': ['avatar.js', 'text/javascript'], '/sound.js': ['sound.js', 'text/javascript'], '/bg.svg': ['bg.svg', 'image/svg+xml'] };
const rooms = new Map(), sessions = new Map();

function makeRoom(isPublic) {
  if (rooms.size >= 200) return null;
  let code; do code = newCode(); while (rooms.has(code));
  const room = new Room(code, isPublic);
  rooms.set(code, room);
  expireWhenEmpty(room);
  return room;
}
// Empty rooms stay for 10 minutes so a shared link survives a refresh.
function expireWhenEmpty(room) {
  clearTimeout(room.expiry);
  room.expiry = setTimeout(() => { if (!room.players.length) { room.stop(); rooms.delete(room.code); } }, 10 * 60000);
  room.expiry.unref();
}
const json = (res, status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const file = req.method === 'GET' && Object.hasOwn(FILES, url.pathname) && FILES[url.pathname];
  if (file) {
    res.writeHead(200, { 'Content-Type': file[1] + '; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'public', file[0])));
  }
  if (req.method === 'GET' && url.pathname === '/info') return json(res, 200, { base: process.env.PUBLIC_URL?.replace(/\/$/, '') || null, lan: lanUrl() });
  if (req.method === 'POST' && url.pathname === '/create') {
    const room = makeRoom(false);
    return room ? json(res, 200, { code: room.code }) : json(res, 503, { error: 'Server is full' });
  }
  if (req.method === 'POST' && url.pathname === '/play') {
    const lang = url.searchParams.get('lang');
    const name = url.searchParams.get('name'), client = url.searchParams.get('client');
    // skip public rooms where this name is taken or this player is banned
    let room = [...rooms.values()].find(r => r.isPublic && r.settings.lang === lang && !r.refusal(name, client));
    if (!room) { room = makeRoom(true); room?.configure({ lang }); }
    return room ? json(res, 200, { code: room.code }) : json(res, 503, { error: 'Server is full' });
  }
  if (req.method === 'GET' && url.pathname === '/check') {
    const room = rooms.get(String(url.searchParams.get('room')).toUpperCase());
    if (!room) return json(res, 404, { error: 'No room with that code' });
    const error = room.refusal(url.searchParams.get('name'), url.searchParams.get('client'));
    if (error) return json(res, 409, { error });
    return json(res, 200, { code: room.code });
  }
  if (req.method === 'GET' && url.pathname === '/events') {
    const room = rooms.get(url.searchParams.get('room'));
    const name = cleanName(url.searchParams.get('name')), client = url.searchParams.get('client') || '';
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const send = msg => { if (!res.writableEnded) res.write('data: ' + JSON.stringify(msg) + '\n\n'); };
    // checked again here: someone may have taken the name since /check
    const error = room ? room.refusal(name, client) : 'No room with that code';
    if (error) { send({ type: 'refused', error }); return res.end(); }
    const key = crypto.randomUUID();
    send({ type: 'key', key });
    const id = room.join({ name, client, avatar: url.searchParams.get('avatar'), send, close: () => { sessions.delete(key); res.end(); } });
    clearTimeout(room.expiry);
    sessions.set(key, { room, id });
    const ping = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 20000);
    res.on('close', () => {
      clearInterval(ping); sessions.delete(key); room.leave(id);
      if (!room.players.length) { room.stop(); expireWhenEmpty(room); }
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/act') {
    const chunks = []; let size = 0;
    req.on('data', d => { size += d.length; if (size > 100000) req.destroy(); else chunks.push(d); });
    req.on('end', () => {
      try {
        const msg = JSON.parse(Buffer.concat(chunks).toString()), s = sessions.get(msg.key);
        // a request carries every action queued since the last one
        if (s && Array.isArray(msg.batch)) for (const m of msg.batch.slice(0, 100)) { if (m) s.room.handle(s.id, m); }
        res.writeHead(s ? 204 : 403);
      } catch { res.writeHead(400); }
      res.end();
    });
    return;
  }
  res.writeHead(404); res.end('Not found');
}).listen(PORT, HOST, () => {
  console.log(`Open http://localhost:${PORT}`);
  if (lanUrl()) console.log(`Same Wi-Fi: ${lanUrl()}`);
});
