import { Router } from "express";
import { RecyclingCenter } from "../../models/index.js";
import { sendSuccess } from "../../utils/send-success.js";

// Read-only by design: the assignment does not ask for center management.
export const recyclingCenterRoutes = Router();
recyclingCenterRoutes.get("/", async (_req, res) => {
  sendSuccess(res, await RecyclingCenter.find({ isActive: true }).sort({ name: 1 }).lean());
});
