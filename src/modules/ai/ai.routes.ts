import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { getEnv } from "../../config/env.js";
import { authenticate } from "../../middleware/authenticate.js";
import { requireActiveUser } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { sendSuccess } from "../../utils/send-success.js";
import { askAssistant, type Turn } from "./ai.service.js";

// The frontend's history format is unconfirmed, so both `content` and `text` are accepted.
const turn = z
  .object({
    role: z.enum(["user", "assistant", "model"]),
    content: z.string().trim().min(1).max(4000).optional(),
    text: z.string().trim().min(1).max(4000).optional(),
  })
  .refine((t) => t.content ?? t.text, "Each history item needs content")
  .transform((t): Turn => ({ role: t.role, text: (t.content ?? t.text)! }));

const chatSchema = z.object({
  message: z.string().trim().min(1, "Type a message").max(1000, "Keep the message under 1000 characters"),
  history: z.array(turn).max(20, "Conversation is too long").default([]),
});

/** Created with the app, after configuration is loaded. */
export function createAiRoutes() {
  const router = Router();
  const perUserLimit = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: getEnv().AI_RATE_LIMIT_MAX,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => req.user!._id,
    message: { success: false, message: "You have sent many messages. Please wait a few minutes.", errors: {} },
  });
  router.post("/chat", authenticate, requireActiveUser, perUserLimit, validate({ body: chatSchema }), async (req, res) => {
    sendSuccess(res, { reply: await askAssistant(req.body.message, req.body.history) });
  });
  return router;
}
