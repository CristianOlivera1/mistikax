import { describe, expect, it } from "vitest";
import {
  buildStockRestoreDeltas,
  canTransitionOrderStatus,
  computeOrderTotals,
  evaluatePendingOrderExpiration,
  formatOrderHistoryActor,
  getReservationExpiresAt,
  isPendingOrderPastTtl,
  parseReservationTtlHours,
  statusTransitionRestoresStock,
} from "./service";
import type { OrderStatus } from "../../lib/constants";

describe("computeOrderTotals", () => {
  it("suma precio unitario por cantidad en el subtotal", () => {
    const totals = computeOrderTotals(
      [
        { priceCents: 5990, quantity: 2 },
        { priceCents: 3490, quantity: 1 },
      ],
      1500,
    );

    expect(totals.subtotalCents).toBe(5990 * 2 + 3490);
    expect(totals.totalCents).toBe(5990 * 2 + 3490 + 1500);
  });

  it("mantiene el subtotal cuando la línea repite el producto", () => {
    const totals = computeOrderTotals(
      [
        { priceCents: 2000, quantity: 1 },
        { priceCents: 2000, quantity: 3 },
      ],
      0,
    );

    expect(totals.subtotalCents).toBe(8000);
    expect(totals.totalCents).toBe(8000);
  });

  it("sin líneas el total es solo el envío", () => {
    const totals = computeOrderTotals([], 1500);

    expect(totals.subtotalCents).toBe(0);
    expect(totals.totalCents).toBe(1500);
  });
});

describe("canTransitionOrderStatus", () => {
  const allowed: Array<[OrderStatus, OrderStatus]> = [
    ["pending", "paid"],
    ["paid", "shipped"],
    ["shipped", "delivered"],
    ["pending", "cancelled"],
    ["paid", "cancelled"],
  ];
  const forbidden: Array<[OrderStatus, OrderStatus]> = [
    ["pending", "shipped"],
    ["pending", "delivered"],
    ["paid", "delivered"],
    ["shipped", "cancelled"],
    ["delivered", "pending"],
    ["delivered", "cancelled"],
    ["cancelled", "paid"],
    ["cancelled", "cancelled"],
    ["paid", "paid"],
  ];

  it("permite solo los pasos válidos del flujo y la cancelación temprana", () => {
    for (const [from, to] of allowed) {
      expect(canTransitionOrderStatus(from, to), `${from} -> ${to}`).toBe(true);
    }
  });

  it("rechaza saltos, retrocesos y estados terminales", () => {
    for (const [from, to] of forbidden) {
      expect(canTransitionOrderStatus(from, to), `${from} -> ${to}`).toBe(false);
    }
  });
});

describe("statusTransitionRestoresStock", () => {
  it("restaura stock solo al cancelar", () => {
    expect(statusTransitionRestoresStock("cancelled")).toBe(true);
    expect(statusTransitionRestoresStock("paid")).toBe(false);
    expect(statusTransitionRestoresStock("delivered")).toBe(false);
  });
});

describe("buildStockRestoreDeltas", () => {
  it("agrupa por producto y talla la cantidad a restaurar", () => {
    const deltas = buildStockRestoreDeltas([
      { productId: "polo", size: "S", quantity: 2 },
      { productId: "polo", size: "S", quantity: 1 },
      { productId: "polo", size: "M", quantity: 1 },
      { productId: "gorra", size: "Única", quantity: 3 },
    ]);

    expect(deltas).toEqual([
      { productId: "polo", size: "S", restoreQuantity: 3 },
      { productId: "polo", size: "M", restoreQuantity: 1 },
      { productId: "gorra", size: "Única", restoreQuantity: 3 },
    ]);
  });

  it("no restaura líneas con cantidad cero", () => {
    const deltas = buildStockRestoreDeltas([
      { productId: "polo", size: "S", quantity: 0 },
    ]);

    expect(deltas).toEqual([
      { productId: "polo", size: "S", restoreQuantity: 0 },
    ]);
  });
});

describe("pending order reservation expiration", () => {
  const now = new Date("2026-12-15T15:00:00.000Z");
  const created25hAgo = new Date(now.getTime() - 25 * 60 * 60 * 1000);
  const created10hAgo = new Date(now.getTime() - 10 * 60 * 60 * 1000);

  it("parses reservation TTL hours with safe defaults", () => {
    expect(parseReservationTtlHours(undefined)).toBe(24);
    expect(parseReservationTtlHours("")).toBe(24);
    expect(parseReservationTtlHours("48")).toBe(48);
    expect(parseReservationTtlHours("0")).toBe(24);
    expect(parseReservationTtlHours("-5")).toBe(24);
    expect(parseReservationTtlHours("9999")).toBe(24);
    expect(parseReservationTtlHours("abc")).toBe(24);
  });

  it("computes reservation expiry timestamp from createdAt", () => {
    const expiresAt = getReservationExpiresAt(created25hAgo, 24);
    expect(expiresAt.getTime()).toBe(now.getTime() - 60 * 60 * 1000);
    expect(isPendingOrderPastTtl(created25hAgo, now, 24)).toBe(true);
    expect(isPendingOrderPastTtl(created10hAgo, now, 24)).toBe(false);
  });

  it("allows expiring overdue transfer and COD orders", () => {
    expect(
      evaluatePendingOrderExpiration({
        status: "pending",
        paymentMethod: "transfer",
        createdAt: created25hAgo,
        payment: null,
        now,
      }),
    ).toEqual({ eligible: true });

    expect(
      evaluatePendingOrderExpiration({
        status: "pending",
        paymentMethod: "cod",
        createdAt: created25hAgo,
        payment: null,
        now,
      }),
    ).toEqual({ eligible: true });
  });

  it("skips non-pending or non-expired orders", () => {
    expect(
      evaluatePendingOrderExpiration({
        status: "paid",
        paymentMethod: "transfer",
        createdAt: created25hAgo,
        payment: null,
        now,
      }),
    ).toEqual({ eligible: false, reason: "not_pending" });

    expect(
      evaluatePendingOrderExpiration({
        status: "pending",
        paymentMethod: "transfer",
        createdAt: created10hAgo,
        payment: null,
        now,
      }),
    ).toEqual({ eligible: false, reason: "not_expired" });
  });

  it("protects active, settled, and in-progress Mercado Pago payments", () => {
    const expiredLink = new Date(now.getTime() - 60 * 60 * 1000);
    const activeLink = new Date(now.getTime() + 60 * 60 * 1000);

    expect(
      evaluatePendingOrderExpiration({
        status: "pending",
        paymentMethod: "mercadopago",
        createdAt: created25hAgo,
        payment: { paymentId: null, status: "pending", expiresAt: activeLink },
        now,
      }),
    ).toEqual({ eligible: false, reason: "payment_link_active" });

    expect(
      evaluatePendingOrderExpiration({
        status: "pending",
        paymentMethod: "mercadopago",
        createdAt: created25hAgo,
        payment: {
          paymentId: "12345",
          status: "approved",
          expiresAt: expiredLink,
        },
        now,
      }),
    ).toEqual({ eligible: false, reason: "payment_settled" });

    expect(
      evaluatePendingOrderExpiration({
        status: "pending",
        paymentMethod: "mercadopago",
        createdAt: created25hAgo,
        payment: {
          paymentId: "12345",
          status: "in_process",
          expiresAt: expiredLink,
        },
        now,
      }),
    ).toEqual({ eligible: false, reason: "payment_in_progress" });

    expect(
      evaluatePendingOrderExpiration({
        status: "pending",
        paymentMethod: "mercadopago",
        createdAt: created25hAgo,
        payment: {
          paymentId: "12345",
          status: "pending",
          expiresAt: expiredLink,
        },
        now,
      }),
    ).toEqual({ eligible: false, reason: "payment_in_progress" });
  });

  it("allows expiring Mercado Pago orders once the link expired without an active payment", () => {
    const expiredLink = new Date(now.getTime() - 60 * 60 * 1000);

    expect(
      evaluatePendingOrderExpiration({
        status: "pending",
        paymentMethod: "mercadopago",
        createdAt: created25hAgo,
        payment: { paymentId: null, status: "pending", expiresAt: expiredLink },
        now,
      }),
    ).toEqual({ eligible: true });

    expect(
      evaluatePendingOrderExpiration({
        status: "pending",
        paymentMethod: "mercadopago",
        createdAt: created25hAgo,
        payment: {
          paymentId: "12345",
          status: "rejected",
          expiresAt: expiredLink,
        },
        now,
      }),
    ).toEqual({ eligible: true });

    expect(
      evaluatePendingOrderExpiration({
        status: "pending",
        paymentMethod: "mercadopago",
        createdAt: created25hAgo,
        payment: null,
        now,
      }),
    ).toEqual({ eligible: true });
  });

  it("formats order history actors for display", () => {
    expect(formatOrderHistoryActor("system:reservation-expired")).toBe(
      "Reserva vencida (automático)",
    );
    expect(
      formatOrderHistoryActor("admin:reservation-expired:admin@mistikax.pe"),
    ).toBe("Reserva vencida (admin@mistikax.pe)");
    expect(formatOrderHistoryActor("mercadopago:98765")).toBe(
      "Mercado Pago #98765",
    );
    expect(formatOrderHistoryActor("checkout")).toBe("Checkout");
    expect(formatOrderHistoryActor(undefined)).toBeNull();
  });
});
