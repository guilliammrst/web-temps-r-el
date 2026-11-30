/**
 * Automated check of orders: REST isolation, state machine, role visibility
 * and a 3-client Socket.IO scenario (waiter, cook, manager) with chat history.
 * Run against a seeded stack started with THROTTLE_DISABLED=true:
 *
 *   node backend/scripts/verify-orders-rest.js
 */
const { io } = require('socket.io-client');

const U = process.env.API_URL ?? 'http://localhost:3000';
let failures = 0;
function check(label, ok) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const headers = (t) => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + t });

async function login(name) {
  const r = await fetch(U + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, password: 'password123' }),
  });
  if (!r.ok) throw new Error(`login ${name}: ${r.status} (start the stack with THROTTLE_DISABLED=true)`);
  return (await r.json()).accessToken;
}

function connect(token) {
  return new Promise((resolve, reject) => {
    const socket = io(U, { auth: { token }, reconnection: false, forceNew: true });
    socket.events = [];
    socket.onAny((name, payload) => socket.events.push({ name, payload }));
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}
const emit = (socket, name, body) => new Promise((resolve) => socket.emit(name, body, resolve));
const has = (socket, name, predicate = () => true) => socket.events.some((e) => e.name === name && predicate(e.payload));

(async () => {
  const [alice, bob, carole, daniel] = await Promise.all(
    ['alice-waiter', 'bob-cook', 'carole-manager', 'daniel-waiter'].map(login),
  );

  // --- REST -----------------------------------------------------------
  let r = await fetch(U + '/orders', { method: 'POST', headers: headers(alice), body: JSON.stringify({ table: 3, waiter: 'mallory', restaurantId: 'lyon-02', items: [{ name: 'Burger végétarien', price: 12, quantity: 2, comment: 'Sans oignons' }, { name: 'Eau gazeuse', price: 3, quantity: 1 }] }) });
  const order = await r.json();
  check('REST create: waiter and restaurant come from the JWT', r.status === 201 && order.waiter === 'alice-waiter' && order.restaurantId === 'paris-01');
  check('REST create: item names, quantities and comments are stored', order.items?.length === 2 && order.items[0].name === 'Burger végétarien' && order.items[0].comment === 'Sans oignons');
  r = await fetch(U + '/orders', { method: 'POST', headers: headers(alice), body: JSON.stringify({ table: 4, items: [] }) });
  check('order without any item refused (400)', r.status === 400);
  r = await fetch(`${U}/orders/${order.id}/status`, { method: 'PATCH', headers: headers(alice), body: JSON.stringify({ status: 'served' }) });
  check('REST: to_validate -> served refused (400)', r.status === 400);
  r = await fetch(`${U}/orders/${order.id}`, { headers: headers(daniel) });
  check('other restaurant cannot read the order (404)', r.status === 404);
  r = await fetch(`${U}/orders/${order.id}`, { headers: headers(bob) });
  check('cook cannot see a to_validate order (404)', r.status === 404);
  r = await fetch(`${U}/orders/${order.id}/status`, { method: 'PATCH', headers: headers(alice), body: JSON.stringify({ status: 'validated' }) });
  check('waiter validates own order (200)', r.status === 200);
  r = await fetch(`${U}/orders/${order.id}`, { headers: headers(bob) });
  check('cook sees it once validated (200)', r.status === 200);
  r = await fetch(U + '/users', { headers: headers(alice) });
  check('GET /users as waiter -> 403', r.status === 403);
  r = await fetch(U + '/users');
  check('GET /users without token -> 401', r.status === 401);

  // --- 3 Socket.IO clients ---------------------------------------------
  const sAlice = await connect(alice);
  const sBob = await connect(bob);
  const sCarole = await connect(carole);
  const sDaniel = await connect(daniel);
  await sleep(400);
  check('connection: snapshot + presence for every client', [sAlice, sBob, sCarole].every((s) => has(s, 'orders:snapshot') && has(s, 'presence:snapshot')));

  const ack = await emit(sAlice, 'order:create', { table: 7, items: [{ name: 'Risotto', price: 9, quantity: 1 }] });
  await sleep(400);
  check('order:create accepted', ack.accepted === true);
  check('manager receives order:created (contract fields)', has(sCarole, 'order:created', (p) => p.eventId && p.orderId === ack.orderId && p.createdBy === 'alice-waiter' && p.createdAt));
  check('cook does not receive a to_validate order', !has(sBob, 'order:created'));
  check('other restaurant receives nothing', !has(sDaniel, 'order:created'));

  const cookTry = await emit(sBob, 'order:status:update', { orderId: ack.orderId, expectedStatus: 'to_validate', requestedStatus: 'validated' });
  check('cook cannot validate (forbidden_role)', cookTry.errorCode === 'forbidden_role');
  const validate = await emit(sAlice, 'order:status:update', { orderId: ack.orderId, expectedStatus: 'to_validate', requestedStatus: 'validated' });
  await sleep(300);
  check('waiter validates', validate.accepted === true);
  check('cook now receives the order via order:status-updated', has(sBob, 'order:status-updated', (p) => p.orderId === ack.orderId && p.order));
  const stale = await emit(sAlice, 'order:status:update', { orderId: ack.orderId, expectedStatus: 'to_validate', requestedStatus: 'cancelled' });
  check('stale expectedStatus -> conflict', stale.errorCode === 'conflict');
  const skip = await emit(sBob, 'order:status:update', { orderId: ack.orderId, expectedStatus: 'validated', requestedStatus: 'ready' });
  check('validated -> ready refused (invalid_transition)', skip.errorCode === 'invalid_transition');
  const foreign = await emit(sDaniel, 'order:status:update', { orderId: ack.orderId, expectedStatus: 'validated', requestedStatus: 'cancelled' });
  check('other restaurant cannot touch the order (not_found)', foreign.errorCode === 'not_found');

  // --- chat persistence --------------------------------------------------
  const chat = await emit(sAlice, 'chat:message:create', { type: 'chat:message:create', clientMessageId: 'persist-1', channelId: 'restaurant:paris-01', content: 'Message persisté' });
  check('chat message accepted', chat.accepted === true);
  const late = await connect(await login('carole-manager'));
  await sleep(400);
  check('a new connection receives the persisted history', has(late, 'chat:history', (p) => p.messages.some((m) => m.content === 'Message persisté')));
  const room = await emit(sAlice, 'order:join', { orderId: ack.orderId });
  check('order chat room joined', room.accepted === true);
  const foreignJoin = await emit(sDaniel, 'order:join', { orderId: ack.orderId });
  check('other restaurant refused order room', foreignJoin.accepted === false);

  [sAlice, sBob, sCarole, sDaniel, late].forEach((s) => s.close());
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
