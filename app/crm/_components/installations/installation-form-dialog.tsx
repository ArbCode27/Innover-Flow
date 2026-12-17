"use client";

import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  FIELD_TICKET_PRIORITY_LABELS,
  datetimeLocalToIso,
  toDatetimeLocalValue,
  type Technician,
} from "@/lib/field-tickets";
import type { InstallationMediaInput, InstallationOrder } from "@/lib/installation-orders";
import type { InstallationOrderPayload } from "../../_lib/installation-client";
import { CRM_DIALOG, CRM_SURFACES } from "../../_lib/crm-theme";

const UNASSIGNED = "__none__";

const formSchema = z
  .object({
    contactName: z.string().trim().min(2, "El nombre es obligatorio").max(120),
    contactPhone: z.string().trim().max(30),
    contactDocument: z.string().trim().max(40),
    contactEmail: z.string().trim().max(160),
    addressText: z.string().trim().min(3, "La dirección es obligatoria").max(500),
    mapsUrl: z.string().trim().max(2000),
    city: z.string().trim().max(120),
    neighborhood: z.string().trim().max(120),
    title: z.string().trim().min(1, "El título es obligatorio").max(100),
    description: z.string().trim().max(4000),
    notes: z.string().trim().max(4000),
    priority: z.enum(["low", "medium", "high", "urgent"]),
    status: z.enum(["open", "scheduled", "done", "cancelled"]).optional(),
    employeeId: z.string(),
    windowStart: z.string(),
    windowEnd: z.string(),
  })
  .superRefine((values, ctx) => {
    if (!values.description.trim() && values.status === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["description"],
        message: "La descripción es obligatoria",
      });
    }
    if (values.contactEmail && !z.string().email().safeParse(values.contactEmail).success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["contactEmail"],
        message: "Email inválido",
      });
    }
    const start = datetimeLocalToIso(values.windowStart);
    const end = datetimeLocalToIso(values.windowEnd);
    if (start && end && Date.parse(end) <= Date.parse(start)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["windowEnd"],
        message: "La fecha de fin debe ser posterior al inicio",
      });
    }
  });

type FormValues = z.infer<typeof formSchema>;

const emptyValues = (): FormValues => ({
  contactName: "",
  contactPhone: "",
  contactDocument: "",
  contactEmail: "",
  addressText: "",
  mapsUrl: "",
  city: "",
  neighborhood: "",
  title: "Instalación nueva",
  description: "",
  notes: "",
  priority: "medium",
  employeeId: UNASSIGNED,
  windowStart: "",
  windowEnd: "",
});

interface InstallationFormDialogProps {
  open: boolean;
  mode: "create" | "edit";
  order?: InstallationOrder | null;
  technicians: Technician[];
  onOpenChange: (open: boolean) => void;
  onUploadFacade: (file: File) => Promise<string>;
  onSubmit: (payload: InstallationOrderPayload) => Promise<void>;
}

export const InstallationFormDialog = ({
  open,
  mode,
  order,
  technicians,
  onOpenChange,
  onUploadFacade,
  onSubmit,
}: InstallationFormDialogProps) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [media, setMedia] = useState<InstallationMediaInput[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: emptyValues(),
  });

  useEffect(() => {
    if (!open) return;
    if (mode === "edit" && order) {
      form.reset({
        contactName: order.contactName,
        contactPhone: order.contactPhone || "",
        contactDocument: order.contactDocument || "",
        contactEmail: order.contactEmail || "",
        addressText: order.addressText,
        mapsUrl: order.mapsUrl || "",
        city: order.city || "",
        neighborhood: order.neighborhood || "",
        title: order.title,
        description: order.description || "",
        notes: order.notes || "",
        priority: order.priority,
        status: order.status,
        employeeId: order.employeeId || UNASSIGNED,
        windowStart: toDatetimeLocalValue(order.windowStart),
        windowEnd: toDatetimeLocalValue(order.windowEnd),
      });
      setMedia(
        (order.media || []).map((item, index) => ({
          mediaUrl: item.mediaUrl,
          mediaKind: item.mediaKind,
          sortOrder: item.sortOrder ?? index,
        })),
      );
      return;
    }
    form.reset(emptyValues());
    setMedia([]);
    setUploadError(null);
  }, [open, mode, order, form]);

  const handleUpload = async (files: FileList | null) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    setIsUploading(true);
    setUploadError(null);
    try {
      const uploaded: InstallationMediaInput[] = [];
      for (const file of list) {
        const mediaUrl = await onUploadFacade(file);
        uploaded.push({ mediaUrl, mediaKind: "facade", sortOrder: 0 });
      }
      setMedia((current) => {
        const next = [...current, ...uploaded];
        return next.map((item, index) => ({ ...item, sortOrder: index }));
      });
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "No se pudo subir la foto");
    } finally {
      setIsUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handleRemovePhoto = (index: number) => {
    setMedia((current) =>
      current
        .filter((_, itemIndex) => itemIndex !== index)
        .map((item, itemIndex) => ({ ...item, sortOrder: itemIndex })),
    );
  };

  const handleSubmit = form.handleSubmit(async (values) => {
    if (mode === "create" && !values.description.trim()) {
      form.setError("description", { message: "La descripción es obligatoria" });
      return;
    }
    const payload: InstallationOrderPayload = {
      contactName: values.contactName,
      contactPhone: values.contactPhone || null,
      contactDocument: values.contactDocument || null,
      contactEmail: values.contactEmail || null,
      addressText: values.addressText,
      mapsUrl: values.mapsUrl || null,
      city: values.city || null,
      neighborhood: values.neighborhood || null,
      title: values.title,
      description: values.description,
      notes: values.notes || null,
      priority: values.priority,
      status: mode === "edit" ? values.status : undefined,
      employeeId: values.employeeId === UNASSIGNED ? null : values.employeeId,
      windowStart: values.windowStart || null,
      windowEnd: values.windowEnd || null,
      media,
    };
    await onSubmit(payload);
    onOpenChange(false);
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`${CRM_DIALOG} max-h-[90vh] overflow-y-auto sm:max-w-2xl`}>
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>
              {mode === "create" ? "Nueva instalación" : `Editar orden #${order?.publicId || ""}`}
            </DialogTitle>
          </DialogHeader>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="installation-name">Nombre</Label>
              <Input id="installation-name" className={CRM_SURFACES.input} {...form.register("contactName")} />
              {form.formState.errors.contactName ? (
                <p className="text-xs text-rose-600">{form.formState.errors.contactName.message}</p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="installation-phone">Teléfono</Label>
              <Input id="installation-phone" className={CRM_SURFACES.input} {...form.register("contactPhone")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="installation-document">Documento</Label>
              <Input id="installation-document" className={CRM_SURFACES.input} {...form.register("contactDocument")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="installation-email">Email</Label>
              <Input id="installation-email" type="email" className={CRM_SURFACES.input} {...form.register("contactEmail")} />
              {form.formState.errors.contactEmail ? (
                <p className="text-xs text-rose-600">{form.formState.errors.contactEmail.message}</p>
              ) : null}
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="installation-address">Dirección</Label>
              <Input id="installation-address" className={CRM_SURFACES.input} {...form.register("addressText")} />
              {form.formState.errors.addressText ? (
                <p className="text-xs text-rose-600">{form.formState.errors.addressText.message}</p>
              ) : null}
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="installation-maps">Google Maps</Label>
              <Input id="installation-maps" className={CRM_SURFACES.input} {...form.register("mapsUrl")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="installation-city">Ciudad</Label>
              <Input id="installation-city" className={CRM_SURFACES.input} {...form.register("city")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="installation-neighborhood">Barrio</Label>
              <Input id="installation-neighborhood" className={CRM_SURFACES.input} {...form.register("neighborhood")} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="installation-title">Título</Label>
              <Input id="installation-title" className={CRM_SURFACES.input} {...form.register("title")} />
              {form.formState.errors.title ? (
                <p className="text-xs text-rose-600">{form.formState.errors.title.message}</p>
              ) : null}
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="installation-description">Descripción</Label>
              <Textarea id="installation-description" className={`min-h-24 ${CRM_SURFACES.input}`} {...form.register("description")} />
              {form.formState.errors.description ? (
                <p className="text-xs text-rose-600">{form.formState.errors.description.message}</p>
              ) : null}
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="installation-notes">Notas</Label>
              <Textarea id="installation-notes" className={`min-h-20 ${CRM_SURFACES.input}`} {...form.register("notes")} />
            </div>
            <div className="space-y-2">
              <Label>Prioridad</Label>
              <Controller
                control={form.control}
                name="priority"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className={`w-full ${CRM_SURFACES.input}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(FIELD_TICKET_PRIORITY_LABELS).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
            <div className="space-y-2">
              <Label>Técnico</Label>
              <Controller
                control={form.control}
                name="employeeId"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className={`w-full ${CRM_SURFACES.input}`} aria-label="Técnico">
                      <SelectValue placeholder="Sin asignar" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={UNASSIGNED}>Sin asignar</SelectItem>
                      {technicians.map((technician) => (
                        <SelectItem key={technician.id} value={technician.id}>
                          {technician.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
            {mode === "edit" ? (
              <div className="space-y-2">
                <Label>Estado</Label>
                <Controller
                  control={form.control}
                  name="status"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger className={`w-full ${CRM_SURFACES.input}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="open">Abierto</SelectItem>
                        <SelectItem value="scheduled">Agendado</SelectItem>
                        <SelectItem value="done">Cerrado</SelectItem>
                        <SelectItem value="cancelled">Cancelado</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="installation-start">Inicio</Label>
              <Input id="installation-start" type="datetime-local" className={CRM_SURFACES.input} {...form.register("windowStart")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="installation-end">Fin</Label>
              <Input id="installation-end" type="datetime-local" className={CRM_SURFACES.input} {...form.register("windowEnd")} />
              {form.formState.errors.windowEnd ? (
                <p className="text-xs text-rose-600">{form.formState.errors.windowEnd.message}</p>
              ) : null}
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="installation-facade">Fotos de fachada</Label>
              <input
                ref={fileRef}
                id="installation-facade"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="sr-only"
                onChange={(event) => void handleUpload(event.target.files)}
              />
              <Button
                type="button"
                variant="outline"
                disabled={isUploading}
                onClick={() => fileRef.current?.click()}
              >
                {isUploading ? "Subiendo..." : "Agregar fotos"}
              </Button>
              {uploadError ? <p className="text-xs text-rose-600">{uploadError}</p> : null}
              {media.length ? (
                <ul className="grid grid-cols-3 gap-2">
                  {media.map((item, index) => (
                    <li key={`${item.mediaUrl}-${index}`} className="space-y-1">
                      <img
                        src={item.mediaUrl}
                        alt={`Fachada ${index + 1}`}
                        className="h-24 w-full rounded-md object-cover"
                      />
                      <Button type="button" variant="ghost" size="sm" onClick={() => handleRemovePhoto(index)}>
                        Quitar
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={`text-xs ${CRM_SURFACES.textMuted}`}>Sin fotos de fachada</p>
              )}
            </div>
          </div>
          <DialogFooter className="mt-5">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting || isUploading}>
              {form.formState.isSubmitting ? "Guardando..." : "Guardar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
