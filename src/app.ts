import express from "express";
import { default as helmet } from "helmet";
import morgan from "morgan";
import { corsMiddleware } from "./config/cors.js";
import { connectDatabase, isDatabaseHealthy } from "./config/database.js";
import { getEnv } from "./config/env.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFound } from "./middleware/not-found.js";
import { apiLimiter, writeLimiter } from "./middleware/rate-limit.js";
import { rejectMongoOperators } from "./middleware/reject-mongo-operators.js";
import { stripeWebhook } from "./modules/payments/webhook.routes.js";
import { apiRouter } from "./routes/index.js";
import "./types/index.js";

export function createApp(options: { connectDatabasePerRequest?: boolean } = {}) {
  const env = getEnv();
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY);

  app.use(helmet());
  app.use(corsMiddleware(env.CLIENT_URL));
  // Morgan's formats never include the Authorization header.
  if (env.NODE_ENV !== "test") app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));

  if (options.connectDatabasePerRequest) {
    app.use(async (_req, _res, next) => {
      try {
        await connectDatabase(env, { initializeIndexes: false });
        next();
      } catch (error) {
        next(error);
      }
    });
  }

  app.get("/", (_req, res) => {
    res.json({ success: true, message: "EcoTrack API is running" });
  });

  app.get("/health", async (_req, res) => {
    const healthy = await isDatabaseHealthy();
    res.status(healthy ? 200 : 503).json({
      success: healthy,
      message: healthy ? "EcoTrack API is running" : "EcoTrack API is degraded",
      database: healthy ? "connected" : "disconnected",
    });
  });

  // Stripe signs the raw bytes, so this must come before express.json(). No rate limit:
  // every call is authenticated by its signature, and Stripe retries in bursts.
  app.post("/api/v1/webhooks/stripe", express.raw({ type: "application/json", limit: "1mb" }), stripeWebhook);
  app.use("/api", apiLimiter(env.RATE_LIMIT_MAX), writeLimiter(env.WRITE_RATE_LIMIT_MAX));
  app.use(express.json({ limit: "100kb" }));
  app.use(rejectMongoOperators);
  app.use("/api/v1", apiRouter());

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
