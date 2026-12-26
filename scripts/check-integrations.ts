/** Calls the real Stripe (test mode only), Cloudinary and Gemini APIs with your keys. */
import { v2 as cloudinary } from "cloudinary";
import mongoose from "mongoose";
import { storeImage } from "../src/config/cloudinary.js";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { getEnv } from "../src/config/env.js";
import { getStripe } from "../src/config/stripe.js";
import { askAssistant } from "../src/modules/ai/ai.service.js";

async function check(name: string, run: () => Promise<string>) {
  try {
    console.log(`PASS ${name}: ${await run()}`);
  } catch (error) {
    console.log(`FAIL ${name}: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}

const env = getEnv();
await connectDatabase(env);

await check("Stripe", async () => {
  if (!env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) throw new Error("set a test key (sk_test_...)");
  const session = await getStripe().checkout.sessions.create({
    mode: "payment",
    line_items: [{ quantity: 1, price_data: { currency: env.PAYMENT_CURRENCY, unit_amount: 50_000, product_data: { name: "Check" } } }],
    success_url: `${env.CLIENT_URL[0]}/`,
  });
  await getStripe().checkout.sessions.expire(session.id);
  return `created and expired a ${env.PAYMENT_CURRENCY} test session (webhook not covered)`;
});

await check("Cloudinary", async () => {
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const image = await storeImage(pixel, "check");
  await cloudinary.uploader.destroy(image.publicId);
  return "uploaded and deleted a test image";
});

await check(`Gemini (${env.GEMINI_MODEL})`, async () => (await askAssistant("How do I recycle a plastic bottle?", [])).slice(0, 80));

await disconnectDatabase();
await mongoose.disconnect();
