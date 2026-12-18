"use client";

import { useEffect } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { CRM_NAV_ICONS, CRM_VIEW_HINTS } from "../../_lib/crm-nav";
import { CRM_NAV_ITEMS } from "../../_lib/constants";
import type { Client, Conversation, CrmView } from "../../_lib/types";

interface CrmCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  allowedViews: CrmView[];
  clients: Client[];
  conversations: Conversation[];
  onSelectView: (view: CrmView) => void;
  onOpenConversation: (conversationId: number) => void;
}

export const CrmCommandPalette = ({
  open,
  onOpenChange,
  allowedViews,
  clients,
  conversations,
  onSelectView,
  onOpenConversation,
}: CrmCommandPaletteProps) => {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onOpenChange, open]);

  const navItems = CRM_NAV_ITEMS.filter((item) => allowedViews.includes(item.id));
  const clientResults = clients.slice(0, 40);
  const conversationResults = conversations.slice(0, 40);

  const handleSelectView = (view: CrmView) => {
    onSelectView(view);
    onOpenChange(false);
  };

  const handleOpenConversation = (conversationId: number) => {
    onOpenConversation(conversationId);
    onOpenChange(false);
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Buscar en el CRM"
      description="Navega a una vista, un cliente o una conversación"
      className="rounded-2xl">
      <CommandInput placeholder="Buscar vistas, clientes o conversaciones..." />
      <CommandList>
        <CommandEmpty>No hay resultados para esa búsqueda.</CommandEmpty>
        <CommandGroup heading="Vistas">
          {navItems.map((item) => {
            const Icon = CRM_NAV_ICONS[item.id];
            return (
              <CommandItem
                key={item.id}
                value={`${item.label} ${CRM_VIEW_HINTS[item.id]}`}
                onSelect={() => handleSelectView(item.id)}>
                <Icon className="size-4" aria-hidden="true" />
                <span>{item.label}</span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {CRM_VIEW_HINTS[item.id]}
                </span>
              </CommandItem>
            );
          })}
        </CommandGroup>
        {clientResults.length ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Clientes">
              {clientResults.map((client) => (
                <CommandItem
                  key={client.id}
                  value={`${client.name} ${client.phone || ""} ${client.cedula || ""}`}
                  onSelect={() => handleSelectView("clients")}>
                  <span className="truncate">{client.name}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {client.phone || "Sin teléfono"}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}
        {conversationResults.length ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Conversaciones">
              {conversationResults.map((conversation) => (
                <CommandItem
                  key={conversation.id}
                  value={`${conversation.preview || ""} ${conversation.customer_phone || ""} ${conversation.id}`}
                  onSelect={() => handleOpenConversation(conversation.id)}>
                  <span className="truncate">
                    {conversation.preview || `Conversación #${conversation.id}`}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}
      </CommandList>
    </CommandDialog>
  );
};
