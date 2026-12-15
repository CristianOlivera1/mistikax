import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  transaction: vi.fn(),
  isMercadoPagoEnabled: vi.fn(),
  refreshMercadoPagoOrder: vi.fn(),
  restoreOrderStock: vi.fn(),
  ttlHours: 24,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  serverEnv: {
    get ORDER_RESERVATION_TTL_HOURS() {
      return mocks.ttlHours;
    },
  },
}));
vi.mock("@/db", () => ({
  db: {
    select: mocks.select,
    transaction: mocks.transaction,
  },
}));
vi.mock("@/features/payments/config", () => ({
  isMercadoPagoEnabled: mocks.isMercadoPagoEnabled,
}));
vi.mock("@/features/payments/reconcile", () => ({
  refreshMercadoPagoOrder: mocks.refreshMercadoPagoOrder,
}));
vi.mock("./stock", () => ({
  restoreOrderStock: mocks.restoreOrderStock,
}));

import { orderStatusHistory, orders } from "@/db/schema";
import { expirePendingOrders } from "./expiration";

const NOW = new Date("2026-12-15T15:00:00.000Z");
const OVERDUE = new Date(NOW.getTime() - 26 * 60 * 60 * 1000);
const EXPIRED_LINK = new Date(NOW.getTime() - 2 * 60 * 60 * 1000);
const ACTIVE_LINK = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);

function mockCandidates(rows: unknown[]) {
  mocks.select.mockReturnValueOnce({
    from: () => ({
      leftJoin: () => ({
        where: () => ({
          orderBy: () => ({
            limit: vi.fn().mockResolvedValue(rows),
          }),
        }),
      }),
    }),
  });
}

function selectRows(rows: unknown[]) {
  const result = Object.assign(Promise.resolve(rows), {
    for: vi.fn().mockResolvedValue(rows),
  });
  return { from: () => ({ where: () => ({ limit: () => result }) }) };
}

function mockOrderTransaction(orderRow: unknown, paymentRow: unknown = null) {
  const tx = {
    select: vi
      .fn()
      .mockReturnValueOnce(selectRows(orderRow ? [orderRow] : []))
      .mockReturnValueOnce(selectRows(paymentRow ? [paymentRow] : [])),
    update: vi.fn().mockReturnValue({
      set: vi
        .fn()
        .mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }),
    }),
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    }),
  };

  mocks.transaction.mockImplementationOnce(
    (callback: (dbTx: typeof tx) => Promise<unknown>) => callback(tx),
  );

  return tx;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ttlHours = 24;
  mocks.isMercadoPagoEnabled.mockReturnValue(true);
  mocks.refreshMercadoPagoOrder.mockResolvedValue(undefined);
  mocks.restoreOrderStock.mockResolvedValue(undefined);
});

describe("expirePendingOrders", () => {
  it("cancels an overdue transfer order atomically and restores stock once", async () => {
    mockCandidates([
      {
        id: "ord_1010",
        paymentMethod: "transfer",
        createdAt: OVERDUE,
        paymentOrderId: null,
        paymentId: null,
        paymentStatus: null,
        paymentExpiresAt: null,
      },
    ]);
    const tx = mockOrderTransaction({
      id: "ord_1010",
      status: "pending",
      paymentMethod: "transfer",
      createdAt: OVERDUE,
    });

    const summary = await expirePendingOrders({
      actor: "system:reservation-expired",
      now: NOW,
    });

    expect(summary).toMatchObject({
      checked: 1,
      expired: 1,
      reconciledPaid: 0,
      skipped: 0,
      failed: 0,
      hasMore: false,
      expiredOrderIds: ["ord_1010"],
    });
    expect(mocks.refreshMercadoPagoOrder).not.toHaveBeenCalled();
    expect(tx.update).toHaveBeenCalledWith(orders);
    expect(mocks.restoreOrderStock).toHaveBeenCalledTimes(1);
    expect(mocks.restoreOrderStock).toHaveBeenCalledWith(tx, "ord_1010");
    expect(tx.insert).toHaveBeenCalledWith(orderStatusHistory);
    expect(tx.insert.mock.results[0].value.values).toHaveBeenCalledWith({
      orderId: "ord_1010",
      status: "cancelled",
      changedBy: "system:reservation-expired",
    });
  });

  it("reconciles Mercado Pago first and does not cancel an order confirmed as paid", async () => {
    mockCandidates([
      {
        id: "ord_1011",
        paymentMethod: "mercadopago",
        createdAt: OVERDUE,
        paymentOrderId: "ord_1011",
        paymentId: null,
        paymentStatus: "pending",
        paymentExpiresAt: EXPIRED_LINK,
      },
    ]);
    const tx = mockOrderTransaction(
      {
        id: "ord_1011",
        status: "paid",
        paymentMethod: "mercadopago",
        createdAt: OVERDUE,
      },
      {
        paymentId: "998877",
        status: "approved",
        expiresAt: EXPIRED_LINK,
      },
    );

    const summary = await expirePendingOrders({ now: NOW });

    expect(mocks.refreshMercadoPagoOrder).toHaveBeenCalledWith("ord_1011");
    expect(summary).toMatchObject({
      checked: 1,
      expired: 0,
      reconciledPaid: 1,
      skipped: 0,
      failed: 0,
      reconciledOrderIds: ["ord_1011"],
    });
    expect(tx.update).not.toHaveBeenCalled();
    expect(mocks.restoreOrderStock).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it("never cancels a Mercado Pago order when reconciliation fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.refreshMercadoPagoOrder.mockRejectedValueOnce(new Error("TIMEOUT"));
    mockCandidates([
      {
        id: "ord_1012",
        paymentMethod: "mercadopago",
        createdAt: OVERDUE,
        paymentOrderId: "ord_1012",
        paymentId: null,
        paymentStatus: "pending",
        paymentExpiresAt: EXPIRED_LINK,
      },
    ]);

    const summary = await expirePendingOrders({ now: NOW });

    expect(summary).toMatchObject({
      checked: 1,
      expired: 0,
      failed: 1,
      failedOrderIds: ["ord_1012"],
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.restoreOrderStock).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("skips a Mercado Pago order with saved preference when provider is disabled", async () => {
    mocks.isMercadoPagoEnabled.mockReturnValue(false);
    mockCandidates([
      {
        id: "ord_1013",
        paymentMethod: "mercadopago",
        createdAt: OVERDUE,
        paymentOrderId: "ord_1013",
        paymentId: null,
        paymentStatus: "pending",
        paymentExpiresAt: EXPIRED_LINK,
      },
    ]);

    const summary = await expirePendingOrders({ now: NOW });

    expect(summary).toMatchObject({
      checked: 1,
      expired: 0,
      skipped: 1,
      skippedDetails: [
        { orderId: "ord_1013", reason: "payment_provider_unavailable" },
      ],
    });
    expect(mocks.refreshMercadoPagoOrder).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("skips active links and in-progress Mercado Pago payments without cancelling", async () => {
    mockCandidates([
      {
        id: "ord_1014",
        paymentMethod: "mercadopago",
        createdAt: OVERDUE,
        paymentOrderId: "ord_1014",
        paymentId: null,
        paymentStatus: "pending",
        paymentExpiresAt: ACTIVE_LINK,
      },
      {
        id: "ord_1015",
        paymentMethod: "mercadopago",
        createdAt: OVERDUE,
        paymentOrderId: "ord_1015",
        paymentId: "555",
        paymentStatus: "in_process",
        paymentExpiresAt: EXPIRED_LINK,
      },
    ]);
    const tx = mockOrderTransaction(
      {
        id: "ord_1015",
        status: "pending",
        paymentMethod: "mercadopago",
        createdAt: OVERDUE,
      },
      {
        paymentId: "555",
        status: "in_process",
        expiresAt: EXPIRED_LINK,
      },
    );

    const summary = await expirePendingOrders({ now: NOW });

    expect(mocks.refreshMercadoPagoOrder).toHaveBeenCalledTimes(1);
    expect(mocks.refreshMercadoPagoOrder).toHaveBeenCalledWith("ord_1015");
    expect(summary).toMatchObject({
      checked: 2,
      expired: 0,
      skipped: 2,
      skippedDetails: [
        { orderId: "ord_1014", reason: "payment_link_active" },
        { orderId: "ord_1015", reason: "payment_in_progress" },
      ],
    });
    expect(tx.update).not.toHaveBeenCalled();
    expect(mocks.restoreOrderStock).not.toHaveBeenCalled();
  });

  it("is idempotent if another process already cancelled the order before the row lock", async () => {
    mockCandidates([
      {
        id: "ord_1016",
        paymentMethod: "cod",
        createdAt: OVERDUE,
        paymentOrderId: null,
        paymentId: null,
        paymentStatus: null,
        paymentExpiresAt: null,
      },
    ]);
    const tx = mockOrderTransaction({
      id: "ord_1016",
      status: "cancelled",
      paymentMethod: "cod",
      createdAt: OVERDUE,
    });

    const summary = await expirePendingOrders({ now: NOW });

    expect(summary).toMatchObject({
      checked: 1,
      expired: 0,
      skipped: 1,
      skippedDetails: [{ orderId: "ord_1016", reason: "not_pending" }],
    });
    expect(tx.update).not.toHaveBeenCalled();
    expect(mocks.restoreOrderStock).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it("caps batch size and reports hasMore when additional expired orders exist", async () => {
    mockCandidates([
      {
        id: "ord_1017",
        paymentMethod: "transfer",
        createdAt: OVERDUE,
        paymentOrderId: null,
        paymentId: null,
        paymentStatus: null,
        paymentExpiresAt: null,
      },
      {
        id: "ord_1018",
        paymentMethod: "transfer",
        createdAt: OVERDUE,
        paymentOrderId: null,
        paymentId: null,
        paymentStatus: null,
        paymentExpiresAt: null,
      },
    ]);
    mockOrderTransaction({
      id: "ord_1017",
      status: "pending",
      paymentMethod: "transfer",
      createdAt: OVERDUE,
    });

    const summary = await expirePendingOrders({ limit: 1, now: NOW });

    expect(summary.checked).toBe(1);
    expect(summary.expired).toBe(1);
    expect(summary.hasMore).toBe(true);
    expect(summary.expiredOrderIds).toEqual(["ord_1017"]);
  });
});
