"use client";

import { Checkbox } from "@/components/ui/checkbox";

interface TableSelectCheckboxProps {
  checked: boolean | "indeterminate";
  onCheckedChange: () => void;
  label: string;
  disabled?: boolean;
}

export const TableSelectCheckbox = ({
  checked,
  onCheckedChange,
  label,
  disabled = false,
}: TableSelectCheckboxProps) => (
  <Checkbox
    checked={checked}
    disabled={disabled}
    onCheckedChange={() => onCheckedChange()}
    aria-label={label}
    onClick={(event) => event.stopPropagation()}
  />
);

export const headerSelectState = (
  allSelected: boolean,
  someSelected: boolean,
): boolean | "indeterminate" => {
  if (allSelected) return true;
  if (someSelected) return "indeterminate";
  return false;
};
