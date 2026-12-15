import "server-only";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { orderPayments, orders, orderStatusHistory } from "@/db/schema";
import { mercadoPagoClients } from "./client";
import { getOrderPayment } from "./queries";
import {
  canApplyPaymentUpdate,
  mercadoPagoPaymentSchema,
  paidOrderStatus,
  paymentIdSchema,
  paymentMatchesOrder,
} from "./service";

export async function reconcileMercadoPagoPayment(
  rawId: string,
  expectedOrderId?: string,
) {
  const id = paymentIdSchema.parse(rawId);
  const { config, payment: paymentClient } = mercadoPagoClients();
  const payment = mercadoPagoPaymentSchema.parse(
    await paymentClient.get({ id }),
  );
  if (
    payment.id !== id ||
    (expectedOrderId && payment.external_reference !== expectedOrderId)
  ) {
    throw new Error("PAYMENT_ORDER_MISMATCH");
  }

  const orderId = payment.external_reference;
  const applied = await db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1)
      .for("update");
    if (!order || order.paymentMethod !== "mercadopago") return false;
    const [stored] = await tx
      .select()
      .from(orderPayments)
      .where(eq(orderPayments.orderId, orderId))
      .limit(1);
    if (!stored) throw new Error("PAYMENT_PREFERENCE_NOT_SAVED");
    if (
      !paymentMatchesOrder(payment, order, stored.collectorId, config.liveMode)
    ) {
      throw new Error("PAYMENT_DETAILS_MISMATCH");
    }
    if (!canApplyPaymentUpdate(stored, payment)) return false;

    await tx
      .update(orderPayments)
      .set({
        paymentId: payment.id,
        status: payment.status,
        providerUpdatedAt: new Date(payment.date_last_updated),
        updatedAt: new Date(),
      })
      .where(eq(orderPayments.orderId, orderId));

    const nextStatus = paidOrderStatus(order.status, payment.status);
    if (nextStatus !== order.status) {
      await tx
        .update(orders)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(orders.id, orderId));
      await tx.insert(orderStatusHistory).values({
        orderId,
        status: nextStatus,
        changedBy: `mercadopago:${payment.id}`,
      });
    }
    return true;
  });

  if (applied) {
    revalidatePath("/admin");
    revalidatePath("/admin/orders");
    revalidatePath(`/admin/orders/${orderId}`);
    revalidatePath("/checkout/success");
    revalidatePath("/account");
  }
  return { orderId, status: payment.status };
}

export async function refreshMercadoPagoOrder(orderId: string) {
  const stored = await getOrderPayment(orderId);
  if (stored?.paymentId) {
    const current = await reconcileMercadoPagoPayment(
      stored.paymentId,
      orderId,
    );
    if (
      ["approved", "refunded", "charged_back", "in_mediation"].includes(
        current.status,
      )
    )
      return;
  }
  const { payment } = mercadoPagoClients();
  const search = await payment.search({
    options: {
      external_reference: orderId,
      sort: "date_created",
      criteria: "desc",
      limit: 10,
    },
  });
  const results = search.results ?? [];
  const latest =
    results.find((result) => result.status === "approved") ??
    results.find((result) =>
      ["authorized", "in_process", "pending"].includes(result.status ?? ""),
    ) ??
    results[0];
  if (latest?.id) await reconcileMercadoPagoPayment(String(latest.id), orderId);
}
