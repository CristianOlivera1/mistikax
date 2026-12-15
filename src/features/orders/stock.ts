import "server-only";

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { db } from "@/db";
import { orderItems, productStock, products } from "@/db/schema";
import { buildStockRestoreDeltas } from "./service";

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function restoreOrderStock(
  tx: DbTransaction,
  orderId: string,
): Promise<void> {
  const itemRows = await tx
    .select({
      productId: orderItems.productId,
      size: orderItems.size,
      quantity: orderItems.quantity,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(orderItems.id));

  const restoreLines = itemRows.flatMap((row) =>
    row.productId && row.quantity > 0
      ? [
          {
            productId: row.productId,
            size: row.size,
            quantity: row.quantity,
          },
        ]
      : [],
  );

  if (restoreLines.length === 0) return;

  const deltas = buildStockRestoreDeltas(restoreLines)
    .filter((delta) => delta.restoreQuantity > 0)
    .sort(
      (a, b) =>
        a.productId.localeCompare(b.productId) || a.size.localeCompare(b.size),
    );
  const productIds = [...new Set(deltas.map((delta) => delta.productId))].sort(
    (a, b) => a.localeCompare(b),
  );

  // Lock products in ascending ID order to match checkout and prevent deadlocks.
  await tx
    .select({ id: products.id })
    .from(products)
    .where(inArray(products.id, productIds))
    .orderBy(asc(products.id))
    .for("update");

  for (const delta of deltas) {
    await tx
      .update(productStock)
      .set({
        quantity: sql`${productStock.quantity} + ${delta.restoreQuantity}`,
      })
      .where(
        and(
          eq(productStock.productId, delta.productId),
          eq(productStock.size, delta.size),
        ),
      );
  }

  const soldByProduct = new Map<string, number>();
  for (const line of restoreLines) {
    soldByProduct.set(
      line.productId,
      (soldByProduct.get(line.productId) ?? 0) + line.quantity,
    );
  }

  for (const productId of productIds) {
    const quantity = soldByProduct.get(productId) ?? 0;
    if (quantity <= 0) continue;

    await tx
      .update(products)
      .set({
        soldCount: sql`greatest(0, ${products.soldCount} - ${quantity})`,
      })
      .where(eq(products.id, productId));
  }
}
