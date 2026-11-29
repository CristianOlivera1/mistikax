import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/db";
import { orderPayments } from "@/db/schema";

export type OrderPaymentView = {
  status: string;
  paymentId: string | null;
  expiresAt: Date;
};

export async function getOrderPayment(
  orderId: string,
): Promise<OrderPaymentView | null> {
  const [payment] = await db
    .select({
      status: orderPayments.status,
      paymentId: orderPayments.paymentId,
      expiresAt: orderPayments.expiresAt,
    })
    .from(orderPayments)
    .where(eq(orderPayments.orderId, orderId))
    .limit(1);
  return payment ?? null;
}
