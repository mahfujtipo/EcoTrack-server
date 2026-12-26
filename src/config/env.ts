import "dotenv/config";
import { z } from "zod";

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optional = z.preprocess(blankToUndefined, z.string().trim().optional());
const url = z.url({ protocol: /^https?$/ }).transform((v) => v.replace(/\/+$/, ""));
const optionalUrl = z.preprocess(blankToUndefined, url.optional());

const schema = z
  .object({
    PORT: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(65535).default(5000)),
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    CLIENT_URL: z
      .string()
      .transform((v) => v.split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean))
      .pipe(z.array(z.url({ protocol: /^https?$/ })).min(1)),
    MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//, "must be a mongodb:// or mongodb+srv:// URI"),
    DATABASE_NAME: optional,
    DB_NAME: optional, // the name the frontend uses
    TRUST_PROXY: z.preprocess(blankToUndefined, z.coerce.number().int().min(0).default(0)),

    BUSINESS_TIMEZONE: z.preprocess(blankToUndefined, z.string().default("Asia/Dhaka")),
    RATE_LIMIT_MAX: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).default(1000)),
    WRITE_RATE_LIMIT_MAX: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).default(60)),

    SERVER_URL: optionalUrl, // public address of this API, used for gateway return links
    BETTER_AUTH_URL: url,
    BETTER_AUTH_JWKS_URL: optionalUrl,
    BETTER_AUTH_SECRET: optional,
    JWT_ISSUER: optional,
    JWT_AUDIENCE: optional,
    AUTH_USER_COLLECTION: z.preprocess(blankToUndefined, z.string().default("user")),

    CLOUDINARY_CLOUD_NAME: optional,
    CLOUDINARY_API_KEY: optional,
    CLOUDINARY_API_SECRET: optional,
    GEMINI_API_KEY: optional,
    GEMINI_MODEL: z.preprocess(blankToUndefined, z.string().regex(/^[\w.-]+$/).default("gemini-3.5-flash-lite")),
    AI_RATE_LIMIT_MAX: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).default(20)),
    PAYMENT_CURRENCY: z.preprocess(blankToUndefined, z.string().regex(/^[a-zA-Z]{3}$/).default("bdt")),
    PAYMENT_PROVIDER: z.preprocess(blankToUndefined, z.enum(["stripe"]).optional()),
    STRIPE_SECRET_KEY: optional,
    STRIPE_WEBHOOK_SECRET: optional,
  })
  .superRefine((env, ctx) => {
    const require_ = (key: keyof typeof env, why: string) => ctx.addIssue({ code: "custom", path: [key], message: why });
    const require = (key: keyof typeof env, why: string) => {
      if (!env[key]) require_(key, why);
    };
    if (env.NODE_ENV === "production") {
      const insecure = (value: string) => !value.startsWith("https://") || /\/\/(localhost|127\.0\.0\.1)/.test(value);
      if (env.CLIENT_URL.some(insecure)) require_("CLIENT_URL", "must be public https URLs in production");
      if (!env.SERVER_URL || insecure(env.SERVER_URL)) require_("SERVER_URL", "must be a public https URL in production");
      if (env.STRIPE_SECRET_KEY) require("STRIPE_WEBHOOK_SECRET", "required in production with Stripe");
      if (insecure(env.BETTER_AUTH_URL)) require_("BETTER_AUTH_URL", "must be a public https URL in production");
    }
    if (env.PAYMENT_PROVIDER === "stripe") {
      require("STRIPE_SECRET_KEY", "required when PAYMENT_PROVIDER=stripe");
    }
    if (env.CLOUDINARY_CLOUD_NAME || env.CLOUDINARY_API_KEY || env.CLOUDINARY_API_SECRET) {
      require("CLOUDINARY_CLOUD_NAME", "set all three CLOUDINARY_* variables or none");
      require("CLOUDINARY_API_KEY", "set all three CLOUDINARY_* variables or none");
      require("CLOUDINARY_API_SECRET", "set all three CLOUDINARY_* variables or none");
    }
  })
  .transform((env) => ({
    ...env,
    PAYMENT_PROVIDER: env.PAYMENT_PROVIDER ?? (env.STRIPE_SECRET_KEY ? ("stripe" as const) : undefined),
    SERVER_URL: env.SERVER_URL ?? `http://localhost:${env.PORT}`,
    DATABASE_NAME: env.DATABASE_NAME ?? env.DB_NAME ?? "EcoTrack",
    JWKS_URL: env.BETTER_AUTH_JWKS_URL ?? `${env.BETTER_AUTH_URL}/api/auth/jwks`,
    // Better Auth's JWT plugin uses its base URL for both claims unless configured otherwise.
    JWT_ISSUER: env.JWT_ISSUER ?? env.BETTER_AUTH_URL,
    JWT_AUDIENCE: env.JWT_AUDIENCE ?? env.BETTER_AUTH_URL,
  }));

export type Env = z.output<typeof schema>;

export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const result = schema.safeParse(source);
  if (result.success) return result.data;
  // Only variable names and rules are reported, never values.
  const details = result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Invalid environment configuration:\n${details}`);
}

let cached: Env | undefined;
export const getEnv = (): Env => (cached ??= parseEnv(process.env));
