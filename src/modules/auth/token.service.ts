import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import { getEnv } from "../../config/env.js";
import { ApiError } from "../../utils/api-error.js";
import { logger } from "../../utils/logger.js";

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

/** Errors that mean "this token is bad", as opposed to "the key server is unavailable". */
const TOKEN_ERRORS = [
  errors.JWTExpired,
  errors.JWTClaimValidationFailed,
  errors.JWTInvalid,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JWKSNoMatchingKey,
  errors.JWKSMultipleMatchingKeys,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
];

/** Verifies signature, issuer, audience and expiry, and returns the user id. */
export async function verifyAccessToken(token: string): Promise<string> {
  const env = getEnv();
  jwks ??= createRemoteJWKSet(new URL(env.JWKS_URL));

  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      requiredClaims: ["exp", "sub"],
    });
    if (typeof payload.sub !== "string" || !payload.sub) throw new ApiError(401, "Invalid token");
    return payload.sub;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof errors.JWTExpired) throw new ApiError(401, "Token has expired");
    if (TOKEN_ERRORS.some((type) => error instanceof type)) throw new ApiError(401, "Invalid token");
    logger.error(`JWKS retrieval failed: ${error instanceof Error ? error.message : "unknown"}`);
    throw new ApiError(503, "Authentication service is unavailable");
  }
}
