import { Router, type Response } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { requireCustomer } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { getEnv } from "../../config/env.js";
import { logger } from "../../utils/logger.js";
import { PAYMENT_STATUSES } from "../../types/index.js";
import { filter, listQuery } from "../../utils/pagination.js";
import { sendSuccess } from "../../utils/send-success.js";
import { objectId } from "../../utils/validation.js";
import { listCustomerPayments, paymentStatus } from "./payment.query.js";
import { cancelCheckout, cancelReturn, confirmReturn, createCheckout, type ReturnPage } from "./payment.service.js";

const query = listQuery(["createdAt", "amount", "paidAt"]).extend({
  status: filter(z.enum(PAYMENT_STATUSES)),
  sort: filter(z.enum(["newest", "oldest"])),
});

const checkoutBody = z.object({ requestId: objectId }); // any amount sent by the browser is ignored
const statusQuery = z
  .object({ requestId: objectId.optional(), sessionId: z.string().max(255).optional() })
  .refine((q) => q.requestId || q.sessionId, "Provide requestId or sessionId");

// Nothing here can mark a payment PAID; only the signed webhook does.
export const paymentRoutes = Router();

/** Browser returns from the gateway. No token is possible here, so nothing is trusted unverified. */
const sendToFrontend = async (res: Response, requestId: string, work: () => Promise<ReturnPage>) => {
  let page: ReturnPage = "failed";
  try {
    page = await work();
  } catch (error) {
    logger.error(`Payment return could not be verified: ${(error as Error).message}`);
  }
  res.redirect(303, `${getEnv().CLIENT_URL[0]}/dashboard/payments/${page}?requestId=${requestId}`);
};
const successQuery = z.object({ requestId: objectId, session_id: z.string().min(1).max(255) });
const cancelQuery = z.object({ requestId: objectId, payment: objectId, sig: z.string().length(64) });

paymentRoutes.get("/success", validate({ query: successQuery }), async (_req, res) => {
  const q = res.locals.query as z.output<typeof successQuery>;
  await sendToFrontend(res, q.requestId, () => confirmReturn(q.requestId, q.session_id));
});
paymentRoutes.get("/cancel", validate({ query: cancelQuery }), async (_req, res) => {
  const q = res.locals.query as z.output<typeof cancelQuery>;
  await sendToFrontend(res, q.requestId, () => cancelReturn(q.requestId, q.payment, q.sig));
});

paymentRoutes.post("/checkout", authenticate, requireCustomer, validate({ body: checkoutBody }), async (req, res) => {
  const url = await createCheckout(req.user!, req.body.requestId);
  sendSuccess(res, { url }, "Checkout session created", 201);
});

paymentRoutes.post("/cancel", authenticate, requireCustomer, validate({ body: checkoutBody }), async (req, res) => {
  await cancelCheckout(req.user!, req.body.requestId);
  sendSuccess(res, { cancelled: true }, "Checkout cancelled");
});

// Read-only result for the payment return pages.
paymentRoutes.get("/status", authenticate, requireCustomer, validate({ query: statusQuery }), async (req, res) => {
  sendSuccess(res, await paymentStatus(req.user!._id, res.locals.query as z.output<typeof statusQuery>));
});
paymentRoutes.get("/my", authenticate, requireCustomer, validate({ query }), async (req, res) => {
  const { data, pagination } = await listCustomerPayments(req.user!._id, res.locals.query as z.output<typeof query>);
  sendSuccess(res, data, undefined, 200, pagination);
});
