// Plays both quizzes against a separate test server, without touching a saved game.
const { spawn } = require('child_process');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const PORT = 3999, base = `http://127.0.0.1:${PORT}`;
const SAVE_FILE = path.join(os.tmpdir(), `julequiz-test-${process.pid}.json`);
const QUIZZES = { jul: require('./questions.json'), nyttar: require('./questions-nyttar.json') };
const env = { ...process.env, PORT, HOST: '127.0.0.1', SAVE_FILE };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let srv;
const start = async () => {
  srv = spawn(process.execPath, ['server.js'], { cwd: __dirname, env, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/url'); return; } catch { await sleep(100); } }
  throw new Error('server did not start');
};
const post = async (p, d) => { const r = await fetch(base + p, { method: 'POST', body: JSON.stringify(d) }); return { status: r.status, ...(await r.json()) }; };
const look = async (token = '') => {
  const ac = new AbortController();
  const r = await fetch(`${base}/events?token=${token}`, { signal: ac.signal });
  const { value } = await r.body.getReader().read(); ac.abort();
  return JSON.parse(Buffer.from(value).toString().split('\n')[0].slice(6));
};
const host = async action => post('/api/host', { action, step: (await look()).step });

// On the internet nobody but the logged-in TV screen may control the game or see the questions.
async function hosted() {
  srv.kill(); await sleep(300);
  Object.assign(env, { PUBLIC_URL: 'https://quiz.example', HOST_CODE: 'riktig-kode-123' });
  await start();
  const get = (p, cookie = '') => fetch(base + p, { headers: { cookie }, redirect: 'manual' });
  const send = (p, d, cookie = '') => fetch(base + p, { method: 'POST', headers: { cookie }, body: JSON.stringify(d) });
  const seen = async cookie => { const r = await get('/events?token=tv', cookie), { value } = await r.body.getReader().read(); return JSON.parse(Buffer.from(value).toString().split('\n')[0].slice(6)); };
  assert.equal((await (await get('/api/url')).json()).url, 'https://quiz.example');
  assert.equal((await (await get('/healthz')).json()).busy, false);
  assert.equal((await get('/tv')).headers.get('location'), '/vert');
  assert.equal((await send('/api/login', { code: 'feil' })).status, 403);
  assert.equal((await send('/api/login', {})).status, 403);
  const login = await send('/api/login', { code: 'riktig-kode-123' }), set = login.headers.get('set-cookie');
  assert.match(set, /HttpOnly; SameSite=Strict; Secure/);
  const cookie = set.split(';')[0];
  assert.equal((await get('/tv', cookie)).status, 200);
  await send('/api/join', { name: 'Anne' });
  const next = { action: 'next', step: 'lobby:0:false' };
  assert.equal((await send('/api/host', next)).status, 403, 'visitors cannot control the game');
  assert.equal((await send('/api/host', next, 'vert=feil')).status, 403);
  assert.equal((await send('/api/host', next, cookie)).status, 200);
  assert.equal((await seen('')).question, null, 'visitors cannot read the questions');
  assert.equal((await seen(cookie)).question, QUIZZES.nyttar[0].text, 'the choice survives a restart');
}

async function play(quiz) {
  const Q = QUIZZES[quiz];
  await post('/api/host', { action: 'quiz', id: 'finnes ikke', step: 'lobby:0:false' });
  await post('/api/host', { action: 'quiz', id: quiz, step: 'lobby:0:false' });
  assert.equal((await look()).quiz.id, quiz);
  assert.equal((await fetch(base + (await look()).quiz.logo)).status, 200);
  assert.deepEqual((await look()).numbers, Q.map(q => q.answer).sort((a, b) => a - b));
  assert.equal((await host('next')).status, 400, 'cannot start without players');
  const a = (await post('/api/join', { name: 'Anne', avatar: '🎅' })).token;
  const b = (await post('/api/join', { name: 'Bo', avatar: '🎅' })).token;
  assert.equal((await post('/api/join', { name: 'anne' })).token, a, 'offline player can rejoin by name');
  let s = await look(a);
  assert.notEqual(s.players[0].avatar, s.players[1].avatar);
  for (const [avatar, name] of Object.entries({ sonn: 'Andreas', mor: 'Vichittra', far: 'Carsten', datter: 'Elin', ludmila: 'Ludmila', per: 'Per', jan: 'Jan', elisa: 'Elisa', arnar: 'Arnar', lars: 'Lars', line: 'Line', marit: 'Marit', vivian: 'Vivian', sunniva: 'Sunniva', anh: 'Anh' })) {
    const { token } = await post('/api/join', { name: 'Tull', avatar });
    const v = await look(token), me = v.players.find(p => p.id === v.me.id);
    assert.deepEqual([me.name, me.avatar], [name, avatar], 'a family figure decides the name');
    assert.equal((await post('/api/join', { name: 'Tull', avatar })).error, 'Figuren er allerede valgt. Velg en annen.');
    assert.equal((await post('/api/join', { name })).token, token, 'rejoin by name still works');
    await post('/api/host', { action: 'kick', id: me.id, step: 'lobby:0:false' });
  }
  await host('next');
  await post('/api/host', { action: 'quiz', id: quiz === 'jul' ? 'nyttar' : 'jul', step: (await look()).step });
  assert.equal((await look()).quiz.id, quiz, 'the quiz cannot be changed while playing');
  for (let i = 0; i < Q.length; i++) {
    s = await look(a);
    assert.equal(s.question, null, 'phones never get the question');
    assert.equal((await look('tv')).question, Q[i].text); assert.equal(s.answer, null);
    assert.equal((await post('/api/answer', { token: a, index: i, value: Q[i].answer })).error, 'Vent til spørsmålet er lest opp.');
    assert.equal((await look('tv')).image, null, 'no picture before the question is read');
    await host('open');
    assert.equal((await look('tv')).image, Q[i].image);
    assert.equal((await look('tv')).thai, Q[i].thai);
    assert.equal((await look('tv')).russisk, Q[i].russisk);
    assert.equal((await look(a)).russisk, null);
    assert.equal((await look(a)).thai, null, 'phones never get the question');
    assert.equal((await look(a)).image, null, 'phones never get the picture');
    assert.equal((await fetch(`${base}/bilder/${Q[i].image}.svg`)).status, 200);
    assert.equal((await post('/api/answer', { token: a, index: i, value: Q[i].answer })).status, 200);
    assert.equal((await post('/api/answer', { token: a, index: i, value: 0 })).status, 400, 'one answer per question');
    if (i === 0) await post('/api/answer', { token: b, index: 0, value: 7 });
    if (i === 1) assert.equal((await post('/api/answer', { token: b, index: 1, value: 7 })).error, 'Du har allerede brukt dette tallet.');
    const old = s.step;
    await host('next');
    await post('/api/host', { action: 'next', step: old }); // double press is ignored
    if (i === 3) { // going back lets Bo replace the random number
      const random = (await look(b)).me.answers[3];
      assert.equal(typeof random, 'number', 'a missing answer gets a random number');
      await host('back');
      assert(!(3 in (await look(b)).me.answers));
      assert.equal((await look(a)).me.answers[3], Q[3].answer, 'real answers are kept');
      await post('/api/answer', { token: b, index: 3, value: random });
      await host('next');
      assert.equal((await look(b)).me.answers[3], random);
    }
    if (i === 9) { srv.kill(); await sleep(300); await start(); } // survives a restart
  }
  assert.equal((await look()).phase, 'pause');
  const bo = (await look(b)).me;
  assert.equal(new Set(Object.values(bo.answers)).size, Q.length, 'every number is used exactly once');
  assert.equal(Object.keys(bo.random).length, Q.length - 2);
  const boScore = n => Q.slice(0, n).filter((q, i) => bo.answers[i] === q.answer).length;
  await host('next');
  for (let i = 0; i < Q.length; i++) {
    s = await look(); assert.equal(s.answer, null); assert.equal(s.players[0].score, i);
    await host('next');
    s = await look(); assert.equal(s.answer, Q[i].answer); assert.equal(s.players[0].score, i + 1); assert.equal(s.players[1].score, boScore(i + 1));
    await host('next');
  }
  s = await look();
  assert.equal(s.phase, 'final'); assert.deepEqual(s.players.map(p => p.place), [1, 2]);
  assert(!JSON.stringify(s).includes(a), 'tokens are never shared');
  await host('reset'); assert.equal((await look()).players.length, 0);
  assert.equal((await look()).quiz.id, quiz, 'a new game keeps the chosen quiz');
}

(async () => {
  await start();
  assert.equal((await look()).quiz.id, 'jul');
  for (const quiz of Object.keys(QUIZZES)) await play(quiz);
  await hosted();
  console.log('Alt OK');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { srv.kill(); fs.rmSync(SAVE_FILE, { force: true }); });
