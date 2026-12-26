/** One-time, command-line-only creation of the first Admin. */
import { z } from "zod";
import { connectDatabase, disconnectDatabase, getDb } from "../src/config/database.js";
import { getEnv } from "../src/config/env.js";
import { provisionAccount } from "../src/modules/auth/provisioning.js";

const input = z.object({
  ADMIN_NAME: z.string().trim().min(2),
  ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email()),
  ADMIN_PASSWORD: z.string().min(12, "must be at least 12 characters").max(128),
});

async function main() {
  const parsed = input.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const env = getEnv();
  await connectDatabase(env);
  const users = getDb().collection(env.AUTH_USER_COLLECTION);

  if (await users.findOne({ role: { $regex: /^admin$/i } })) {
    console.log("An Admin already exists. Nothing to do.");
    return;
  }
  // Never silently promote an existing account: someone else may have registered that email.
  if (await users.findOne({ email: parsed.data.ADMIN_EMAIL })) {
    throw new Error("That email already belongs to a non-admin account. Use a different ADMIN_EMAIL.");
  }
  await provisionAccount({
    name: parsed.data.ADMIN_NAME,
    email: parsed.data.ADMIN_EMAIL,
    password: parsed.data.ADMIN_PASSWORD,
    role: "admin",
  });
  console.log("Admin account created.");
}

main()
  .catch((error: unknown) => {
    console.error(`Seed failed: ${error instanceof Error ? error.message : "unknown error"}`);
    process.exitCode = 1;
  })
  .finally(disconnectDatabase);
