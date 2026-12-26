import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/config/env.js";

const valid = {
  CLIENT_URL: "http://localhost:3000/",
  MONGODB_URI: "mongodb://127.0.0.1:27017",
  BETTER_AUTH_URL: "http://localhost:3000/",
};

describe("environment validation", () => {
  it("applies defaults and derives JWT settings", () => {
    const env = parseEnv({ ...valid, PORT: "", BETTER_AUTH_JWKS_URL: "" });
    expect(env).toMatchObject({
      PORT: 5000,
      CLIENT_URL: ["http://localhost:3000"],
      JWKS_URL: "http://localhost:3000/api/auth/jwks",
      JWT_ISSUER: "http://localhost:3000",
      JWT_AUDIENCE: "http://localhost:3000",
    });
  });

  it("uses DATABASE_NAME as canonical and supports legacy DB_NAME", () => {
    expect(parseEnv({ ...valid, DB_NAME: "Eco" }).DATABASE_NAME).toBe("Eco");
    expect(parseEnv({ ...valid, DATABASE_NAME: "Canonical" }).DATABASE_NAME).toBe("Canonical");
    expect(parseEnv({ ...valid, DB_NAME: "Legacy", DATABASE_NAME: "Canonical" }).DATABASE_NAME).toBe("Canonical");
  });

  it("refuses local or plain-http origins in production", () => {
    expect(() => parseEnv({ ...valid, NODE_ENV: "production" })).toThrow(/CLIENT_URL[\s\S]*BETTER_AUTH_URL/);
    const live = {
      ...valid, NODE_ENV: "production", CLIENT_URL: "https://app.example.com",
      BETTER_AUTH_URL: "https://app.example.com", SERVER_URL: "https://api.example.com",
    };
    expect(parseEnv(live).NODE_ENV).toBe("production");
  });

  it("works with the frontend's env file: Stripe is implied by its key", () => {
    const env = parseEnv({ ...valid, PORT: "5000", DB_NAME: "EcoTrack", STRIPE_SECRET_KEY: "sk_test_x", GEMINI_MODEL: "",
      SSLCOMMERZ_STORE_ID: "", SSLCOMMERZ_IS_LIVE: "false" });
    expect(env).toMatchObject({ PAYMENT_PROVIDER: "stripe", SERVER_URL: "http://localhost:5000", DATABASE_NAME: "EcoTrack" });
    expect(parseEnv(valid).PAYMENT_PROVIDER).toBeUndefined();
  });

  it("names missing variables", () => {
    expect(() => parseEnv({})).toThrow(/(?=[\s\S]*CLIENT_URL)(?=[\s\S]*MONGODB_URI)/);
  });

  it("never echoes values", () => {
    expect(() => parseEnv({ ...valid, MONGODB_URI: "secret-value" })).toThrow(/^(?![\s\S]*secret-value)/);
  });

  it("requires Stripe secrets only when Stripe is selected", () => {
    expect(() => parseEnv({ ...valid, PAYMENT_PROVIDER: "stripe" })).toThrow(/STRIPE_SECRET_KEY/);
  });
});
