import { Router } from "express";
import { adminAreaRoutes, areaRoutes } from "../modules/areas/area.routes.js";
import { adminCategoryRoutes, categoryRoutes } from "../modules/categories/category.routes.js";
import { dashboardRoutes } from "../modules/dashboard/dashboard.routes.js";
import { notificationRoutes } from "../modules/notifications/notification.routes.js";
import { operatorRoutes } from "../modules/operators/operator.routes.js";
import { paymentRoutes } from "../modules/payments/payment.routes.js";
import { recyclingCenterRoutes } from "../modules/recycling-centers/recycling-center.routes.js";
import { adminRequestRoutes, customerRequestRoutes, operatorRequestRoutes } from "../modules/requests/request.routes.js";
import { uploadRoutes } from "../modules/uploads/upload.routes.js";
import { createAiRoutes } from "../modules/ai/ai.routes.js";
import { userRoutes } from "../modules/users/user.routes.js";

export function apiRouter() {
  const router = Router();
  router.use("/users", userRoutes);
  router.use("/uploads", uploadRoutes);
  router.use("/categories", categoryRoutes);
  router.use("/areas", areaRoutes);
  router.use("/recycling-centers", recyclingCenterRoutes);
  router.use("/requests", customerRequestRoutes);
  router.use("/payments", paymentRoutes);
  router.use("/ai", createAiRoutes());
  router.use("/notifications", notificationRoutes);
  router.use("/admin/categories", adminCategoryRoutes);
  router.use("/admin/areas", adminAreaRoutes);
  router.use("/admin/operators", operatorRoutes);
  router.use("/admin/requests", adminRequestRoutes);
  router.use("/operator/requests", operatorRequestRoutes);
  router.use(dashboardRoutes);
  return router;
}
