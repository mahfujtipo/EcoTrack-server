import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { requireActiveUser } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { listQuery, type ListQuery } from "../../utils/pagination.js";
import { sendSuccess } from "../../utils/send-success.js";
import { idParams } from "../../utils/validation.js";
import { listNotifications, markAllRead, markRead } from "./notification.service.js";

// The bell sends no parameters and counts unread items in what it receives.
const query = listQuery(["createdAt"]).extend({ limit: z.coerce.number().int().min(1).max(100).default(50) });

export const notificationRoutes = Router();
notificationRoutes.use(authenticate, requireActiveUser);

notificationRoutes.get("/", validate({ query }), async (req, res) => {
  const { items, unreadCount, pagination } = await listNotifications(req.user!._id, res.locals.query as ListQuery);
  // `data` is the array the frontend maps over; unreadCount sits beside it.
  res.json({ success: true, message: "Operation completed successfully", data: items, pagination, unreadCount });
});

notificationRoutes.patch("/read-all", async (req, res) => {
  sendSuccess(res, { updated: await markAllRead(req.user!._id) }, "All notifications marked as read");
});

notificationRoutes.patch("/:id/read", validate({ params: idParams }), async (req, res) => {
  sendSuccess(res, await markRead(req.user!._id, String(req.params.id)), "Notification marked as read");
});
