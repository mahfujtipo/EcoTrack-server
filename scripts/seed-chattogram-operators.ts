import { StringDecoder } from "node:string_decoder";
import { connectDatabase, disconnectDatabase, getDb } from "../src/config/database.js";
import { getEnv } from "../src/config/env.js";
import { provisionAccount } from "../src/modules/auth/provisioning.js";

const operators = [
  "Arif Hossain",
  "Tanvir Ahmed",
  "Rakib Hasan",
  "Imran Hossain",
  "Sakib Rahman",
  "Fahim Ahmed",
  "Mehedi Hasan",
  "Nayeem Islam",
] as const;

const emailFor = (index: number) => `operator${String(index + 1).padStart(2, "0")}@ecotrack-demo.example`;
const normalizeEmail = (value: unknown) => String(value ?? "").trim().toLowerCase();
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

class PasswordEntryCancelledError extends Error {
  constructor() {
    super("Password entry cancelled.");
    this.name = "PasswordEntryCancelledError";
  }
}

function readHiddenLine(prompt: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    return Promise.reject(new Error("Hidden password input requires an interactive Windows PowerShell or terminal session."));
  }

  process.stdout.write(prompt);
  const wasRaw = input.isRaw;
  try {
    input.setRawMode(true);
  } catch {
    return Promise.reject(new Error("This terminal cannot provide hidden password input."));
  }

  input.resume();
  const decoder = new StringDecoder("utf8");
  return new Promise((resolve, reject) => {
    let value = "";
    let settled = false;
    const restore = () => {
      input.off("data", onData);
      try {
        input.setRawMode(wasRaw ?? false);
      } catch {
        // Preserve the original prompt result; no credential data is logged.
      }
      input.pause();
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      restore();
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: Buffer) => {
      for (const character of decoder.write(chunk)) {
        if (character === "\u0003") return finish(new PasswordEntryCancelledError());
        if (character === "\r" || character === "\n") return finish();
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        if (character >= " ") value += character;
      }
    };
    input.on("data", onData);
  });
}

async function requestPassword(email: string): Promise<string> {
  for (;;) {
    const password = await readHiddenLine(`Set a password for ${email} (8–128 characters; input hidden): `);
    if (password.length < 8 || password.length > 128) {
      console.error("Password must be between 8 and 128 characters. Nothing was saved for this account.");
      continue;
    }
    const confirmation = await readHiddenLine("Confirm password (input hidden): ");
    if (password !== confirmation) {
      console.error("Passwords did not match. Nothing was saved for this account.");
      continue;
    }
    return password;
  }
}

async function main() {
  let inserted = 0;
  let preserved = 0;
  let failed = 0;

  try {
    const env = getEnv();
    await connectDatabase(env);

    const db = getDb();
    const users = db.collection(env.AUTH_USER_COLLECTION);
    const accounts = db.collection("account");

    for (const [index, name] of operators.entries()) {
      const email = emailFor(index);
      const emailPattern = new RegExp(`^${escapeRegex(email)}$`, "i");
      const matches = await users.find({ email: { $regex: emailPattern } }).toArray();

      if (matches.length > 1) {
        failed++;
        console.error(`Operator ${index + 1}: ambiguous matching user records; left unchanged.`);
        continue;
      }

      if (matches.length === 1) {
        const existing = matches[0]!;
        if (normalizeEmail(existing.email) !== email || String(existing.role ?? "").toLowerCase() !== "operator") {
          failed++;
          console.error(`Operator ${index + 1}: reserved email is already used by an incompatible account; left unchanged.`);
          continue;
        }

        const linkedAccounts = await accounts.find({
          userId: { $in: [existing._id, String(existing._id)] },
          providerId: "credential",
        }).toArray();
        if (linkedAccounts.length !== 1 || linkedAccounts[0]?.accountId !== String(existing._id)
          || typeof linkedAccounts[0]?.password !== "string" || !linkedAccounts[0].password) {
          failed++;
          console.error(`Operator ${index + 1}: existing Operator credential is inconsistent; left unchanged.`);
          continue;
        }

        preserved++;
        console.log(`Operator ${index + 1}: existing account preserved.`);
        continue;
      }

      const orphanCredential = await accounts.findOne({ providerId: "credential", accountId: { $regex: emailPattern } });
      if (orphanCredential) {
        failed++;
        console.error(`Operator ${index + 1}: a conflicting credential record exists without the expected user; left unchanged.`);
        continue;
      }

      try {
        const password = await requestPassword(email);
        const userId = await provisionAccount({ name, email, password, role: "operator" });
        const created = await users.findOne({ email: { $regex: emailPattern } });
        const linkedAccounts = created
          ? await accounts.find({ userId: { $in: [created._id, String(created._id)] }, providerId: "credential" }).toArray()
          : [];

        if (!created || String(created._id) !== userId || normalizeEmail(created.email) !== email
          || String(created.role ?? "").toLowerCase() !== "operator" || created.isBlocked === true
          || linkedAccounts.length !== 1 || linkedAccounts[0]?.accountId !== String(created._id)
          || typeof linkedAccounts[0]?.password !== "string" || !linkedAccounts[0].password) {
          failed++;
          console.error(`Operator ${index + 1}: creation verification failed; inspect the account before retrying.`);
          continue;
        }

        inserted++;
        console.log(`Operator ${index + 1}: account created and verified.`);
      } catch (error) {
        if (error instanceof PasswordEntryCancelledError) throw error;
        failed++;
        const errorName = error instanceof Error ? error.name : "UnknownError";
        console.error(`Operator ${index + 1}: creation failed (${errorName}); no credential details were logged.`);
      }
    }

    console.log(`Chattogram operator seed complete: inserted=${inserted}, preserved=${preserved}, failed=${failed}.`);
    if (failed > 0) process.exitCode = 1;
  } catch (error) {
    const errorName = error instanceof Error ? error.name : "UnknownError";
    console.error(`Chattogram operator seed failed (${errorName}).`);
    process.exitCode = 1;
  } finally {
    try {
      await disconnectDatabase();
    } catch {
      console.error("MongoDB connection cleanup could not be confirmed.");
      process.exitCode = 1;
    }
  }
}

await main();
