import { OrderEventType, OrderStatus, PrismaClient, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

// Demo password for every seeded account — login with any name below and
// this password to exercise the JWT login flow and the room isolation
// between the two restaurants.
const DEMO_PASSWORD = 'password123';

const DEMO_USERS: { name: string; role: Role; restaurantId: string }[] = [
  { name: 'alice-waiter', role: Role.Waiter, restaurantId: 'paris-01' },
  { name: 'bob-cook', role: Role.Cook, restaurantId: 'paris-01' },
  { name: 'carole-manager', role: Role.Manager, restaurantId: 'paris-01' },
  { name: 'daniel-waiter', role: Role.Waiter, restaurantId: 'lyon-02' },
  { name: 'emma-cook', role: Role.Cook, restaurantId: 'lyon-02' },
];

/** Same lifecycle as ORDER_STATUS_TRANSITIONS in shared: the path an order walked to reach its status. */
const PATH_TO: Record<OrderStatus, OrderStatus[]> = {
  to_validate: [],
  validated: ['validated'],
  in_progress: ['validated', 'in_progress'],
  ready: ['validated', 'in_progress', 'ready'],
  served: ['validated', 'in_progress', 'ready', 'served'],
  cancelled: ['validated', 'cancelled'],
};

interface DemoOrder {
  key: string;
  restaurantId: string;
  table: number;
  waiter: string;
  status: OrderStatus;
  minutesAgo: number;
  items: { name: string; price: number; quantity: number; comment?: string }[];
}

const DEMO_ORDERS: DemoOrder[] = [
  {
    key: 'paris-t3',
    restaurantId: 'paris-01',
    table: 3,
    waiter: 'alice-waiter',
    status: 'to_validate',
    minutesAgo: 2,
    items: [
      { name: 'Burger végétarien', price: 14.5, quantity: 2, comment: 'Sans oignons' },
      { name: 'Eau gazeuse', price: 3.5, quantity: 1 },
    ],
  },
  {
    key: 'paris-t5',
    restaurantId: 'paris-01',
    table: 5,
    waiter: 'alice-waiter',
    status: 'validated',
    minutesAgo: 9,
    items: [
      { name: 'Risotto aux champignons', price: 16, quantity: 1, comment: 'Sans gluten' },
      { name: 'Salade César', price: 12.5, quantity: 1 },
    ],
  },
  {
    key: 'paris-t8',
    restaurantId: 'paris-01',
    table: 8,
    waiter: 'alice-waiter',
    status: 'in_progress',
    minutesAgo: 16,
    items: [
      { name: 'Steak frites', price: 18.9, quantity: 2, comment: 'Cuisson à point' },
      { name: 'Coca-Cola', price: 3.8, quantity: 2 },
    ],
  },
  {
    key: 'paris-t12',
    restaurantId: 'paris-01',
    table: 12,
    waiter: 'carole-manager',
    status: 'ready',
    minutesAgo: 24,
    items: [
      { name: 'Pizza Margherita', price: 11.5, quantity: 1 },
      { name: 'Tiramisu', price: 7, quantity: 2, comment: 'Un avec une bougie' },
    ],
  },
  {
    key: 'paris-t1',
    restaurantId: 'paris-01',
    table: 1,
    waiter: 'alice-waiter',
    status: 'served',
    minutesAgo: 70,
    items: [
      { name: 'Burger maison', price: 15.9, quantity: 2 },
      { name: 'Frites', price: 4.5, quantity: 1 },
    ],
  },
  {
    key: 'paris-t9',
    restaurantId: 'paris-01',
    table: 9,
    waiter: 'alice-waiter',
    status: 'cancelled',
    minutesAgo: 45,
    items: [{ name: 'Salade César', price: 12.5, quantity: 1, comment: 'Client parti' }],
  },
  {
    key: 'lyon-t2',
    restaurantId: 'lyon-02',
    table: 2,
    waiter: 'daniel-waiter',
    status: 'to_validate',
    minutesAgo: 4,
    items: [{ name: 'Pizza Margherita', price: 11.5, quantity: 2 }],
  },
  {
    key: 'lyon-t4',
    restaurantId: 'lyon-02',
    table: 4,
    waiter: 'daniel-waiter',
    status: 'in_progress',
    minutesAgo: 18,
    items: [
      { name: 'Steak frites', price: 18.9, quantity: 1, comment: 'Saignant' },
      { name: 'Eau gazeuse', price: 3.5, quantity: 1 },
    ],
  },
];

interface DemoMessage {
  channel: string; // 'general:<restaurantId>' or an order key
  restaurantId: string;
  author: string;
  content: string;
  minutesAgo: number;
}

const DEMO_MESSAGES: DemoMessage[] = [
  { channel: 'general:paris-01', restaurantId: 'paris-01', author: 'carole-manager', content: 'Bonjour à tous, service du soir : complet à 20 h.', minutesAgo: 95 },
  { channel: 'general:paris-01', restaurantId: 'paris-01', author: 'bob-cook', content: 'Bien reçu, la mise en place est prête.', minutesAgo: 92 },
  { channel: 'general:paris-01', restaurantId: 'paris-01', author: 'alice-waiter', content: 'Plus de tiramisu après 21 h, merci de prévenir les tables.', minutesAgo: 40 },
  { channel: 'general:paris-01', restaurantId: 'paris-01', author: 'carole-manager', content: 'Ok, je préviens la salle.', minutesAgo: 39 },
  { channel: 'general:paris-01', restaurantId: 'paris-01', author: 'bob-cook', content: 'Attention, le four à pizza met 10 minutes de plus ce soir.', minutesAgo: 20 },
  { channel: 'general:paris-01', restaurantId: 'paris-01', author: 'alice-waiter', content: 'Merci Bob, je le dis aux clients.', minutesAgo: 19 },
  { channel: 'paris-t3', restaurantId: 'paris-01', author: 'alice-waiter', content: 'Table 3 : un client est allergique aux noix, merci de faire attention.', minutesAgo: 2 },
  { channel: 'paris-t8', restaurantId: 'paris-01', author: 'alice-waiter', content: 'La table 8 demande si les frites peuvent être bien croustillantes.', minutesAgo: 15 },
  { channel: 'paris-t8', restaurantId: 'paris-01', author: 'bob-cook', content: 'Pas de souci, 3 minutes de plus.', minutesAgo: 14 },
  { channel: 'paris-t12', restaurantId: 'paris-01', author: 'carole-manager', content: 'Prête à servir, c’est un anniversaire !', minutesAgo: 3 },
  { channel: 'general:lyon-02', restaurantId: 'lyon-02', author: 'daniel-waiter', content: 'Salle calme ce soir, 4 tables occupées.', minutesAgo: 30 },
  { channel: 'general:lyon-02', restaurantId: 'lyon-02', author: 'emma-cook', content: 'Parfait, on tient la cadence.', minutesAgo: 28 },
];

const minutesAgo = (minutes: number): Date => new Date(Date.now() - minutes * 60_000);

async function seedUsers(): Promise<void> {
  const password = await bcrypt.hash(DEMO_PASSWORD, 10);
  for (const user of DEMO_USERS) {
    await prisma.user.upsert({
      where: { name: user.name },
      update: { role: user.role, restaurantId: user.restaurantId, password },
      create: { ...user, password },
    });
  }
}

async function seedOrders(): Promise<Map<string, string>> {
  const orderIds = new Map<string, string>();

  for (const demo of DEMO_ORDERS) {
    const createdAt = minutesAgo(demo.minutesAgo);
    const order = await prisma.order.create({
      data: {
        restaurantId: demo.restaurantId,
        table: demo.table,
        waiter: demo.waiter,
        status: demo.status,
        time: createdAt,
        items: {
          create: demo.items.map((item) => ({
            name: item.name,
            price: item.price,
            quantity: item.quantity,
            comment: item.comment ?? null,
          })),
        },
      },
    });
    orderIds.set(demo.key, order.id);

    // One "created" event, then one "status_updated" per step walked, spread
    // between creation and now so event ids stay in chronological order.
    const steps = PATH_TO[demo.status];
    const span = Math.max(demo.minutesAgo - 1, steps.length);
    await prisma.orderEvent.create({ data: { orderId: order.id, type: OrderEventType.created, createdAt } });
    for (let i = 0; i < steps.length; i++) {
      await prisma.orderEvent.create({
        data: {
          orderId: order.id,
          type: OrderEventType.status_updated,
          createdAt: minutesAgo(demo.minutesAgo - ((i + 1) * span) / (steps.length + 1)),
        },
      });
    }
  }
  return orderIds;
}

async function seedChat(orderIds: Map<string, string>): Promise<void> {
  // Insert oldest first so the autoincrement id (the chat eventId) follows time.
  const ordered = [...DEMO_MESSAGES].sort((a, b) => b.minutesAgo - a.minutesAgo);
  for (const message of ordered) {
    const channelId = message.channel.startsWith('general:')
      ? `restaurant:${message.restaurantId}`
      : `order:${orderIds.get(message.channel)}`;
    await prisma.chatMessage.create({
      data: {
        restaurantId: message.restaurantId,
        channelId,
        author: message.author,
        content: message.content,
        createdAt: minutesAgo(message.minutesAgo),
      },
    });
  }
}

async function main() {
  await seedUsers();

  // Demo data is rebuilt from scratch on every run so the seed is repeatable.
  await prisma.$transaction([
    prisma.orderItem.deleteMany(),
    prisma.orderEvent.deleteMany(),
    prisma.order.deleteMany(),
    prisma.chatMessage.deleteMany(),
  ]);
  const orderIds = await seedOrders();
  await seedChat(orderIds);

  console.log(`Seeded ${DEMO_USERS.length} users (password: "${DEMO_PASSWORD}"):`);
  for (const user of DEMO_USERS) {
    console.log(`  - ${user.name} (${user.role}) @ ${user.restaurantId}`);
  }
  console.log(`Seeded ${DEMO_ORDERS.length} orders and ${DEMO_MESSAGES.length} chat messages.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
