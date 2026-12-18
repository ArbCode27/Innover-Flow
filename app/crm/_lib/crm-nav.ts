import type { LucideIcon } from "lucide-react";
import {
  Activity,
  AlertTriangle,
  Bot,
  Cable,
  ChartNoAxesCombined,
  Gauge,
  HardHat,
  Headphones,
  History,
  Inbox,
  MessageSquareQuote,
  Settings2,
  Store,
  Tags,
  Ticket,
  Users,
  Wallet,
} from "lucide-react";
import type { CrmView } from "./types";

export const CRM_NAV_ICONS: Record<CrmView, LucideIcon> = {
  dashboard: ChartNoAxesCombined,
  usage: Gauge,
  conversations: Headphones,
  "my-conversations": Inbox,
  history: History,
  "quick-replies": MessageSquareQuote,
  clients: Users,
  franchises: Store,
  payments: Wallet,
  tickets: Ticket,
  installations: Cable,
  technicians: HardHat,
  notifications: Activity,
  incidents: AlertTriangle,
  labels: Tags,
  agents: Bot,
  settings: Settings2,
};

export const CRM_NAV_GROUPS: Array<{
  id: string;
  label: string;
  views: CrmView[];
}> = [
  {
    id: "ops",
    label: "Operación",
    views: ["dashboard", "conversations", "my-conversations", "history"],
  },
  {
    id: "clients",
    label: "Clientes",
    views: ["clients", "payments", "franchises"],
  },
  {
    id: "field",
    label: "Campo",
    views: ["tickets", "installations", "technicians"],
  },
  {
    id: "network",
    label: "Red",
    views: ["notifications", "incidents"],
  },
  {
    id: "system",
    label: "Sistema",
    views: ["usage", "quick-replies", "labels", "agents", "settings"],
  },
];

export const CRM_VIEW_HINTS: Record<CrmView, string> = {
  dashboard: "Métricas de oficina y campo",
  usage: "Créditos y consumo del plan",
  conversations: "Bandeja de atención",
  "my-conversations": "Chats asignados a ti",
  history: "Conversaciones anteriores",
  "quick-replies": "Plantillas de respuesta",
  clients: "Directorio de suscriptores",
  franchises: "Sedes y organizaciones hijas",
  payments: "Cobranza y comprobantes",
  tickets: "Visitas y órdenes de campo",
  installations: "Órdenes de instalación",
  technicians: "Equipo técnico",
  notifications: "Monitoreo de red",
  incidents: "Anomalías activas",
  labels: "Etiquetas de conversación",
  agents: "Asesores y bots",
  settings: "Organización y apariencia",
};
