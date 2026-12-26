import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { getEnv } from "../src/config/env.js";
import { ServiceArea } from "../src/models/index.js";

const CITY = "Chattogram";
const areaNames = [
  "Agrabad",
  "Halishahar",
  "Khulshi",
  "Nasirabad",
  "Panchlaish",
  "GEC Circle",
  "Muradpur",
  "Bahaddarhat",
  "Chawkbazar",
  "Kotwali",
  "Anderkilla",
  "Jamal Khan",
  "Lalkhan Bazar",
  "Wasa",
  "O.R. Nizam Road",
  "Sugandha",
  "Mehedibag",
  "Bakalia",
  "Chandgaon",
  "Patenga",
  "EPZ",
  "Double Mooring",
  "Dewanhat",
  "New Market",
  "Firingi Bazar",
  "Katalganj",
  "Sholoshahar",
  "Oxygen",
  "Bayezid",
  "AK Khan",
] as const;

async function findExisting(name: string) {
  return ServiceArea.findOne({ name, city: CITY })
    .collation({ locale: "en", strength: 2 })
    .lean();
}

async function main() {
  let inserted = 0;
  let preserved = 0;
  let inactivePreserved = 0;

  await connectDatabase(getEnv());
  for (const name of areaNames) {
    const existing = await findExisting(name);
    if (existing) {
      preserved++;
      if (existing.isActive !== true) inactivePreserved++;
      continue;
    }

    try {
      await ServiceArea.create({ name, city: CITY, isActive: true });
      inserted++;
    } catch (error) {
      const code = (error as { code?: unknown })?.code;
      if (code !== 11000) throw error;
      const racedExisting = await findExisting(name);
      if (!racedExisting) throw error;
      preserved++;
      if (racedExisting.isActive !== true) inactivePreserved++;
    }
  }

  console.log(`Chattogram area seed complete: inserted=${inserted}, preserved=${preserved}, inactivePreserved=${inactivePreserved}.`);
}

main()
  .catch((error: unknown) => {
    const name = error instanceof Error ? error.name : "UnknownError";
    console.error(`Chattogram area seed failed (${name}).`);
    process.exitCode = 1;
  })
  .finally(disconnectDatabase);
