import type { Response } from "express";

export function sendSuccess(
  res: Response,
  data: unknown,
  message = "Operation completed successfully",
  status = 200,
  pagination?: { total: number; page: number; limit: number; totalPages: number },
) {
  return res.status(status).json({ success: true, message, data, ...(pagination && { pagination }) });
}
