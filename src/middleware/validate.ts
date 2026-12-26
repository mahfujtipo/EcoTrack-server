import type { RequestHandler } from "express";
import type { ZodType } from "zod";
import { ApiError } from "../utils/api-error.js";

/** Parsed body replaces req.body. Query and params land in res.locals (req.query is read-only). */
export const validate =
  (schemas: { body?: ZodType; query?: ZodType; params?: ZodType }): RequestHandler =>
  (req, res, next) => {
    for (const part of ["params", "query", "body"] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (!result.success) {
        // Keyed by field name ("pickup.address"), as the frontend's ApiResponse type expects.
        const errors: Record<string, string> = {};
        for (const issue of result.error.issues) errors[issue.path.join(".") || part] ??= issue.message;
        const [field, message] = Object.entries(errors)[0]!;
        throw new ApiError(400, `${field}: ${message}`, errors);
      }
      if (part === "body") req.body = result.data;
      else res.locals[part] = result.data;
    }
    next();
  };
