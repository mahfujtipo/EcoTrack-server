import type { ErrorRequestHandler } from "express";
import mongoose from "mongoose";
import { ApiError } from "../utils/api-error.js";
import { logger } from "../utils/logger.js";

function normalise(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof mongoose.Error.CastError) return new ApiError(400, "Invalid identifier or value");
  if (error instanceof mongoose.Error.ValidationError) return new ApiError(400, "Validation failed");
  const e = error as { type?: string; code?: number; status?: number };
  if (e?.type === "entity.parse.failed") return new ApiError(400, "Malformed JSON body");
  if (e?.type === "entity.too.large") return new ApiError(413, "Request body is too large");
  if (e?.code === 11000) return new ApiError(409, "A record with these details already exists");
  if (e?.status && e.status >= 400 && e.status < 500) return new ApiError(e.status, "Bad request");
  return new ApiError(500, "Something went wrong");
}

export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  const apiError = normalise(error);
  if (apiError.status === 500) {
    // Logged server-side only; the client gets a generic message.
    logger.error(`${req.method} ${req.path}: ${error instanceof Error ? error.stack : "unknown error"}`);
  }
  res.status(apiError.status).json({ success: false, message: apiError.message, errors: apiError.errors });
};
