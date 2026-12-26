import type { RequestHandler } from "express";
import type { UserRole } from "../types/index.js";
import { ApiError } from "../utils/api-error.js";

export const requireActiveUser: RequestHandler = (req, _res, next) => {
  if (!req.user) throw new ApiError(401, "Authentication is required");
  if (req.user.isBlocked) throw new ApiError(403, "Your account has been blocked");
  next();
};

/** Role check that also rejects blocked accounts. */
export const authorize =
  (...roles: UserRole[]): RequestHandler =>
  (req, res, next) => {
    requireActiveUser(req, res, () => {
      if (!roles.includes(req.user!.role)) throw new ApiError(403, "You do not have permission to perform this action");
      next();
    });
  };

export const requireAdmin = authorize("admin");
export const requireOperator = authorize("operator");
export const requireCustomer = authorize("customer");
