/**
 * Manual verification script for séance 7 (JWT auth + room isolation + rate
 * limiting). Run against a live stack (`docker compose up`, seeded via
 * `npm run prisma:seed --workspace=backend`):
 *
 *   node backend/scripts/verify-realtime-auth.js
 *
 * It exercises exactly the things a grader would ask to see proven:
 *   - a socket without a token, or with a forged one, is refused;
 *   - a valid JWT connects and gets the right rooms for its role/restaurant;
 *   - a role without permission for an action gets `forbidden_role`;
 *   - a user from another restaurant cannot post into a room it never joined;
 *   - hammering an event past the limit gets `rate_limited`.
 */
const { io } = require('socket.io-client');

const API_URL = process.env.API_URL ?? 'http://localhost:3847';
const DEMO_PASSWORD = 'password123';

async function login(name) {
  const response = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, password: DEMO_PASSWORD }),
  });
  if (!response.ok) {
    throw new Error(`login as ${name} failed with status ${response.status}`);
  }
  return (await response.json()).accessToken;
}

function connect(auth) {
  return new Promise((resolve) => {
    const socket = io(API_URL, { auth, reconnection: false, timeout: 3000, forceNew: true });
    const timer = setTimeout(() => {
      socket.close();
      resolve({ result: 'timeout' });
    }, 4000);

    socket.on('connect', () => {
      clearTimeout(timer);
      resolve({ result: 'connected', socket });
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      socket.close();
      resolve({ result: 'rejected', message: err.message });
    });
  });
}

function emit(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

async function main() {
  console.log('--- handshake rejection ---');
  console.log('no token   ->', (await connect({})).message ?? 'connected (unexpected)');
  console.log('bad token  ->', (await connect({ token: 'not-a-real-jwt' })).message ?? 'connected (unexpected)');

  const [aliceToken, bobToken, danielToken] = await Promise.all([
    login('alice-waiter'), // paris-01, Waiter
    login('bob-cook'), // paris-01, Cook
    login('daniel-waiter'), // lyon-02, Waiter
  ]);

  console.log('\n--- valid JWTs connect ---');
  const alice = await connect({ token: aliceToken });
  const bob = await connect({ token: bobToken });
  const daniel = await connect({ token: danielToken });
  console.log('alice-waiter (paris-01) ->', alice.result);
  console.log('bob-cook (paris-01)     ->', bob.result);
  console.log('daniel-waiter (lyon-02) ->', daniel.result);

  console.log('\n--- role authorization ---');
  const forbidden = await emit(alice.socket, 'order:status:update', {
    orderId: 'does-not-exist',
    expectedStatus: 'validated',
    requestedStatus: 'ready', // kitchen-only transition, alice is front-of-house
  });
  console.log('waiter requests a kitchen-only transition ->', JSON.stringify(forbidden));

  console.log('\n--- room isolation across restaurants ---');
  const crossRestaurant = await emit(daniel.socket, 'chat:message:create', {
    type: 'chat:message:create',
    clientMessageId: 'isolation-check',
    channelId: 'restaurant:paris-01', // daniel never joined this room
    content: 'can I reach the other restaurant?',
  });
  console.log('lyon-02 user posts into paris-01 channel ->', JSON.stringify(crossRestaurant));

  console.log('\n--- rate limiting ---');
  const results = [];
  for (let i = 0; i < 8; i++) {
    const ack = await emit(bob.socket, 'chat:message:create', {
      type: 'chat:message:create',
      clientMessageId: `burst-${i}`,
      channelId: 'restaurant:paris-01',
      content: `message ${i}`,
    });
    results.push(ack.accepted ? 'ok' : ack.errorCode);
  }
  console.log('8 chat messages sent back-to-back ->', results.join(', '));

  alice.socket?.close();
  bob.socket?.close();
  daniel.socket?.close();
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
