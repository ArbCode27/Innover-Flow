"use client";

import { useEffect, useMemo, useState } from "react";
import { CRM_SURFACES } from "../../_lib/crm-theme";
import { LoadingState } from "../shared/loading-state";
import { CrmLogin } from "../auth/crm-login";
import { useCrmAuth } from "../../_hooks/use-crm-auth";
import { useCrmData } from "../../_hooks/use-crm-data";
import type { Agent, CrmView } from "../../_lib/types";
import {
  getAllowedViews,
  getDefaultViewForAgent,
  isViewAllowed,
} from "../../_lib/crm-permissions";
import { AgentsView } from "../agents/agents-view";
import { ClientsView } from "../clients/clients-view";
import { MyConversationsView } from "../conversations/my-conversations-view";
import { ConversationsView } from "../conversations/conversations-view";
import { HistoryView } from "../history/history-view";
import { LabelsView } from "../labels/labels-view";
import { QuickRepliesView } from "../quick-replies/quick-replies-view";
import { SettingsView } from "../settings/settings-view";
import { PaymentsView } from "../payments/payments-view";
import { TechniciansView } from "../technicians/technicians-view";
import { FranchisesView } from "../franchises/franchises-view";
import { FieldTicketsView } from "../tickets/field-tickets-view";
import { InstallationsView } from "../installations/installations-view";
import { useFieldTickets } from "../../_hooks/use-field-tickets";
import { useInstallationOrders } from "../../_hooks/use-installation-orders";
import {
  isOpenFieldTicketStatus,
  resolveTicketConversationId,
} from "@/lib/field-tickets";
import { DashboardView } from "../dashboard/dashboard-view";
import { UsageView } from "../billing/usage-view";
import { IncidentsView } from "../incidents/incidents-view";
import { NotificationsView } from "../notifications/notifications-view";
import { FranchiseScopeBar } from "./franchise-scope-bar";
import { CrmAppearanceHydrator } from "./crm-appearance-hydrator";
import { CrmMobileNav, CrmSidebar } from "./crm-sidebar";
import { CrmHeader } from "./crm-header";
import { CrmCommandPalette } from "./crm-command-palette";
import { CrmPage } from "../shared/crm-motion";
import { TooltipProvider } from "@/components/ui/tooltip";
import { parseCrmAccentId, type CrmAccentId, type CrmColorMode } from "../../_lib/crm-accents";

export const CrmShell = () => {
  const [activeView, setActiveView] = useState<CrmView>("dashboard");
  const auth = useCrmAuth();
  const crm = useCrmData(auth.agent);
  const [franchiseId, setFranchiseId] = useState("all");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  useEffect(() => {
    const stored = window.localStorage.getItem("crm-sidebar-collapsed");
    if (stored === "1") setIsSidebarCollapsed(true);
  }, []);
  const selectedFranchiseId =
    crm.scope?.isRoot && crm.scope.franchises.some((item) => item.id === franchiseId)
      ? franchiseId
      : "all";
  const franchiseQuery = selectedFranchiseId === "all" ? undefined : selectedFranchiseId;
  const scopedClients = useMemo(
    () =>
      franchiseQuery
        ? crm.clients.filter((client) => client.organization_id === franchiseQuery)
        : crm.clients,
    [crm.clients, franchiseQuery],
  );
  const scopedTickets = useMemo(
    () =>
      franchiseQuery
        ? crm.tickets.filter((ticket) => ticket.organization_id === franchiseQuery)
        : crm.tickets,
    [crm.tickets, franchiseQuery],
  );
  const scopedConversations = useMemo(
    () =>
      franchiseQuery
        ? crm.conversations.filter((conversation) => conversation.organization_id === franchiseQuery)
        : crm.conversations,
    [crm.conversations, franchiseQuery],
  );
  const scopedFilteredConversations = useMemo(
    () =>
      franchiseQuery
        ? crm.filteredConversations.filter((conversation) => conversation.organization_id === franchiseQuery)
        : crm.filteredConversations,
    [crm.filteredConversations, franchiseQuery],
  );
  const scopedMyAssigned = useMemo(
    () =>
      franchiseQuery
        ? crm.myAssignedConversations.filter((conversation) => conversation.organization_id === franchiseQuery)
        : crm.myAssignedConversations,
    [crm.myAssignedConversations, franchiseQuery],
  );
  const scopedFilteredMyAssigned = useMemo(
    () =>
      franchiseQuery
        ? crm.filteredMyAssignedConversations.filter(
            (conversation) => conversation.organization_id === franchiseQuery,
          )
        : crm.filteredMyAssignedConversations,
    [crm.filteredMyAssignedConversations, franchiseQuery],
  );
  const fieldTickets = useFieldTickets(
    Boolean(auth.agent),
    auth.agent?.organization_id,
    franchiseQuery,
  );
  const installationOrders = useInstallationOrders(
    Boolean(auth.agent),
    auth.agent?.organization_id,
    franchiseQuery,
  );
  const openTicketConversationIds = useMemo(() => {
    const ids = new Set<number>();
    for (const ticket of fieldTickets.tickets) {
      if (!isOpenFieldTicketStatus(ticket.status)) continue;
      const conversationId = resolveTicketConversationId(
        ticket,
        crm.conversations,
      );
      if (conversationId) ids.add(conversationId);
    }
    return ids;
  }, [fieldTickets.tickets, crm.conversations]);

  useEffect(() => {
    if (!auth.agent) return;
    if (!isViewAllowed(activeView, auth.agent, auth.organizationRole)) {
      setActiveView(getDefaultViewForAgent(auth.agent, auth.organizationRole));
    }
  }, [activeView, auth.agent, auth.organizationRole]);

  if (auth.isLoading) {
    return (
      <main className={`flex h-full items-center justify-center ${CRM_SURFACES.page}`}>
        <LoadingState label="Preparando CRM..." />
      </main>
    );
  }

  if (!auth.agent) {
    return (
      <CrmLogin
        isSubmitting={auth.isSubmitting}
        onLogin={auth.login}
        onRegister={auth.register}
      />
    );
  }

  const handleSelectView = (view: CrmView) => {
    if (!isViewAllowed(view, auth.agent, auth.organizationRole)) return;
    setActiveView(view);
  };
  const handleOpenTicketChat = (conversationId: number) => {
    setActiveView("conversations");
    void crm.selectConversation(conversationId);
  };
  const handleUpdateAppearance = async (patch: {
    ui_accent?: CrmAccentId;
    ui_mode?: CrmColorMode;
    office_ui_accent?: CrmAccentId;
  }) => {
    const result = await crm.updateAppearance(patch);
    if (!result) return null;
    const latestAgent = auth.agent;
    if (!latestAgent) return result;
    const nextAgent: Agent = {
      ...latestAgent,
      ui_accent: result.ui_accent ?? latestAgent.ui_accent,
      ui_mode: result.ui_mode ?? latestAgent.ui_mode,
    };
    auth.replaceAgent(nextAgent);
    return result;
  };
  const isConversationView =
    activeView === "conversations" || activeView === "my-conversations";
  const shouldHideMobileNav =
    isConversationView && crm.selectedConversationId !== null;
  const unreadCount = scopedConversations.reduce(
    (total, conversation) => total + (conversation.unread || 0),
    0,
  );
  const allowedViews = getAllowedViews(auth.agent, auth.organizationRole);
  const handleToggleSidebar = () => {
    setIsSidebarCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem("crm-sidebar-collapsed", next ? "1" : "0");
      return next;
    });
  };
  const handleOpenConversation = (conversationId: number) => {
    setActiveView("conversations");
    void crm.selectConversation(conversationId);
  };

  return (
    <TooltipProvider>
    <main className={`flex h-full gap-2 overflow-hidden p-2 md:gap-3 md:p-3 ${CRM_SURFACES.page}`}>
      <CrmAppearanceHydrator
        agent={auth.agent}
        officeAccent={parseCrmAccentId(crm.settings.ui_accent)}
      />
      <CrmSidebar
        agent={auth.agent}
        organization={auth.organization}
        organizations={auth.organizations}
        organizationRole={auth.organizationRole}
        agents={crm.agents}
        activeView={activeView}
        myAssignedCount={crm.myActiveAssignedCount}
        collapsed={isSidebarCollapsed}
        onToggleCollapsed={handleToggleSidebar}
        onSelectView={handleSelectView}
        onToggleStatus={auth.updateStatus}
        onLogout={auth.logout}
        onSwitchOrganization={auth.switchOrganization}
        onCreateOrganization={auth.createOrganization}
      />
      <div
        className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${
          shouldHideMobileNav ? "pb-0" : "pb-24"
        } md:pb-0`}>
        <CrmHeader
          agent={auth.agent}
          organization={auth.organization}
          activeView={activeView}
          unreadCount={unreadCount}
          assignedCount={crm.myActiveAssignedCount}
          hiddenOnMobile={shouldHideMobileNav}
          onOpenSearch={() => setIsSearchOpen(true)}
          onOpenNotifications={() =>
            handleSelectView(
              isViewAllowed("notifications", auth.agent, auth.organizationRole)
                ? "notifications"
                : getDefaultViewForAgent(auth.agent, auth.organizationRole),
            )
          }
        />
        {crm.scope?.isRoot && crm.scope.franchises.length ? (
          <FranchiseScopeBar
            franchises={crm.scope.franchises}
            value={selectedFranchiseId}
            onChange={setFranchiseId}
          />
        ) : null}
        {crm.isLoading ? (
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
            <LoadingState label="Conectando con Supabase..." />
          </div>
        ) : (
          <CrmPage key={activeView} className="overflow-hidden">
            {activeView === "usage" && isViewAllowed("usage", auth.agent, auth.organizationRole) ? (
              <UsageView canManage={auth.organizationRole === "owner" || auth.organizationRole === "admin"} />
            ) : null}
            {activeView === "dashboard" && isViewAllowed("dashboard", auth.agent, auth.organizationRole) ? (
              <DashboardView
                organization={auth.organization}
                franchiseOrganizationId={franchiseQuery}
              />
            ) : null}
            {activeView === "conversations" && isViewAllowed("conversations", auth.agent, auth.organizationRole) ? (
              <ConversationsView
                currentAgent={auth.agent}
                conversations={scopedConversations}
                filteredConversations={scopedFilteredConversations}
                clientsById={crm.clientsById}
                labelsById={crm.labelsById}
                labels={crm.labels}
                agents={crm.agents}
                ticketsByClientId={crm.ticketsByClientId}
                fieldTickets={fieldTickets.tickets}
                technicians={fieldTickets.technicians}
                openTicketConversationIds={openTicketConversationIds}
                messages={crm.messages}
                selectedConversation={crm.selectedConversation}
                selectedClient={crm.selectedClient}
                selectedWisproSnapshot={crm.selectedWisproSnapshot}
                selectedConversationId={crm.selectedConversationId}
                isMessagesLoading={crm.isMessagesLoading}
                isSendingMessage={crm.isSendingMessage}
                isResolvingConversation={crm.isResolvingConversation}
                searchTerm={crm.searchTerm}
                conversationFilter={crm.conversationFilter}
                conversationFilterCounts={crm.conversationFilterCounts}
                selectedLabelId={crm.selectedLabelId}
                onSearchChange={crm.setSearchTerm}
                onFilterChange={crm.setConversationFilter}
                onLabelFilterChange={crm.setSelectedLabelId}
                onSelectConversation={crm.selectConversation}
                onSendMessage={crm.sendMessage}
                onSendVoiceNote={crm.sendVoiceNote}
                onSendImage={crm.sendImageMessage}
                onProcessPaymentReceipt={crm.processPaymentReceipt}
                onResendMessage={crm.resendMessage}
                quickReplies={crm.quickReplies}
                onAddNote={crm.addNote}
                onTakeControl={crm.takeControl}
                onReactivateBot={crm.reactivateBot}
                onResolve={crm.resolveConversation}
                onUpdateLabels={crm.updateLabels}
                onQuickToggleLabel={crm.quickToggleLabel}
                onAssignAgent={crm.assignAgent}
                onAssociateWispro={crm.associateWisproToConversation}
                onUnlinkWispro={crm.unlinkWisproFromClient}
                onCreatePaymentPromise={async () => {
                  await crm.createWisproPaymentPromise();
                }}
                onCreateFieldTicket={async (payload) => {
                  await fieldTickets.createTicket(payload as never);
                }}
                onUploadFacade={fieldTickets.uploadFacade}
                onOpenSettingsView={handleSelectView}
              />
            ) : null}
            {activeView === "my-conversations" && isViewAllowed("my-conversations", auth.agent, auth.organizationRole) ? (
              <MyConversationsView
                currentAgent={auth.agent}
                assignedConversations={scopedMyAssigned}
                filteredConversations={scopedFilteredMyAssigned}
                clientsById={crm.clientsById}
                labelsById={crm.labelsById}
                labels={crm.labels}
                agents={crm.agents}
                ticketsByClientId={crm.ticketsByClientId}
                fieldTickets={fieldTickets.tickets}
                technicians={fieldTickets.technicians}
                openTicketConversationIds={openTicketConversationIds}
                messages={crm.messages}
                selectedConversation={crm.selectedConversation}
                selectedClient={crm.selectedClient}
                selectedWisproSnapshot={crm.selectedWisproSnapshot}
                selectedConversationId={crm.selectedConversationId}
                isMessagesLoading={crm.isMessagesLoading}
                isSendingMessage={crm.isSendingMessage}
                isResolvingConversation={crm.isResolvingConversation}
                searchTerm={crm.myAssignedSearchTerm}
                includeResolved={crm.myAssignedIncludeResolved}
                selectedLabelId={crm.myAssignedSelectedLabelId}
                onSearchChange={crm.setMyAssignedSearchTerm}
                onIncludeResolvedChange={crm.setMyAssignedIncludeResolved}
                onLabelFilterChange={crm.setMyAssignedSelectedLabelId}
                onSelectConversation={crm.selectConversation}
                onSendMessage={crm.sendMessage}
                onSendVoiceNote={crm.sendVoiceNote}
                onSendImage={crm.sendImageMessage}
                onProcessPaymentReceipt={crm.processPaymentReceipt}
                onResendMessage={crm.resendMessage}
                quickReplies={crm.quickReplies}
                onAddNote={crm.addNote}
                onTakeControl={crm.takeControl}
                onReactivateBot={crm.reactivateBot}
                onResolve={crm.resolveConversation}
                onUpdateLabels={crm.updateLabels}
                onQuickToggleLabel={crm.quickToggleLabel}
                onAssignAgent={crm.assignAgent}
                onAssociateWispro={crm.associateWisproToConversation}
                onUnlinkWispro={crm.unlinkWisproFromClient}
                onCreatePaymentPromise={async () => {
                  await crm.createWisproPaymentPromise();
                }}
                onCreateFieldTicket={async (payload) => {
                  await fieldTickets.createTicket(payload as never);
                }}
                onUploadFacade={fieldTickets.uploadFacade}
                onOpenSettingsView={handleSelectView}
              />
            ) : null}
            {activeView === "history" && isViewAllowed("history", auth.agent, auth.organizationRole) ? (
              <HistoryView
                currentAgent={auth.agent}
                agents={crm.agents}
                labels={crm.labels}
                franchiseOrganizationId={franchiseQuery}
                onOpenSettingsView={handleSelectView}
              />
            ) : null}
            {activeView === "clients" && isViewAllowed("clients", auth.agent, auth.organizationRole) ? (
              <ClientsView
                clients={scopedClients}
                tickets={scopedTickets}
                onCreateClient={crm.createClient}
                onUpdateClient={crm.updateClient}
                onDeleteClient={crm.deleteClient}
                onClientsChanged={() => crm.loadData({ silent: true })}
              />
            ) : null}
            {activeView === "franchises" &&
            isViewAllowed("franchises", auth.agent, auth.organizationRole) &&
            !auth.organization?.parent_organization_id ? (
              <FranchisesView
                organizationRole={auth.organizationRole}
                onEnter={auth.switchOrganization}
              />
            ) : null}
            {activeView === "payments" && isViewAllowed("payments", auth.agent, auth.organizationRole) ? (
              <PaymentsView
                currentAgent={auth.agent}
                franchiseOrganizationId={franchiseQuery}
                onPaymentReviewed={async ({
                  conversationId,
                  agentId,
                  assigned,
                }) => {
                  // API already assigned → patch inbox locally (Realtime will confirm).
                  if (assigned) {
                    crm.applyConversationClaimLocally(conversationId, agentId);
                    return;
                  }
                  try {
                    await crm.claimConversationForAgent(
                      conversationId,
                      agentId,
                    );
                  } catch (assignError) {
                    console.warn(
                      "[CRM_SHELL] reinforce_assign_after_payment_failed",
                      assignError,
                    );
                  }
                }}
                onOpenClientChat={(conversationId: number) => {
                  // Navigate immediately; inbox Realtime + select keep UI fresh.
                  setActiveView("my-conversations");
                  void crm.selectConversation(conversationId);
                }}
              />
            ) : null}
            {activeView === "quick-replies" && isViewAllowed("quick-replies", auth.agent, auth.organizationRole) ? (
              <QuickRepliesView
                currentAgent={auth.agent}
                quickReplies={crm.quickReplies}
                onCreateQuickReply={crm.createQuickReply}
                onUpdateQuickReply={crm.updateQuickReply}
                onToggleQuickReplyStatus={crm.toggleQuickReplyStatus}
                onDeleteQuickReply={crm.deleteQuickReply}
              />
            ) : null}
            {activeView === "technicians" &&
            isViewAllowed("technicians", auth.agent, auth.organizationRole) ? (
              <TechniciansView
                organizationRole={auth.organizationRole}
                franchiseOrganizationId={franchiseQuery}
              />
            ) : null}
            {activeView === "installations" &&
            isViewAllowed("installations", auth.agent, auth.organizationRole) ? (
              <InstallationsView
                orders={installationOrders.orders}
                technicians={fieldTickets.technicians}
                isLoading={installationOrders.isLoading}
                error={installationOrders.error}
                onRefresh={installationOrders.refresh}
                onCreate={installationOrders.createOrder}
                onEdit={installationOrders.editOrder}
                onFinalize={installationOrders.finalizeOrder}
                onReassign={installationOrders.reassignOrder}
                onDelete={installationOrders.deleteOrder}
                onBulkReassign={installationOrders.bulkReassign}
                onBulkDelete={installationOrders.bulkDelete}
                onGetOrder={installationOrders.getOrder}
                onUploadFacade={installationOrders.uploadFacade}
              />
            ) : null}
            {activeView === "tickets" && isViewAllowed("tickets", auth.agent, auth.organizationRole) ? (
              <FieldTicketsView
                tickets={fieldTickets.tickets}
                technicians={fieldTickets.technicians}
                categories={fieldTickets.categories}
                isLoading={fieldTickets.isLoading}
                error={fieldTickets.error}
                onRefresh={fieldTickets.refresh}
                onCreate={fieldTickets.createTicket}
                onUpdate={fieldTickets.updateTicket}
                onFinalize={fieldTickets.finalizeTicket}
                onReassign={fieldTickets.reassignTicket}
                onDelete={fieldTickets.deleteTicket}
                onBulkReassign={fieldTickets.bulkReassign}
                onBulkDelete={fieldTickets.bulkDelete}
                onGetTicket={fieldTickets.getTicket}
                onUploadFacade={fieldTickets.uploadFacade}
                onOpenChat={handleOpenTicketChat}
                resolveConversationId={(ticket) =>
                  resolveTicketConversationId(ticket, crm.conversations)
                }
                clients={scopedClients}
              />
            ) : null}
            {activeView === "notifications" &&
            isViewAllowed("notifications", auth.agent, auth.organizationRole) ? (
              <NotificationsView
                organizationId={auth.agent.organization_id}
                onOpenTicketChat={handleOpenTicketChat}
                onOpenClientChat={(clientId) => {
                  const conv = crm.conversations.find((c) => c.client_id === clientId);
                  if (conv) {
                    handleOpenTicketChat(conv.id);
                  } else {
                    setActiveView("conversations");
                  }
                }}
                onCreateFieldTicket={async (ticketPayload) => {
                  await fieldTickets.createTicket(ticketPayload as never);
                }}
              />
            ) : null}
            {activeView === "incidents" &&
            isViewAllowed("incidents", auth.agent, auth.organizationRole) ? (
              <IncidentsView
                organizationId={auth.agent.organization_id}
                onOpenTicketChat={handleOpenTicketChat}
                onOpenClientChat={(clientId) => {
                  const conv = crm.conversations.find((c) => c.client_id === clientId);
                  if (conv) {
                    handleOpenTicketChat(conv.id);
                  } else {
                    setActiveView("conversations");
                  }
                }}
                onCreateFieldTicket={async (ticketPayload) => {
                  await fieldTickets.createTicket(ticketPayload as never);
                }}
              />
            ) : null}
            {activeView === "labels" && isViewAllowed("labels", auth.agent, auth.organizationRole) ? (
              <LabelsView
                labels={crm.labels}
                conversations={crm.conversations}
                onCreateLabel={crm.createLabel}
                onDeleteLabel={crm.deleteLabel}
              />
            ) : null}
            {activeView === "agents" && isViewAllowed("agents", auth.agent, auth.organizationRole) ? (
              <AgentsView
                currentAgent={auth.agent}
                agents={crm.agents}
                conversations={crm.conversations}
                onSaveAgent={crm.upsertAgent}
                onToggleAgentStatus={crm.toggleAgentStatus}
                onDeleteAgent={crm.deleteAgent}
              />
            ) : null}
            {activeView === "settings" && auth.organization && isViewAllowed("settings", auth.agent, auth.organizationRole) ? (
              <SettingsView
                currentAgent={auth.agent}
                organization={auth.organization}
                organizationRole={auth.organizationRole}
                settings={crm.settings}
                onOrganizationUpdated={auth.replaceOrganization}
                onUpdateAiSystemPrompt={crm.updateAiSystemPrompt}
                onUpdatePaymentSuccessMessage={crm.updatePaymentSuccessMessage}
                onUpdateAiRecoveryMessages={crm.updateAiRecoveryMessages}
                onUpdateOfficeHours={crm.updateOfficeHoursSettings}
                onUpdateAppearance={handleUpdateAppearance}
              />
            ) : null}
          </CrmPage>
        )}
      </div>
      {!shouldHideMobileNav ? (
        <CrmMobileNav
          agent={auth.agent}
          organizationRole={auth.organizationRole}
          activeView={activeView}
          myAssignedCount={crm.myActiveAssignedCount}
          onSelectView={handleSelectView}
        />
      ) : null}
      <CrmCommandPalette
        open={isSearchOpen}
        onOpenChange={setIsSearchOpen}
        allowedViews={allowedViews}
        clients={scopedClients}
        conversations={scopedConversations}
        onSelectView={handleSelectView}
        onOpenConversation={handleOpenConversation}
      />
    </main>
    </TooltipProvider>
  );
};
