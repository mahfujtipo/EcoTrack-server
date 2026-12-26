import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { requireAdmin, requireCustomer, requireOperator } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { dateParam, isOrdered } from "../../utils/date-range.js";
import { adminDashboard } from "./admin-dashboard.service.js";
import { sendSuccess } from "../../utils/send-success.js";
import { collectionStats, customerDashboard } from "./dashboard.service.js";

const rangeQuery = z
  .object({ from: dateParam, to: dateParam })
  .refine((q) => isOrdered(q.from, q.to), { message: "\"from\" must not be after \"to\"", path: ["from"] });

export const dashboardRoutes = Router();
dashboardRoutes.get("/admin/dashboard", authenticate, requireAdmin, validate({ query: rangeQuery }), async (_req, res) => {
  sendSuccess(res, await adminDashboard(res.locals.query as z.output<typeof rangeQuery>));
});
dashboardRoutes.get("/customer/dashboard", authenticate, requireCustomer, async (req, res) => {
  sendSuccess(res, await customerDashboard(req.user!._id));
});
dashboardRoutes.get("/operator/dashboard", authenticate, requireOperator, async (req, res) => {
  sendSuccess(res, await collectionStats({ operatorId: req.user!._id }));
});
