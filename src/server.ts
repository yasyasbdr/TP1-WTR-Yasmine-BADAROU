import express, { type Request, type Response } from "express";
import cors from "cors";
import { JsonDB, Config } from "node-json-db";
import type { User, Product, Order, Status } from "./types.js";

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("public"));

// Base JsonDB
const db = new JsonDB(new Config("data/db", true, true, "/"));

const startUsers: User[] = [
  { id: 1, name: "Yasmine Badarou", username: "yasmine", email: "yasmine@example.com" },
  { id: 2, name: "Emmanuel Macron", username: "emmanuel", email: "emmanuel@example.com" },
];

const startProducts: Product[] = [
  { id: 1, name: "Clavier mécanique", stock: 5 },
  { id: 2, name: "Souris sans fil", stock: 10 },
  { id: 3, name: "Écran 27 pouces", stock: 3 },
];

// Au premier lancement on remplit la base, ensuite on reprend ce qui est sauvegardé
if (!(await db.exists("/users"))) await db.push("/users", startUsers);
if (!(await db.exists("/products"))) await db.push("/products", startProducts);
if (!(await db.exists("/orders"))) await db.push("/orders", []);

const users = await db.getObject<User[]>("/users");
const products = await db.getObject<Product[]>("/products");
const orders = await db.getObject<Order[]>("/orders");

async function saveAll() {
  await db.push("/products", products);
  await db.push("/orders", orders);
}

// SSE

type Subscriber = { res: Response; orderId: number | null };
type SentEvent = { id: number; event: string; data: unknown; orderId: number | null };

const subscribers = new Set<Subscriber>();
const history: SentEvent[] = [];
let lastId = 0;

function format(e: SentEvent) {
  return `id: ${e.id}\nevent: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`;
}

// Le tri se fait ici : une page de suivi ne reçoit que sa commande
function broadcast(event: string, data: unknown, orderId: number | null = null) {
  const sent: SentEvent = { id: ++lastId, event, data, orderId };
  history.push(sent);
  if (history.length > 1000) history.shift();

  for (const sub of subscribers) {
    if (sub.orderId === null || sub.orderId === orderId) sub.res.write(format(sent));
  }
}

function openStream(res: Response, orderId: number | null) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  res.flushHeaders();
  res.write("retry: 5000\n\n");

  const sub: Subscriber = { res, orderId };
  subscribers.add(sub);

  // Un petit commentaire régulier pour que le proxy ne coupe pas la connexion
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);

  res.on("close", () => {
    clearInterval(ping);
    subscribers.delete(sub);
  });
}

// Les événements ratés depuis le dernier id reçu par le navigateur
function missedEvents(req: Request, orderId: number | null) {
  const lastSeen = Number(req.header("Last-Event-ID"));
  if (!lastSeen) return [];
  return history.filter((e) => e.id > lastSeen && (orderId === null || e.orderId === orderId));
}

function closeOrderStreams(orderId: number) {
  for (const sub of subscribers) {
    if (sub.orderId === orderId) sub.res.end();
  }
}

// Règles métier

const nextStatus: Partial<Record<Status, Status>> = {
  preparing: "shipped",
  shipped: "delivered",
};

function isStatus(value: unknown): value is Status {
  return value === "preparing" || value === "shipped" || value === "delivered" || value === "cancelled";
}

function isFinished(order: Order) {
  return order.status === "delivered" || order.status === "cancelled";
}

function readField(body: unknown, key: string): unknown {
  if (typeof body !== "object" || body === null) return undefined;
  return (body as Record<string, unknown>)[key];
}

function readPositiveInt(body: unknown, key: string) {
  const value = readField(body, key);
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function findOrder(id: string) {
  return orders.find((o) => o.id === Number(id));
}

function scheduleDelivery(order: Order) {
  setTimeout(() => {
    if (order.status === "shipped") void changeStatus(order, "delivered");
  }, 20000);
}

async function changeStatus(order: Order, status: Status) {
  order.status = status;
  await saveAll();
  broadcast("order-status-changed", order, order.id);

  if (status === "shipped") scheduleDelivery(order);
  if (isFinished(order)) closeOrderStreams(order.id);
}

async function cancelOrder(order: Order, product: Product) {
  order.status = "cancelled";
  product.stock += order.quantity;
  await saveAll();

  broadcast("order-cancelled", order, order.id);
  broadcast("stock-updated", product);
  closeOrderStreams(order.id);
}

// Si le serveur a redémarré pendant une expédition, on relance la livraison
for (const order of orders) {
  if (order.status === "shipped") scheduleDelivery(order);
}

// Routes REST

app.get("/users", (_req, res) => {
  res.json(users);
});

app.get("/products", (_req, res) => {
  res.json(products);
});

app.get("/orders", (_req, res) => {
  res.json(orders);
});

app.get("/orders/:id", (req, res) => {
  const order = findOrder(req.params.id);
  if (!order) {
    res.status(404).json({ error: "Commande introuvable" });
    return;
  }
  res.json(order);
});

app.post("/orders", async (req, res) => {
  const body: unknown = req.body;
  const userId = readPositiveInt(body, "userId");
  const productId = readPositiveInt(body, "productId");
  const quantity = readPositiveInt(body, "quantity");

  if (userId === null || productId === null || quantity === null) {
    res.status(400).json({ error: "userId, productId et quantity doivent être des entiers positifs" });
    return;
  }

  const user = users.find((u) => u.id === userId);
  const product = products.find((p) => p.id === productId);
  if (!user || !product) {
    res.status(404).json({ error: "Client ou produit introuvable" });
    return;
  }

  if (product.stock < quantity) {
    res.status(409).json({ error: `Stock insuffisant, il reste ${product.stock} article(s)` });
    return;
  }

  const order: Order = {
    id: Math.max(0, ...orders.map((o) => o.id)) + 1,
    userId,
    productId,
    quantity,
    status: "preparing",
    createdAt: new Date().toISOString(),
  };

  product.stock -= quantity;
  orders.push(order);
  await saveAll();

  broadcast("order-created", order, order.id);
  broadcast("stock-updated", product);
  res.status(201).json(order);
});

app.patch("/orders/:id/status", async (req, res) => {
  const order = findOrder(req.params.id);
  if (!order) {
    res.status(404).json({ error: "Commande introuvable" });
    return;
  }

  const status = readField(req.body, "status");
  if (!isStatus(status)) {
    res.status(400).json({ error: "Statut invalide" });
    return;
  }

  if (status === "cancelled") {
    const product = products.find((p) => p.id === order.productId);
    if (order.status !== "preparing" || !product) {
      res.status(409).json({ error: "Seule une commande en préparation peut être annulée" });
      return;
    }
    await cancelOrder(order, product);
    res.json(order);
    return;
  }

  if (nextStatus[order.status] !== status) {
    res.status(409).json({ error: `Impossible de passer de ${order.status} à ${status}` });
    return;
  }

  await changeStatus(order, status);
  res.json(order);
});

// Routes SSE

app.get("/events", (req, res) => {
  openStream(res, null);
  for (const e of missedEvents(req, null)) res.write(format(e));
});

app.get("/orders/:id/events", (req, res) => {
  const order = findOrder(req.params.id);
  if (!order) {
    res.status(404).json({ error: "Commande introuvable" });
    return;
  }

  const isReconnect = req.header("Last-Event-ID") !== undefined;
  const missed = missedEvents(req, order.id);

  // Commande terminée et rien à rattraper : 204 dit au navigateur d'arrêter
  if (isFinished(order) && isReconnect && missed.length === 0) {
    res.status(204).end();
    return;
  }

  openStream(res, order.id);

  if (isReconnect) {
    for (const e of missed) res.write(format(e));
  } else {
    res.write(`event: order-state\ndata: ${JSON.stringify(order)}\n\n`);
  }

  if (isFinished(order)) res.end();
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => console.log(`http://localhost:${PORT}`));
