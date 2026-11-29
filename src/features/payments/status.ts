export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  pending: "Pago pendiente",
  in_process: "Pago en revisión",
  authorized: "Pago autorizado, pendiente de cobro",
  approved: "Pago aprobado",
  in_mediation: "Pago en disputa",
  rejected: "Pago rechazado",
  cancelled: "Pago cancelado",
  refunded: "Pago devuelto",
  charged_back: "Pago con contracargo",
};

export function paymentStatusMessage(status: string): string {
  if (status === "approved")
    return "Mercado Pago confirmó tu pago. Coordinaremos la entrega de tu pedido.";
  if (status === "rejected" || status === "cancelled")
    return "El pago no se completó. Puedes volver a intentarlo mientras el enlace esté vigente.";
  if (
    status === "refunded" ||
    status === "charged_back" ||
    status === "in_mediation"
  )
    return "El pago requiere seguimiento. Contáctanos para revisar tu pedido.";
  return "Tu pedido está guardado. Aún no tenemos la confirmación del pago; puedes actualizar su estado o continuar en Mercado Pago.";
}
