import mongoose, { type ClientSession } from "mongoose";

/** Requires a replica set (MongoDB Atlas is one). The callback may be retried. */
export async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}
