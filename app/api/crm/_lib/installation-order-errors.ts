import { readQueryError } from "./onu-directory";

export const installationOrderPublicError = (error: unknown) => {
  const message = readQueryError(error, "No se pudo completar");
  if (
    message.includes("crm_installation_orders") ||
    message.includes("crm_installation_order_media") ||
    message.includes("schema cache")
  ) {
    return "Faltan las tablas de instalaciones en la base de datos. Aplica el esquema de órdenes de instalación y recarga.";
  }
  return message;
};
