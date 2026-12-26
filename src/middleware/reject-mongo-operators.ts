import type { RequestHandler } from "express";
import { ApiError } from "../utils/api-error.js";

/** NoSQL injection guard: request bodies may not contain "$..." or dotted keys. */
function hasUnsafeKey(value: unknown, depth = 0): boolean {
  if (typeof value !== "object" || value === null) return false;
  if (depth > 10) return true;
  return Object.entries(value).some(
    ([key, child]) => key.startsWith("$") || key.includes(".") || hasUnsafeKey(child, depth + 1),
  );
}

export const rejectMongoOperators: RequestHandler = (req, _res, next) => {
  if (hasUnsafeKey(req.body)) throw new ApiError(400, "Request contains forbidden field names");
  next();
};
