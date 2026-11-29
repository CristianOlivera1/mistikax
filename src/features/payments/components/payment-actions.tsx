"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  refreshMercadoPagoOrderAction,
  resumeMercadoPagoCheckoutAction,
} from "../actions";

type PaymentActionsProps = {
  orderId: string;
  number: number;
  token: string;
  canPay: boolean;
};

export function PaymentActions({
  orderId,
  number,
  token,
  canPay,
}: PaymentActionsProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");

  function run(pay: boolean) {
    setMessage("");
    startTransition(async () => {
      try {
        if (pay) {
          const result = await resumeMercadoPagoCheckoutAction(
            orderId,
            number,
            token,
          );
          if (result.status === "error") return setMessage(result.message);
          if (result.url) return window.location.assign(result.url);
        } else {
          const result = await refreshMercadoPagoOrderAction(
            orderId,
            number,
            token,
          );
          if (result.status === "error") return setMessage(result.message);
        }
        router.refresh();
      } catch {
        setMessage(
          "No pudimos conectar. Vuelve a intentarlo en unos momentos.",
        );
      }
    });
  }

  return (
    <div className="mt-6 space-y-3">
      <div className="flex flex-wrap gap-3">
        {canPay ? (
          <Button
            type="button"
            disabled={pending}
            onClick={() => run(true)}
            className="rounded-none"
            data-mp-checkout-cta="checkout-pro"
          >
            {pending ? "Conectando…" : "Pagar con Mercado Pago"}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => run(false)}
          className="rounded-none"
        >
          {pending ? "Consultando…" : "Actualizar estado del pago"}
        </Button>
      </div>
      {message ? (
        <p role="alert" className="text-error text-sm">
          {message}
        </p>
      ) : null}
    </div>
  );
}
