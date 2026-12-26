/**
 * Deletes collections written by earlier versions of this backend (old names and field layout).
 * Better Auth's collections are not touched. Run with --yes; never needed on a new database.
 */
import { connectDatabase, disconnectDatabase, getDb } from "../src/config/database.js";
import { getEnv } from "../src/config/env.js";
import mongoose from "mongoose";

const OLD = ["wastecategories", "serviceareas", "collectionrequests", "recyclingcenters", "recyclingrecords", "webhookevents", "payments", "notifications"];

if (!process.argv.includes("--yes")) {
  console.log(`This deletes: ${OLD.join(", ")}. Run again with --yes to confirm.`);
} else {
  const env = getEnv();
  // Connect without building indexes: old indexes on "payments" would make that fail.
  await mongoose.connect(env.MONGODB_URI, { dbName: env.DATABASE_NAME, autoIndex: false });
  const existing = (await getDb().listCollections().toArray()).map((c) => c.name);
  for (const name of OLD.filter((n) => existing.includes(n))) {
    await getDb().dropCollection(name);
    console.log(`Deleted ${name}`);
  }
  await connectDatabase(env);
  await disconnectDatabase();
}
