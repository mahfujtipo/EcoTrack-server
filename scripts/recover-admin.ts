import { timingSafeEqual } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { MongoClient, ObjectId } from "mongodb";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { z } from "zod";
import "../src/config/env.js";
import { getEnv } from "../src/config/env.js";

const recoverPhrase = "RECOVER";
const passwordSchema = z.string().min(12).max(128);

/** Reads a password from a real terminal without echoing any characters. */
async function readHidden(prompt: string): Promise<string> {
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Recovery requires an interactive terminal");
  }

  stdout.write(prompt);
  const decoder = new StringDecoder("utf8");
  let value = "";
  const wasRaw = stdin.isRaw;
  stdin.setRawMode(true);
  if (stdin.isRaw !== true) {
    stdin.setRawMode(wasRaw ?? false);
    throw new Error("Terminal did not enable no-echo input; recovery stopped before reading a password");
  }
  stdin.resume();

  try {
    return await new Promise<string>((resolve, reject) => {
      const cleanup = () => stdin.off("data", onData);
      const onData = (chunk: Buffer | string) => {
        for (const char of typeof chunk === "string" ? chunk : decoder.write(chunk)) {
          if (char === "\u0003") {
            cleanup();
            reject(new Error("Recovery cancelled"));
            return;
          }
          if (char === "\r" || char === "\n") {
            cleanup();
            stdout.write("\n");
            resolve(value);
            return;
          }
          if (char === "\u0008" || char === "\u007f") {
            value = Array.from(value).slice(0, -1).join("");
          } else if (char >= " ") {
            value += char;
          }
        }
      };
      stdin.on("data", onData);
    });
  } finally {
    stdin.setRawMode(wasRaw ?? false);
    stdin.pause();
  }
}

async function main() {
  const targetResult = z.email().safeParse(process.env.ADMIN_EMAIL?.trim().toLowerCase());
  if (!targetResult.success) throw new Error("Set a valid ADMIN_EMAIL in the backend environment");
  const targetEmail = targetResult.data;
  const env = getEnv();
  const client = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
  let operationFailed = false;
  let cleanupFailed = false;

  try {
    await client.connect();
    const db = client.db(env.DATABASE_NAME);
    const users = db.collection(env.AUTH_USER_COLLECTION);
    const accounts = db.collection("account");

    const matches = await users.find({ email: targetEmail }).limit(2).toArray();
    if (matches.length !== 1) throw new Error("Expected exactly one user for ADMIN_EMAIL");
    const user = matches[0]!;
    if (user.role !== "admin") throw new Error("The target user is not an Admin");
    if (user.isBlocked === true || user.banned === true) throw new Error("The target Admin is blocked or banned");
    if (!(user._id instanceof ObjectId)) throw new Error("The target user ID is not the expected MongoDB ObjectId");

    const linked = await accounts.find({ userId: user._id, providerId: "credential" }).limit(2).toArray();
    if (linked.length !== 1) throw new Error("Expected exactly one linked credential account");
    const account = linked[0]!;
    if (account.accountId !== String(user._id)) throw new Error("Credential account ID does not match the Admin user ID");
    if (typeof account.password !== "string" || !account.password) throw new Error("Credential account has no password hash");

    stdout.write("Existing Admin and credential account verified. Enter a replacement password when prompted.\n");
    const password = await readHidden("New password (12-128 characters; input hidden): ");
    const confirmation = await readHidden("Confirm new password (input hidden): ");
    if (!passwordSchema.safeParse(password).success) throw new Error("Password must be 12-128 characters");
    const first = Buffer.from(password);
    const second = Buffer.from(confirmation);
    if (first.length !== second.length || !timingSafeEqual(first, second)) throw new Error("Passwords did not match");

    const confirmationPrompt = createInterface({ input: stdin, output: stdout });
    let answer: string;
    try {
      answer = await confirmationPrompt.question(`Type ${recoverPhrase} to update only this credential: `);
    } finally {
      confirmationPrompt.close();
    }
    if (answer !== recoverPhrase) throw new Error("Recovery was not confirmed");

    const passwordHash = await hashPassword(password);
    if (!await verifyPassword({ hash: passwordHash, password })) {
      throw new Error("Generated password hash failed verification; no database update was made");
    }

    const update = await accounts.updateOne(
      {
        _id: account._id,
        userId: user._id,
        providerId: "credential",
        accountId: String(user._id),
        password: account.password,
      },
      { $set: { password: passwordHash } },
      { writeConcern: { w: "majority" } },
    );
    if (update.matchedCount !== 1 || update.modifiedCount !== 1) {
      throw new Error("Credential changed concurrently; no successful update was confirmed");
    }

    let verified = false;
    try {
      const [verifiedUser, verifiedAccount] = await Promise.all([
        users.findOne({ _id: user._id }, { projection: { role: 1, email: 1 } }),
        accounts.findOne({ _id: account._id }, { projection: { userId: 1, providerId: 1, accountId: 1, password: 1 } }),
      ]);
      verified = verifiedUser?.role === "admin"
        && verifiedUser.email === targetEmail
        && verifiedAccount?.providerId === "credential"
        && verifiedAccount.userId instanceof ObjectId
        && verifiedAccount.userId.equals(user._id)
        && verifiedAccount.accountId === String(user._id)
        && typeof verifiedAccount.password === "string"
        && await verifyPassword({ hash: verifiedAccount.password, password });
    } catch {
      // Verification errors are handled like a failed verification, without leaking DB details.
    }
    if (!verified) {
      let rollback;
      try {
        rollback = await accounts.updateOne(
          {
            _id: account._id,
            userId: user._id,
            providerId: "credential",
            accountId: String(user._id),
            password: passwordHash,
          },
          { $set: { password: account.password } },
          { writeConcern: { w: "majority" } },
        );
      } catch {
        throw new Error("Post-update verification failed; recovery state could not be confirmed");
      }
      if (rollback.matchedCount === 1 && rollback.modifiedCount === 1) {
        throw new Error("Post-update verification failed; the original credential hash was restored");
      }
      throw new Error("Post-update verification failed; rollback was skipped because the credential changed or could not be matched");
    }

    stdout.write("Admin credential recovered and verified. User ID, email, role, and account linkage are unchanged.\n");
  } catch (error) {
    operationFailed = true;
    throw error;
  } finally {
    try {
      await client.close();
    } catch {
      cleanupFailed = true;
    }
  }
  if (cleanupFailed && !operationFailed) {
    throw new Error("Recovery finished but MongoDB connection cleanup could not be confirmed");
  }
}

main().catch((error: unknown) => {
  // Deliberately omit error details; driver errors can include connection context.
  void error;
  stdout.write("Admin recovery stopped. No sensitive error details were displayed.\n");
  process.exitCode = 1;
});
