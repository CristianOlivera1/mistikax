import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/db";
import { orders, orderPayments } from "@/db/schema";
import { verifyOrderToken } from "@/features/checkout/token";
import {
  isPendingOrderPastTtl,
  parseReservationTtlHours,
} from "@/features/orders/service";
import { createMercadoPagoPreference } from "./client";
import { isMercadoPagoEnabled } from "./config";

export async function getMercadoPagoCheckout(
  orderId: string,
  number: number,
  token: string,
): Promise<string | null> {
  if (!verifyOrderToken(orderId, number, token))
    throw new Error("INVALID_ORDER_TOKEN");
  if (!isMercadoPagoEnabled()) throw new Error("MERCADO_PAGO_NOT_CONFIGURED");

  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1)
      .for("update");
    if (
      !order ||
      order.number !== number ||
      order.paymentMethod !== "mercadopago"
    ) {
      throw new Error("INVALID_PAYMENT_ORDER");
    }
    if (order.status !== "pending") return null;

    const [existing] = await tx
      .select()
      .from(orderPayments)
      .where(eq(orderPayments.orderId, orderId))
      .limit(1);
    if (existing) {
      if (
        ["approved", "refunded", "charged_back", "in_mediation"].includes(
          existing.status,
        )
      )
        return null;
      if (existing.expiresAt <= new Date())
        throw new Error("PAYMENT_LINK_EXPIRED");
      return existing.checkoutUrl;
    }

    if (
      order.createdAt instanceof Date &&
      isPendingOrderPastTtl(
        order.createdAt,
        new Date(),
        parseReservationTtlHours(process.env.ORDER_RESERVATION_TTL_HOURS),
      )
    ) {
      throw new Error("PAYMENT_LINK_EXPIRED");
    }

    const preference = await createMercadoPagoPreference({
      id: order.id,
      number: order.number,
      totalCents: order.totalCents,
      token,
    });
    await tx.insert(orderPayments).values({ orderId, ...preference });
    return preference.checkoutUrl;
  });
}
