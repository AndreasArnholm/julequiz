const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dgram = require('dgram');
const crypto = require('crypto');
const { exec } = require('child_process');
const QRCode = require('qrcode');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const SAVE_FILE = process.env.SAVE_FILE || path.join(__dirname, 'spill.json');
const PUBLIC = path.join(__dirname, 'public');
// Hosted on the internet (see deploy/README.md): PUBLIC_URL is the address players use, and the TV
// screen needs HOST_CODE. Without PUBLIC_URL the quiz runs at home, and only this PC can control it.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const HOST_CODE = process.env.HOST_CODE || '';
if (PUBLIC_URL && HOST_CODE.length < 10) {
  console.error('HOST_CODE må ha minst 10 tegn når PUBLIC_URL er satt. Ellers kan hvem som helst styre quizen.');
  process.exit(1);
}

// The quizzes the host can choose between in the lobby.
const QUIZZES = Object.fromEntries([
  ['jul', 'Julequiz', 'questions.json', '/logo.svg'],
  ['nyttar', 'Nyttårsquiz', 'questions-nyttar.json', '/logo-nyttar.svg'],
].map(([id, name, file, logo]) => {
  const questions = JSON.parse(fs.readFileSync(path.join(__dirname, file), 'utf8'));
  const numbers = questions.map(q => q.answer).sort((a, b) => a - b);
  if (new Set(numbers).size !== numbers.length) {
    console.error(`To spørsmål i ${file} har samme svar. Hvert tall kan bare brukes én gang.`);
    process.exit(1);
  }
  return [id, { name, logo, questions, numbers }];
}));

// Family figures from the logo (public/figur) and the only name each can have. Also listed in public/felles.js.
const FAMILY = { far: 'Carsten', mor: 'Vichittra', datter: 'Elin', sonn: 'Andreas', ludmila: 'Ludmila', per: 'Per', jan: 'Jan', elisa: 'Elisa', arnar: 'Arnar', lars: 'Lars', line: 'Line', marit: 'Marit', vivian: 'Vivian', sunniva: 'Sunniva', anh: 'Anh' };
const AVATARS = ['🎅', '🤶', '⛄', '🦌', '🐧', '🎄', '🧝', '🐻', '🦊', '🐷', '🐱', '🎁', '⭐', '🍪', '🦉', '🐶',
  ...Object.keys(FAMILY)];
const COLORS = ['#e0394a', '#2f9e6e', '#f0b429', '#4f8fe6', '#e8793a', '#a06bd6', '#2bb3b1', '#e36aa5',
  '#8bbf3f', '#b98a5a', '#6f7de8', '#d9534f', '#3fae8f', '#c9a227', '#5aa9d6', '#c06fb0'];

// ---------- Game state ----------
// phase: lobby -> question -> pause -> review -> final
const newGame = (quiz = 'jul') => ({ quiz, phase: 'lobby', index: 0, revealed: false, open: false, players: [] });
let game = newGame();
const quiz = () => QUIZZES[game.quiz];
try {
  const saved = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8'));
  saved.quiz ||= 'jul'; // saved before there was a choice
  if (!(saved.index < QUIZZES[saved.quiz].questions.length)) throw new Error('questions were removed');
  game = saved;
  console.log('Fortsetter spillet som var i gang.');
} catch { /* no saved game */ }

const clients = new Set(); // { res, token }

const save = () => fs.writeFileSync(SAVE_FILE, JSON.stringify(game));
const byToken = token => token && game.players.find(p => p.token === token);
const isOnline = p => [...clients].some(c => c.token === p.token);
// Whoever has not answered when the quiz moves on gets one of their unused numbers at random.
function fillMissing() {
  for (const p of game.players) {
    if (game.index in p.answers) continue;
    const used = Object.values(p.answers), free = quiz().numbers.filter(n => !used.includes(n));
    p.answers[game.index] = free[crypto.randomInt(free.length)];
    (p.random ||= {})[game.index] = true;
  }
}
// Going back lets those players answer for themselves after all.
function undoRandom() {
  for (const p of game.players) {
    if (!p.random?.[game.index]) continue;
    delete p.answers[game.index];
    delete p.random[game.index];
  }
}
const step = () => `${game.phase}:${game.index}:${game.revealed}`;

function score(p) {
  let counted = 0;
  if (game.phase === 'review') counted = game.index + (game.revealed ? 1 : 0);
  if (game.phase === 'final') counted = quiz().questions.length;
  return quiz().questions.slice(0, counted).filter((q, i) => p.answers[i] === q.answer).length;
}

function view(token) {
  const { phase, index, revealed } = game;
  // Phones never get the question text: it is only to be read on the TV.
  const showsQuestion = token === 'tv' && (phase === 'question' || phase === 'review');
  const scores = game.players.map(score);
  const me = byToken(token);
  return {
    phase, index, revealed, step: step(),
    open: game.open !== false, // answers open when the TV has finished reading the question
    quiz: { id: game.quiz, name: quiz().name, logo: quiz().logo },
    quizzes: Object.entries(QUIZZES).map(([id, { name }]) => ({ id, name })),
    total: quiz().questions.length,
    numbers: quiz().numbers,
    avatars: AVATARS,
    question: showsQuestion ? quiz().questions[index].text : null,
    // Subtitles. The TV shows the chosen language once the question has been read.
    thai: token === 'tv' && phase === 'question' ? quiz().questions[index].thai || null : null,
    russisk: token === 'tv' && phase === 'question' ? quiz().questions[index].russisk || null : null,
    // Illustration (public/bilder/<image>.svg), shown on the TV once the question has been read.
    image: token === 'tv' && phase === 'question' && game.open !== false ? quiz().questions[index].image || null : null,
    // The answer never leaves the server before it is revealed.
    answer: phase === 'review' && revealed ? quiz().questions[index].answer : null,
    players: game.players.map((p, i) => ({
      id: p.id, name: p.name, avatar: p.avatar, color: p.color,
      online: isOnline(p),
      answered: phase === 'question' && index in p.answers,
      guess: phase === 'review' ? p.answers[index] ?? null : null,
      random: phase === 'review' && !!p.random?.[index],
      score: scores[i],
      place: 1 + scores.filter(s => s > scores[i]).length,
    })),
    me: me ? { id: me.id, answers: me.answers, random: me.random || {} } : null,
  };
}

const send = c => c.res.write(`data: ${JSON.stringify(view(c.token))}\n\n`);
const broadcast = () => clients.forEach(send);
const changed = () => { save(); broadcast(); };

class UserError extends Error {}

function join({ name, avatar }) {
  name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 14);
  const named = n => game.players.find(p => p.name.toLowerCase() === n.toLowerCase());
  if (Object.hasOwn(FAMILY, avatar) && !named(name)) {
    if (game.players.some(p => p.avatar === avatar)) throw new UserError('Figuren er allerede valgt. Velg en annen.');
    name = FAMILY[avatar];
  }
  if (!name) throw new UserError('Skriv inn navnet ditt.');
  const existing = named(name);
  if (existing) {
    // Lets someone back in from another browser or after clearing their phone.
    if (isOnline(existing)) throw new UserError('Navnet er allerede i bruk. Velg et annet.');
    return { token: existing.token };
  }
  if (game.phase !== 'lobby' && game.phase !== 'question') throw new UserError('Quizen er ferdig spilt. Vent på neste runde!');
  const taken = game.players.map(p => p.avatar);
  const free = AVATARS.filter(a => !taken.includes(a));
  if (!AVATARS.includes(avatar) || (taken.includes(avatar) && free.length)) avatar = free[0] || AVATARS[0];
  const usedColors = game.players.map(p => p.color);
  const color = COLORS.find(c => !usedColors.includes(c)) || COLORS[game.players.length % COLORS.length];
  const player = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, avatar, color, answers: {} };
  game.players.push(player);
  changed();
  return { token: player.token };
}

function answer({ token, index, value }) {
  const p = byToken(token);
  if (!p) throw new UserError('Du er ikke med i spillet. Last siden på nytt.');
  if (game.phase !== 'question' || index !== game.index) throw new UserError('Dette spørsmålet er avsluttet.');
  if (game.open === false) throw new UserError('Vent til spørsmålet er lest opp.');
  if (index in p.answers) throw new UserError('Du har allerede svart.');
  if (!quiz().numbers.includes(value)) throw new UserError('Ugyldig tall.');
  if (Object.values(p.answers).includes(value)) throw new UserError('Du har allerede brukt dette tallet.');
  p.answers[index] = value;
  changed();
  return {};
}

function host({ action, step: seen, id }) {
  // Ignore a double press: the screen must have seen the current step.
  if (seen !== step()) return {};
  const last = quiz().questions.length - 1;
  if (action === 'next') {
    if (game.phase === 'lobby') {
      if (!game.players.length) throw new UserError('Ingen er med ennå.');
      Object.assign(game, { phase: 'question', index: 0, open: false });
    } else if (game.phase === 'question') {
      fillMissing();
      if (game.index < last) Object.assign(game, { index: game.index + 1, open: false });
      else game.phase = 'pause';
    } else if (game.phase === 'pause') {
      Object.assign(game, { phase: 'review', index: 0, revealed: false });
    } else if (game.phase === 'review') {
      if (!game.revealed) game.revealed = true;
      else if (game.index < last) Object.assign(game, { index: game.index + 1, revealed: false });
      else game.phase = 'final';
    }
  } else if (action === 'back') {
    if (game.phase === 'question' && game.index > 0) {
      Object.assign(game, { index: game.index - 1, open: true });
      undoRandom();
    } else if (game.phase === 'pause') {
      game.phase = 'question';
      undoRandom();
    }
    else if (game.phase === 'review') {
      if (game.revealed) game.revealed = false;
      else if (game.index > 0) Object.assign(game, { index: game.index - 1, revealed: true });
    } else if (game.phase === 'final') Object.assign(game, { phase: 'review', index: last, revealed: true });
  } else if (action === 'open') {
    if (game.phase !== 'question' || game.open !== false) return {};
    game.open = true;
  } else if (action === 'kick') {
    game.players = game.players.filter(p => p.id !== id);
  } else if (action === 'reset') {
    game = newGame(game.quiz);
  } else if (action === 'quiz') {
    if (game.phase !== 'lobby' || !Object.hasOwn(QUIZZES, id)) return {};
    game.quiz = id;
  }
  changed();
  return {};
}

// ---------- Network ----------
const ownAddresses = () => Object.values(os.networkInterfaces()).flat().map(i => i.address);

// Connecting a UDP socket sends nothing, but tells us which address the default route uses.
function lanAddress() {
  if (process.env.LAN_IP) return Promise.resolve(process.env.LAN_IP);
  return new Promise(resolve => {
    const fallback = () => {
      const nets = Object.values(os.networkInterfaces()).flat()
        .filter(i => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'));
      resolve(nets.length ? nets[0].address : 'localhost');
    };
    const s = dgram.createSocket('udp4');
    s.once('error', () => { s.close(); fallback(); });
    s.connect(53, '8.8.8.8', () => { const { address } = s.address(); s.close(); resolve(address); });
  });
}
const joinUrl = async () => PUBLIC_URL || `http://${await lanAddress()}:${PORT}`;

const isThisPc = req => {
  const a = req.socket.remoteAddress.replace('::ffff:', '');
  return a === '::1' || a.startsWith('127.') || ownAddresses().includes(a);
};

// Behind a web server every visitor seems to come from the same machine, so a hosted quiz uses a cookie instead.
const PASS = crypto.createHmac('sha256', HOST_CODE).update('julequiz-vert').digest('hex');
const same = (a, b) => crypto.timingSafeEqual(...[a, b].map(x => crypto.createHash('sha256').update(String(x)).digest()));
const isHost = req => PUBLIC_URL
  ? (req.headers.cookie || '').split(/; */).some(c => c.startsWith('vert=') && same(c.slice(5), PASS))
  : isThisPc(req);

const FILES = {
  '/': ['mobil.html', 'text/html'],
  '/tv': ['tv.html', 'text/html'],
  '/vert': ['vert.html', 'text/html'],
  '/logo.svg': ['logo.svg', 'image/svg+xml'],
  '/logo-nyttar.svg': ['logo-nyttar.svg', 'image/svg+xml'],
  ...Object.fromEntries(Object.keys(FAMILY).map(f => [`/figur/${f}.svg`, [`figur/${f}.svg`, 'image/svg+xml']])),
  '/felles.css': ['felles.css', 'text/css'],
  '/felles.js': ['felles.js', 'text/javascript'],
};
const ACTIONS = { '/api/join': join, '/api/answer': answer, '/api/host': host };

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 10000) { reject(new UserError('For mye data.')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(body) || {}); } catch { reject(new UserError('Ugyldig forespørsel.')); } });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const reply = (status, type, body) => {
    res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
    res.end(body);
  };
  const json = (status, data) => reply(status, 'application/json', JSON.stringify(data));
  try {
    if (req.method === 'POST' && ACTIONS[url.pathname]) {
      const body = await readBody(req);
      if (url.pathname === '/api/host' && !isHost(req)) return json(403, { error: 'Bare TV-skjermen kan styre quizen.' });
      return json(200, ACTIONS[url.pathname](body));
    }
    if (req.method === 'POST' && url.pathname === '/api/login' && PUBLIC_URL) {
      const { code } = await readBody(req);
      if (!same(code, HOST_CODE)) {
        await new Promise(r => setTimeout(r, 1000)); // slows down guessing
        return json(403, { error: 'Feil kode. Prøv igjen.' });
      }
      const secure = PUBLIC_URL.startsWith('https:') ? '; Secure' : '';
      res.setHeader('Set-Cookie', `vert=${PASS}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict${secure}`);
      return json(200, {});
    }
    // For the deploy script: a new version waits while a game is being played.
    if (url.pathname === '/healthz') {
      return json(200, { ok: true, version: process.env.VERSION || 'dev', busy: game.players.length > 0 && game.phase !== 'final' && clients.size > 0 });
    }
    if (url.pathname === '/tv' && PUBLIC_URL && !isHost(req)) { res.writeHead(302, { Location: '/vert' }); return res.end(); }
    if (url.pathname === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      const token = url.searchParams.get('token');
      // Only the TV screen gets to see the questions.
      const client = { res, token: token === 'tv' && PUBLIC_URL && !isHost(req) ? null : token };
      clients.add(client);
      res.on('close', () => { clients.delete(client); broadcast(); });
      return broadcast();
    }
    if (url.pathname === '/qr.svg') {
      const svg = await QRCode.toString(await joinUrl(), { type: 'svg', margin: 1, color: { dark: '#12213f', light: '#fffaf0' } });
      return reply(200, 'image/svg+xml', svg);
    }
    if (url.pathname === '/api/url') return json(200, { url: await joinUrl(), hosted: !!PUBLIC_URL });
    const file = FILES[url.pathname] || (/^\/bilder\/[a-z0-9-]+\.svg$/.test(url.pathname) && fs.existsSync(path.join(PUBLIC, url.pathname))
      && [url.pathname, 'image/svg+xml']);
    if (file) return reply(200, file[1], fs.readFileSync(path.join(PUBLIC, file[0])));
    reply(404, 'text/plain', 'Finnes ikke');
  } catch (e) {
    if (e instanceof UserError) return json(400, { error: e.message });
    console.error(e);
    if (!res.headersSent) json(500, { error: 'Noe gikk galt.' });
  }
});

setInterval(() => clients.forEach(c => c.res.write('event: ping\ndata: 1\n\n')), 8000).unref();

server.on('error', e => {
  console.error(e.code === 'EADDRINUSE'
    ? `Port ${PORT} er opptatt. Quizen kjører kanskje allerede i et annet vindu.`
    : e);
  process.exit(1);
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
server.listen(PORT, HOST, async () => {
  if (PUBLIC_URL) return console.log(`Quizen kjører på ${PUBLIC_URL} (TV-skjerm: ${PUBLIC_URL}/tv)`);
  const tv = `http://localhost:${PORT}/tv`;
  console.log(`\n  TV-skjerm (denne PC-en):  ${tv}\n  Mobiler:                  ${await joinUrl()}\n`);
  // Edge has the best Norwegian voices for reading the questions aloud.
  if (process.argv.includes('--open')) exec(`start "" msedge "${tv}" || start "" "${tv}"`);
});
