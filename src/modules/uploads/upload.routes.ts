import { Router, type RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import { storeImage } from "../../config/cloudinary.js";
import { authenticate } from "../../middleware/authenticate.js";
import { requireActiveUser } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { CollectionRequest } from "../../models/index.js";
import type { AuthUser, UserRole } from "../../types/index.js";
import { ApiError } from "../../utils/api-error.js";
import { sendSuccess } from "../../utils/send-success.js";
import { objectId } from "../../utils/validation.js";

const MAX_BYTES = 2 * 1024 * 1024; // same limit as the frontend
const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1, fields: 0 },
  fileFilter: (_req, file, done) =>
    ALLOWED_TYPES.includes(file.mimetype) ? done(null, true) : done(new ApiError(400, "Use a JPG, PNG or WebP image.")),
})
  .single("image");

const receive: RequestHandler = (req, res, next) =>
  parser(req, res, (error: unknown) => {
    if (!error) return next();
    if (error instanceof ApiError) return next(error);
    const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
    next(tooLarge
      ? new ApiError(413, "The image must be 2 MB or smaller.")
      : new ApiError(400, "Send one file in the \"image\" field"));
  });

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Judged by the file's first bytes; the client's MIME type and file name are not trusted. */
const isAllowedImage = (b: Buffer) =>
  b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
  b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
  (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP");

// The current frontend sends no purpose; other callers may send ?purpose=.
const PURPOSES = {
  category: ["admin"],
  profile: ["admin", "operator", "customer"],
  waste: ["customer"],
  proof: ["operator"],
  general: ["admin", "operator", "customer"],
} as const satisfies Record<string, readonly UserRole[]>;
const query = z.object({
  purpose: z.enum(["category", "profile", "waste", "proof", "general"]).optional(),
  requestId: objectId.optional(),
});

/** Checked before the file is read, so a refused upload is never buffered. */
const authorizePurpose: RequestHandler = async (req, res, next) => {
  const user: AuthUser = req.user!;
  const { purpose = user.role === "admin" ? "category" : "general", requestId } = res.locals.query as z.output<typeof query>;
  if (!(PURPOSES[purpose] as readonly UserRole[]).includes(user.role)) {
    throw new ApiError(403, "You cannot upload this kind of image");
  }
  if (purpose === "proof" && !(requestId && (await CollectionRequest.exists({ _id: requestId, operatorId: user._id })))) {
    throw new ApiError(403, "Proof images need one of your assigned requests");
  }
  res.locals.purpose = purpose;
  next();
};

export const uploadRoutes = Router();
uploadRoutes.post(
  "/",
  authenticate, requireActiveUser, validate({ query }), authorizePurpose, receive,
  async (req, res) => {
    if (!req.file) throw new ApiError(400, "Choose an image to upload");
    if (!isAllowedImage(req.file.buffer)) throw new ApiError(400, "Use a JPG, PNG or WebP image.");
    const purpose = res.locals.purpose as string;
    // Cloudinary generates the file name, so nothing can be overwritten.
    const image = await storeImage(req.file.buffer, purpose);
    sendSuccess(res, { ...image, purpose }, "Image uploaded", 201);
  },
);
