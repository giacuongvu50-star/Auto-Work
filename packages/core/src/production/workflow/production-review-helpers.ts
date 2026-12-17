import type { ProductionReview } from "./production-video";

/** A known or unresolved action error cannot be waived by accepting an overall style match. */
export function blockingActionReview(report: ProductionReview | null | undefined): boolean {
  return !!report?.items.some((item) => item.aspect === "action" && item.verdict !== "close");
}
