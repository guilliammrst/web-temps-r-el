/**
 * Prints a readable trace of a multi-client Socket.IO scenario, used as proof
 * in DOSSIER.md: board update across roles, restaurant isolation, chat, and a
 * reconnection that resynchronises the board.
 *
 *   node backend/scripts/trace-realtime.js          (from project/)
 *
 * Env: API_URL (default http://localhost:3847). THROTTLE_DISABLED is not required.
 */
const { io } = require('socket.io-client');

const U = process.env.API_URL ?? 'http://localhost:3847';
const T0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (who, line) => console.log(`+${String(Date.now() - T0).padStart(5)} ms  ${who.padEnd(14)} ${line}`);

async function login(name) {
  const r = await fetch(U + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, password: 'password123' }),
  });
  if (!r.ok) throw new Error(`login ${name}: ${r.status}`);
  return (await r.json()).accessToken;
}

const SHOWN = new Set(['orders:snapshot', 'order:created', 'order:status-updated', 'order:cancelled', 'chat:message:created', 'chat:history']);
function summary(name, p) {
  if (name === 'orders:snapshot') return `${p.length} commande(s) : ${p.map((o) => `T${o.table}=${o.status}`).join(', ') || 'aucune'}`;
  if (name === 'order:created') return `table ${p.table}, statut ${p.status}, serveur ${p.waiter}`;
  if (name === 'order:status-updated' || name === 'order:cancelled') return `${p.previousStatus} -> ${p.status} par ${p.updatedBy}`;
  if (name === 'chat:message:created') return `${p.author} : « ${p.content} »`;
  if (name === 'chat:history') return `${p.channelId} : ${p.messages.length} message(s)`;
  return '';
}

function connect(who, token) {
  return new Promise((resolve, reject) => {
    const socket = io(U, { auth: { token }, reconnection: false, forceNew: true });
    socket.who = who;
    socket.onAny((name, payload) => {
      if (SHOWN.has(name)) log(who, `<- ${name}  ${summary(name, payload)}`);
    });
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

const emit = (socket, name, body) =>
  new Promise((resolve) => {
    log(socket.who, `-> ${name}  ${JSON.stringify(body)}`);
    socket.emit(name, body, (ack) => {
      log(socket.who, `<- ack ${JSON.stringify(ack)}`);
      resolve(ack);
    });
  });

(async () => {
  const [ta, tb, tc, td] = await Promise.all(['alice-waiter', 'bob-cook', 'carole-manager', 'daniel-waiter'].map(login));

  console.log('\n# 1. Connexion de 4 clients (paris-01 : serveuse, cuisinier, responsable ; lyon-02 : serveur)');
  const alice = await connect('alice (Serv.)', ta);
  const bob = await connect('bob (Cuis.)', tb);
  const carole = await connect('carole (Resp.)', tc);
  const daniel = await connect('daniel (lyon)', td);
  await sleep(500);
  console.log('\n# 2. Alice crée une commande : le responsable la voit, pas la cuisine (non validée), pas Lyon');
  const created = await emit(alice, 'order:create', { table: 88, items: [{ name: 'Trace', price: 10, quantity: 1 }] });
  await sleep(400);

  console.log('\n# 3. Alice la valide : la cuisine la reçoit maintenant');
  await emit(alice, 'order:status:update', { orderId: created.orderId, expectedStatus: 'to_validate', requestedStatus: 'validated' });
  await sleep(400);

  console.log('\n# 4. Bob (cuisine) tente une action interdite, puis une action valide');
  await emit(bob, 'order:status:update', { orderId: created.orderId, expectedStatus: 'validated', requestedStatus: 'cancelled' });
  await emit(bob, 'order:status:update', { orderId: created.orderId, expectedStatus: 'validated', requestedStatus: 'in_progress' });
  await sleep(400);

  console.log('\n# 5. Conflit : Carole fait avancer la commande, puis Alice agit avec un statut périmé (elle croit encore « validated »)');
  await emit(carole, 'order:status:update', { orderId: created.orderId, expectedStatus: 'in_progress', requestedStatus: 'ready' });
  await emit(alice, 'order:status:update', { orderId: created.orderId, expectedStatus: 'validated', requestedStatus: 'cancelled' });
  await sleep(400);

  console.log('\n# 6. Chat général : Bob écrit, Alice et Carole reçoivent, Daniel (autre restaurant) non');
  const generalChannel = 'restaurant:paris-01';
  await emit(bob, 'chat:message:create', { type: 'chat:message:create', clientMessageId: 'trace-1', channelId: generalChannel, content: 'Table 88 prête dans 2 minutes' });
  await sleep(400);
  await emit(daniel, 'chat:message:create', { type: 'chat:message:create', clientMessageId: 'trace-2', channelId: generalChannel, content: 'Intrusion depuis Lyon' });
  await sleep(400);

  console.log('\n# 7. Reconnexion : Bob perd sa connexion pendant que le service continue');
  bob.close();
  log('bob (Cuis.)', 'connexion perdue');
  await sleep(300);
  await emit(alice, 'chat:message:create', { type: 'chat:message:create', clientMessageId: 'trace-3', channelId: generalChannel, content: 'Message envoyé pendant la coupure de Bob' });
  await emit(carole, 'order:status:update', { orderId: created.orderId, expectedStatus: 'ready', requestedStatus: 'served' });
  await sleep(400);
  const bob2 = await connect('bob (Cuis.)', tb);
  log('bob (Cuis.)', 'reconnecté : le serveur renvoie l\'état complet');
  await sleep(600);

  for (const s of [alice, bob2, carole, daniel]) s.close();
  process.exit(0);
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
