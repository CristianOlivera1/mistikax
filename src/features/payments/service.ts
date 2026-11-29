import { z } from "zod";
import type { OrderStatus } from "@/lib/constants";

export const paymentIdSchema = z.string().regex(/^\d{1,30}$/);

export const mercadoPagoPaymentSchema = z.object({
  id: z.union([z.number().int().positive(), paymentIdSchema]).transform(String),
  external_reference: z.string().min(1),
  status: z.enum([
    "pending",
    "in_process",
    "authorized",
    "approved",
    "in_mediation",
    "rejected",
    "cancelled",
    "refunded",
    "charged_back",
  ]),
  currency_id: z.string(),
  transaction_amount: z.number().finite().positive(),
  collector_id: z.number().int().positive().transform(String),
  live_mode: z.boolean(),
  date_last_updated: z.string().datetime({ offset: true }),
});

export type MercadoPagoPayment = z.infer<typeof mercadoPagoPaymentSchema>;

export function isPublicHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

export function isMercadoPagoCheckoutUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === "www.mercadopago.com.pe" &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === "443")
    );
  } catch {
    return false;
  }
}

export function paymentMatchesOrder(
  payment: MercadoPagoPayment,
  order: { id: string; totalCents: number },
  collectorId: string,
  liveMode: boolean,
): boolean {
  return (
    payment.external_reference === order.id &&
    payment.currency_id === "PEN" &&
    Math.abs(payment.transaction_amount * 100 - order.totalCents) < 0.001 &&
    payment.collector_id === collectorId &&
    payment.live_mode === liveMode
  );
}

export function canApplyPaymentUpdate(
  current: {
    paymentId: string | null;
    status: string;
    providerUpdatedAt: Date | null;
  },
  incoming: MercadoPagoPayment,
): boolean {
  if (
    ["approved", "refunded", "charged_back"].includes(current.status) &&
    current.paymentId !== incoming.id
  )
    return false;
  if (
    ["refunded", "charged_back"].includes(current.status) &&
    incoming.status !== current.status
  )
    return false;
  if (
    current.status === "approved" &&
    ["pending", "in_process", "authorized", "rejected", "cancelled"].includes(
      incoming.status,
    )
  )
    return false;
  if (incoming.status === "approved" && current.paymentId !== incoming.id) {
    return true;
  }
  return (
    !current.providerUpdatedAt ||
    Date.parse(incoming.date_last_updated) >=
      current.providerUpdatedAt.getTime()
  );
}

export function paidOrderStatus(
  current: OrderStatus,
  paymentStatus: string,
): OrderStatus {
  return current === "pending" && paymentStatus === "approved"
    ? "paid"
    : current;
}
