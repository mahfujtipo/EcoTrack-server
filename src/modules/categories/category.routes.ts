import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { requireAdmin } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { filter, listQuery, resourceParams, resourceQuery } from "../../utils/pagination.js";
import { sendSuccess } from "../../utils/send-success.js";
import { idParams, imageUrl, price, text } from "../../utils/validation.js";
import * as service from "./category.service.js";

const fields = {
  name: text(80),
  description: text(1000),
  image: imageUrl,
  examples: z.array(text(80)).max(30),
  pricePerKg: price,
  isActive: z.boolean(),
};
const createSchema = z.object({ ...fields, examples: fields.examples.default([]), isActive: fields.isActive.default(true) });
const updateSchema = z.object(fields).partial().refine((b) => Object.keys(b).length > 0, "Nothing to update");
const query = listQuery(["createdAt", "name", "pricePerKg"]).extend({
  ...resourceParams,
  isActive: filter(z.enum(["true", "false"]).transform((v) => v === "true")),
});

export const categoryRoutes = Router();
categoryRoutes.get("/", async (_req, res) => { sendSuccess(res, await service.listActive()); });

export const adminCategoryRoutes = Router();
adminCategoryRoutes.use(authenticate, requireAdmin);
adminCategoryRoutes.get("/", validate({ query }), async (_req, res) => {
  const { data, pagination } = await service.listAll(resourceQuery(res.locals.query));
  sendSuccess(res, data, undefined, 200, pagination);
});
adminCategoryRoutes.post("/", validate({ body: createSchema }), async (req, res) => {
  sendSuccess(res, await service.create(req.body), "Category created", 201);
});
adminCategoryRoutes.patch("/:id", validate({ params: idParams, body: updateSchema }), async (req, res) => {
  sendSuccess(res, await service.update(String(req.params.id), req.body), "Category updated");
});
adminCategoryRoutes.delete("/:id", validate({ params: idParams }), async (req, res) => {
  await service.remove(String(req.params.id));
  sendSuccess(res, { deleted: true }, "Category deleted");
});
