"use client";

import { useMemo, useState } from "react";

export const useTableSelection = <T extends string | number>(visibleIds: T[]) => {
  const [selectedIds, setSelectedIds] = useState<T[]>([]);

  const visibleIdSet = useMemo(() => new Set(visibleIds), [visibleIds]);

  const selectedVisibleIds = useMemo(
    () => selectedIds.filter((id) => visibleIdSet.has(id)),
    [selectedIds, visibleIdSet],
  );

  const allSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
  const someSelected = visibleIds.some((id) => selectedIds.includes(id));

  const isSelected = (id: T) => selectedIds.includes(id);

  const toggle = (id: T) => {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  const toggleAll = () => {
    setSelectedIds((current) => {
      if (visibleIds.length > 0 && visibleIds.every((id) => current.includes(id))) {
        return current.filter((id) => !visibleIdSet.has(id));
      }
      const next = new Set(current);
      visibleIds.forEach((id) => next.add(id));
      return Array.from(next);
    });
  };

  const toggleGroup = (groupIds: T[]) => {
    setSelectedIds((current) => {
      const allGroupSelected =
        groupIds.length > 0 && groupIds.every((id) => current.includes(id));
      if (allGroupSelected) {
        const groupSet = new Set(groupIds);
        return current.filter((id) => !groupSet.has(id));
      }
      const next = new Set(current);
      groupIds.forEach((id) => next.add(id));
      return Array.from(next);
    });
  };

  const clear = () => setSelectedIds([]);

  const removeIds = (ids: T[]) => {
    const removeSet = new Set(ids);
    setSelectedIds((current) => current.filter((id) => !removeSet.has(id)));
  };

  return {
    selectedIds,
    selectedVisibleIds,
    allSelected,
    someSelected,
    isSelected,
    toggle,
    toggleAll,
    toggleGroup,
    clear,
    removeIds,
    setSelectedIds,
  };
};
