import type { Metadata } from "next";
import { Suspense } from "react";
import { RegistroWizard } from "./registro-wizard";

export const metadata: Metadata = {
  title: "Registrar organización",
  description: "Solicita el CRM, adjunta el comprobante y recibe el acceso cuando Innover apruebe el pago.",
};

export default function RegistroPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-svh bg-[#eef0f4] px-3 py-3 sm:px-6 sm:py-6 dark:bg-[#09080d]">
          <div className="mx-auto flex min-h-[calc(100svh_-_1.5rem)] max-w-6xl flex-col overflow-hidden rounded-[28px] border border-slate-200/80 bg-white sm:min-h-[calc(100svh_-_3rem)] dark:border-white/10 dark:bg-[#120f18]">
            <div className="h-16 animate-pulse border-b border-slate-200/80 bg-slate-50 dark:border-white/10 dark:bg-white/[0.03]" />
            <div className="flex flex-1">
              <div className="hidden w-72 border-r border-slate-200/80 bg-slate-50 lg:block dark:border-white/10 dark:bg-white/[0.02]" />
              <div className="flex-1 bg-[#f6f7f9] p-6 dark:bg-[#0d0b13]">
                <p className="text-sm text-slate-500">Cargando registro…</p>
              </div>
            </div>
          </div>
        </main>
      }
    >
      <RegistroWizard />
    </Suspense>
  );
}
