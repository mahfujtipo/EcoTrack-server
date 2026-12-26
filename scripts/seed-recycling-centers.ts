/** Inserts demonstration recycling centers. Safe to run repeatedly. Edit the values for real data. */
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { getEnv } from "../src/config/env.js";
import { RecyclingCenter } from "../src/models/index.js";

const centers = [
  { name: "Demo Recycling Center - Hathazari", address: "Demo address, Hathazari", city: "Chattogram" },
  { name: "Demo Recycling Center - Agrabad", address: "Demo address, Agrabad", city: "Chattogram" },
  { name: "Demo Recycling Center - Tejgaon", address: "Demo address, Tejgaon", city: "Dhaka" },
];

try {
  await connectDatabase(getEnv());
  for (const center of centers) {
    await RecyclingCenter.updateOne({ name: center.name }, { $setOnInsert: center }, { upsert: true });
  }
  console.log(`${centers.length} demo recycling centers are present.`);
} catch (error) {
  console.error(`Seed failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
