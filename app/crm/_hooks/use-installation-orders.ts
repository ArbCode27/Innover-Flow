"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { mapInstallationOrderRow, type InstallationOrder } from "@/lib/installation-orders";
import {
  installationClient,
  type InstallationOrderPayload,
} from "../_lib/installation-client";
import { ensureCrmRealtimeAuth, getSupabaseClient } from "../_lib/supabase";

export const useInstallationOrders = (
  enabled: boolean,
  organizationId?: string,
  franchiseId?: string,
) => {
  const [orders, setOrders] = useState<InstallationOrder[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setIsLoading(true);
    try {
      const next = await installationClient.listOrders(franchiseId);
      setOrders(next);
      setError(null);
    } catch (loadError) {
      const message =
        loadError instanceof Error ? loadError.message : "No se pudieron cargar las instalaciones";
      setError(message);
    } finally {
      setIsLoading(false);
    }
  }, [enabled, franchiseId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!enabled || !organizationId) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    const start = async () => {
      await ensureCrmRealtimeAuth();
      if (cancelled) return;
      const supabase = getSupabaseClient();
      const channel = supabase
        .channel(`realtime:installation_orders:${organizationId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "crm_installation_orders",
            filter: `organization_id=eq.${organizationId}`,
          },
          (payload) => {
            const event = payload.eventType;
            if (event === "DELETE") {
              const deletedId = String((payload.old as { id?: string })?.id || "");
              if (!deletedId) return;
              setOrders((current) => current.filter((order) => order.id !== deletedId));
              return;
            }
            const mapped = mapInstallationOrderRow(
              (payload.new || {}) as Record<string, unknown>,
            );
            if (!mapped.id) return;
            setOrders((current) => {
              const previous = current.find((order) => order.id === mapped.id);
              const next = {
                ...mapped,
                hasFacade: previous?.hasFacade || mapped.hasFacade,
              };
              if (!previous) return [next, ...current];
              return current.map((order) => (order.id === mapped.id ? next : order));
            });
          },
        )
        .subscribe();

      unsubscribe = () => {
        void supabase.removeChannel(channel);
      };
    };

    void start();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [enabled, organizationId]);

  const createOrder = useCallback(async (input: InstallationOrderPayload) => {
    const order = await installationClient.createOrder(input);
    setOrders((current) => [order, ...current.filter((item) => item.id !== order.id)]);
    toast.success(`Orden #${order.publicId} creada correctamente.`);
    return order;
  }, []);

  const editOrder = useCallback(async (id: string, input: InstallationOrderPayload) => {
    const order = await installationClient.editOrder(id, input);
    setOrders((current) => current.map((item) => (item.id === id ? order : item)));
    toast.success(`Orden #${order.publicId} actualizada`);
    return order;
  }, []);

  const finalizeOrder = useCallback(
    async (id: string, observation: string, solution?: string | null) => {
      const order = await installationClient.finalizeOrder(id, observation, solution);
      setOrders((current) => current.map((item) => (item.id === id ? order : item)));
      toast.success(`Orden #${order.publicId} cerrada`);
      return order;
    },
    [],
  );

  const reassignOrder = useCallback(async (id: string, employeeId: string) => {
    const order = await installationClient.reassignOrder(id, employeeId);
    setOrders((current) => current.map((item) => (item.id === id ? order : item)));
    toast.success(`Orden #${order.publicId} reasignada`);
    return order;
  }, []);

  const deleteOrder = useCallback(async (id: string) => {
    await installationClient.deleteOrder(id);
    setOrders((current) => current.filter((item) => item.id !== id));
    toast.success("Orden eliminada");
  }, []);

  const bulkReassign = useCallback(
    async (ids: string[], employeeId: string) => {
      await installationClient.bulkReassign(ids, employeeId);
      await refresh();
      toast.success("Órdenes reasignadas");
    },
    [refresh],
  );

  const bulkDelete = useCallback(
    async (ids: string[]) => {
      await installationClient.bulkDelete(ids);
      setOrders((current) => current.filter((item) => !ids.includes(item.id)));
      toast.success("Órdenes eliminadas");
    },
    [],
  );

  return {
    orders,
    isLoading,
    error,
    refresh,
    getOrder: installationClient.getOrder,
    createOrder,
    editOrder,
    finalizeOrder,
    reassignOrder,
    deleteOrder,
    bulkReassign,
    bulkDelete,
    uploadFacade: installationClient.uploadFacade,
  };
};
