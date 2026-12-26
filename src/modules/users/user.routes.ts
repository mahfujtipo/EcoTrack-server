import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { requireActiveUser } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { getMe, patchMe } from "./user.controller.js";
import { updateProfileSchema } from "./user.schema.js";

export const userRoutes = Router();
// Blocked users may read their profile so the UI can explain their account state.
userRoutes.get("/me", authenticate, getMe);
userRoutes.patch("/me", authenticate, requireActiveUser, validate({ body: updateProfileSchema }), patchMe);
