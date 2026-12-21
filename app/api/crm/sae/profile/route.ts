import { NextRequest, NextResponse } from "next/server";
import { mapSaeChatProfile } from "@/app/crm/_lib/sae-chat-profile";
import {
  getOrganizationSaeConfig,
  getSaeAbonado,
  getSaeAbonadoSaldo,
  getSaeAbonadoServicios,
  searchSaeAbonados,
  SaeApiError,
} from "@/app/api/crm/_lib/sae-api";
import { pickSaeContract } from "@/lib/sae-cuentas";
import {
  CrmAuthError,
  getCrmAuthContext,
} from "../../_lib/crm-auth-context";
import { isIntegrationConnected } from "../../_lib/organization-integrations";
import { getSupabaseAdmin } from "../../_lib/supabase-admin";

const loadSaeChatProfile = async (
  config: Awaited<ReturnType<typeof getOrganizationSaeConfig>>,
  abonadoId: string,
  listed: Parameters<typeof mapSaeChatProfile>[0]["abonado"] = null,
) => {
  const [detalleRes, saldoRes, serviciosRes] = await Promise.all([
    getSaeAbonado(config, abonadoId).catch(() => null),
    getSaeAbonadoSaldo(config, abonadoId).catch(() => null),
    getSaeAbonadoServicios(config, abonadoId).catch(() => null),
  ]);

  return mapSaeChatProfile({
    abonado: detalleRes?.data || listed,
    saldo: saldoRes?.data || null,
    servicios: serviciosRes?.data || [],
  });
};

export const GET = async (request: NextRequest) => {
  try {
    const cedula = request.nextUrl.searchParams.get("cedula")?.trim() || "";
    const digits = cedula.replace(/\D/g, "");
    const abonadoId =
      request.nextUrl.searchParams.get("abonadoId")?.trim() || "";
    if (!abonadoId && digits.length < 4) {
      return NextResponse.json(
        {
          ok: false,
          error: "Indica el abonado SAE o una cédula de al menos 4 dígitos",
        },
        { status: 400 },
      );
    }

    const context = await getCrmAuthContext(request);
    const connected = await isIntegrationConnected(
      getSupabaseAdmin(),
      context.organizationId,
      "sae",
    );
    if (!connected) {
      return NextResponse.json({ ok: true, connected: false, profile: null });
    }

    const config = await getOrganizationSaeConfig(context.organizationId);

    if (abonadoId) {
      const profile = await loadSaeChatProfile(config, abonadoId);
      return NextResponse.json({ ok: true, connected: true, profile });
    }

    const found = await searchSaeAbonados(config, { cedula: digits, limit: 20 });
    const matches = found.data || [];
    const picked = pickSaeContract(matches, digits);
    if (!picked) {
      return NextResponse.json({
        ok: true,
        connected: true,
        profile: null,
        message:
          matches.length > 1
            ? "Hay más de un contrato para esta cédula."
            : "SAE no tiene un contrato para esta cédula.",
      });
    }

    const listed =
      matches.find(
        (item) =>
          item.abonadoId === picked.abonadoId ||
          item.nroContrato === picked.idContrato,
      ) || null;

    const profile = picked.abonadoId
      ? await loadSaeChatProfile(config, picked.abonadoId, listed)
      : mapSaeChatProfile({
          abonado: listed,
          saldo: null,
          servicios: [],
        });

    return NextResponse.json({ ok: true, connected: true, profile });
  } catch (error) {
    if (error instanceof CrmAuthError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status },
      );
    }
    if (error instanceof SaeApiError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status },
      );
    }
    const message =
      error instanceof Error ? error.message : "No se pudo consultar SAE";
    console.error("[SAE_PROFILE] failed", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
};
