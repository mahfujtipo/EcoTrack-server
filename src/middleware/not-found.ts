import type { RequestHandler } from "express";
import { ApiError } from "../utils/api-error.js";

export const notFound: RequestHandler = () => {
  throw new ApiError(404, "Route not found");
};
