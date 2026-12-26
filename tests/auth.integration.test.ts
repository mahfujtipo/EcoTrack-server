/**
 * Integration tests: real MongoDB, and tokens issued by a real Better Auth server
 * (JWT plugin with default settings) standing in for the Next.js frontend.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { toNodeHandler } from "better-auth/node";
import { jwt } from "better-auth/plugins";
import express from "express";
import { generateKeyPair, SignJWT } from "jose";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const MONGO = process.env.MONGODB_TEST_URI ?? "mongodb://127.0.0.1:27017";
const DB = `ecotrack_test_${Date.now()}`;
const CLIENT = "http://localhost:3000";

let authServer: Server;
let authUrl: string;
let auth: ReturnType<typeof makeAuth>;
let app: express.Express;
let guarded: express.Express;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

// Mirrors the frontend's auth.ts (Google and nextCookies omitted: they need Google and Next.js).
function makeAuth(baseURL: string) {
  const db = mongoose.connection.db!;
  return betterAuth({
    baseURL,
    secret: "test-secret-that-is-at-least-32-characters",
    database: mongodbAdapter(db as never),
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    rateLimit: { enabled: false },
    user: {
      additionalFields: {
        role: { type: "string", defaultValue: "customer", input: false },
        isBlocked: { type: "boolean", defaultValue: false, input: false },
        phone: { type: "string", required: false },
      },
    },
    databaseHooks: {
      session: { create: { before: async (session) => {
        const user = await db.collection("user").findOne({ _id: new mongoose.Types.ObjectId(session.userId) });
        if (user?.isBlocked) throw new APIError("FORBIDDEN", { message: "Your account is blocked. Contact support." });
      } } },
    },
    plugins: [
      jwt({ jwt: { definePayload: ({ user }) => ({ id: user.id, email: user.email, role: user.role, isBlocked: user.isBlocked }) } }),
    ],
  });
}

async function tokenFor(email: string, password: string): Promise<string> {
  const { headers } = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
  const cookie = headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const res = await fetch(`${authUrl}/api/auth/token`, { headers: { cookie } });
  return ((await res.json()) as { token: string }).token;
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const setUser = (id: string, changes: object) =>
  mongoose.connection.db!.collection("user").updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: changes });

beforeAll(async () => {
  authServer = createServer();
  await new Promise<void>((done) => authServer.listen(0, "127.0.0.1", done));
  authUrl = `http://127.0.0.1:${(authServer.address() as AddressInfo).port}`;

  Object.assign(process.env, {
    NODE_ENV: "test",
    CLIENT_URL: CLIENT,
    MONGODB_URI: MONGO,
    DATABASE_NAME: DB,
    BETTER_AUTH_URL: authUrl,
    BETTER_AUTH_SECRET: "test-secret-that-is-at-least-32-characters",
  });

  const { connectDatabase } = await import("../src/config/database.js");
  const { getEnv } = await import("../src/config/env.js");
  await connectDatabase(getEnv());

  auth = makeAuth(authUrl);
  authServer.on("request", toNodeHandler(auth));

  const password = "Password-123456";
  for (const name of ["customer", "operator", "admin"]) {
    const email = `${name}@test.dev`;
    const { user } = await auth.api.signUpEmail({ body: { name, email, password } });
    ids[name] = user.id;
    if (name !== "customer") await setUser(user.id, { role: name });
    tokens[name] = await tokenFor(email, password);
  }

  const { createApp } = await import("../src/create-app.js");
  const { authenticate } = await import("../src/middleware/authenticate.js");
  const guards = await import("../src/middleware/authorize.js");
  const { errorHandler } = await import("../src/middleware/error-handler.js");
  app = createApp();

  guarded = express();
  for (const [path, guard] of [
    ["admin", guards.requireAdmin], ["operator", guards.requireOperator], ["customer", guards.requireCustomer],
  ] as const) {
    guarded.get(`/${path}`, authenticate, guard, (_req, res) => { res.json({ ok: true }); });
  }
  guarded.use(errorHandler);
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  authServer.closeAllConnections();
  authServer.close();
});

describe("public routes", () => {
  it("reports health", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, message: "EcoTrack API is running", database: "connected" });
  });

  it.each(["categories", "areas", "recycling-centers"])("returns an empty list for %s", async (path) => {
    const res = await request(app).get(`/api/v1/${path}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it("returns only active categories", async () => {
    const { WasteCategory: Category } = await import("../src/models/index.js");
    const base = { description: "d", image: "https://example.com/a.png", pricePerKg: 10 };
    await Category.create([{ ...base, name: "Plastic", slug: "plastic" }, { ...base, name: "Glass", slug: "glass", isActive: false }]);
    const res = await request(app).get("/api/v1/categories");
    expect(res.body.data.map((c: { name: string }) => c.name)).toEqual(["Plastic"]);
  });

  it("returns 404 for unknown routes", async () => {
    expect((await request(app).get("/api/v1/nope")).status).toBe(404);
  });
});

describe("token verification", () => {
  const me = (headers: Record<string, string>) => request(app).get("/api/v1/users/me").set(headers);

  it.each<Record<string, string>>([{}, { Authorization: "Token abc" }, { Authorization: "Bearer " }])("rejects %o", async (headers) => {
    expect((await me(headers)).status).toBe(401);
  });

  it("rejects garbage, tampered and unsigned tokens", async () => {
    const [header, payload, signature] = tokens.customer!.split(".") as [string, string, string];
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    for (const bad of [
      "not-a-jwt",
      `${header}.${b64({ ...claims, sub: ids.admin })}.${signature}`,
      `${b64({ alg: "none" })}.${payload}.`,
    ]) {
      expect((await me(bearer(bad))).status).toBe(401);
    }
  });

  it("rejects a token signed with a foreign key", async () => {
    const { privateKey } = await generateKeyPair("EdDSA");
    const { kid } = JSON.parse(Buffer.from(tokens.customer!.split(".")[0]!, "base64url").toString());
    const forged = await new SignJWT({}).setProtectedHeader({ alg: "EdDSA", kid })
      .setSubject(ids.admin!).setIssuer(authUrl).setAudience(authUrl).setExpirationTime("5m").sign(privateKey);
    expect((await me(bearer(forged))).status).toBe(401);
  });

  const signed = async (claims: Record<string, unknown>) => (await auth.api.signJWT({ body: { payload: claims } })).token;

  it("rejects an expired token", async () => {
    const past = Math.floor(Date.now() / 1000) - 60;
    const res = await me(bearer(await signed({ sub: ids.customer, iat: past - 60, exp: past })));
    expect(res.status).toBe(401);
    expect(res.body.message).toBe("Token has expired");
  });

  it.each([{ iss: "https://evil.example" }, { aud: "https://evil.example" }])("rejects wrong claim %o", async (claim) => {
    expect((await me(bearer(await signed({ sub: ids.customer, ...claim })))).status).toBe(401);
  });

  it("rejects a valid token for a user that does not exist", async () => {
    const token = await signed({ sub: new mongoose.Types.ObjectId().toString() });
    expect((await me(bearer(token))).status).toBe(401);
  });

  it.each(["customer", "operator", "admin"])("accepts a real %s token", async (role) => {
    const res = await me(bearer(tokens[role]!));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ _id: ids[role], role, isBlocked: false });
    expect(res.body.data).not.toHaveProperty("password");
  });
});

describe("frontend auth.ts compatibility", () => {
  it("issues the custom payload with sub, issuer and audience intact", () => {
    const claims = JSON.parse(Buffer.from(tokens.customer!.split(".")[1]!, "base64url").toString());
    expect(claims).toMatchObject({
      sub: ids.customer, id: ids.customer, role: "customer", isBlocked: false, iss: authUrl, aud: authUrl,
    });
  });

  it.each(["admin", "operator"] as const)("lets a provisioned %s sign in and call the API", async (role) => {
    const { provisionAccount } = await import("../src/modules/auth/provisioning.js");
    const email = `provisioned-${role}@test.dev`;
    await provisionAccount({ name: "Staff", email, password: "Password-123456", phone: "01712345678", role });
    const token = await tokenFor(email, "Password-123456");
    const res = await request(app).get("/api/v1/users/me").set(bearer(token));
    expect(res.body.data).toMatchObject({ role, isBlocked: false, phone: "01712345678" });
  });

  it("refuses a new session for a blocked user", async () => {
    await setUser(ids.customer!, { isBlocked: true });
    await expect(tokenFor("customer@test.dev", "Password-123456")).rejects.toThrow(/blocked/i);
    await setUser(ids.customer!, { isBlocked: false });
  });
});

describe("authorization", () => {
  const roles = ["admin", "operator", "customer"];
  it.each(roles.flatMap((user) => roles.map((route) => [user, route])))("%s on /%s", async (user, route) => {
    const res = await request(guarded).get(`/${route}`).set(bearer(tokens[user!]!));
    expect(res.status).toBe(user === route ? 200 : 403);
  });

  it("uses the role in the database, not the one in an older token", async () => {
    await setUser(ids.admin!, { role: "customer" });
    expect((await request(guarded).get("/admin").set(bearer(tokens.admin!))).status).toBe(403);
    await setUser(ids.admin!, { role: "ADMIN" }); // stored casing does not matter
    expect((await request(guarded).get("/admin").set(bearer(tokens.admin!))).status).toBe(200);
  });

  it("blocks a blocked user but still lets them read their profile", async () => {
    await setUser(ids.customer!, { isBlocked: true });
    const headers = bearer(tokens.customer!);
    expect((await request(guarded).get("/customer").set(headers)).status).toBe(403);
    expect((await request(app).patch("/api/v1/users/me").set(headers).send({ name: "New" })).status).toBe(403);
    expect((await request(app).get("/api/v1/users/me").set(headers)).body.data.isBlocked).toBe(true);
    await setUser(ids.customer!, { isBlocked: false });
  });

  it("does not let public sign-up choose a role", async () => {
    const body = { name: "x", email: "x@test.dev", password: "Password-123456", role: "admin" };
    await auth.api.signUpEmail({ body }).catch(() => undefined);
    const user = await mongoose.connection.db!.collection("user").findOne({ email: body.email });
    expect(user?.role).not.toBe("admin");
  });
});

describe("input handling", () => {
  const patch = () => request(app).patch("/api/v1/users/me").set(bearer(tokens.customer!));

  it("updates permitted profile fields", async () => {
    const res = await patch().send({ name: "Updated Name", phone: "+8801712345678" });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: "Updated Name", phone: "+8801712345678" });
  });

  it.each([{ role: "admin" }, { isBlocked: false }, { email: "a@b.co" }, {}, { name: "a" }, { "$set": { role: "admin" } }])(
    "rejects payload %o", async (body) => {
      const res = await patch().send(body);
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

  it("handles malformed and oversized JSON", async () => {
    expect((await patch().set("Content-Type", "application/json").send("{bad")).status).toBe(400);
    expect((await patch().send({ name: "a".repeat(200_000) })).status).toBe(413);
  });
});

describe("CORS", () => {
  it("allows the configured origin and its Authorization header", async () => {
    const res = await request(app).options("/api/v1/users/me").set("Origin", CLIENT)
      .set("Access-Control-Request-Method", "GET").set("Access-Control-Request-Headers", "authorization");
    expect(res.headers["access-control-allow-origin"]).toBe(CLIENT);
    expect(res.headers["access-control-allow-headers"]).toContain("Authorization");
  });

  it("rejects other origins", async () => {
    const res = await request(app).get("/api/v1/categories").set("Origin", "https://evil.example");
    expect(res.status).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
