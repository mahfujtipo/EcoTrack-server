import cors from "cors";
import { ApiError } from "../utils/api-error.js";

export const corsMiddleware = (allowedOrigins: string[]) =>
  cors({
    origin(origin, callback) {
      // Requests without an Origin header (server-to-server, curl) are not subject to CORS.
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      callback(new ApiError(403, "Origin is not allowed by CORS"));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Authorization", "Content-Type"],
  });
