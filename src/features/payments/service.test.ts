import { describe, expect, it } from "vitest";
import {
  canApplyPaymentUpdate,
  isMercadoPagoCheckoutUrl,
  isPublicHttpsUrl,
  mercadoPagoPaymentSchema,
  paidOrderStatus,
  paymentMatchesOrder,
} from "./service";

const payment = mercadoPagoPaymentSchema.parse({
  id: 12345,
  external_reference: "ord_1001",
  status: "approved",
  currency_id: "PEN",
  transaction_amount: 59.9,
  collector_id: 77,
  live_mode: false,
  date_last_updated: "2026-11-29T12:00:00Z",
});
const order = { id: "ord_1001", totalCents: 5990 };

describe("payment verification", () => {
  it("matches the stored total, currency, seller, order and expected credential mode", () => {
    expect(paymentMatchesOrder(payment, order, "77", false)).toBe(true);
    for (const changed of [
      { ...payment, transaction_amount: 1 },
      { ...payment, currency_id: "USD" },
      { ...payment, external_reference: "ord_9999" },
      { ...payment, collector_id: "88" },
      { ...payment, live_mode: true },
    ])
      expect(paymentMatchesOrder(changed, order, "77", false)).toBe(false);
  });

  it("does not round a different amount into the expected total", () => {
    expect(
      paymentMatchesOrder(
        { ...payment, transaction_amount: 59.904 },
        order,
        "77",
        false,
      ),
    ).toBe(false);
  });

  it("never moves a cancelled or fulfilled order back to paid", () => {
    expect(paidOrderStatus("pending", "approved")).toBe("paid");
    expect(paidOrderStatus("pending", "rejected")).toBe("pending");
    for (const status of [
      "paid",
      "shipped",
      "delivered",
      "cancelled",
    ] as const) {
      expect(paidOrderStatus(status, "approved")).toBe(status);
    }
  });

  it("does not replace an approved payment with another attempt or a late rejection", () => {
    const current = {
      paymentId: "12345",
      status: "approved",
      providerUpdatedAt: null,
    };
    expect(canApplyPaymentUpdate(current, { ...payment, id: "54321" })).toBe(
      false,
    );
    expect(
      canApplyPaymentUpdate(current, { ...payment, status: "rejected" }),
    ).toBe(false);
    expect(
      canApplyPaymentUpdate(current, { ...payment, status: "refunded" }),
    ).toBe(true);
  });

  it("ignores stale provider snapshots and never resurrects refunded payments", () => {
    expect(
      canApplyPaymentUpdate(
        {
          paymentId: "12345",
          status: "pending",
          providerUpdatedAt: new Date("2026-11-29T13:00:00Z"),
        },
        payment,
      ),
    ).toBe(false);
    expect(
      canApplyPaymentUpdate(
        { paymentId: "12345", status: "refunded", providerUpdatedAt: null },
        payment,
      ),
    ).toBe(false);
  });

  it("accepts a delayed approval from another attempt even after a newer rejection", () => {
    expect(
      canApplyPaymentUpdate(
        {
          paymentId: "54321",
          status: "rejected",
          providerUpdatedAt: new Date("2026-11-29T13:00:00Z"),
        },
        payment,
      ),
    ).toBe(true);
  });
});

describe("checkout URLs", () => {
  it("requires a public HTTPS origin for return URLs", () => {
    expect(isPublicHttpsUrl("https://mistikax.example")).toBe(true);
    for (const url of [
      "http://localhost:3000",
      "https://localhost",
      "https://127.0.0.1",
      "https://[::1]",
      "bad-url",
      "https://user:password@example.com",
    ]) {
      expect(isPublicHttpsUrl(url)).toBe(false);
    }
  });

  it("only redirects to the Peruvian Mercado Pago checkout", () => {
    expect(
      isMercadoPagoCheckoutUrl(
        "https://www.mercadopago.com.pe/checkout/v1/redirect?pref_id=123",
      ),
    ).toBe(true);
    for (const url of [
      "https://www.mercadopago.com.pe.attacker.test/",
      "javascript:alert(1)",
      "https://attacker.test",
      "http://www.mercadopago.com.pe/",
    ]) {
      expect(isMercadoPagoCheckoutUrl(url)).toBe(false);
    }
  });
});
