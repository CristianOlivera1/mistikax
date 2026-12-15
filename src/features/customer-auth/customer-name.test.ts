import { describe, expect, it } from "vitest";
import { resolveCustomerName } from "./customer-name";

describe("resolveCustomerName", () => {
  it("uses a saved profile name before provider metadata", () => {
    expect(
      resolveCustomerName(
        "Ana Pérez",
        { full_name: "Ana P." },
        "ana@example.com",
      ),
    ).toBe("Ana Pérez");
  });

  it("uses Google name metadata when the profile is empty or contains the email", () => {
    expect(
      resolveCustomerName("", { name: "Ana Pérez" }, "ana@example.com"),
    ).toBe("Ana Pérez");
    expect(
      resolveCustomerName(
        "ana@example.com",
        { given_name: "Ana", family_name: "Pérez" },
        "ana@example.com",
      ),
    ).toBe("Ana Pérez");
  });

  it("does not use the email as the customer name when no name is available", () => {
    expect(resolveCustomerName("ana@example.com", {}, "ana@example.com")).toBe(
      "",
    );
  });
});
