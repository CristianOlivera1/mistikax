"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { orderPayments, orderStatusHistory, orders } from "@/db/schema";
import { ORDER_STATUSES, type OrderStatus } from "@/lib/constants";
import { requireRole } from "@/features/auth/queries";
import {
  expirePendingOrders,
  type ExpirePendingOrdersResult,
} from "./expiration";
import {
  canTransitionOrderStatus,
  statusTransitionRestoresStock,
} from "./service";
import { restoreOrderStock } from "./stock";

type OrderActionResult =
  { status: "success" } | { status: "error"; message: string };

const orderIdSchema = z.string().trim().min(1).max(64);

const noteSchema = z
  .string()
  .trim()
  .max(500, "La nota no debe superar los 500 caracteres.");

function revalidateOrderPaths(orderId: string) {
  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin");
  revalidatePath("/admin/inventory");
}

export async function transitionOrderStatusAction(
  rawOrderId: string,
  next: OrderStatus,
): Promise<OrderActionResult> {
  const session = await requireRole("admin");

  const parsedId = orderIdSchema.safeParse(rawOrderId);

  if (!parsedId.success) {
    return { status: "error", message: "Pedido no válido." };
  }

  const orderId = parsedId.data;

  try {
    await db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1)
        .for("update");

      if (!order) {
        throw new Error("El pedido no existe.");
      }

      if (order.paymentMethod === "mercadopago") {
        if (next === "paid")
          throw new Error("Mercado Pago confirma el pago automáticamente.");
        const [payment] = await tx
          .select()
          .from(orderPayments)
          .where(eq(orderPayments.orderId, orderId))
          .limit(1);
        if (next === "shipped" && payment?.status !== "approved") {
          throw new Error(
            "Confirma el estado del pago en Mercado Pago antes de enviar.",
          );
        }
        if (
          next === "cancelled" &&
          payment &&
          !["refunded", "charged_back"].includes(payment.status) &&
          (payment.expiresAt > new Date() ||
            !["pending", "rejected", "cancelled"].includes(payment.status) ||
            (payment.paymentId && payment.status === "pending"))
        ) {
          throw new Error(
            "Cancela o devuelve el pago desde Mercado Pago. Un enlace activo o un cobro pendiente todavía puede recibir un pago.",
          );
        }
      }

      if (!canTransitionOrderStatus(order.status, next)) {
        throw new Error(
          `No se puede pasar de ${ORDER_STATUSES[order.status].toLowerCase()} a ${ORDER_STATUSES[next].toLowerCase()}.`,
        );
      }

      if (statusTransitionRestoresStock(next)) {
        await restoreOrderStock(tx, orderId);
      }

      await tx
        .update(orders)
        .set({ status: next, updatedAt: new Date() })
        .where(eq(orders.id, orderId));
      await tx
        .insert(orderStatusHistory)
        .values({ orderId, status: next, changedBy: session.email });
    });
  } catch (error) {
    return {
      status: "error",
      message:
        error instanceof Error
          ? error.message
          : "No se pudo actualizar el estado del pedido.",
    };
  }

  revalidateOrderPaths(orderId);

  return { status: "success" };
}

export async function updateOrderNoteAction(
  rawOrderId: string,
  rawNote: string,
): Promise<OrderActionResult> {
  await requireRole("admin");

  const parsedId = orderIdSchema.safeParse(rawOrderId);
  const parsedNote = noteSchema.safeParse(rawNote);

  if (!parsedId.success || !parsedNote.success) {
    return { status: "error", message: "Pedido o nota no válidos." };
  }

  try {
    const result = await db
      .update(orders)
      .set({ note: parsedNote.data, updatedAt: new Date() })
      .where(eq(orders.id, parsedId.data))
      .returning({ id: orders.id });

    if (result.length === 0) {
      return { status: "error", message: "El pedido no existe." };
    }
  } catch {
    return { status: "error", message: "No se pudo guardar la nota." };
  }

  revalidateOrderPaths(parsedId.data);

  return { status: "success" };
}

export type ExpireOrdersActionResult =
  | { status: "success"; summary: ExpirePendingOrdersResult }
  | { status: "error"; message: string };

export async function expirePendingOrdersAction(): Promise<ExpireOrdersActionResult> {
  const session = await requireRole("admin");

  try {
    const summary = await expirePendingOrders({
      actor: `admin:reservation-expired:${session.email}`,
    });

    if (summary.expired > 0 || summary.reconciledPaid > 0) {
      revalidatePath("/admin");
      revalidatePath("/admin/orders");
      revalidatePath("/admin/inventory");
      revalidatePath("/catalog");
      revalidatePath("/");
      for (const orderId of [
        ...summary.expiredOrderIds,
        ...summary.reconciledOrderIds,
      ]) {
        revalidatePath(`/admin/orders/${orderId}`);
      }
    }

    return { status: "success", summary };
  } catch {
    return {
      status: "error",
      message: "No se pudieron procesar las reservas vencidas.",
    };
  }
}
