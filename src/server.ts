import { createApp } from "./create-app.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { getEnv } from "./config/env.js";
import { logger } from "./utils/logger.js";

async function start() {
  const env = getEnv();
  await connectDatabase(env); // no traffic is accepted until this succeeds

  const server = createApp().listen(env.PORT, (error?: Error) => {
    if (error) {
      logger.error(`Could not listen on port ${env.PORT}: ${error.message}`);
      process.exit(1);
    }
    logger.info(`EcoTrack API listening on port ${env.PORT}`);
  });

  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info(`${signal} received, shutting down`);
    setTimeout(() => process.exit(1), 10_000).unref();
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
    server.closeIdleConnections();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch((error: unknown) => {
  logger.error(`Startup failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
