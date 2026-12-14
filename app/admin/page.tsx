import type { Metadata } from "next";
import { AdminConsole } from "./admin-console";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Consola Innover",
  description: "Organizaciones, consumo y validación de pagos del plan del CRM.",
};

export default function AdminPage() {
  return <AdminConsole />;
}
