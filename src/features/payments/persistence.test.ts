import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  createPreference: vi.fn(),
  fetchPayment: vi.fn(),
  verifyToken: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: { transaction: mocks.transaction } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/features/checkout/token", () => ({
  verifyOrderToken: mocks.verifyToken,
}));
vi.mock("./config", () => ({ isMercadoPagoEnabled: () => true }));
vi.mock("./client", () => ({
  createMercadoPagoPreference: mocks.createPreference,
  mercadoPagoClients: () => ({
    config: { liveMode: false },
    payment: { get: mocks.fetchPayment },
  }),
}));

import { orderPayments, orders, orderStatusHistory } from "@/db/schema";
import { getMercadoPagoCheckout } from "./checkout";
import { reconcileMercadoPagoPayment } from "./reconcile";

const order = {
  id: "ord_1001",
  number: 1001,
  totalCents: 5990,
  status: "pending",
  paymentMethod: "mercadopago",
};
const stored = {
  orderId: "ord_1001",
  collectorId: "77",
  preferenceId: "pref-1",
  checkoutUrl:
    "https://www.mercadopago.com.pe/checkout/v1/redirect?pref_id=pref-1",
  expiresAt: new Date("2099-01-01"),
  status: "pending",
  paymentId: null,
  providerUpdatedAt: null,
};

function selectRows(rows: unknown[]) {
  const result = Object.assign(Promise.resolve(rows), {
    for: vi.fn().mockResolvedValue(rows),
  });
  return { from: () => ({ where: () => ({ limit: () => result }) }) };
}

function transactionRows(orderRow: unknown, paymentRow: unknown) {
  const tx = {
    select: vi
      .fn()
      .mockReturnValueOnce(selectRows(orderRow ? [orderRow] : []))
      .mockReturnValueOnce(selectRows(paymentRow ? [paymentRow] : [])),
    update: vi
      .fn()
      .mockReturnValue({
        set: vi
          .fn()
          .mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }),
      }),
    insert: vi
      .fn()
      .mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) }),
  };
  mocks.transaction.mockImplementation(
    (callback: (db: typeof tx) => Promise<unknown>) => callback(tx),
  );
  return tx;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyToken.mockReturnValue(true);
  mocks.createPreference.mockResolvedValue({
    preferenceId: "pref-1",
    collectorId: "77",
    checkoutUrl: stored.checkoutUrl,
    expiresAt: stored.expiresAt,
  });
  mocks.fetchPayment.mockResolvedValue({
    id: 12345,
    external_reference: "ord_1001",
    status: "approved",
    currency_id: "PEN",
    transaction_amount: 59.9,
    collector_id: 77,
    live_mode: false,
    date_last_updated: "2026-11-29T12:00:00Z",
  });
});

describe("durable checkout and reconciliation", () => {
  it("reuses a saved preference on retry without making a new API request", async () => {
    transactionRows(order, stored);
    expect(await getMercadoPagoCheckout(order.id, order.number, "token")).toBe(
      stored.checkoutUrl,
    );
    expect(mocks.createPreference).not.toHaveBeenCalled();
  });

  it("persists the preference before returning its checkout URL", async () => {
    const tx = transactionRows(order, null);
    expect(await getMercadoPagoCheckout(order.id, order.number, "token")).toBe(
      stored.checkoutUrl,
    );
    expect(tx.insert).toHaveBeenCalledWith(orderPayments);
    expect(tx.insert.mock.results[0].value.values).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: order.id, preferenceId: "pref-1" }),
    );
  });

  it("cannot create a preference for an unauthorized, cancelled or expired order", async () => {
    mocks.verifyToken.mockReturnValueOnce(false);
    await expect(
      getMercadoPagoCheckout(order.id, order.number, "bad-token"),
    ).rejects.toThrow("INVALID_ORDER_TOKEN");
    expect(mocks.transaction).not.toHaveBeenCalled();
    transactionRows({ ...order, status: "cancelled" }, stored);
    expect(
      await getMercadoPagoCheckout(order.id, order.number, "token"),
    ).toBeNull();
    transactionRows(order, { ...stored, expiresAt: new Date("2020-01-01") });
    await expect(
      getMercadoPagoCheckout(order.id, order.number, "token"),
    ).rejects.toThrow("PAYMENT_LINK_EXPIRED");
    transactionRows(
      { ...order, createdAt: new Date("2020-01-01") },
      null,
    );
    await expect(
      getMercadoPagoCheckout(order.id, order.number, "token"),
    ).rejects.toThrow("PAYMENT_LINK_EXPIRED");
    expect(mocks.createPreference).not.toHaveBeenCalled();
  });

  it("atomically confirms payment and writes one order history event", async () => {
    const tx = transactionRows(order, stored);
    await reconcileMercadoPagoPayment("12345", order.id);
    expect(tx.update).toHaveBeenCalledWith(orderPayments);
    expect(tx.update).toHaveBeenCalledWith(orders);
    expect(tx.insert).toHaveBeenCalledWith(orderStatusHistory);
    expect(tx.insert.mock.results[0].value.values).toHaveBeenCalledWith({
      orderId: order.id,
      status: "paid",
      changedBy: "mercadopago:12345",
    });
  });

  it("does not duplicate the paid transition when a notification is redelivered", async () => {
    const tx = transactionRows(
      { ...order, status: "paid" },
      { ...stored, status: "approved", paymentId: "12345" },
    );
    await reconcileMercadoPagoPayment("12345");
    expect(tx.update).toHaveBeenCalledTimes(1);
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it("never confirms a different amount or another order from a return URL", async () => {
    const tx = transactionRows({ ...order, totalCents: 100 }, stored);
    await expect(reconcileMercadoPagoPayment("12345")).rejects.toThrow(
      "PAYMENT_DETAILS_MISMATCH",
    );
    expect(tx.update).not.toHaveBeenCalled();
    await expect(
      reconcileMercadoPagoPayment("12345", "ord_9999"),
    ).rejects.toThrow("PAYMENT_ORDER_MISMATCH");
  });

  it("records a late approved payment without resurrecting a cancelled order or touching stock", async () => {
    const tx = transactionRows({ ...order, status: "cancelled" }, stored);
    await reconcileMercadoPagoPayment("12345");
    expect(tx.update).toHaveBeenCalledTimes(1);
    expect(tx.update).toHaveBeenCalledWith(orderPayments);
    expect(tx.insert).not.toHaveBeenCalled();
  });
});
