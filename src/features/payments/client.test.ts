import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ create: vi.fn(), config: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./config", () => ({ getMercadoPagoConfig: mocks.config }));
vi.mock("mercadopago", () => ({
  MercadoPagoConfig: class {},
  Preference: class {
    create = mocks.create;
  },
  Payment: class {},
}));

import { createMercadoPagoPreference } from "./client";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config.mockReturnValue({
    accessToken: "test-token",
    webhookSecret: "test-secret",
    appUrl: "https://shop.example",
    liveMode: false,
  });
  mocks.create.mockResolvedValue({
    id: "pref-1",
    collector_id: 77,
    init_point:
      "https://www.mercadopago.com.pe/checkout/v1/redirect?pref_id=pref-1",
  });
});

describe("Checkout Pro preference", () => {
  it("charges the server total including discounts and shipping and uses signed return URLs", async () => {
    const result = await createMercadoPagoPreference({
      id: "ord_1001",
      number: 1001,
      totalCents: 5990,
      token: "signed-token",
    });
    expect(result.preferenceId).toBe("pref-1");
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          items: [
            expect.objectContaining({
              unit_price: 59.9,
              quantity: 1,
              currency_id: "PEN",
            }),
          ],
          external_reference: "ord_1001",
          notification_url:
            "https://shop.example/api/payments/mercadopago/webhook",
          back_urls: expect.objectContaining({
            success: expect.stringContaining("token=signed-token"),
          }),
        }),
        requestOptions: { idempotencyKey: "checkout-ord_1001" },
      }),
    );
  });

  it("refuses zero and noninteger amounts before making a request", async () => {
    for (const totalCents of [0, -1, 1.5, Number.NaN]) {
      await expect(
        createMercadoPagoPreference({
          id: "ord_1001",
          number: 1001,
          totalCents,
          token: "token",
        }),
      ).rejects.toThrow("INVALID_PAYMENT_AMOUNT");
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("rejects a missing configuration or an unexpected redirect host", async () => {
    mocks.create.mockResolvedValue({
      id: "pref-1",
      collector_id: 77,
      init_point: "https://attacker.example",
    });
    await expect(
      createMercadoPagoPreference({
        id: "ord_1001",
        number: 1001,
        totalCents: 100,
        token: "token",
      }),
    ).rejects.toThrow("INVALID_PAYMENT_PREFERENCE");
    mocks.config.mockReturnValue(null);
    await expect(
      createMercadoPagoPreference({
        id: "ord_1001",
        number: 1001,
        totalCents: 100,
        token: "token",
      }),
    ).rejects.toThrow("MERCADO_PAGO_NOT_CONFIGURED");
  });
});
