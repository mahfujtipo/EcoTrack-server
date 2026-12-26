import Stripe from "stripe";
import { ApiError } from "../utils/api-error.js";
import { getEnv } from "./env.js";

let client: Stripe | undefined;

export function getStripe(): Stripe {
  const env = getEnv();
  if (env.PAYMENT_PROVIDER !== "stripe" || !env.STRIPE_SECRET_KEY) {
    throw new ApiError(503, "Online payment is not configured");
  }
  return (client ??= new Stripe(env.STRIPE_SECRET_KEY, { timeout: 20_000, maxNetworkRetries: 2 }));
}
