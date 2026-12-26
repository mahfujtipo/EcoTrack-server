import type { RequestStatus } from "../types/index.js";
import { ApiError } from "./api-error.js";

export const TRANSITIONS: Record<RequestStatus, readonly RequestStatus[]> = {
  REQUESTED: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["SCHEDULED", "REJECTED", "CANCELLED"],
  SCHEDULED: ["COLLECTED", "REJECTED", "CANCELLED"],
  COLLECTED: ["AWAITING_PAYMENT"],
  AWAITING_PAYMENT: ["PAID"],
  PAID: ["COMPLETED"],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};

export const BEFORE_COLLECTION = ["REQUESTED", "APPROVED", "SCHEDULED"] as const;

export function assertTransition(from: RequestStatus, to: RequestStatus) {
  if (!TRANSITIONS[from].includes(to)) {
    throw new ApiError(409, `A request in ${from} status cannot change to ${to}`);
  }
}
