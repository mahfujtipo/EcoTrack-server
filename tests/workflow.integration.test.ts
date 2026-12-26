/** Phase 02 business workflow against a real MongoDB replica set and real Better Auth tokens. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import { toNodeHandler } from "better-auth/node";
import { jwt } from "better-auth/plugins";
import type express from "express";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Cloudinary is the only thing replaced: tests must not call an external service.
vi.mock("../src/config/cloudinary.js", () => ({ storeImage: async () => ({ url: "https://res.cloudinary.com/demo/x.png" }) }));

const SECRET = "test-secret-that-is-at-least-32-characters";
const PASSWORD = "Password-123456";

let server: Server;
let app: express.Express;
const users: Record<string, { id: string; token: string }> = {};
let plastic: string, glass: string, inactiveCategory: string, area: string, inactiveArea: string, center: string;

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

function call(who: string, method: "get" | "post" | "patch" | "delete", path: string, body?: object) {
  const req = request(app)[method](`/api/v1${path}`).set("Authorization", `Bearer ${users[who]!.token}`);
  return body ? req.send(body) : req;
}
const unread = async (who: string) => (await call(who, "get", "/notifications")).body.unreadCount as number;
const payload = (over: object = {}, pickup: object = {}) => ({
  items: [{ categoryId: plastic, estimatedWeight: 10 }, { categoryId: glass, estimatedWeight: 2.5 }],
  pickup: { address: "12 Test Road", areaId: area, preferredDate: day(2), preferredTimeSlot: "09:00-12:00", ...pickup },
  ...over,
});
const newRequest = async (who = "alice") => {
  const res = await call(who, "post", "/requests", payload());
  expect(res.status).toBe(201);
  return res.body.data as { _id: string; requestNumber: string };
};
/** Test fixture standing in for the verified gateway webhook that Phase 03 will add. */
const markPaid = (id: string) =>
  mongoose.connection.db!.collection("requests").updateOne(
    { _id: new mongoose.Types.ObjectId(id) }, { $set: { status: "PAID", paymentStatus: "PAID" } },
  );

beforeAll(async () => {
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    NODE_ENV: "test", CLIENT_URL: "http://localhost:3000", BETTER_AUTH_URL: url, BETTER_AUTH_SECRET: SECRET,
    MONGODB_URI: process.env.MONGODB_TEST_URI ?? "mongodb://127.0.0.1:27017/?replicaSet=rs0",
    DB_NAME: `ecotrack_flow_${Date.now()}`,
    RATE_LIMIT_MAX: "100000", WRITE_RATE_LIMIT_MAX: "100000",
  });
  const { connectDatabase } = await import("../src/config/database.js");
  const { getEnv } = await import("../src/config/env.js");
  await connectDatabase(getEnv());

  const auth = betterAuth({
    baseURL: url, secret: SECRET, database: mongodbAdapter(mongoose.connection.db as never),
    emailAndPassword: { enabled: true }, rateLimit: { enabled: false },
    user: { additionalFields: {
      role: { type: "string", defaultValue: "customer", input: false },
      isBlocked: { type: "boolean", defaultValue: false, input: false },
      phone: { type: "string", required: false },
    } },
    plugins: [jwt()],
  });
  server.on("request", toNodeHandler(auth));

  for (const [name, role] of [["admin", "admin"], ["alice", "customer"], ["bob", "customer"], ["opA", "operator"], ["opB", "operator"]] as const) {
    const email = `${name.toLowerCase()}@test.dev`;
    const { user } = await auth.api.signUpEmail({ body: { name, email, password: PASSWORD } });
    await mongoose.connection.db!.collection("user").updateOne({ _id: new mongoose.Types.ObjectId(user.id) }, { $set: { role } });
    const { headers } = await auth.api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true });
    const cookie = headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const { token } = (await (await fetch(`${url}/api/auth/token`, { headers: { cookie } })).json()) as { token: string };
    users[name] = { id: user.id, token };
  }

  app = (await import("../src/create-app.js")).createApp();

  const category = async (name: string, pricePerKg: number, isActive = true) =>
    (await call("admin", "post", "/admin/categories", {
      name, description: "d", image: "https://example.com/i.png", pricePerKg, isActive,
    })).body.data._id as string;
  plastic = await category("Plastic", 12.35);
  glass = await category("Glass", 7.1);
  inactiveCategory = await category("Old", 1, false);
  const makeArea = async (name: string, isActive = true) =>
    (await call("admin", "post", "/admin/areas", { name, city: "Chattogram", district: "Chattogram", isActive })).body.data._id as string;
  area = await makeArea("Hathazari");
  inactiveArea = await makeArea("Closed", false);
  const { RecyclingCenter } = await import("../src/models/index.js");
  center = String((await RecyclingCenter.create({ name: "C1", address: "a" }))._id);
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  server.closeAllConnections();
  server.close();
});

describe("creating requests", () => {
  it("prices on the server and ignores client-controlled fields", async () => {
    const res = await call("alice", "post", "/requests", payload({
      status: "APPROVED", paymentStatus: "PAID", operatorId: users.opA!.id, customerId: users.bob!.id,
      estimatedTotalFee: 1,
      items: [{ categoryId: plastic, estimatedWeight: 10, savedPricePerKg: 0, estimatedFee: 0 },
        { categoryId: glass, estimatedWeight: 2.5 }],
    }));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      status: "REQUESTED", paymentStatus: "UNPAID", customerId: users.alice!.id,
      estimatedFee: 141.25, // 10*12.35 + 2.5*7.10
    });
    expect(res.body.data.operatorId).toBeUndefined();
    expect(res.body.data.items[0].unitPrice).toBe(12.35);
    expect(await unread("admin")).toBe(1);
  });

  it.each([
    ["inactive category", () => payload({ items: [{ categoryId: inactiveCategory, estimatedWeight: 1 }] })],
    ["inactive area", () => payload({}, { areaId: inactiveArea })],
    ["past date", () => payload({}, { preferredDate: day(-2) })],
    ["zero weight", () => payload({ items: [{ categoryId: plastic, estimatedWeight: 0 }] })],
    ["duplicate category", () => payload({ items: [{ categoryId: plastic, estimatedWeight: 1 }, { categoryId: plastic, estimatedWeight: 1 }] })],
  ])("rejects %s", async (_label, body) => {
    expect((await call("alice", "post", "/requests", body())).status).toBe(400);
  });

  it("only lets customers create requests", async () => {
    expect((await call("admin", "post", "/requests", payload())).status).toBe(403);
    expect((await call("opA", "post", "/requests", payload())).status).toBe(403);
  });
});

describe("ownership, listing and admin decisions", () => {
  it("hides other customers' requests", async () => {
    const { _id, requestNumber } = await newRequest("alice");
    expect((await call("bob", "get", `/requests/${_id}`)).status).toBe(404);
    expect((await call("bob", "patch", `/requests/${_id}/cancel`, {})).status).toBe(404);
    expect((await call("bob", "get", "/requests/my")).body.data).toEqual([]);
    const mine = await call("alice", "get", `/requests/my?search=${requestNumber}&status=all&limit=5`);
    expect(mine.body.pagination).toEqual({ total: 1, page: 1, limit: 5, totalPages: 1 });
    expect((await call("admin", "get", `/admin/requests?search=alice&status=REQUESTED&areaId=${area}`)).body.pagination.total).toBeGreaterThan(0);
    expect((await call("alice", "get", "/admin/requests")).status).toBe(403);
  });

  it("assigns, reassigns without duplicate notifications, and scopes operators", async () => {
    const { _id } = await newRequest();
    expect((await call("alice", "patch", `/admin/requests/${_id}/assign`, { operatorId: users.opA!.id })).status).toBe(403);
    expect((await call("admin", "patch", `/admin/requests/${_id}/assign`, { operatorId: users.bob!.id })).status).toBe(400);

    const assigned = await call("admin", "patch", `/admin/requests/${_id}/assign`, { operatorId: users.opA!.id });
    expect(assigned.body.data).toMatchObject({ status: "APPROVED", operatorId: users.opA!.id });
    const before = await unread("opA");
    await call("admin", "patch", `/admin/requests/${_id}/assign`, { operatorId: users.opA!.id });
    expect(await unread("opA")).toBe(before);

    expect((await call("opB", "get", `/operator/requests/${_id}`)).status).toBe(404);
    expect((await call("opB", "patch", `/operator/requests/${_id}/schedule`, { scheduledDate: day(3), scheduledTimeSlot: "am" })).status).toBe(404);

    const moved = await call("admin", "patch", `/admin/requests/${_id}/assign`, { operatorId: users.opB!.id });
    expect(moved.body.data).toMatchObject({ status: "APPROVED", operatorId: users.opB!.id });
    expect((await call("opA", "get", `/operator/requests/${_id}`)).status).toBe(404);
    expect((await call("opB", "get", `/operator/requests/${_id}`)).status).toBe(200);
  });

  it("rejects with a reason", async () => {
    const { _id } = await newRequest();
    expect((await call("admin", "patch", `/admin/requests/${_id}/reject`, {})).status).toBe(400);
    const res = await call("admin", "patch", `/admin/requests/${_id}/reject`, { reason: "Outside coverage" });
    expect(res.body.data).toMatchObject({ status: "REJECTED", rejectionReason: "Outside coverage" });
    expect((await call("admin", "patch", `/admin/requests/${_id}/assign`, { operatorId: users.opA!.id })).status).toBe(409);
  });

  it("lets admin and customer cancel before collection, once", async () => {
    const first = await newRequest();
    const res = await call("admin", "patch", `/admin/requests/${first._id}/cancel`, { reason: "Duplicate" });
    expect(res.body.data).toMatchObject({ status: "CANCELLED", cancellationReason: "Duplicate" });
    const second = await newRequest();
    expect((await call("alice", "patch", `/requests/${second._id}/cancel`, {})).body.data.status).toBe("CANCELLED");
    expect((await call("alice", "patch", `/requests/${second._id}/cancel`, {})).status).toBe(409);
  });

  it("applies only one of two concurrent cancellations", async () => {
    const { _id } = await newRequest();
    const before = await unread("admin");
    const results = await Promise.all([1, 2].map(() => call("alice", "patch", `/requests/${_id}/cancel`, {})));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await unread("admin")).toBe(before + 1);
  });
});

describe("full collection lifecycle", () => {
  let id: string;
  const weights = () => ({ items: [{ categoryId: plastic, actualWeight: 8.335 }, { categoryId: glass, actualWeight: 3 }] });
  const records = (over: object = {}) => ({ records: [
    { categoryId: plastic, recyclableWeight: 8, nonRecyclableWeight: 0.335, recyclingCenterId: center, ...over },
  ] });
  const glassRecord = { records: [{ categoryId: "", recyclableWeight: 3, nonRecyclableWeight: 0 }] };

  beforeAll(async () => {
    id = (await newRequest())._id;
    await call("admin", "patch", `/admin/requests/${id}/assign`, { operatorId: users.opA!.id });
    glassRecord.records[0]!.categoryId = glass;
  });

  it("cannot collect before scheduling", async () => {
    expect((await call("opA", "post", `/operator/requests/${id}/collection`, weights())).status).toBe(409);
  });

  it("schedules", async () => {
    expect((await call("opA", "patch", `/operator/requests/${id}/schedule`, { scheduledDate: day(-3), scheduledTimeSlot: "am" })).status).toBe(400);
    const res = await call("opA", "patch", `/operator/requests/${id}/schedule`, { scheduledDate: day(3), scheduledTimeSlot: "am" });
    expect(res.body.data.status).toBe("SCHEDULED");
  });

  it("calculates the final fee from saved prices", async () => {
    await call("admin", "patch", `/admin/categories/${plastic}`, { pricePerKg: 999, name: "Plastics" });
    expect((await call("opA", "post", `/operator/requests/${id}/collection`, { items: [weights().items[0]] })).status).toBe(400);
    const res = await call("opA", "post", `/operator/requests/${id}/collection`, {
      ...weights(), finalTotalFee: 1, items: weights().items.map((i) => ({ ...i, savedPricePerKg: 0 })),
    });
    expect(res.status).toBe(200);
    // 8.335*12.35 = 102.94 (rounded) and 3*7.10 = 21.30
    expect(res.body.data).toMatchObject({ status: "AWAITING_PAYMENT", paymentStatus: "UNPAID", finalFee: 124.24 });
    expect(res.body.data.items[0]).toMatchObject({ name: "Plastic", unitPrice: 12.35, finalFee: 102.94 });
    expect((await call("opA", "post", `/operator/requests/${id}/collection`, weights())).status).toBe(409);
    await call("admin", "patch", `/admin/categories/${plastic}`, { pricePerKg: 12.35, name: "Plastic" });
  });

  it("blocks cancellation, reassignment, recycling and completion before payment", async () => {
    expect((await call("alice", "patch", `/requests/${id}/cancel`, {})).status).toBe(409);
    expect((await call("admin", "patch", `/admin/requests/${id}/cancel`, {})).status).toBe(409);
    expect((await call("admin", "patch", `/admin/requests/${id}/assign`, { operatorId: users.opB!.id })).status).toBe(409);
    expect((await call("opA", "patch", `/operator/requests/${id}/recycling`, records())).status).toBe(409);
    expect((await call("opA", "patch", `/operator/requests/${id}/complete`)).status).toBe(409);
  });

  it("validates recycling quantities after payment", async () => {
    await markPaid(id);
    const send = (body: object, who = "opA") => call(who, "patch", `/operator/requests/${id}/recycling`, body);
    expect((await send(records(), "opB")).status).toBe(404);
    expect((await send(records({ nonRecyclableWeight: 1 }))).status).toBe(400);
    expect((await send(records({ recyclableWeight: 9, nonRecyclableWeight: -0.665 }))).status).toBe(400);
    expect((await send(records({ actualCollectedWeight: 9 }))).status).toBe(400);
    expect((await send(records())).status).toBe(200);
  });

  it("completes only when every category is processed", async () => {
    expect((await call("opA", "patch", `/operator/requests/${id}/complete`)).status).toBe(409);
    await call("opA", "patch", `/operator/requests/${id}/recycling`, glassRecord);
    const res = await call("opA", "patch", `/operator/requests/${id}/complete`);
    expect(res.body.data.status).toBe("COMPLETED");

    const view = (await call("alice", "get", `/requests/${id}`)).body.data;
    expect(view.timeline.map((t: { status: string }) => t.status)).toEqual(
      ["REQUESTED", "APPROVED", "SCHEDULED", "COLLECTED", "AWAITING_PAYMENT", "COMPLETED"]); // PAID is added in Phase 03
    expect(view.recyclingRecords).toHaveLength(2);
    expect(view.operator.name).toBe("opA");
  });

  it("reports dashboard totals", async () => {
    const customer = (await call("alice", "get", "/customer/dashboard")).body.data;
    expect(customer).toMatchObject({ completedRequests: 1, totalWasteCollected: 11.335, totalAmountPaid: 0 });
    const operator = (await call("opA", "get", "/operator/dashboard")).body.data;
    expect(operator).toMatchObject({ completedRequests: 1, collectedRequests: 1, totalWasteCollected: 11.335 });
  });
});

describe("notifications and payments", () => {
  it("keeps notifications private", async () => {
    const list = await call("alice", "get", "/notifications");
    const target = list.body.data[0]._id as string;
    expect((await call("bob", "patch", `/notifications/${target}/read`)).status).toBe(404);
    expect((await call("bob", "get", "/notifications")).body.data).toEqual([]);
    expect((await call("alice", "patch", `/notifications/${target}/read`)).status).toBe(200);
    await call("alice", "patch", "/notifications/read-all");
    expect(await unread("alice")).toBe(0);
  });

  it("returns only the customer's own payments", async () => {
    const { Payment } = await import("../src/models/index.js");
    const { _id } = await newRequest();
    await Payment.create({ requestId: _id, customerId: users.alice!.id, amount: 5, currency: "bdt", provider: "stripe", transactionId: "t1" });
    expect((await call("alice", "get", "/payments/my?status=PENDING")).body.data).toHaveLength(1);
    expect((await call("bob", "get", "/payments/my")).body.data).toEqual([]);
  });
});

describe("admin management", () => {
  it("creates, deactivates and deletes operators", async () => {
    const body = { name: "New Op", email: "NewOp@test.dev", phone: "01712345678", password: "Temp-Password-1", role: "admin" };
    const created = await call("admin", "post", "/admin/operators", body);
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ role: "operator", email: "newop@test.dev" });
    expect((await call("admin", "post", "/admin/operators", body)).status).toBe(409);
    expect((await call("admin", "get", "/admin/operators?search=new")).body.pagination.total).toBe(1);

    const unused = await call("admin", "delete", `/admin/operators/${created.body.data._id}`);
    expect(unused.body.data).toEqual({ deleted: true });
    const used = await call("admin", "delete", `/admin/operators/${users.opA!.id}`);
    expect(used.status).toBe(409);
    await call("admin", "patch", `/admin/operators/${users.opA!.id}`, { isActive: false });
    expect((await call("opA", "get", "/operator/requests")).status).toBe(403);
    const detail = await call("admin", "get", `/admin/operators/${users.opA!.id}`);
    expect(detail.body.data.stats.completed).toBe(1);
    expect((await call("admin", "get", `/admin/operators/${users.alice!.id}`)).status).toBe(404);
  });

  it("protects categories and areas that are in use", async () => {
    expect((await call("admin", "delete", `/admin/categories/${plastic}`)).status).toBe(409);
    await call("admin", "patch", `/admin/categories/${plastic}`, { isActive: false });
    expect((await call("admin", "delete", `/admin/categories/${inactiveCategory}`)).body.data.deleted).toBe(true);
    expect((await call("admin", "delete", `/admin/areas/${area}`)).status).toBe(409);
    expect((await call("admin", "delete", `/admin/areas/${inactiveArea}`)).status).toBe(200);
    expect((await request(app).get("/api/v1/categories")).body.data.map((c: { name: string }) => c.name)).toEqual(["Glass"]);
  });
});

describe("frontend client contract", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const upload = (file: Buffer, field = "image", who = "alice") =>
    call(who, "post", "/uploads").attach(field, file, { filename: "a.png", contentType: "image/png" });

  it("returns validation errors keyed by field", async () => {
    const res = await call("alice", "post", "/requests", payload({}, { address: "" }));
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.errors)).toEqual(["pickup.address"]);
  });

  it("uploads an image and returns data.url", async () => {
    const res = await upload(png);
    expect(res.status).toBe(201);
    expect(res.body.data.url).toMatch(/^https:/);
  });

  it("rejects disguised, oversized, misnamed and anonymous uploads", async () => {
    expect((await upload(Buffer.from("<svg onload=alert(1)>"))).status).toBe(400);
    expect((await upload(Buffer.concat([png, Buffer.alloc(2 * 1024 * 1024)]))).status).toBe(413);
    expect((await upload(png, "file")).status).toBe(400);
    expect((await request(app).post("/api/v1/uploads")).status).toBe(401);
  });
});

describe("operator sign-in and bodyless requests", () => {
  const signIn = (email: string, password: string) =>
    fetch(`${process.env.BETTER_AUTH_URL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: process.env.BETTER_AUTH_URL! },
      body: JSON.stringify({ email, password }),
    });

  it("an Operator created by Admin signs in through Better Auth and reaches Operator routes", async () => {
    const body = { name: "Field Op", email: "field@test.dev", phone: "01712345678", password: "Temp-123" };
    expect((await call("admin", "post", "/admin/operators", body)).status).toBe(201);

    const login = await signIn(body.email, body.password);
    expect(login.status).toBe(200);
    const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const tokenResponse = await fetch(`${process.env.BETTER_AUTH_URL}/api/auth/token`, { headers: { cookie } });
    const { token } = (await tokenResponse.json()) as { token: string };
    const res = await request(app).get("/api/v1/operator/requests").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
  });

  it("accepts PATCH without a body, as the client sends when body is omitted", async () => {
    const { WasteCategory } = await import("../src/models/index.js");
    await WasteCategory.updateOne({ _id: plastic }, { isActive: true });
    const { _id } = await newRequest("bob");
    expect((await call("bob", "patch", `/requests/${_id}/cancel`)).status).toBe(200);
  });
});

/** Replays the calls made by the seven frontend files: same bodies, query strings and fields read. */
describe("frontend page contract", () => {
  beforeAll(async () => {
    await call("admin", "patch", `/admin/categories/${plastic}`, { isActive: true });
  });
  const data = async (who: string, path: string) => {
    const res = await call(who, "get", path);
    expect(res.status).toBe(200);
    return res.body.data;
  };

  it("notifications.tsx: data is an array with the Note fields", async () => {
    await newRequest("alice");
    const list = await data("admin", "/notifications");
    expect(Array.isArray(list)).toBe(true);
    expect(list[0]).toMatchObject({
      _id: expect.any(String), title: expect.any(String), message: expect.any(String),
      isRead: false, createdAt: expect.any(String), requestId: expect.any(String),
    });
    expect((await call("admin", "patch", `/notifications/${list[0]._id}/read`)).status).toBe(200);
    expect((await call("admin", "patch", "/notifications/read-all")).status).toBe(200);
  });

  it("areas/page.tsx: create without district, filter, toggle and delete", async () => {
    const body = { isActive: true, name: "Chawkbazar", city: "Chattogram", description: "Central" };
    const created = await call("admin", "post", "/admin/areas", body);
    expect(created.status).toBe(201);
    const id = created.body.data._id;
    expect((await call("admin", "patch", `/admin/areas/${id}`, { isActive: false })).status).toBe(200);
    const inactive = await data("admin", "/admin/areas?status=inactive&sort=name&page=1&limit=10");
    expect(inactive.map((a: { name: string }) => a.name)).toContain("Chawkbazar");
    expect(inactive.every((a: { isActive: boolean }) => !a.isActive)).toBe(true);
    expect((await call("admin", "delete", `/admin/areas/${id}`)).status).toBe(200);
  });

  it("categories/page.tsx: form body, price sort and readable errors", async () => {
    const body = {
      isActive: true, name: "Metal", description: "Cans", examples: [], pricePerKg: 1,
      image: "https://res.cloudinary.com/demo/x.png",
    };
    expect((await call("admin", "post", "/admin/categories", body)).status).toBe(201);
    const sorted = await data("admin", "/admin/categories?sort=price&status=active&page=1&limit=10");
    const prices = sorted.map((c: { pricePerKg: number }) => c.pricePerKg);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(prices.length).toBeGreaterThan(1);
    const bad = await call("admin", "post", "/admin/categories", { ...body, name: "Tin", pricePerKg: 1.234 });
    expect(bad.body.message).toBe("pricePerKg: At most 2 decimal places");
  });

  it("operators/page.tsx: isActive, counts and detail shape", async () => {
    const form = { isActive: true, name: "Page Op", email: "page-op@test.dev", phone: "01712345678", password: "Temp-1234" };
    const created = await call("admin", "post", "/admin/operators", form);
    expect(created.status).toBe(201);
    const id = created.body.data._id as string;
    expect((await call("admin", "patch", `/admin/operators/${id}`, { isActive: false })).status).toBe(200);
    const inactive = await data("admin", "/admin/operators?status=inactive&sort=name&page=1&limit=10");
    expect(inactive.find((o: { _id: string }) => o._id === id)).toMatchObject({ isActive: false, assignedCount: 0, completedCount: 0 });
    const active = await data("admin", "/admin/operators?status=active&limit=100");
    expect(active.every((o: { isActive: boolean }) => o.isActive)).toBe(true);
    expect((await data("admin", `/admin/operators/${id}`))).toMatchObject({
      stats: { assigned: 0, completed: 0, totalWeight: 0 }, requests: [],
    });
  });

  it("requests/[id]/page.tsx and shared.tsx: every field the page reads", async () => {
    const { _id } = await newRequest("alice");
    await call("admin", "patch", `/admin/requests/${_id}/assign`, { operatorId: users.opB!.id });
    const r = await data("admin", `/admin/requests/${_id}`);
    expect(r).toMatchObject({
      requestNumber: expect.any(String), createdAt: expect.any(String), status: "APPROVED", paymentStatus: "UNPAID",
      customer: { name: "alice", email: "alice@test.dev" }, address: "12 Test Road", areaName: "Hathazari",
      preferredDate: expect.any(String), timeSlot: "09:00-12:00", estimatedFee: expect.any(Number),
      operator: { name: "opB" }, timeline: [{ status: "REQUESTED" }, { status: "APPROVED" }],
    });
    expect(r.items[0]).toMatchObject({ categoryId: plastic, name: "Plastic", unitPrice: 12.35, estimatedWeight: 10 });
    const mine = await data("alice", "/requests/my");
    expect(mine[0]).toMatchObject({ preferredDate: expect.any(String), estimatedFee: expect.any(Number) });
    expect(mine[0].items[0].name).toBe("Plastic");
  });
});
