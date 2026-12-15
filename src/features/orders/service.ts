import type { OrderStatus } from "../../lib/constants";

export type OrderTotals = {
  subtotalCents: number;
  totalCents: number;
};

export type PricedOrderLineInput = {
  priceCents: number;
  quantity: number;
};

const FORWARD_FLOW: OrderStatus[] = ["pending", "paid", "shipped", "delivered"];

function isForwardStep(from: OrderStatus, to: OrderStatus): boolean {
  const fromIndex = FORWARD_FLOW.indexOf(from);
  const toIndex = FORWARD_FLOW.indexOf(to);

  return fromIndex !== -1 && toIndex === fromIndex + 1;
}

export function canTransitionOrderStatus(
  from: OrderStatus,
  to: OrderStatus,
): boolean {
  if (from === to) return false;
  if (from === "cancelled" || from === "delivered") return false;
  if (to === "cancelled") return from === "pending" || from === "paid";

  return isForwardStep(from, to);
}

export function statusTransitionRestoresStock(to: OrderStatus): boolean {
  return to === "cancelled";
}

export function computeOrderTotals(
  lines: PricedOrderLineInput[],
  shippingCents: number,
): OrderTotals {
  const subtotalCents = lines.reduce(
    (total, line) => total + line.priceCents * line.quantity,
    0,
  );

  return {
    subtotalCents,
    totalCents: subtotalCents + shippingCents,
  };
}

export type StockLineInput = {
  productId: string;
  size: string;
  quantity: number;
};

export type StockDelta = {
  productId: string;
  size: string;
  restoreQuantity: number;
};

export const DEFAULT_RESERVATION_TTL_HOURS = 24;
const MIN_RESERVATION_TTL_HOURS = 1;
const MAX_RESERVATION_TTL_HOURS = 720;
const HOUR_MS = 60 * 60 * 1000;

export function parseReservationTtlHours(raw?: string): number {
  if (!raw || !raw.trim()) return DEFAULT_RESERVATION_TTL_HOURS;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < MIN_RESERVATION_TTL_HOURS ||
    parsed > MAX_RESERVATION_TTL_HOURS
  ) {
    return DEFAULT_RESERVATION_TTL_HOURS;
  }
  return parsed;
}

export type PendingPaymentSnapshot = {
  paymentId: string | null;
  status: string;
  expiresAt: Date;
};

export type OrderExpirationSkipReason =
  | "not_pending"
  | "not_expired"
  | "payment_link_active"
  | "payment_settled"
  | "payment_in_progress";

export type OrderExpirationDecision =
  | { eligible: true }
  | { eligible: false; reason: OrderExpirationSkipReason };

export function getReservationExpiresAt(
  createdAt: Date,
  ttlHours: number = DEFAULT_RESERVATION_TTL_HOURS,
): Date {
  return new Date(createdAt.getTime() + ttlHours * HOUR_MS);
}

export function isPendingOrderPastTtl(
  createdAt: Date,
  now: Date = new Date(),
  ttlHours: number = DEFAULT_RESERVATION_TTL_HOURS,
): boolean {
  return getReservationExpiresAt(createdAt, ttlHours).getTime() <= now.getTime();
}

export function evaluatePendingOrderExpiration(input: {
  status: OrderStatus;
  paymentMethod: "card" | "transfer" | "cod" | "mercadopago";
  createdAt: Date;
  payment: PendingPaymentSnapshot | null;
  now?: Date;
  ttlHours?: number;
}): OrderExpirationDecision {
  if (input.status !== "pending") {
    return { eligible: false, reason: "not_pending" };
  }

  const now = input.now ?? new Date();
  const ttlHours = input.ttlHours ?? DEFAULT_RESERVATION_TTL_HOURS;

  if (!isPendingOrderPastTtl(input.createdAt, now, ttlHours)) {
    return { eligible: false, reason: "not_expired" };
  }

  if (input.paymentMethod === "mercadopago" && input.payment) {
    const { status, paymentId, expiresAt } = input.payment;

    if (
      ["approved", "refunded", "charged_back", "in_mediation"].includes(status)
    ) {
      return { eligible: false, reason: "payment_settled" };
    }

    if (
      ["in_process", "authorized"].includes(status) ||
      (Boolean(paymentId) && status === "pending")
    ) {
      return { eligible: false, reason: "payment_in_progress" };
    }

    if (expiresAt.getTime() > now.getTime()) {
      return { eligible: false, reason: "payment_link_active" };
    }

    if (!["pending", "rejected", "cancelled"].includes(status)) {
      return { eligible: false, reason: "payment_in_progress" };
    }
  }

  return { eligible: true };
}

export function formatOrderHistoryActor(changedBy?: string): string | null {
  if (!changedBy) return null;
  if (changedBy === "checkout") return "Checkout";
  if (changedBy === "system") return "Sistema";
  if (changedBy === "system:reservation-expired") {
    return "Reserva vencida (automático)";
  }
  if (changedBy.startsWith("admin:reservation-expired:")) {
    const admin = changedBy.slice("admin:reservation-expired:".length);
    return admin ? `Reserva vencida (${admin})` : "Reserva vencida (admin)";
  }
  if (changedBy.startsWith("mercadopago:")) {
    return `Mercado Pago #${changedBy.slice("mercadopago:".length)}`;
  }

  return changedBy;
}

export function buildStockRestoreDeltas(
  lines: StockLineInput[],
): StockDelta[] {
  const deltas = new Map<string, StockDelta>();

  for (const line of lines) {
    const key = `${line.productId}·${line.size}`;
    const current = deltas.get(key);

    if (current) {
      current.restoreQuantity += line.quantity;
    } else {
      deltas.set(key, {
        productId: line.productId,
        size: line.size,
        restoreQuantity: line.quantity,
      });
    }
  }

  return [...deltas.values()];
}
