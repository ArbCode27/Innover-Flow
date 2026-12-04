import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { insertClientRow, normalizeClientPhone } from "@/app/crm/_lib/client-identity";
import { findOrCreateOpenConversation } from "@/app/api/crm/_lib/channel-messages";
import { assertAppChannelSecret, createAppSessionToken } from "../_lib/app-session";
import {
  extractCedulaDigits,
  generateClientAppPassword,
  verifyClientAppPassword,
} from "@/lib/client-auth-utils";
import {
  APP_ERROR_CODES,
  AppApiError,
  parseAppJsonBody,
  parseAppSchema,
  toAppErrorResponse,
} from "../_lib/app-errors";
import { requireAppRealtimePayload } from "../_lib/realtime-payload";
import { toSessionClientDto } from "../_lib/app-client-dtos";
import type { AppClientRow } from "../_lib/load-app-client";
import {
  APP_ORGANIZATION_PROFILE_COLUMNS,
  loadAppOrganizationProfile,
  type AppOrganizationProfileSource,
} from "../_lib/organization-profile";

const sessionRequestSchema = z.object({
  action: z
    .enum(["login", "register"], {
      errorMap: () => ({ message: "La acción debe ser login o register" }),
    })
    .default("login"),
  organization_slug: z
    .string()
    .trim()
    .max(80, "El identificador de la organización es demasiado largo")
    .optional(),
  cedula: z.string().trim().max(40, "La cédula es demasiado larga").optional(),
  identifier: z.string().trim().max(80, "El identificador es demasiado largo").optional(),
  password: z.string().trim().max(80, "La contraseña es demasiado larga").optional(),
  name: z.string().trim().max(120, "El nombre es demasiado largo").optional(),
  phone: z.string().trim().max(40, "El teléfono es demasiado largo").optional(),
});

export const POST = async (request: NextRequest) => {
  try {
    assertAppChannelSecret(request);
    const {
      action,
      organization_slug,
      cedula,
      identifier,
      password,
      name,
      phone,
    } = parseAppSchema(
      sessionRequestSchema,
      await parseAppJsonBody(request),
      "Revisa los datos e intenta de nuevo.",
    );

    const supabase = getSupabaseAdmin();

    // ========================================================================
    // FLUJO: REGISTRO DE CLIENTE DESDE LA APP
    // ========================================================================
    if (action === "register") {
      const cleanName = (name || "").trim();
      if (!cleanName || cleanName.length < 2) {
        throw new AppApiError(
          APP_ERROR_CODES.NAME_REQUIRED,
          "El nombre completo es requerido para registrar el cliente",
          400,
        );
      }

      const cleanCedula = extractCedulaDigits(cedula || identifier);
      if (!cleanCedula || cleanCedula.length < 5) {
        throw new AppApiError(
          APP_ERROR_CODES.CEDULA_INVALID,
          "La cédula o documento de identidad válido es requerido (mínimo 5 dígitos)",
          400,
        );
      }

      const rawPhone = (phone || "").trim();
      const normalizedPhone = normalizeClientPhone(rawPhone);
      if (!normalizedPhone || normalizedPhone.length < 7) {
        throw new AppApiError(
          APP_ERROR_CODES.PHONE_REQUIRED,
          "Un número de teléfono válido es requerido para el registro",
          400,
        );
      }

      // Resolver la organización para el registro
      let targetOrgId: string | null = null;
      let targetOrgData: (AppOrganizationProfileSource & { status: string }) | null =
        null;

      if (organization_slug) {
        const { data: orgBySlug, error: orgErr } = await supabase
          .from("organizations")
          .select(APP_ORGANIZATION_PROFILE_COLUMNS)
          .eq("slug", organization_slug)
          .eq("status", "active")
          .maybeSingle();

        if (orgErr) throw orgErr;
        if (!orgBySlug) {
          throw new AppApiError(
            APP_ERROR_CODES.ORGANIZATION_NOT_FOUND,
            "No encontramos la organización. Verifica los datos o contacta a soporte.",
            404,
          );
        }
        targetOrgId = orgBySlug.id;
        targetOrgData = orgBySlug;
      } else {
        // Tomar la primera organización activa disponible
        const { data: defaultOrg, error: defOrgErr } = await supabase
          .from("organizations")
          .select(APP_ORGANIZATION_PROFILE_COLUMNS)
          .eq("status", "active")
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle();

        if (defOrgErr) throw defOrgErr;
        if (!defaultOrg) {
          throw new AppApiError(
            APP_ERROR_CODES.ORGANIZATION_NOT_FOUND,
            "El servicio no está disponible en este momento. Intenta más tarde.",
            404,
          );
        }
        targetOrgId = defaultOrg.id;
        targetOrgData = defaultOrg;
      }

      // Comprobar si ya existe por cédula o teléfono
      const { data: existingClients, error: searchError } = await supabase
        .from("clients")
        .select("*")
        .or(`cedula.eq.${cleanCedula},phone.eq.${normalizedPhone}`);

      if (searchError) throw searchError;

      let client = existingClients?.[0] || null;

      if (client) {
        if (client.app_enabled === false) {
          throw new AppApiError(
            APP_ERROR_CODES.APP_DISABLED,
            "El acceso a la app está deshabilitado para esta cuenta. Contacte a soporte.",
            403,
          );
        }

        if (!client.cedula) {
          await supabase
            .from("clients")
            .update({ cedula: cleanCedula })
            .eq("id", client.id);
          client.cedula = cleanCedula;
        }

        // Si el cliente ya pertenecía a otra organización, usar los datos de esa organización
        if (client.organization_id !== targetOrgId) {
          const { data: clientOrg } = await supabase
            .from("organizations")
            .select(APP_ORGANIZATION_PROFILE_COLUMNS)
            .eq("id", client.organization_id)
            .maybeSingle();
          if (clientOrg) {
            targetOrgData = clientOrg;
            targetOrgId = clientOrg.id;
          }
        }
      } else {
        if (!targetOrgId || !targetOrgData) {
          throw new AppApiError(
            APP_ERROR_CODES.ORGANIZATION_NOT_FOUND,
            "No se pudo completar el registro. Intenta de nuevo.",
            400,
          );
        }

        client = await insertClientRow(supabase, {
          organizationId: targetOrgId,
          name: cleanName,
          phone: normalizedPhone,
          cedula: cleanCedula,
          appEnabled: true,
          account: "Prospecto",
          plan: null,
          zone: null,
        });
      }

      if (!targetOrgId || !targetOrgData) {
        throw new AppApiError(
          APP_ERROR_CODES.ORGANIZATION_NOT_FOUND,
          "No se pudo completar el registro. Intenta de nuevo.",
          400,
        );
      }

      const generatedPassword = generateClientAppPassword(client.cedula || cleanCedula, client.name);
      const conversation = await findOrCreateOpenConversation(
        supabase,
        targetOrgId,
        Number(client.id),
        client.phone || normalizedPhone,
      );

      const token = await createAppSessionToken({
        role: "customer",
        clientId: Number(client.id),
        organizationId: targetOrgId,
        phone: client.phone || normalizedPhone,
      });
      const realtime = await requireAppRealtimePayload({
        clientId: Number(client.id),
        organizationId: targetOrgId,
        conversationId: Number(conversation.id),
      });

      return NextResponse.json({
        token,
        role: "customer",
        organization: await loadAppOrganizationProfile(supabase, targetOrgData),
        client: toSessionClientDto(client as AppClientRow),
        technician: null,
        conversation: {
          id: conversation.id,
          status: conversation.status,
          human_mode: conversation.human_mode,
        },
        realtime,
        generated_password: generatedPassword,
        message: "Usuario registrado exitosamente desde la app",
      });
    }

    // ========================================================================
    // FLUJO: INICIO DE SESIÓN DESDE LA APP (SOLO CÉDULA Y CLAVE)
    // ========================================================================
    const rawCedula = (cedula || identifier || "").trim();
    if (!rawCedula) {
      throw new AppApiError(
        APP_ERROR_CODES.CEDULA_REQUIRED,
        "Ingresa tu cédula para iniciar sesión",
        400,
      );
    }

    const cleanPassword = (password || "").trim();
    if (!cleanPassword) {
      throw new AppApiError(
        APP_ERROR_CODES.PASSWORD_REQUIRED,
        "Ingresa tu contraseña para iniciar sesión",
        400,
      );
    }

    const cleanCedula = extractCedulaDigits(rawCedula);
    if (!cleanCedula || cleanCedula.length < 5) {
      throw new AppApiError(
        APP_ERROR_CODES.CEDULA_INVALID,
        "El formato de la cédula no es válido. Usa al menos 5 dígitos.",
        400,
      );
    }

    // Buscar exclusivamente por cédula (sin necesidad de slug de organización)
    let clientQuery = supabase
      .from("clients")
      .select("*")
      .or(`cedula.eq.${cleanCedula},cedula.eq.V-${cleanCedula},cedula.eq.V${cleanCedula},cedula.eq.E-${cleanCedula},cedula.eq.E${cleanCedula}`);

    if (organization_slug) {
      const { data: orgBySlug } = await supabase
        .from("organizations")
        .select("id")
        .eq("slug", organization_slug)
        .maybeSingle();

      if (orgBySlug) {
        clientQuery = clientQuery.eq("organization_id", orgBySlug.id);
      }
    }

    const { data: matchedClients, error: clientError } = await clientQuery.limit(2);
    if (clientError) throw clientError;

    const client = matchedClients?.[0];

    // ------------------------------------------------------------------
    // Login técnico/supervisor si no hay cliente con esa cédula
    // ------------------------------------------------------------------
    if (!client) {
      let techQuery = supabase.from("technicians").select("*");
      if (organization_slug) {
        const { data: orgBySlug } = await supabase
          .from("organizations")
          .select("id")
          .eq("slug", organization_slug)
          .maybeSingle();
        if (orgBySlug) {
          techQuery = techQuery.eq("organization_id", orgBySlug.id);
        }
      }

      const { data: techRows, error: techError } = await techQuery.limit(100);
      if (techError) throw techError;

      const technician = (techRows || []).find((row) => {
        const digits = extractCedulaDigits(
          typeof row.document === "string" ? row.document : "",
        );
        return digits === cleanCedula;
      });

      if (!technician) {
        throw new AppApiError(
          APP_ERROR_CODES.CLIENT_NOT_FOUND,
          "No encontramos una cuenta con esta cédula. Verifica el número o contacta a soporte.",
          404,
        );
      }

      const { data: organization, error: orgError } = await supabase
        .from("organizations")
        .select(APP_ORGANIZATION_PROFILE_COLUMNS)
        .eq("id", technician.organization_id)
        .maybeSingle();

      if (orgError) throw orgError;
      if (!organization || organization.status !== "active") {
        throw new AppApiError(
          APP_ERROR_CODES.ORGANIZATION_INACTIVE,
          "Tu proveedor no está disponible en este momento. Contacte a soporte.",
          403,
        );
      }

      if (technician.app_enabled === false) {
        throw new AppApiError(
          APP_ERROR_CODES.APP_DISABLED,
          "El acceso a la app está deshabilitado para esta cuenta. Contacte a soporte.",
          403,
        );
      }

      const isPasswordValid = verifyClientAppPassword(
        cleanPassword,
        technician.document || cleanCedula,
        technician.name,
      );
      if (!isPasswordValid) {
        throw new AppApiError(
          APP_ERROR_CODES.WRONG_PASSWORD,
          "Contraseña incorrecta. Es tu cédula seguida de tus iniciales en mayúsculas (ejemplo: 28123456CP).",
          401,
        );
      }

      const role = technician.is_supervisor ? "supervisor" : "technician";
      const techPhone =
        (typeof technician.phone === "string" && technician.phone.trim()) ||
        "580000000000";
      const token = await createAppSessionToken({
        role,
        organizationId: String(organization.id),
        phone: techPhone,
        technicianId: String(technician.id),
      });

      return NextResponse.json({
        token,
        role,
        organization: await loadAppOrganizationProfile(
          supabase,
          organization as AppOrganizationProfileSource,
        ),
        client: null,
        technician: {
          id: technician.id,
          name: technician.name,
          phone: technician.phone ?? null,
          document: technician.document ?? null,
          is_supervisor: Boolean(technician.is_supervisor),
          app_enabled: technician.app_enabled !== false,
        },
        conversation: null,
        realtime: null,
      });
    }

    // Localizar automáticamente la organización del cliente
    const { data: organization, error: orgError } = await supabase
      .from("organizations")
      .select(APP_ORGANIZATION_PROFILE_COLUMNS)
      .eq("id", client.organization_id)
      .maybeSingle();

    if (orgError) throw orgError;
    if (!organization || organization.status !== "active") {
      throw new AppApiError(
        APP_ERROR_CODES.ORGANIZATION_INACTIVE,
        "Tu proveedor no está disponible en este momento. Contacte a soporte.",
        403,
      );
    }

    if (client.app_enabled === false) {
      throw new AppApiError(
        APP_ERROR_CODES.APP_DISABLED,
        "El acceso a la app está deshabilitado para esta cuenta. Contacte a soporte.",
        403,
      );
    }

    // Verificación estricta de la clave (cédula + iniciales en mayúsculas)
    const isPasswordValid = verifyClientAppPassword(
      cleanPassword,
      client.cedula || cleanCedula,
      client.name,
    );

    if (!isPasswordValid) {
      throw new AppApiError(
        APP_ERROR_CODES.WRONG_PASSWORD,
        "Contraseña incorrecta. Es tu cédula seguida de tus iniciales en mayúsculas (ejemplo: 28123456CP).",
        401,
      );
    }

    const clientPhone = client.phone || "580000000000";
    const conversation = await findOrCreateOpenConversation(
      supabase,
      organization.id,
      Number(client.id),
      clientPhone,
    );

    const token = await createAppSessionToken({
      role: "customer",
      clientId: Number(client.id),
      organizationId: String(organization.id),
      phone: clientPhone,
    });
    const realtime = await requireAppRealtimePayload({
      clientId: Number(client.id),
      organizationId: String(organization.id),
      conversationId: Number(conversation.id),
    });

    return NextResponse.json({
      token,
      role: "customer",
      organization: await loadAppOrganizationProfile(
        supabase,
        organization as AppOrganizationProfileSource,
      ),
      client: toSessionClientDto(client as AppClientRow),
      technician: null,
      conversation: {
        id: conversation.id,
        status: conversation.status,
        human_mode: conversation.human_mode,
      },
      realtime,
    });
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.SESSION_FAILED,
      error: "No se pudo iniciar sesión. Intenta de nuevo.",
    });
  }
};
