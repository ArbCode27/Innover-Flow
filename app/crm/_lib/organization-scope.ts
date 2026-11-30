export class OrganizationScopeError extends Error {
  readonly status: 400 | 403;

  constructor(message: string, status: 400 | 403 = 403) {
    super(message);
    this.name = "OrganizationScopeError";
    this.status = status;
  }
}

export const readIdsForScope = (input: {
  sessionOrganizationId: string;
  isFranchise: boolean;
  childIds: string[];
  franchiseId?: string | null;
}): { ids: string[] } => {
  if (input.isFranchise) {
    if (input.franchiseId && input.franchiseId !== input.sessionOrganizationId) {
      throw new OrganizationScopeError("Una franquicia solo puede ver sus propios datos");
    }
    return { ids: [input.sessionOrganizationId] };
  }

  const allowed = [input.sessionOrganizationId, ...input.childIds];
  const requested = input.franchiseId?.trim() || "";
  if (!requested || requested === "all") return { ids: allowed };
  if (!allowed.includes(requested)) {
    throw new OrganizationScopeError("Esa franquicia no pertenece a esta organización");
  }
  return { ids: [requested] };
};
