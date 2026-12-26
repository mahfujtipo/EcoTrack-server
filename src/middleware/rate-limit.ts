import { rateLimit } from "express-rate-limit";

const build = (limit: number, skipReads = false) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: (req) => skipReads && ["GET", "HEAD", "OPTIONS"].includes(req.method),
    message: { success: false, message: "Too many requests, please try again later", errors: {} },
  });

export const apiLimiter = (limit: number) => build(limit);
export const writeLimiter = (limit: number) => build(limit, true);
