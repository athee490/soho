import { afterEach, describe, expect, it, vi } from "vitest";
import type { Membership } from "../api-client";
import { chooseMembershipContext } from "./tenant-context";
import { clearTenantSubscriptions, registerTenantSubscription } from "./tenant-subscriptions";

const orgA = "11111111-1111-4111-8111-111111111111";
const workspaceA = "22222222-2222-4222-8222-222222222222";
const branchA = "33333333-3333-4333-8333-333333333333";
const branchB = "44444444-4444-4444-8444-444444444444";
const orgB = "55555555-5555-4555-8555-555555555555";
const workspaceB = "66666666-6666-4666-8666-666666666666";
const memberships: Membership[] = [
  { organisationId: orgA, organisationName: "Northstar", workspaceId: workspaceA, workspaceName: "Bengaluru", role: "viewer", branchIds: [branchA, branchB], branches: [{ id: branchA, name: "Head office" }, { id: branchB, name: "Warehouse" }] },
  { organisationId: orgB, organisationName: "Acme", workspaceId: workspaceB, workspaceName: "Main", role: "admin", branchIds: [], branches: [] },
];

afterEach(() => clearTenantSubscriptions());

describe("tenant context restoration", () => {
  it("restores an authorised organisation, workspace, and branch from the URL", () => {
    expect(chooseMembershipContext(memberships, `?org=${orgA}&workspace=${workspaceA}&branch=${branchB}`)).toEqual({ membership: memberships[0], branchId: branchB });
  });

  it("falls back to a valid membership and branch when restored URL scope is stale", () => {
    expect(chooseMembershipContext(memberships, `?org=${orgA}&workspace=${workspaceA}&branch=${orgB}`)).toEqual({ membership: memberships[0], branchId: branchA });
    expect(chooseMembershipContext(memberships, `?org=${orgB}&workspace=${orgA}&branch=${branchA}`)).toEqual({ membership: memberships[0], branchId: branchA });
  });

  it("restores a workspace with no branch restriction as all branches", () => {
    expect(chooseMembershipContext(memberships, `?org=${orgB}&workspace=${workspaceB}`)).toEqual({ membership: memberships[1], branchId: "" });
  });
});

describe("tenant subscription invalidation", () => {
  it("closes all active tenant subscriptions and unregisters them", () => {
    const closeFirst = vi.fn();
    const closeSecond = vi.fn();
    registerTenantSubscription(closeFirst);
    registerTenantSubscription(closeSecond);
    clearTenantSubscriptions();
    clearTenantSubscriptions();
    expect(closeFirst).toHaveBeenCalledTimes(1);
    expect(closeSecond).toHaveBeenCalledTimes(1);
  });

  it("continues clearing subscriptions when one teardown throws", () => {
    const closeThrowing = vi.fn(() => { throw new Error("close failed"); });
    const closeRemaining = vi.fn();
    registerTenantSubscription(closeThrowing);
    registerTenantSubscription(closeRemaining);
    clearTenantSubscriptions();
    expect(closeThrowing).toHaveBeenCalledTimes(1);
    expect(closeRemaining).toHaveBeenCalledTimes(1);
  });
});
