import { describe, expect, test } from "bun:test";
import { canSeeTicket, ticketListScope } from "../src/server/ticket-scope";

const ticket = { created_by: "creator", assigned_to: "assignee" };

describe("ticket scoping", () => {
  test("lets the creator and assignee see the ticket", () => {
    expect(canSeeTicket({ id: "creator" }, ticket)).toBe(true);
    expect(canSeeTicket({ id: "assignee" }, ticket)).toBe(true);
  });

  test("denies unrelated users and missing users", () => {
    expect(canSeeTicket({ id: "stranger" }, ticket)).toBe(false);
    expect(canSeeTicket(null, ticket)).toBe(false);
    expect(canSeeTicket({ id: "creator" }, null)).toBe(false);
  });

  test("allows a view-all user to open any ticket", () => {
    expect(canSeeTicket({ id: "staff" }, ticket, true)).toBe(true);
    expect(canSeeTicket({ id: "staff" }, { created_by: "x", assigned_to: null }, true)).toBe(true);
  });

  test("scopes the ticket list to creator or assignee without view-all", () => {
    expect(ticketListScope(false, "user-1")).toEqual({
      where: "(t.created_by = ? OR t.assigned_to = ?)",
      args: ["user-1", "user-1"],
    });
  });

  test("does not scope the ticket list for view-all users", () => {
    expect(ticketListScope(true, "user-1")).toEqual({ where: "1=1", args: [] });
  });
});
