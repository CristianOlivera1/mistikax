import "server-only";

import { and, asc, count, eq, lte } from "drizzle-orm";
import { db } from "@/db";
import { orderPayments, orderStatusHistory, orders } from "@/db/schema";
import { isMercadoPagoEnabled } from "@/features/payments/config";
import { refreshMercadoPagoOrder } from "@/features/payments/reconcile";
import { serverEnv } from "@/lib/env";
import {
  evaluatePendingOrderExpiration,
  type OrderExpirationSkipReason,
} from "./service";
import { restoreOrderStock } from "./stock";

const DEFAULT_BATCH_LIMIT = 20;
const MAX_BATCH_LIMIT = 50;
const HOUR_MS = 60 * 60 * 1000;

export type ExpiredOrderSkipDetail = {
  orderId: string;
  reason: OrderExpirationSkipReason | "payment_provider_unavailable";
};

export type ExpirePendingOrdersResult = {
  checked: number;
  expired: number;
  reconciledPaid: number;
  skipped: number;
  failed: number;
  hasMore: boolean;
  expiredOrderIds: string[];
  reconciledOrderIds: string[];
  skippedDetails: ExpiredOrderSkipDetail[];
  failedOrderIds: string[];
};

export type ExpirePendingOrdersOptions = {
  actor?: string;
  limit?: number;
  now?: Date;
  ttlHours?: number;
};

export function getReservationTtlHours(): number {
  return serverEnv.ORDER_RESERVATION_TTL_HOURS;
}

function reservationCutoff(now: Date, ttlHours: number): Date {
  return new Date(now.getTime() - ttlHours * HOUR_MS);
}

export async function countExpiredPendingOrders(
  now: Date = new Date(),
  ttlHours: number = getReservationTtlHours(),
): Promise<number> {
  const cutoff = reservationCutoff(now, ttlHours);
  const [row] = await db
    .select({ value: count() })
    .from(orders)
    .where(and(eq(orders.status, "pending"), lte(orders.createdAt, cutoff)));

  return Number(row?.value ?? 0);
}

type CandidateRow = {
  id: string;
  paymentMethod: typeof orders.$inferSelect.paymentMethod;
  createdAt: Date;
  paymentOrderId: string | null;
  paymentId: string | null;
  paymentStatus: string | null;
  paymentExpiresAt: Date | null;
};

type SingleExpirationOutcome =
  | { kind: "expired" }
  | { kind: "reconciled_paid" }
  | { kind: "skipped"; reason: OrderExpirationSkipReason };

async function expireOrderAtomically(
  orderId: string,
  actor: string,
  now: Date,
  ttlHours: number,
): Promise<SingleExpirationOutcome> {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1)
      .for("update");

    if (!order) {
      return { kind: "skipped", reason: "not_pending" };
    }

    if (order.status === "paid") {
      return { kind: "reconciled_paid" };
    }

    const payment =
      order.paymentMethod === "mercadopago"
        ? ((
            await tx
              .select({
                paymentId: orderPayments.paymentId,
                status: orderPayments.status,
                expiresAt: orderPayments.expiresAt,
              })
              .from(orderPayments)
              .where(eq(orderPayments.orderId, orderId))
              .limit(1)
          )[0] ?? null)
        : null;

    const decision = evaluatePendingOrderExpiration({
      status: order.status,
      paymentMethod: order.paymentMethod,
      createdAt: order.createdAt,
      payment,
      now,
      ttlHours,
    });

    if (!decision.eligible) {
      return { kind: "skipped", reason: decision.reason };
    }

    // Transition status under the row lock before restoring stock so a stock release can never run twice.
    await tx
      .update(orders)
      .set({ status: "cancelled", updatedAt: now })
      .where(and(eq(orders.id, orderId), eq(orders.status, "pending")));

    await restoreOrderStock(tx, orderId);

    await tx.insert(orderStatusHistory).values({
      orderId,
      status: "cancelled",
      changedBy: actor,
    });

    return { kind: "expired" };
  });
}

export async function expirePendingOrders(
  options: ExpirePendingOrdersOptions = {},
): Promise<ExpirePendingOrdersResult> {
  const actor = options.actor ?? "system:reservation-expired";
  const now = options.now ?? new Date();
  const ttlHours = options.ttlHours ?? getReservationTtlHours();
  const limit = Math.min(
    MAX_BATCH_LIMIT,
    Math.max(1, options.limit ?? DEFAULT_BATCH_LIMIT),
  );
  const cutoff = reservationCutoff(now, ttlHours);

  const candidates: CandidateRow[] = await db
    .select({
      id: orders.id,
      paymentMethod: orders.paymentMethod,
      createdAt: orders.createdAt,
      paymentOrderId: orderPayments.orderId,
      paymentId: orderPayments.paymentId,
      paymentStatus: orderPayments.status,
      paymentExpiresAt: orderPayments.expiresAt,
    })
    .from(orders)
    .leftJoin(orderPayments, eq(orderPayments.orderId, orders.id))
    .where(and(eq(orders.status, "pending"), lte(orders.createdAt, cutoff)))
    .orderBy(asc(orders.createdAt), asc(orders.number))
    .limit(limit + 1);

  const hasMore = candidates.length > limit;
  const batch = hasMore ? candidates.slice(0, limit) : candidates;
  const mpEnabled = isMercadoPagoEnabled();

  const expiredOrderIds: string[] = [];
  const reconciledOrderIds: string[] = [];
  const skippedDetails: ExpiredOrderSkipDetail[] = [];
  const failedOrderIds: string[] = [];

  for (const candidate of batch) {
    if (candidate.paymentMethod === "mercadopago") {
      const hasPaymentRow = candidate.paymentOrderId !== null;

      if (hasPaymentRow && candidate.paymentExpiresAt) {
        const preCheck = evaluatePendingOrderExpiration({
          status: "pending",
          paymentMethod: "mercadopago",
          createdAt: candidate.createdAt,
          payment: {
            paymentId: candidate.paymentId,
            status: candidate.paymentStatus ?? "pending",
            expiresAt: candidate.paymentExpiresAt,
          },
          now,
          ttlHours,
        });

        // Skip early if the checkout link is still live so we don't make unnecessary API calls.
        if (!preCheck.eligible && preCheck.reason === "payment_link_active") {
          skippedDetails.push({
            orderId: candidate.id,
            reason: "payment_link_active",
          });
          continue;
        }
      }

      if (!mpEnabled) {
        if (hasPaymentRow) {
          skippedDetails.push({
            orderId: candidate.id,
            reason: "payment_provider_unavailable",
          });
          continue;
        }
      } else {
        // Reconcile with Mercado Pago outside any database transaction before releasing stock.
        try {
          await refreshMercadoPagoOrder(candidate.id);
        } catch {
          console.error(
            "[orders] Failed to reconcile Mercado Pago order before expiration",
            { orderId: candidate.id },
          );
          failedOrderIds.push(candidate.id);
          continue;
        }
      }
    }

    try {
      const outcome = await expireOrderAtomically(
        candidate.id,
        actor,
        now,
        ttlHours,
      );

      if (outcome.kind === "expired") {
        expiredOrderIds.push(candidate.id);
      } else if (outcome.kind === "reconciled_paid") {
        reconciledOrderIds.push(candidate.id);
      } else {
        skippedDetails.push({
          orderId: candidate.id,
          reason: outcome.reason,
        });
      }
    } catch {
      console.error("[orders] Failed to expire pending order", {
        orderId: candidate.id,
      });
      failedOrderIds.push(candidate.id);
    }
  }

  return {
    checked: batch.length,
    expired: expiredOrderIds.length,
    reconciledPaid: reconciledOrderIds.length,
    skipped: skippedDetails.length,
    failed: failedOrderIds.length,
    hasMore,
    expiredOrderIds,
    reconciledOrderIds,
    skippedDetails,
    failedOrderIds,
  };
}
