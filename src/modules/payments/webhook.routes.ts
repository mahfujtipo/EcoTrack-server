import type { RequestHandler } from "express";
import type Stripe from "stripe";
import { getEnv } from "../../config/env.js";
import { getStripe } from "../../config/stripe.js";
import { ApiError } from "../../utils/api-error.js";
import { handleStripeEvent } from "./payment.service.js";

export const stripeWebhook: RequestHandler = async (req, res) => {
  const stripe = getStripe();
  const secret = getEnv().STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new ApiError(503, "The payment webhook is not configured");
  const signature = req.headers["stripe-signature"];
  if (!signature || !Buffer.isBuffer(req.body)) throw new ApiError(400, "Missing webhook signature");
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body, signature, secret);
  } catch {
    throw new ApiError(400, "Invalid webhook signature");
  }
  await handleStripeEvent(event);
  res.json({ received: true });
};
