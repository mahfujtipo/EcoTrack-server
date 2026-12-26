import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { requireAdmin, requireCustomer, requireOperator } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { sendSuccess } from "../../utils/send-success.js";
import { idParams } from "../../utils/validation.js";
import { getRequest, listRequests } from "./request.query.js";
import * as schema from "./request.schema.js";
import * as service from "./request.service.js";
import { presentRequest, recyclingRecords, type StoredRequest } from "./request.presenter.js";

const id = (value: unknown) => String(value);
const view = (doc: unknown) => presentRequest(doc as StoredRequest);
const list = validate({ query: schema.requestListQuery });
const byId = validate({ params: idParams });
const withBody = (body: Parameters<typeof validate>[0]["body"]) => validate({ params: idParams, body });

// ---- Customer ----
export const customerRequestRoutes = Router();
customerRequestRoutes.use(authenticate, requireCustomer);
customerRequestRoutes.post("/", validate({ body: schema.createRequestSchema }), async (req, res) => {
  sendSuccess(res, await view(await service.createRequest(req.user!, req.body)), "Collection request submitted", 201);
});
customerRequestRoutes.get("/my", list, async (req, res) => {
  const { data, pagination } = await listRequests({ customerId: req.user!._id }, res.locals.query);
  sendSuccess(res, data, undefined, 200, pagination);
});
customerRequestRoutes.get("/:id", byId, async (req, res) => {
  sendSuccess(res, await getRequest(id(req.params.id), { customerId: req.user!._id }));
});
customerRequestRoutes.patch("/:id/cancel", withBody(schema.cancelSchema), async (req, res) => {
  const scope = { customerId: req.user!._id };
  sendSuccess(res, await view(await service.cancelRequest(id(req.params.id), req.user!, scope, req.body.reason)), "Request cancelled");
});

// ---- Admin ----
export const adminRequestRoutes = Router();
adminRequestRoutes.use(authenticate, requireAdmin);
adminRequestRoutes.get("/", list, async (_req, res) => {
  const { data, pagination } = await listRequests({}, res.locals.query, true);
  sendSuccess(res, data, undefined, 200, pagination);
});
adminRequestRoutes.get("/:id", byId, async (req, res) => {
  sendSuccess(res, await getRequest(id(req.params.id), {}, { withPayment: true }));
});
adminRequestRoutes.patch("/:id/assign", withBody(schema.assignSchema), async (req, res) => {
  sendSuccess(res, await view(await service.assignOperator(id(req.params.id), req.user!, req.body.operatorId)), "Operator assigned");
});
adminRequestRoutes.patch("/:id/reject", withBody(schema.rejectSchema), async (req, res) => {
  sendSuccess(res, await view(await service.rejectRequest(id(req.params.id), req.user!, req.body.reason)), "Request rejected");
});
adminRequestRoutes.patch("/:id/cancel", withBody(schema.cancelSchema), async (req, res) => {
  sendSuccess(res, await view(await service.cancelRequest(id(req.params.id), req.user!, {}, req.body.reason)), "Request cancelled");
});

// ---- Operator ----
export const operatorRequestRoutes = Router();
operatorRequestRoutes.use(authenticate, requireOperator);
operatorRequestRoutes.get("/", list, async (req, res) => {
  const { data, pagination } = await listRequests({ operatorId: req.user!._id }, res.locals.query, true);
  sendSuccess(res, data, undefined, 200, pagination);
});
operatorRequestRoutes.get("/:id", byId, async (req, res) => {
  sendSuccess(res, await getRequest(id(req.params.id), { operatorId: req.user!._id }));
});
operatorRequestRoutes.patch("/:id/schedule", withBody(schema.scheduleSchema), async (req, res) => {
  const { scheduledDate, scheduledTimeSlot } = req.body;
  sendSuccess(res, await view(await service.schedulePickup(id(req.params.id), req.user!, scheduledDate, scheduledTimeSlot)), "Pickup scheduled");
});
operatorRequestRoutes.post("/:id/collection", withBody(schema.collectionSchema), async (req, res) => {
  sendSuccess(res, await view(await service.recordCollection(id(req.params.id), req.user!, req.body)), "Collection recorded");
});
operatorRequestRoutes.patch("/:id/recycling", withBody(schema.recyclingSchema), async (req, res) => {
  const updated = await service.saveRecycling(id(req.params.id), req.user!, req.body);
  sendSuccess(res, recyclingRecords(updated as unknown as StoredRequest), "Recycling information saved");
});
operatorRequestRoutes.patch("/:id/complete", byId, async (req, res) => {
  sendSuccess(res, await view(await service.completeRequest(id(req.params.id), req.user!)), "Request completed");
});
