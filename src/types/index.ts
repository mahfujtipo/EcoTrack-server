export const ROLES = ["admin", "operator", "customer"] as const;
export type UserRole = (typeof ROLES)[number];

export const REQUEST_STATUSES = [
  "REQUESTED", "APPROVED", "REJECTED", "SCHEDULED", "COLLECTED",
  "AWAITING_PAYMENT", "PAID", "COMPLETED", "CANCELLED",
] as const;
export const PAYMENT_STATUSES = ["UNPAID", "PENDING", "PAID", "FAILED"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface AuthUser {
  _id: string;
  name: string;
  email: string;
  image: string | null;
  phone: string | null;
  role: UserRole;
  isBlocked: boolean;
  createdAt: Date | null;
  updatedAt: Date | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
