import type { InstallationStatus } from "./types";

export const deriveInstallationStatus = (input: {
  explicitStatus?: InstallationStatus | null;
  currentStatus?: InstallationStatus | null;
  employeeId?: string | null;
  windowStart?: string | null;
  windowEnd?: string | null;
}): InstallationStatus => {
  if (input.explicitStatus) return input.explicitStatus;
  if (input.currentStatus === "done" || input.currentStatus === "cancelled") {
    return input.currentStatus;
  }
  if (input.employeeId && input.windowStart && input.windowEnd) return "scheduled";
  return "open";
};

export const assertInstallationWindow = (
  windowStart: string | null,
  windowEnd: string | null,
) => {
  if (!windowStart && !windowEnd) return;
  if ((windowStart && !windowEnd) || (!windowStart && windowEnd)) return;
  const start = Date.parse(windowStart || "");
  const end = Date.parse(windowEnd || "");
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    throw new Error("end_before_start");
  }
};
