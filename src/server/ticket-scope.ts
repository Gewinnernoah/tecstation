export type TicketViewer = { id?: string | null } | null | undefined;
export type TicketOwnership = { created_by?: string | null; assigned_to?: string | null };

/** A viewer may open a ticket they created, are assigned to, or may view all. */
export function canSeeTicket(user: TicketViewer, ticket: TicketOwnership | null | undefined, canViewAll = false): boolean {
  const userId = user?.id;
  if (!userId || !ticket) return false;
  return Boolean(canViewAll) || ticket.created_by === userId || ticket.assigned_to === userId;
}

/** SQL scope for the ticket list and its status counts. */
export function ticketListScope(canViewAll: boolean, userId: string, alias = "t"): { where: string; args: string[] } {
  if (canViewAll) return { where: "1=1", args: [] };
  return {
    where: `(${alias}.created_by = ? OR ${alias}.assigned_to = ?)`,
    args: [userId, userId]
  };
}
