"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CRM_MENU, CRM_MENU_ITEM, CRM_SURFACES } from "../../_lib/crm-theme";
import type { FranchiseOption } from "../../_lib/types";

export const FranchiseScopeBar = ({
  franchises,
  value,
  onChange,
}: {
  franchises: FranchiseOption[];
  value: string;
  onChange: (value: string) => void;
}) => (
  <div className={`mb-2 flex flex-wrap items-center gap-3 rounded-2xl border px-3 py-2 md:mb-3 ${CRM_SURFACES.border} bg-[var(--crm-dialog)]`}>
    <label htmlFor="franchise-scope" className={`text-sm font-medium ${CRM_SURFACES.textPrimary}`}>
      Franquicia
    </label>
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id="franchise-scope" className="w-full sm:w-64" aria-label="Filtrar por franquicia">
        <SelectValue placeholder="Todas las franquicias" />
      </SelectTrigger>
      <SelectContent className={CRM_MENU}>
        <SelectItem value="all" className={CRM_MENU_ITEM}>
          Todas las franquicias
        </SelectItem>
        {franchises.map((item) => (
          <SelectItem key={item.id} value={item.id} className={CRM_MENU_ITEM}>
            {item.saeFranchiseName || item.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
    <p className={`text-xs ${CRM_SURFACES.textMuted}`}>
      La vista incluye los datos de las franquicias. Para modificarlos, entra a esa organización.
    </p>
  </div>
);
