/**
 * Full scenario, dashboard figures, security matrix and query validation. Real MongoDB and Better
 * Auth tokens; only the outbound Stripe calls are replaced (webhook signatures are real).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import { toNodeHandler } from "better-auth/node";
import { jwt } from "better-auth/plugins";
import type express from "express";
import mongoose from "mongoose";
import Stripe from "stripe";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ sessions: new Map<string, any>() })); // eslint-disable-line @typescript-eslint/no-explicit-any
vi.mock("../src/config/stripe.js", async () => {
  const { default: RealStripe } = await import("stripe");
  const real = new RealStripe("sk_test_dummy");
  return { getStripe: () => ({ webhooks: real.webhooks, checkout: { sessions: {
    create: async (params: Record<string, unknown>) => {
      const id = `cs_${fake.sessions.size + 1}`;
      const session = { ...params, id, status: "open", url: `https://checkout.stripe.test/${id}` };
      fake.sessions.set(id, session);
      return session;
    },
    retrieve: async (id: string) => fake.sessions.get(id),
  } } }) };
});

const SECRET = "test-secret-that-is-at-least-32-characters";
const PASSWORD = "Password-123456";
let server: Server;
let app: express.Express;
let auth: any; // eslint-disable-line @typescript-eslint/no-explicit-any
let authUrl: string;
const users: Record<string, { id: string; token: string }> = {};

type Method = "get" | "post" | "patch" | "delete";
const call = (who: string | null, method: Method, path: string, body?: object) => {
  const req = request(app)[method](`/api/v1${path}`);
  if (who) req.set("Authorization", `Bearer ${users[who]!.token}`);
  return body ? req.send(body) : req;
};
const ok = async (who: string, method: Method, path: string, body?: object) => {
  const res = await call(who, method, path, body);
  expect(res.body.message, `${method} ${path}`).toBeDefined();
  expect([200, 201], `${method} ${path}: ${res.body.message}`).toContain(res.status);
  return res.body.data;
};
const db = () => mongoose.connection.db!;
const dashboard = (query = "") => ok("admin", "get", `/admin/dashboard${query}`);

async function login(name: string, email: string) {
  const { headers, response } = await auth.api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true });
  const cookie = headers.getSetCookie().map((c: string) => c.split(";")[0]).join("; ");
  const { token } = (await (await fetch(`${authUrl}/api/auth/token`, { headers: { cookie } })).json()) as { token: string };
  users[name] = { id: response.user.id, token };
}
const register = async (name: string) => {
  await auth.api.signUpEmail({ body: { name, email: `${name}@test.dev`, password: PASSWORD } });
  await login(name, `${name}@test.dev`);
};

beforeAll(async () => {
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  authUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    NODE_ENV: "test", CLIENT_URL: "http://localhost:3000", BETTER_AUTH_URL: authUrl, BETTER_AUTH_SECRET: SECRET,
    MONGODB_URI: process.env.MONGODB_TEST_URI ?? "mongodb://127.0.0.1:27017/?replicaSet=rs0",
    DB_NAME: `ecotrack_p4_${Date.now()}`, RATE_LIMIT_MAX: "100000", WRITE_RATE_LIMIT_MAX: "100000",
    PAYMENT_PROVIDER: "stripe", STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_WEBHOOK_SECRET: "whsec_x",
  });
  const { connectDatabase } = await import("../src/config/database.js");
  const { getEnv } = await import("../src/config/env.js");
  await connectDatabase(getEnv());
  auth = betterAuth({
    baseURL: authUrl, secret: SECRET, database: mongodbAdapter(db() as never),
    emailAndPassword: { enabled: true }, rateLimit: { enabled: false },
    user: { additionalFields: {
      role: { type: "string", defaultValue: "customer", input: false },
      isBlocked: { type: "boolean", defaultValue: false, input: false },
    } },
    plugins: [jwt()],
  });
  server.on("request", toNodeHandler(auth));
  app = (await import("../src/create-app.js")).createApp();
});

afterAll(async () => {
  await db().dropDatabase();
  await mongoose.disconnect();
  server.closeAllConnections();
  server.close();
});

describe("complete scenario", () => {
  it("runs from seeded Admin to updated statistics", async () => {
    const { provisionAccount } = await import("../src/modules/auth/provisioning.js");
    await provisionAccount({ name: "admin", email: "admin@test.dev", password: PASSWORD, role: "admin" });
    await login("admin", "admin@test.dev");

    const empty = await dashboard();
    expect(empty.summary).toMatchObject({ totalCustomers: 0, totalOperators: 0, totalRequests: 0, totalRevenue: 0 });
    expect(empty.charts.monthlyRequests).toEqual([]);
    expect(empty.charts.statusDistribution).toHaveLength(9);

    await ok("admin", "post", "/admin/operators", { name: "op", email: "op@test.dev", phone: "01712345678", password: PASSWORD });
    await login("op", "op@test.dev");
    await register("alice");

    const category = async (name: string, pricePerKg: number) =>
      (await ok("admin", "post", "/admin/categories", { name, description: "d", image: "https://e.com/i.png", pricePerKg }))._id as string;
    const plastic = await category("Plastic", 10);
    const paper = await category("Paper", 5);
    const area = (await ok("admin", "post", "/admin/areas", { name: "Hathazari", city: "Chattogram" }))._id as string;
    const { RecyclingCenter } = await import("../src/models/index.js");
    const center = String((await RecyclingCenter.create({ name: "Green Center", address: "a" }))._id);

    const created = await ok("alice", "post", "/requests", {
      items: [{ categoryId: plastic, estimatedWeight: 8 }, { categoryId: paper, estimatedWeight: 4 }],
      pickup: { address: "1 Road", areaId: area, preferredDate: "2099-01-01", preferredTimeSlot: "am" },
    });
    const id = created._id as string;
    await ok("admin", "get", `/admin/requests/${id}`);
    await ok("admin", "patch", `/admin/requests/${id}/assign`, { operatorId: users.op!.id });
    await ok("op", "patch", `/operator/requests/${id}/schedule`, { scheduledDate: "2099-01-02", scheduledTimeSlot: "am" });
    const collected = await ok("op", "post", `/operator/requests/${id}/collection`, {
      items: [{ categoryId: plastic, actualWeight: 10 }, { categoryId: paper, actualWeight: 6 }],
    });
    expect(collected).toMatchObject({ finalFee: 130, status: "AWAITING_PAYMENT" });

    expect((await dashboard()).summary).toMatchObject({ totalWasteCollected: 16, totalRecycledWaste: 0, totalRevenue: 0 });
    await ok("alice", "post", "/payments/checkout", { requestId: id });
    expect((await dashboard()).summary.totalRevenue).toBe(0); // pending is not revenue

    const session = [...fake.sessions.values()].at(-1);
    const payload = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", data: { object: {
      id: session.id, mode: "payment", payment_status: "paid", payment_intent: "pi_1", amount_total: 13000,
      currency: "bdt", client_reference_id: id, metadata: session.metadata,
    } } });
    const signature = new Stripe("sk_test_dummy").webhooks.generateTestHeaderString({ payload, secret: "whsec_x" });
    expect((await request(app).post("/api/v1/webhooks/stripe").set("Content-Type", "application/json")
      .set("Stripe-Signature", signature).send(payload)).status).toBe(200);

    await ok("op", "patch", `/operator/requests/${id}/recycling`, { records: [
      { categoryId: plastic, recyclableWeight: 7, nonRecyclableWeight: 3, recyclingCenterId: center },
      { categoryId: paper, recyclableWeight: 6, nonRecyclableWeight: 0, recyclingCenterId: center },
    ] });
    await ok("op", "patch", `/operator/requests/${id}/complete`);
    const final = await ok("alice", "get", `/requests/${id}`);
    expect(final).toMatchObject({ status: "COMPLETED", paymentStatus: "PAID" });
    expect(final.recyclingRecords).toHaveLength(2);

    const stats = await dashboard();
    expect(stats.summary).toEqual({
      totalCustomers: 1, totalOperators: 1, totalRequests: 1, pendingRequests: 0, scheduledPickups: 0,
      completedRequests: 1, totalWasteCollected: 16, totalRecycledWaste: 13, totalRevenue: 130,
    });
    expect(stats.charts.recycling).toEqual({ recyclable: 13, nonRecyclable: 3 });
    expect(stats.charts.categoryDistribution.map((c: { name: string; weight: number }) => [c.name, c.weight]))
      .toEqual([["Plastic", 10], ["Paper", 6]]);
    expect(stats.areaStatistics).toMatchObject([{ name: "Hathazari", requests: 1, weight: 16 }]);
    expect(stats.recyclingCenterPerformance).toMatchObject([
      { name: "Green Center", totalWeight: 16, recyclableWeight: 13, nonRecyclableWeight: 3, records: 2 }]);

    for (const [who, atLeast] of [["alice", 5], ["op", 2], ["admin", 3]] as const) {
      expect((await call(who, "get", "/notifications")).body.unreadCount).toBeGreaterThanOrEqual(atLeast);
    }
    expect(await ok("alice", "get", "/customer/dashboard")).toMatchObject({ totalAmountPaid: 130, totalWasteCollected: 16 });
    expect(await ok("op", "get", "/operator/dashboard")).toMatchObject({ completedRequests: 1, totalWasteCollected: 16 });
  });
});

describe("aggregation dates", () => {
  const item = (actualWeight: number | undefined) => ({
    categoryId: new mongoose.Types.ObjectId(), name: "X", estimatedWeight: 99, actualWeight,
  });

  beforeAll(async () => {
    for (const name of ["requests", "payments"]) await db().collection(name).deleteMany({});
    const doc = (requestNumber: string, createdAt: string, collectedAt?: string, weight?: number) => ({
      requestNumber, createdAt: new Date(createdAt), status: collectedAt ? "COMPLETED" : "REQUESTED",
      customerId: "c", items: [item(weight)], areaId: new mongoose.Types.ObjectId(), areaName: "A",
      ...(collectedAt && { collectionDate: new Date(collectedAt) }),
    });
    await db().collection("requests").insertMany([
      doc("A", "2026-09-15T00:00:00Z", "2026-09-16T00:00:00Z", 2),
      doc("B", "2026-10-31T19:00:00Z", "2026-11-01T00:00:00Z", 3), // 1 November in Dhaka
      doc("C", "2026-11-05T00:00:00Z"), // estimate only
    ]);
    const payment = (paymentStatus: string, amount: number, paidAt: string) =>
      ({ requestId: new mongoose.Types.ObjectId(), status: paymentStatus, amount, paidAt: new Date(paidAt) });
    await db().collection("payments").insertMany([
      payment("PAID", 100.1, "2026-09-20T00:00:00Z"), payment("PAID", 200.2, "2026-11-20T00:00:00Z"),
      payment("PENDING", 999, "2026-11-20T00:00:00Z"), payment("FAILED", 999, "2026-11-20T00:00:00Z"),
    ]);
    await db().collection("requests").updateOne({ requestNumber: "A" },
      { $set: { "items.0.processingStatus": "PENDING", "items.0.recyclableWeight": 50, "items.0.nonRecyclableWeight": 0 } });
  });

  it("groups by business-time month, fills gaps and ignores unpaid, estimated and pending data", async () => {
    const all = await dashboard();
    expect(all.charts.monthlyRequests).toEqual([
      { month: "2026-09", requests: 1 }, { month: "2026-10", requests: 0 }, { month: "2026-11", requests: 2 }]);
    expect(all.charts.monthlyRevenue.map((m: { revenue: number }) => m.revenue)).toEqual([100.1, 0, 200.2]);
    expect(all.summary).toMatchObject({ totalRevenue: 300.3, totalWasteCollected: 5, totalRecycledWaste: 0 });
  });

  it("applies the date range with business-time boundaries", async () => {
    const november = await dashboard("?from=2026-11-01&to=2026-11-30");
    expect(november.summary).toMatchObject({ totalRequests: 2, totalWasteCollected: 3, totalRevenue: 200.2 });
    expect((await dashboard("?from=2026-10-01&to=2026-10-31")).summary).toMatchObject({ totalRequests: 0, totalRevenue: 0 });
    expect((await call("admin", "get", "/admin/dashboard?from=2026-12-01&to=2026-01-01")).status).toBe(400);
    expect((await call("admin", "get", "/admin/dashboard?from=yesterday")).status).toBe(400);
  });

  it("filters the request list by request and pickup date", async () => {
    const list = async (q: string) => (await ok("admin", "get", `/admin/requests?${q}`)).length;
    expect(await list("from=2026-11-01&to=2026-11-01")).toBe(1);
    await db().collection("requests").updateOne({ requestNumber: "C" },
      { $set: { preferredDate: new Date("2026-12-01"), scheduledDate: new Date("2026-12-05") } });
    expect(await list("pickupFrom=2026-12-05&pickupTo=2026-12-05")).toBe(1);
    expect(await list("pickupFrom=2026-12-01&pickupTo=2026-12-01")).toBe(0); // the confirmed date wins
    expect(await list("sortBy=preferredDate&order=asc")).toBe(3);
  });
});

describe("query validation", () => {
  it.each(["page=0", "page=abc", "limit=1000", "order=sideways", "sortBy=password", "status=DONE",
    "search=a&search=b", "areaId=1"])("rejects %s", async (query) => {
    expect((await call("admin", "get", `/admin/requests?${query}`)).status).toBe(400);
  });

  it("treats operator syntax and regex characters as plain text", async () => {
    expect((await ok("admin", "get", "/admin/requests?search=.*"))).toEqual([]);
    expect((await call("admin", "get", "/admin/requests?status[$ne]=PAID")).status).toBe(200); // unknown key, ignored
    expect((await call("admin", "post", "/admin/areas", { name: { $gt: "" }, city: "x" })).status).toBe(400);
  });

  it("enforces unique emails in the database", async () => {
    await expect(db().collection("user").insertOne({ email: "alice@test.dev" })).rejects.toThrow(/duplicate/i);
  });
});

describe("security matrix", () => {
  const X = "0123456789abcdef01234567";
  const C = ["alice"], O = ["op"], A = ["admin"], ANY = ["alice", "op", "admin"];
  const routes: [Method, string, string[]][] = [
    ["get", "/customer/dashboard", C], ["post", "/requests", C], ["get", "/requests/my", C], ["get", `/requests/${X}`, C],
    ["patch", `/requests/${X}/cancel`, C], ["post", "/payments/checkout", C], ["post", "/payments/cancel", C],
    ["get", "/payments/status", C], ["get", "/payments/my", C],
    ["get", "/operator/dashboard", O], ["get", "/operator/requests", O], ["get", `/operator/requests/${X}`, O],
    ["patch", `/operator/requests/${X}/schedule`, O], ["post", `/operator/requests/${X}/collection`, O],
    ["patch", `/operator/requests/${X}/recycling`, O], ["patch", `/operator/requests/${X}/complete`, O],
    ["get", "/admin/dashboard", A], ["get", "/admin/requests", A], ["get", `/admin/requests/${X}`, A],
    ["patch", `/admin/requests/${X}/assign`, A], ["patch", `/admin/requests/${X}/reject`, A],
    ["patch", `/admin/requests/${X}/cancel`, A],
    ["get", "/admin/categories", A], ["post", "/admin/categories", A], ["patch", `/admin/categories/${X}`, A], ["delete", `/admin/categories/${X}`, A],
    ["get", "/admin/areas", A], ["post", "/admin/areas", A], ["patch", `/admin/areas/${X}`, A], ["delete", `/admin/areas/${X}`, A],
    ["get", "/admin/operators", A], ["post", "/admin/operators", A], ["get", `/admin/operators/${X}`, A],
    ["patch", `/admin/operators/${X}`, A], ["delete", `/admin/operators/${X}`, A],
    ["get", "/notifications", ANY], ["patch", "/notifications/read-all", ANY], ["patch", `/notifications/${X}/read`, ANY],
    ["patch", "/users/me", ANY], ["post", "/uploads", ANY], ["post", "/ai/chat", ANY],
  ];

  it.each(routes)("%s %s: 401, 403 for wrong role, 403 when blocked", async (method, path, allowed) => {
    expect((await call(null, method, path)).status).toBe(401);
    expect((await request(app)[method](`/api/v1${path}`).set("Authorization", "Bearer junk")).status).toBe(401);
    for (const who of ANY.filter((u) => !allowed.includes(u))) {
      expect((await call(who, method, path)).status, `${who} on ${path}`).toBe(403);
    }
    const id = new mongoose.Types.ObjectId(users[allowed[0]!]!.id);
    await db().collection("user").updateOne({ _id: id }, { $set: { isBlocked: true } });
    const blocked = await call(allowed[0]!, method, path);
    await db().collection("user").updateOne({ _id: id }, { $set: { isBlocked: false } });
    expect(blocked.status).toBe(403);
  });
});
