import type { RequestHandler } from "express";
import { verifyAccessToken } from "../modules/auth/token.service.js";
import { findUserById } from "../modules/users/user.service.js";
import { ApiError } from "../utils/api-error.js";

/**
 * Proves identity and loads the current record. Always follow it with requireActiveUser
 * or a role guard, which enforce the blocked status.
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  const match = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization ?? "");
  if (!match) throw new ApiError(401, "Authentication token is required");

  const user = await findUserById(await verifyAccessToken(match[1]!));
  if (!user) throw new ApiError(401, "Account no longer exists");

  req.user = user;
  next();
};
