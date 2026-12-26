import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { requireAdmin } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { filter, listQuery, resourceParams, resourceQuery } from "../../utils/pagination.js";
import { sendSuccess } from "../../utils/send-success.js";
import { idParams, phone, text } from "../../utils/validation.js";
import * as service from "./operator.service.js";

const createSchema = z.object({
  name: text(80),
  email: z.string().trim().toLowerCase().pipe(z.email()),
  phone,
  password: z.string().min(8).max(128),
  isActive: z.boolean().default(true),
});
const updateSchema = z
  .object({ name: text(80), phone, isActive: z.boolean(), isBlocked: z.boolean() })
  .partial()
  .refine((b) => Object.keys(b).length > 0, "Nothing to update");
const query = listQuery(["createdAt", "name", "email"]).extend({
  ...resourceParams,
  isBlocked: filter(z.enum(["true", "false"]).transform((v) => v === "true")),
});

export const operatorRoutes = Router();
operatorRoutes.use(authenticate, requireAdmin);

operatorRoutes.get("/", validate({ query }), async (_req, res) => {
  const q = resourceQuery(res.locals.query as z.output<typeof query>);
  if (q.status) q.isBlocked = q.status === "inactive";
  if (q.sort === "price") q.sortBy = "name"; // operators have no price
  const { data, pagination } = await service.listOperators(q);
  sendSuccess(res, data, undefined, 200, pagination);
});
operatorRoutes.post("/", validate({ body: createSchema }), async (req, res) => {
  sendSuccess(res, await service.createOperator(req.body), "Operator created", 201);
});
operatorRoutes.get("/:id", validate({ params: idParams }), async (req, res) => {
  sendSuccess(res, await service.operatorDetail(String(req.params.id)));
});
operatorRoutes.patch("/:id", validate({ params: idParams, body: updateSchema }), async (req, res) => {
  sendSuccess(res, await service.updateOperator(String(req.params.id), req.body), "Operator updated");
});
operatorRoutes.delete("/:id", validate({ params: idParams }), async (req, res) => {
  await service.removeOperator(String(req.params.id));
  sendSuccess(res, { deleted: true }, "Operator deleted");
});
