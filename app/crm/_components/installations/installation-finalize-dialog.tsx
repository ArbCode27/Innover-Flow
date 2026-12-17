"use client";

import { useForm } from "react-hook-form";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { InstallationOrder } from "@/lib/installation-orders";
import { CRM_DIALOG, CRM_SURFACES } from "../../_lib/crm-theme";

const schema = z.object({
  resolutionObservation: z
    .string()
    .trim()
    .min(3, "La observación debe tener al menos 3 caracteres")
    .max(4000),
  resolutionSolution: z.string().trim().max(4000),
});

interface InstallationFinalizeDialogProps {
  open: boolean;
  order: InstallationOrder | null;
  onOpenChange: (open: boolean) => void;
  onFinalize: (id: string, observation: string, solution: string | null) => Promise<void>;
}

export const InstallationFinalizeDialog = ({
  open,
  order,
  onOpenChange,
  onFinalize,
}: InstallationFinalizeDialogProps) => {
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { resolutionObservation: "", resolutionSolution: "" },
  });

  const handleSubmit = form.handleSubmit(async (values) => {
    if (!order) return;
    await onFinalize(order.id, values.resolutionObservation, values.resolutionSolution || null);
    form.reset();
    onOpenChange(false);
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={CRM_DIALOG}>
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Finalizar {order ? `#${order.publicId}` : "orden"}</DialogTitle>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="installation-observation">Observación de lo hecho en sitio</Label>
              <Textarea
                id="installation-observation"
                className={`min-h-28 ${CRM_SURFACES.input}`}
                {...form.register("resolutionObservation")}
              />
              {form.formState.errors.resolutionObservation ? (
                <p className="text-xs text-rose-600">
                  {form.formState.errors.resolutionObservation.message}
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="installation-solution">Solución (opcional)</Label>
              <Textarea
                id="installation-solution"
                className={`min-h-20 ${CRM_SURFACES.input}`}
                {...form.register("resolutionSolution")}
              />
            </div>
          </div>
          <DialogFooter className="mt-5">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? "Cerrando..." : "Cerrar orden"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
