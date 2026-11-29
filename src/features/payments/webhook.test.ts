import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ reconcile: vi.fn(), config: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./config", () => ({ getMercadoPagoConfig: mocks.config }));
vi.mock("./reconcile", () => ({
  reconcileMercadoPagoPayment: mocks.reconcile,
}));
import { POST } from "@/app/api/payments/mercadopago/webhook/route";

function notification(signatureIsValid = true, topic = "payment") {
  const ts = "1795953600";
  const digest = createHmac("sha256", "webhook-test-secret")
    .update(`id:12345;request-id:test-request;ts:${ts};`)
    .digest("hex");
  return new Request(
    `https://shop.example/api/payments/mercadopago/webhook?data.id=12345&type=${topic}`,
    {
      method: "POST",
      headers: {
        "x-signature": `ts=${ts},v1=${signatureIsValid ? digest : "0".repeat(64)}`,
        "x-request-id": "test-request",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ type: topic, data: { id: "99999" } }),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config.mockReturnValue({ webhookSecret: "webhook-test-secret" });
  mocks.reconcile.mockResolvedValue({ status: "approved" });
});

describe("Mercado Pago webhook HTTP boundary", () => {
  it("verifies the official HMAC signature and only fetches the signed query ID", async () => {
    expect((await POST(notification())).status).toBe(200);
    expect(mocks.reconcile).toHaveBeenCalledWith("12345");
  });

  it("rejects forged signatures before making any payment or database request", async () => {
    expect((await POST(notification(false))).status).toBe(401);
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it("rejects notifications without the signed ID or request ID", async () => {
    expect(
      (
        await POST(
          new Request("https://shop.example/webhook", { method: "POST" }),
        )
      ).status,
    ).toBe(400);
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it("requests redelivery when verification or persistence fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.reconcile.mockRejectedValue(new Error("database unavailable"));
    expect((await POST(notification())).status).toBe(503);
    log.mockRestore();
  });

  it("acknowledges other topics without processing them and stays closed when disabled", async () => {
    expect((await POST(notification(true, "merchant_order"))).status).toBe(200);
    expect(mocks.reconcile).not.toHaveBeenCalled();
    mocks.config.mockReturnValue(null);
    expect((await POST(notification())).status).toBe(503);
  });
});
