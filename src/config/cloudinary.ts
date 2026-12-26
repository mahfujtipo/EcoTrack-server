import { v2 as cloudinary } from "cloudinary";
import { ApiError } from "../utils/api-error.js";
import { logger } from "../utils/logger.js";
import { getEnv } from "./env.js";

const safeDiagnosticText = (value: unknown, fallback: string, maxLength = 300): string => {
  if (typeof value !== "string" || !value) return fallback;
  return value
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[url redacted]")
    .replace(/\b(api[_ -]?key|api[_ -]?secret|authorization|bearer|jwt|token|password)\b\s*[:=]\s*(?:bearer\s+)?("[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1=[redacted]")
    .replace(/\bbearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[redacted]")
    .replace(/\b[A-Za-z0-9_-]{48,}\b/g, "[redacted]")
    .slice(0, maxLength);
};

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" ? value as Record<string, unknown> : undefined;

const safeCode = (value: unknown): string | null =>
  typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(value) ? value : null;

export interface StoredImage {
  url: string; publicId: string; format: string; width: number; height: number; bytes: number;
}

export async function storeImage(buffer: Buffer, folder: string): Promise<StoredImage> {
  const env = getEnv();
  if (!env.CLOUDINARY_CLOUD_NAME) throw new ApiError(503, "Image uploads are not configured");
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });

  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const failed = (error: unknown) => {
      const details = asRecord(error);
      const cause = asRecord(details?.cause);
      const nestedError = asRecord(details?.error);
      const httpCode = details?.http_code ?? details?.status ?? nestedError?.http_code ?? nestedError?.status;
      const event = {
        event: "cloudinary_upload_failed",
        errorName: safeDiagnosticText(details?.name, "CloudinaryUploadError", 80),
        httpCode: typeof httpCode === "number" && Number.isInteger(httpCode) ? httpCode : null,
        message: safeDiagnosticText(details?.message ?? nestedError?.message, "Unknown Cloudinary upload error"),
        elapsedMs: Date.now() - startedAt,
        networkCode: safeCode(details?.code) ?? safeCode(cause?.code) ?? safeCode(nestedError?.code),
      };
      logger.error(JSON.stringify(event));
      reject(new ApiError(502, "Image upload failed. Please try again."));
    };
    try {
      cloudinary.uploader
        .upload_stream(
          {
            folder: `ecotrack/${folder}`,
            overwrite: false,
            resource_type: "image",
            allowed_formats: ["jpg", "png", "webp"],
            timeout: 120_000,
          },
          (error, result) => (result
            ? resolve({
                url: result.secure_url, publicId: result.public_id, format: result.format,
                width: result.width, height: result.height, bytes: result.bytes,
              })
            : failed(error)),
        )
        .end(buffer);
    } catch (error) {
      failed(error);
    }
  });
}
