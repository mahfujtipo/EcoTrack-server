import { createHmac, timingSafeEqual } from "node:crypto";
import type Stripe from "stripe";
import { getEnv } from "../../config/env.js";
import { getStripe } from "../../config/stripe.js";
import { CollectionRequest, Payment, WebhookEvent } from "../../models/index.js";
import type { AuthUser } from "../../types/index.js";
import { ApiError } from "../../utils/api-error.js";
import { logger } from "../../utils/logger.js";
import { inTransaction } from "../../utils/transaction.js";
import { adminIds, notify } from "../notifications/notification.service.js";

const minorUnits = (amount: number) => Math.round(amount * 100);
const sign = (value: string) => createHmac("sha256", getEnv().STRIPE_SECRET_KEY!).update(value).digest("hex");
const isDuplicateKey = (error: unknown) => (error as { code?: number })?.code === 11000;

/** Ends a pending attempt. A request that is already paid is never touched. */
async function markAttemptFailed(paymentId: unknown, reason: string) {
  await inTransaction(async (session) => {
    const payment = await Payment.findOneAndUpdate(
      { _id: paymentId, status: "PENDING" },
      { status: "FAILED", failureReason: reason },
      { session },
    ).lean();
    if (!payment) return;
    await CollectionRequest.updateOne(
      { _id: payment.requestId, status: "AWAITING_PAYMENT" }, { paymentStatus: "FAILED" }, { session },
    );
  });
}

async function payableRequest(requestId: string, customerId: string) {
  const request = await CollectionRequest.findOne({ _id: requestId, customerId }).lean();
  if (!request) throw new ApiError(404, "Request not found");
  if (request.paymentStatus === "PAID") throw new ApiError(409, "This request is already paid");
  if (request.status !== "AWAITING_PAYMENT") throw new ApiError(409, "This request is not awaiting payment");
  if (!request.finalFee || request.finalFee <= 0) throw new ApiError(409, "There is no amount to pay");
  return { request, amount: request.finalFee };
}

/** Returns the URL of the open session if one exists, otherwise null after closing stale attempts. */
async function reuseOpenSession(requestId: string): Promise<string | null> {
  const pending = await Payment.findOne({ requestId, status: "PENDING" }).lean();
  if (!pending) return null;

  if (!pending.gatewayReference) {
    const age = Date.now() - pending.createdAt.getTime();
    if (age < 60_000) throw new ApiError(409, "A checkout is already being created. Try again shortly.");
    await markAttemptFailed(pending._id, "Checkout was never created");
    return null;
  }
  const session = await getStripe().checkout.sessions.retrieve(pending.gatewayReference);
  if (session.status === "open" && session.url) {
    await CollectionRequest.updateOne({ _id: requestId, status: "AWAITING_PAYMENT" }, { paymentStatus: "PENDING" });
    return session.url;
  }
  if (session.status === "complete") {
    // Only the signed webhook may record the payment.
    throw new ApiError(409, "This payment is being confirmed. Refresh in a moment.");
  }
  await markAttemptFailed(pending._id, "Checkout session expired");
  return null;
}

export async function createCheckout(customer: AuthUser, requestId: string): Promise<string> {
  const env = getEnv();
  const stripe = getStripe();
  const { request, amount } = await payableRequest(requestId, customer._id);

  const existing = await reuseOpenSession(requestId);
  if (existing) return existing;

  const currency = env.PAYMENT_CURRENCY.toLowerCase();
  let paymentId: string;
  try {
    paymentId = await inTransaction(async (session) => {
      const marked = await CollectionRequest.updateOne(
        { _id: request._id, status: "AWAITING_PAYMENT", paymentStatus: { $ne: "PAID" } },
        { paymentStatus: "PENDING" }, { session },
      );
      if (marked.matchedCount !== 1) throw new ApiError(409, "This request is no longer awaiting payment");
      const [payment] = await Payment.create([{
        requestId: request._id, customerId: customer._id, requestNumber: request.requestNumber, amount, currency, provider: "stripe", status: "PENDING",
      }], { session });
      return String(payment!._id);
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw new ApiError(409, "A checkout is already being created. Try again shortly.");
    throw error;
  }

  const back = `${env.SERVER_URL}/api/v1/payments`;
  const metadata = { paymentId, requestId, customerId: customer._id };
  try {
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        allowed_payment_method_types: ["card"],
        line_items: [{
          quantity: 1,
          price_data: {
            currency,
            unit_amount: minorUnits(amount),
            product_data: { name: `Waste collection ${request.requestNumber}` },
          },
        }],
        customer_email: customer.email,
        client_reference_id: requestId,
        metadata,
        payment_intent_data: { metadata },
        success_url: `${back}/success?requestId=${requestId}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${back}/cancel?requestId=${requestId}&payment=${paymentId}&sig=${sign(paymentId)}`,
        expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      },
      { idempotencyKey: `checkout-${paymentId}` },
    );
    if (!session.url) throw new Error("Stripe returned no checkout URL");
    await Payment.updateOne({ _id: paymentId }, { gatewayReference: session.id, checkoutUrl: session.url });
    return session.url;
  } catch (error) {
    const code = (error as { code?: string }).code;
    logger.error(`Stripe checkout failed: ${code ?? (error as Error).message}`);
    await markAttemptFailed(paymentId, code ?? "Checkout creation failed");
    if (code === "amount_too_small") throw new ApiError(400, "This amount is below the card payment minimum");
    throw new ApiError(502, "The payment provider is unavailable. Please try again.");
  }
}

/** The customer abandoned checkout: close the session at Stripe first, so it can no longer be paid. */
export async function cancelCheckout(customer: AuthUser, requestId: string) {
  await payableRequest(requestId, customer._id);
  const pending = await Payment.findOne({ requestId, status: "PENDING" }).lean();
  if (!pending?.gatewayReference) throw new ApiError(404, "There is no open checkout to cancel");
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(pending.gatewayReference);
  if (session.status === "complete") throw new ApiError(409, "This payment is being confirmed");
  if (session.status === "open") await stripe.checkout.sessions.expire(session.id);
  await markAttemptFailed(pending._id, "Cancelled by customer");
}

async function settle(event: { id: string; type: string }, session: Stripe.Checkout.Session) {
  const payment = await Payment.findOne({ gatewayReference: session.id }).lean();
  if (!payment) return logger.warn(`Webhook for unknown checkout session ${session.id}`);
  if (payment.status === "PAID") return;

  const request = await CollectionRequest.findById(payment.requestId).lean();
  const problems = [
    session.mode !== "payment" && "mode",
    session.payment_status !== "paid" && "payment status",
    session.amount_total !== minorUnits(payment.amount) && "amount",
    session.currency?.toLowerCase() !== payment.currency && "currency",
    session.client_reference_id !== String(payment.requestId) && "request reference",
    session.metadata?.customerId !== payment.customerId && "customer reference",
    (!request || request.customerId !== payment.customerId || minorUnits(request.finalFee ?? 0) !== minorUnits(payment.amount))
      && "stored fee",
  ].filter(Boolean);

  const flag = async (reason: string) => {
    // Money may have moved, so this needs a person: record it and never mark the request paid.
    logger.error(`Payment ${payment._id} needs review: ${reason}`);
    await Payment.updateOne({ _id: payment._id, status: { $ne: "PAID" } }, { failureReason: `Needs review: ${reason}` });
  };
  if (problems.length > 0) return flag(`mismatched ${problems.join(", ")}`);
  if (request!.status !== "AWAITING_PAYMENT" || request!.paymentStatus === "PAID") {
    return flag("charged although the request was not awaiting payment; refund may be required");
  }

  const intent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  await inTransaction(async (db) => {
    await WebhookEvent.create([{ eventId: event.id, type: event.type }], { session: db });
    const paid = await CollectionRequest.findOneAndUpdate(
      { _id: payment.requestId, status: "AWAITING_PAYMENT", paymentStatus: { $ne: "PAID" } },
      {
        $set: { status: "PAID", paymentStatus: "PAID" },
        $push: { timeline: { status: "PAID", at: new Date(), by: "system" } },
      },
      { session: db, returnDocument: "after" },
    ).lean();
    if (!paid) return;

    // Close any other open attempt before this one becomes the single PAID record.
    await Payment.updateMany(
      { requestId: payment.requestId, _id: { $ne: payment._id }, status: "PENDING" },
      { status: "FAILED", failureReason: "Superseded by a successful payment" }, { session: db },
    );
    await Payment.updateOne(
      { _id: payment._id },
      {
        $set: {
          status: "PAID", paidAt: new Date(), transactionId: intent ?? session.id, method: "card",
          gatewayResponse: { eventId: event.id, sessionId: session.id, amountTotal: session.amount_total, currency: session.currency },
        },
        $unset: { failureReason: 1 },
      },
      { session: db },
    );
    const about = { type: "PAYMENT_COMPLETED" as const, title: "Payment completed", requestId: paid._id };
    await notify(db, [paid.customerId], { ...about, message: `Your payment for ${paid.requestNumber} was received.` });
    await notify(db, [paid.operatorId, ...(await adminIds())], {
      ...about, message: `Request ${paid.requestNumber} has been paid and can be processed.`,
    });
  });
}

export async function handleStripeEvent(event: Stripe.Event) {
  if (await WebhookEvent.exists({ eventId: event.id })) return;
  try {
    switch (event.type) {
      case "checkout.session.completed":
        // Delayed payment methods complete the session before the money arrives.
        if (event.data.object.payment_status === "paid") await settle(event, event.data.object);
        break;
      case "checkout.session.async_payment_succeeded":
        await settle(event, event.data.object);
        break;
      case "checkout.session.async_payment_failed":
      case "checkout.session.expired": {
        const payment = await Payment.findOne({ gatewayReference: event.data.object.id }).lean();
        if (payment) await markAttemptFailed(payment._id, event.type);
        break;
      }
      case "payment_intent.payment_failed": {
        // A declined card: the session stays open so the customer can try another card.
        const { paymentId } = event.data.object.metadata;
        const payment = paymentId
          ? await Payment.findOneAndUpdate(
              { _id: paymentId, status: "PENDING" },
              { failureReason: event.data.object.last_payment_error?.code ?? "Card declined" },
            ).lean()
          : null;
        if (payment) {
          await CollectionRequest.updateOne(
            { _id: payment.requestId, status: "AWAITING_PAYMENT" }, { paymentStatus: "FAILED" },
          );
        }
        break;
      }
    }
  } catch (error) {
    if (!isDuplicateKey(error)) throw error; // a 500 makes Stripe retry
    if (!(await WebhookEvent.exists({ eventId: event.id }))) throw error;
  }
}

export type ReturnPage = "success" | "failed" | "cancel";

/** Success return: ask Stripe about the session, then apply the same checks as the webhook. */
export async function confirmReturn(requestId: string, sessionId: string): Promise<ReturnPage> {
  const payment = await Payment.findOne({ requestId, gatewayReference: sessionId }).lean();
  if (!payment) return "failed";
  if (payment.status !== "PAID") {
    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    if (session.payment_status !== "paid") return "failed";
    try {
      await settle({ id: `return_${session.id}`, type: "checkout.return" }, session);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }
  return (await Payment.exists({ _id: payment._id, status: "PAID" })) ? "success" : "failed";
}

/** Cancel return. The signature shows the link is the one given to Stripe for this attempt. */
export async function cancelReturn(requestId: string, paymentId: string, signature: string): Promise<ReturnPage> {
  const expected = Buffer.from(sign(paymentId));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return "failed";
  const payment = await Payment.findOne({ _id: paymentId, requestId }).lean();
  if (!payment?.gatewayReference) return "failed";
  if (payment.status === "PENDING") {
    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(payment.gatewayReference);
    if (session.status === "complete") return confirmReturn(requestId, session.id);
    if (session.status === "open") await stripe.checkout.sessions.expire(session.id);
    await markAttemptFailed(payment._id, "Cancelled by customer");
  }
  return payment.status === "PAID" ? "success" : "cancel";
}
