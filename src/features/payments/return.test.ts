import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ verify: vi.fn(), reconcile: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/features/checkout/token", () => ({
  verifyOrderToken: mocks.verify,
}));
vi.mock("./config", () => ({
  getMercadoPagoConfig: () => ({ appUrl: "https://shop.example" }),
}));
vi.mock("./reconcile", () => ({
  reconcileMercadoPagoPayment: mocks.reconcile,
}));
import { GET } from "@/app/api/payments/mercadopago/return/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verify.mockReturnValue(true);
  mocks.reconcile.mockResolvedValue({ status: "approved" });
});

describe("Checkout Pro return HTTP boundary", () => {
  it("requires a signed order link before consulting a payment", async () => {
    mocks.verify.mockReturnValue(false);
    const response = await GET(
      new Request(
        "https://shop.example/return?order=ord_1001&number=1001&token=forged&payment_id=12345",
      ),
    );
    expect(response.status).toBe(400);
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it("verifies the payment against the expected order instead of trusting status=approved", async () => {
    const response = await GET(
      new Request(
        "https://shop.example/return?order=ord_1001&number=1001&token=signed-token&payment_id=12345&status=approved",
      ),
    );
    expect(mocks.reconcile).toHaveBeenCalledWith("12345", "ord_1001");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "https://shop.example/checkout/success?order=ord_1001&number=1001&token=signed-token",
    );
  });

  it("does not accept a forged approval without a payment ID", async () => {
    const response = await GET(
      new Request(
        "https://shop.example/return?order=ord_1001&number=1001&token=signed-token&status=approved",
      ),
    );
    expect(response.status).toBe(303);
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it("keeps the confirmation page available if the provider cannot verify the payment", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.reconcile.mockRejectedValue(new Error("provider unavailable"));
    const response = await GET(
      new Request(
        "https://shop.example/return?order=ord_1001&number=1001&token=signed-token&payment_id=12345",
      ),
    );
    expect(response.status).toBe(303);
    log.mockRestore();
  });
});
