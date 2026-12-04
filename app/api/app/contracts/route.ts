import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import {
  enrichContractPlanAndPpp,
  listContractsByClientId,
  resolvePreferredContract,
  withOptionalOrganizationWispro,
} from "@/app/api/crm/_lib/wispro-api";
import { parseClientEnvoicing } from "@/app/crm/_lib/client-profile-utils";
import { saeContractStatusLabel } from "@/app/crm/_lib/sae-chat-profile";
import { maybeRefreshAppClientBilling } from "../_lib/app-billing";
import { getAppCustomerAuthContext } from "../_lib/app-auth";
import {
  formatCedulaDisplay,
  formatContractStateLabel,
  toAppClientDto,
  toAppContractDto,
  type AppContractDto,
} from "../_lib/app-client-dtos";
import { APP_ERROR_CODES, toAppErrorResponse } from "../_lib/app-errors";
import { loadAppClient } from "../_lib/load-app-client";

const CACHE_HEADERS = {
  "Cache-Control": "private, s-maxage=300, stale-while-revalidate=600",
};

const withClientPlanFallback = (
  contract: AppContractDto | null,
  clientPlan: string | null,
  clientPpp: string | null,
  clientPlanName: string | null,
): AppContractDto | null => {
  if (!contract) return null;
  if (contract.plan_label || contract.plan_name || contract.ppp_profile) {
    return contract;
  }
  const fallback = clientPlan || clientPpp || clientPlanName || null;
  if (!fallback) return contract;
  return {
    ...contract,
    plan_name: clientPlanName || contract.plan_name,
    ppp_profile: clientPpp || contract.ppp_profile,
    plan_label: fallback,
  };
};

type SaeServicioSnapshot = {
  contratoServicioId?: string | null;
  servicioId?: string | null;
  nombreServicio?: string | null;
  categoriaServicio?: string | null;
  estadoServicio?: string | null;
  fechaAlta?: string | null;
};

const readSaeServicios = (
  envoicing: string | null | undefined,
): SaeServicioSnapshot[] => {
  if (!envoicing?.trim()) return [];
  try {
    const parsed = JSON.parse(envoicing) as {
      sae?: { servicios?: SaeServicioSnapshot[] };
    };
    return Array.isArray(parsed.sae?.servicios) ? parsed.sae.servicios : [];
  } catch {
    return [];
  }
};

const toSaeContractDtos = (input: {
  contractId: string | null;
  contractState: string | null;
  planName: string | null;
  servicios: SaeServicioSnapshot[];
}): AppContractDto[] => {
  const stateLabel =
    saeContractStatusLabel(input.contractState) ||
    formatContractStateLabel(input.contractState);

  if (input.servicios.length > 0) {
    return input.servicios.map((servicio, index) => {
      const planName = servicio.nombreServicio?.trim() || input.planName;
      const id =
        servicio.contratoServicioId?.trim() ||
        servicio.servicioId?.trim() ||
        `${input.contractId || "sae"}-${index}`;
      return {
        id,
        state: servicio.estadoServicio?.trim() || input.contractState,
        state_label:
          saeContractStatusLabel(servicio.estadoServicio) ||
          stateLabel ||
          servicio.estadoServicio?.trim() ||
          null,
        plan_name: planName,
        ppp_profile: null,
        plan_label: planName,
        pppoe_username: null,
        created_at: servicio.fechaAlta?.trim() || null,
        updated_at: null,
        is_primary: index === 0,
      };
    });
  }

  if (!input.contractId && !input.planName) return [];

  return [
    {
      id: input.contractId || "sae-primary",
      state: input.contractState,
      state_label: stateLabel,
      plan_name: input.planName,
      ppp_profile: null,
      plan_label: input.planName,
      pppoe_username: null,
      created_at: null,
      updated_at: null,
      is_primary: true,
    },
  ];
};

export const GET = async (_request: NextRequest) => {
  try {
    const session = await getAppCustomerAuthContext(_request);
    const supabase = getSupabaseAdmin();
    const loaded = await loadAppClient(supabase, {
      clientId: session.clientId,
      organizationId: session.organizationId,
    });
    const { client } = await maybeRefreshAppClientBilling({
      supabase,
      client: loaded,
      organizationId: session.organizationId,
      force: false,
    });
    const clientDto = toAppClientDto(client);

    if (!clientDto.service_linked) {
      return NextResponse.json(
        {
          wispro_linked: false,
          sae_linked: false,
          service_linked: false,
          billing_system: null,
          holder_name: clientDto.name,
          cedula: clientDto.cedula,
          cedula_display: formatCedulaDisplay(clientDto.cedula),
          zone: clientDto.zone,
          account_status: clientDto.account,
          plan: clientDto.plan,
          primary: null,
          contracts: [],
        },
        { headers: CACHE_HEADERS },
      );
    }

    if (clientDto.billing_system === "sae") {
      const snapshot = parseClientEnvoicing(client.envoicing);
      const mapped = toSaeContractDtos({
        contractId: clientDto.contract_id || snapshot?.contractId || null,
        contractState:
          clientDto.contract_state || snapshot?.contractState || null,
        planName: clientDto.plan_name || clientDto.plan || snapshot?.planName || null,
        servicios: readSaeServicios(client.envoicing),
      });
      const primary = withClientPlanFallback(
        mapped.find((item) => item.is_primary) ?? mapped[0] ?? null,
        clientDto.plan,
        clientDto.ppp_profile,
        clientDto.plan_name,
      );

      return NextResponse.json(
        {
          wispro_linked: false,
          sae_linked: true,
          service_linked: true,
          billing_system: "sae",
          holder_name: clientDto.name,
          cedula: clientDto.cedula,
          cedula_display: formatCedulaDisplay(clientDto.cedula),
          zone: clientDto.zone,
          account_status: clientDto.account,
          plan: clientDto.plan,
          primary,
          contracts: mapped,
        },
        { headers: CACHE_HEADERS },
      );
    }

    if (!clientDto.wispro_id) {
      return NextResponse.json(
        {
          wispro_linked: false,
          sae_linked: clientDto.sae_linked,
          service_linked: clientDto.service_linked,
          billing_system: clientDto.billing_system,
          holder_name: clientDto.name,
          cedula: clientDto.cedula,
          cedula_display: formatCedulaDisplay(clientDto.cedula),
          zone: clientDto.zone,
          account_status: clientDto.account,
          plan: clientDto.plan,
          primary: null,
          contracts: [],
        },
        { headers: CACHE_HEADERS },
      );
    }

    const contracts = await withOptionalOrganizationWispro(
      session.organizationId,
      async () => {
        const listed = await listContractsByClientId(clientDto.wispro_id!);
        const preferred = resolvePreferredContract(listed);
        const enrichedPreferred = await enrichContractPlanAndPpp(preferred);
        return listed.map((contract) =>
          enrichedPreferred && contract.id === enrichedPreferred.id
            ? enrichedPreferred
            : contract,
        );
      },
    );
    const preferred = resolvePreferredContract(contracts);
    const primaryId = preferred?.id ?? null;
    const mapped = contracts.map((contract) =>
      toAppContractDto(contract, contract.id === primaryId),
    );
    const primary = withClientPlanFallback(
      mapped.find((item) => item.is_primary) ?? null,
      clientDto.plan,
      clientDto.ppp_profile,
      clientDto.plan_name,
    );

    return NextResponse.json(
      {
        wispro_linked: true,
        sae_linked: clientDto.sae_linked,
        service_linked: true,
        billing_system: "wispro",
        holder_name: clientDto.name,
        cedula: clientDto.cedula,
        cedula_display: formatCedulaDisplay(clientDto.cedula),
        zone: clientDto.zone,
        account_status: clientDto.account,
        plan: clientDto.plan,
        primary,
        contracts: mapped,
      },
      { headers: CACHE_HEADERS },
    );
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.CONTRACTS_LOAD_FAILED,
      error: "No se pudieron cargar tus contratos. Intenta de nuevo.",
    });
  }
};
