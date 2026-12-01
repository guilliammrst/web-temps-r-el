/**
 * Manual verification for the native WebSocket chat (séance 2) and the
 * authenticated REST/SSE endpoints. Run against a live, seeded stack:
 *
 *   node backend/scripts/verify-native-ws.js
 *
 * Proves: no/forged token refused, message broadcast with the server-side
 * author, restaurant isolation, malformed message refused, REST without a
 * token refused (401).
 */
const WebSocket = require('ws');

const API_URL = process.env.API_URL ?? 'http://localhost:3847';
const WS_URL = API_URL.replace(/^http/, 'ws') + '/ws/chat';
const PASSWORD = 'password123';

async function login(name) {
  const response = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, password: PASSWORD }),
  });
  if (!response.ok) throw new Error(`login ${name} failed: ${response.status}`);
  return (await response.json()).accessToken;
}

function open(token) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
    ws.messages = [];
    ws.on('message', (data) => ws.messages.push(JSON.parse(data.toString())));
    ws.on('open', () => resolve({ ws }));
    ws.on('unexpected-response', (_req, res) => resolve({ refused: res.statusCode }));
    ws.on('error', () => {});
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(label, ok) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures++;
}

(async () => {
  check('no token refused (401)', (await open('')).refused === 401);
  check('forged token refused (401)', (await open('forged.token.value')).refused === 401);

  const alice = (await open(await login('alice-waiter'))).ws;
  const bob = (await open(await login('bob-cook'))).ws;
  const daniel = (await open(await login('daniel-waiter'))).ws; // other restaurant
  await sleep(300);

  alice.send(JSON.stringify({
    type: 'chat:message:create',
    clientMessageId: 'm1',
    channelId: 'restaurant:paris-01',
    content: 'Allergie table 12',
    author: 'mallory', // must be ignored
  }));
  await sleep(300);
  const received = bob.messages.find((m) => m.type === 'chat:message:created');
  check('same-restaurant client receives the message', !!received);
  check('author comes from the JWT, not the payload', received?.author === 'alice-waiter');
  check('sender gets an accepted ack', alice.messages.some((m) => m.type === 'chat:message:ack' && m.accepted));
  check('other restaurant receives nothing', !daniel.messages.some((m) => m.type === 'chat:message:created'));

  alice.send('not json');
  alice.send(JSON.stringify({ type: 'chat:message:create', clientMessageId: 'm2', channelId: 'restaurant:lyon-02', content: 'x' }));
  await sleep(300);
  check('malformed message refused', alice.messages.some((m) => m.errorCode === 'invalid_message'));
  check('foreign channel refused', alice.messages.some((m) => m.errorCode === 'forbidden_channel'));

  const rest = await fetch(`${API_URL}/orders`);
  check('GET /orders without token -> 401', rest.status === 401);

  for (const ws of [alice, bob, daniel]) ws.close();
  process.exit(failures ? 1 : 0);
})();
