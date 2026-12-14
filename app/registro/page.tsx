import type { Metadata } from "next";
import { Suspense } from "react";
import { RegistroWizard } from "./registro-wizard";

export const metadata: Metadata = {
  title: "Registrar organización",
  description: "Solicita el CRM, adjunta el comprobante y recibe el acceso cuando Innover apruebe el pago.",
};

export default function RegistroPage() {
  return (
    <Suspense fallback={<main className="min-h-svh bg-background p-8 text-sm text-muted-foreground">Cargando registro…</main>}>
      <RegistroWizard />
    </Suspense>
  );
}
