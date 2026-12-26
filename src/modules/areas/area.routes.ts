import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { requireAdmin } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { filter, listQuery, resourceParams, resourceQuery } from "../../utils/pagination.js";
import { sendSuccess } from "../../utils/send-success.js";
import { idParams, optionalText, text } from "../../utils/validation.js";
import * as service from "./area.service.js";

const fields = {
  name: text(100), city: text(100), district: optionalText(100), description: optionalText(500), isActive: z.boolean(),
};
const createSchema = z.object({ ...fields, isActive: fields.isActive.default(true) });
const updateSchema = z.object(fields).partial().refine((b) => Object.keys(b).length > 0, "Nothing to update");
const query = listQuery(["createdAt", "name", "city"]).extend({
  ...resourceParams,
  isActive: filter(z.enum(["true", "false"]).transform((v) => v === "true")),
});

export const areaRoutes = Router();
areaRoutes.get("/", async (_req, res) => { sendSuccess(res, await service.listActiveAreas()); });

export const adminAreaRoutes = Router();
adminAreaRoutes.use(authenticate, requireAdmin);

adminAreaRoutes.get("/", validate({ query }), async (_req, res) => {
  const { data, pagination } = await service.listAreas(resourceQuery(res.locals.query as z.output<typeof query>));
  sendSuccess(res, data, undefined, 200, pagination);
});
adminAreaRoutes.post("/", validate({ body: createSchema }), async (req, res) => {
  sendSuccess(res, await service.createArea(req.body), "Service area created", 201);
});
adminAreaRoutes.patch("/:id", validate({ params: idParams, body: updateSchema }), async (req, res) => {
  sendSuccess(res, await service.updateArea(String(req.params.id), req.body), "Service area updated");
});
adminAreaRoutes.delete("/:id", validate({ params: idParams }), async (req, res) => {
  await service.removeArea(String(req.params.id));
  sendSuccess(res, { deleted: true }, "Service area deleted");
});
