import mongoose from "mongoose";
import { models } from "../models/index.js";
import { logger } from "../utils/logger.js";
import type { Env } from "./env.js";

mongoose.set("strictQuery", true);

mongoose.connection.on("disconnected", () => logger.warn("MongoDB disconnected"));
mongoose.connection.on("reconnected", () => logger.info("MongoDB reconnected"));
mongoose.connection.on("error", (error: Error) => logger.error(`MongoDB error: ${error.name}`));

export async function connectDatabase(env: Env): Promise<void> {
  await mongoose.connect(env.MONGODB_URI, {
    dbName: env.DATABASE_NAME,
    serverSelectionTimeoutMS: 10_000,
    autoIndex: false,
  });
  // Build indexes before serving traffic, so uniqueness rules are in force from the first write.
  await Promise.all(models.map((model) => model.createIndexes()));
  await indexAuthUsers(env);
  logger.info(`MongoDB connected (database: ${env.DATABASE_NAME})`);
}

/** Better Auth's MongoDB adapter creates no indexes, so a unique email is enforced here. */
async function indexAuthUsers(env: Env) {
  const users = getDb().collection(env.AUTH_USER_COLLECTION);
  try {
    await users.createIndex({ email: 1 }, { unique: true });
    await users.createIndex({ role: 1 });
  } catch (error) {
    // Existing duplicates or a differently defined index must not stop the API.
    logger.warn(`Could not index ${env.AUTH_USER_COLLECTION}: ${(error as Error).message}`);
  }
}

export const disconnectDatabase = () => mongoose.disconnect();

/** Native handle to the same database, used for Better Auth's own collections. */
export function getDb() {
  const { db } = mongoose.connection;
  if (!db) throw new Error("Database is not connected");
  return db;
}

export async function isDatabaseHealthy(): Promise<boolean> {
  if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return false;
  try {
    await getDb().command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}
