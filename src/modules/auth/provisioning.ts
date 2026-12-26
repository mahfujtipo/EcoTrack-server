/**
 * Server-side account creation through Better Auth's own API, so password hashing and
 * account records stay identical to the frontend's. No Better Auth HTTP routes are mounted.
 */
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import { ObjectId } from "mongodb";
import { getDb } from "../../config/database.js";
import { getEnv } from "../../config/env.js";
import type { UserRole } from "../../types/index.js";

export interface NewAccount {
  name: string;
  email: string;
  password: string;
  phone?: string;
  role: Exclude<UserRole, "customer">;
}

export async function provisionAccount(account: NewAccount): Promise<string> {
  const env = getEnv();
  if (!env.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET is required to create accounts");
  const db = getDb();

  const auth = betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    // Cast: mongoose and the adapter can resolve separate copies of the driver's types.
    database: mongodbAdapter(db as unknown as Parameters<typeof mongodbAdapter>[0]),
    emailAndPassword: { enabled: true, autoSignIn: false },
    user: { modelName: env.AUTH_USER_COLLECTION },
  });

  const { user } = await auth.api.signUpEmail({
    body: { name: account.name, email: account.email, password: account.password },
  });
  const _id = new ObjectId(user.id);

  try {
    const result = await db.collection(env.AUTH_USER_COLLECTION).updateOne(
      { _id },
      { $set: { role: account.role, isBlocked: false, ...(account.phone && { phone: account.phone }), updatedAt: new Date() } },
    );
    if (result.matchedCount !== 1) throw new Error("Created account could not be found");
  } catch (error) {
    // Do not leave a half-provisioned account behind.
    await db.collection("account").deleteMany({ userId: _id });
    await db.collection(env.AUTH_USER_COLLECTION).deleteOne({ _id });
    throw error;
  }
  return user.id;
}
