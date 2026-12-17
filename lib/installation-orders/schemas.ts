import { z } from "zod";

const emptyToNull = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((value) => (value ? value : null));

const optionalEmail = z
  .string()
  .trim()
  .max(160)
  .optional()
  .nullable()
  .transform((value, ctx) => {
    if (!value) return null;
    const parsed = z.string().email().safeParse(value);
    if (!parsed.success) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Email inválido" });
      return z.NEVER;
    }
    return parsed.data;
  });

const optionalPositiveInt = z
  .union([z.number(), z.string()])
  .optional()
  .nullable()
  .transform((value, ctx) => {
    if (value === undefined || value === null || value === "") return null;
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Identificador inválido" });
      return z.NEVER;
    }
    return parsed;
  });

const optionalCoordinate = z
  .union([z.number(), z.string()])
  .optional()
  .nullable()
  .transform((value, ctx) => {
    if (value === undefined || value === null || value === "") return null;
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Coordenada inválida" });
      return z.NEVER;
    }
    return parsed;
  });

export const installationMediaSchema = z.object({
  mediaUrl: z.string().trim().url("La foto debe ser una URL"),
  mediaKind: z.enum(["facade", "other"]).default("facade"),
  sortOrder: z.number().int().min(0).default(0),
});

export type InstallationMediaInput = z.infer<typeof installationMediaSchema>;

const prioritySchema = z.enum(["low", "medium", "high", "urgent"]).default("medium");

export const createInstallationOrderSchema = z.object({
  contactName: z.string().trim().min(2, "El nombre es obligatorio").max(120),
  contactPhone: emptyToNull(30),
  contactDocument: emptyToNull(40),
  contactEmail: optionalEmail,
  addressText: z.string().trim().min(3, "La dirección es obligatoria").max(500),
  mapsUrl: emptyToNull(2000),
  latitude: optionalCoordinate,
  longitude: optionalCoordinate,
  city: emptyToNull(120),
  neighborhood: emptyToNull(120),
  title: z.string().trim().min(1).max(100).optional().default("Instalación nueva"),
  description: z.string().trim().min(1, "La descripción es obligatoria").max(4000),
  notes: emptyToNull(4000),
  priority: prioritySchema,
  employeeId: z.string().trim().min(1).optional().nullable(),
  windowStart: emptyToNull(80),
  windowEnd: emptyToNull(80),
  crmClientId: optionalPositiveInt,
  conversationId: optionalPositiveInt,
  media: z.array(installationMediaSchema).optional(),
});

export const editInstallationOrderSchema = z.object({
  action: z.literal("edit"),
  contactName: z.string().trim().min(2, "El nombre es obligatorio").max(120),
  contactPhone: emptyToNull(30),
  contactDocument: emptyToNull(40),
  contactEmail: optionalEmail,
  addressText: z.string().trim().min(3, "La dirección es obligatoria").max(500),
  mapsUrl: emptyToNull(2000),
  latitude: optionalCoordinate,
  longitude: optionalCoordinate,
  city: emptyToNull(120),
  neighborhood: emptyToNull(120),
  title: z.string().trim().min(1, "El título es obligatorio").max(100),
  description: z
    .string()
    .trim()
    .max(4000)
    .optional()
    .nullable()
    .transform((value) => (value ? value : null)),
  notes: emptyToNull(4000),
  priority: z.enum(["low", "medium", "high", "urgent"]),
  status: z.enum(["open", "scheduled", "done", "cancelled"]).optional(),
  employeeId: z.string().trim().min(1).nullable().optional(),
  windowStart: emptyToNull(80),
  windowEnd: emptyToNull(80),
  crmClientId: optionalPositiveInt,
  conversationId: optionalPositiveInt,
  media: z.array(installationMediaSchema).optional(),
});

export const finalizeInstallationOrderSchema = z.object({
  action: z.literal("finalize"),
  resolutionObservation: z
    .string()
    .trim()
    .min(3, "La observación debe tener al menos 3 caracteres")
    .max(4000),
  resolutionSolution: emptyToNull(4000),
});

export const reassignInstallationOrderSchema = z.object({
  action: z.literal("reassign"),
  employeeId: z.string().trim().min(1, "Selecciona un técnico"),
});

export const installationPatchSchema = z.discriminatedUnion("action", [
  editInstallationOrderSchema,
  reassignInstallationOrderSchema,
  finalizeInstallationOrderSchema,
]);

export const bulkInstallationOrdersSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("reassign"),
    ids: z.array(z.string().uuid()).min(1),
    employeeId: z.string().trim().min(1, "Selecciona un técnico"),
  }),
  z.object({
    action: z.literal("delete"),
    ids: z.array(z.string().uuid()).min(1),
  }),
]);
