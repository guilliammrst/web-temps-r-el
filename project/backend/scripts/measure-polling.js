/**
 * Measures polling vs long polling on the same schedule of order creations.
 * A waiter creates EVENTS orders GAP_MS apart (deliberately not a multiple of
 * POLL_MS). A manager watches the board through each mechanism in turn and we
 * record, per mechanism: HTTP requests sent, requests that carried no news,
 * and the delay between the POST and the moment the manager sees the order.
 *
 * Run against a seeded stack (docker compose up):
 *
 *   node backend/scripts/measure-polling.js
 *
 * Env: API_URL, EVENTS (default 6), GAP_MS (default 7300), POLL_MS (default 4000).
 * The orders created are cancelled at the end.
 */
const U = process.env.API_URL ?? 'http://localhost:3847';
const EVENTS = Number(process.env.EVENTS ?? 6);
const GAP_MS = Number(process.env.GAP_MS ?? 7300);
const POLL_MS = Number(process.env.POLL_MS ?? 4000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const auth = (t) => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + t });

async function login(name) {
  const r = await fetch(U + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, password: 'password123' }),
  });
  if (!r.ok) throw new Error(`login ${name}: ${r.status}`);
  return (await r.json()).accessToken;
}

/** Creates the orders on a fixed schedule; resolves with { id -> sentAt } once done. */
async function produce(waiterToken, sentAt, createdIds) {
  for (let i = 0; i < EVENTS; i++) {
    await sleep(GAP_MS);
    const t0 = performance.now();
    const r = await fetch(U + '/orders', {
      method: 'POST',
      headers: auth(waiterToken),
      body: JSON.stringify({ table: 90 + i, items: [{ name: 'Mesure', price: 1, quantity: 1 }] }),
    });
    const order = await r.json();
    sentAt.set(order.id, t0);
    createdIds.push(order.id);
  }
}

/** Plain polling: GET /orders every POLL_MS. */
async function consumePolling(token, sentAt, seen, stats, stop) {
  while (!stop.done) {
    const r = await fetch(U + '/orders', { headers: auth(token) });
    const now = performance.now();
    stats.requests++;
    const { orders } = await r.json();
    let news = false;
    for (const o of orders) {
      if (sentAt.has(o.id) && !seen.has(o.id)) {
        seen.set(o.id, now - sentAt.get(o.id));
        news = true;
      }
    }
    if (!news) stats.empty++;
    await sleep(POLL_MS);
  }
}

/** Long polling: GET /orders/updates?after=<eventId>, relaunched as soon as it answers. */
async function consumeLongPolling(token, sentAt, seen, stats, stop) {
  const first = await fetch(U + '/orders', { headers: auth(token) });
  let after = (await first.json()).lastEventId;
  while (!stop.done) {
    const r = await fetch(`${U}/orders/updates?after=${after}`, { headers: auth(token) });
    const now = performance.now();
    stats.requests++;
    const body = await r.json();
    let news = false;
    for (const e of body.events) {
      if (sentAt.has(e.order.id) && e.type === 'created' && !seen.has(e.order.id)) {
        seen.set(e.order.id, now - sentAt.get(e.order.id));
        news = true;
      }
    }
    if (!news) stats.empty++;
    after = body.lastEventId;
  }
}

async function runMode(name, consume, waiterToken, managerToken) {
  const sentAt = new Map();
  const seen = new Map();
  const createdIds = [];
  const stats = { requests: 0, empty: 0 };
  const stop = { done: false };

  const consumer = consume(managerToken, sentAt, seen, stats, stop);
  await produce(waiterToken, sentAt, createdIds);
  // Let the consumer see the last event, then stop it. A pending long poll
  // ends by itself within 25 s; we do not wait for it.
  await sleep(POLL_MS + 500);
  stop.done = true;
  void consumer.catch(() => {});

  const delays = [...seen.values()].sort((a, b) => a - b);
  const avg = delays.reduce((s, d) => s + d, 0) / (delays.length || 1);
  return { name, stats, delays, avg, createdIds, durationS: (EVENTS * GAP_MS + POLL_MS + 500) / 1000 };
}

(async () => {
  const waiter = await login('alice-waiter');
  const manager = await login('carole-manager');

  const results = [];
  results.push(await runMode('Polling (' + POLL_MS / 1000 + ' s)', consumePolling, waiter, manager));
  results.push(await runMode('Long polling', consumeLongPolling, waiter, manager));

  console.log(`\nMesure : ${EVENTS} commandes, une toutes les ${GAP_MS / 1000} s\n`);
  console.log('| Mécanisme | Requêtes HTTP | Sans nouveauté | Délai moyen | Délai min | Délai max | Commandes vues |');
  console.log('|---|---:|---:|---:|---:|---:|---:|');
  for (const r of results) {
    const d = r.delays;
    console.log(
      `| ${r.name} | ${r.stats.requests} | ${r.stats.empty} | ${Math.round(r.avg)} ms | ${Math.round(d[0] ?? 0)} ms | ${Math.round(d[d.length - 1] ?? 0)} ms | ${d.length}/${EVENTS} |`,
    );
  }

  // Cleanup: cancel the orders created by the measurement.
  for (const id of results.flatMap((r) => r.createdIds)) {
    await fetch(`${U}/orders/${id}/status`, {
      method: 'PATCH',
      headers: auth(waiter),
      body: JSON.stringify({ status: 'cancelled' }),
    });
  }
  process.exit(0);
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
