"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Icon } from "@/components/icons/icon";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { expirePendingOrdersAction } from "../actions";

type ExpireOrdersBannerProps = {
  expiredCount: number;
  ttlHours: number;
};

export function ExpireOrdersBanner({
  expiredCount,
  ttlHours,
}: ExpireOrdersBannerProps) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  if (expiredCount <= 0) return null;

  function handleExpire() {
    startTransition(async () => {
      const result = await expirePendingOrdersAction();

      if (result.status === "error") {
        toast.error(result.message);
        return;
      }

      const { summary } = result;
      const parts: string[] = [];

      if (summary.expired > 0) {
        parts.push(
          summary.expired === 1
            ? "1 reserva vencida liberada"
            : `${summary.expired} reservas vencidas liberadas`,
        );
      }

      if (summary.reconciledPaid > 0) {
        parts.push(
          summary.reconciledPaid === 1
            ? "1 pedido confirmado como pagado en Mercado Pago"
            : `${summary.reconciledPaid} pedidos confirmados como pagados en Mercado Pago`,
        );
      }

      if (summary.skipped > 0) {
        parts.push(
          summary.skipped === 1
            ? "1 omitido (pago en curso o no elegible)"
            : `${summary.skipped} omitidos (pagos en curso o no elegibles)`,
        );
      }

      if (summary.failed > 0) {
        parts.push(
          summary.failed === 1
            ? "1 pendiente de reintento por error al conciliar"
            : `${summary.failed} pendientes de reintento por error al conciliar`,
        );
      }

      if (summary.hasMore) {
        parts.push("quedan más pedidos vencidos por procesar");
      }

      const message =
        parts.length > 0
          ? `${parts.join(". ")}.`
          : "No hubo reservas elegibles para liberar.";

      if (summary.failed > 0 && summary.expired === 0) {
        toast.error(message);
      } else {
        toast.success(message);
      }

      setConfirmOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <Alert className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <Icon
            icon="lucide:circle-alert"
            width={16}
            height={16}
            aria-hidden="true"
            className="text-muted-foreground mt-0.5 shrink-0"
          />
          <div>
            <AlertTitle>
              {expiredCount === 1
                ? "1 pedido pendiente superó el plazo de reserva"
                : `${expiredCount} pedidos pendientes superaron el plazo de reserva`}
            </AlertTitle>
            <AlertDescription>
              Llevan más de {ttlHours} horas sin confirmarse. Antes de cancelar
              y restaurar el stock, se concilian los cobros de Mercado Pago para
              no anular pagos aprobados ni en curso.
            </AlertDescription>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isPending}
          onClick={() => setConfirmOpen(true)}
          className="shrink-0 self-start sm:self-center"
        >
          <Icon
            icon="lucide:rotate-ccw"
            width={14}
            height={14}
            aria-hidden="true"
          />
          {isPending ? "Procesando..." : "Liberar reservas vencidas"}
        </Button>
      </Alert>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Liberar reservas vencidas"
        description={`Se revisarán los pedidos pendientes con más de ${ttlHours} horas. Los pagos de Mercado Pago se conciliarán primero; solo se cancelarán los no pagados y su stock se restaurará una sola vez.`}
        confirmLabel="Liberar reservas"
        tone="danger"
        confirmDisabled={isPending}
        onConfirm={handleExpire}
      />
    </>
  );
}
