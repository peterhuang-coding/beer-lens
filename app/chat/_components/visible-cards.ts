export const RECOMMENDATION_PICK_KEYS = ["topPick", "safePick", "explorePick"] as const;

export type RecommendationPickKey = (typeof RECOMMENDATION_PICK_KEYS)[number];

export type CardCandidate = {
  candidateId?: string | null;
};

export type CardPicks = Partial<
  Record<RecommendationPickKey | "avoidOrCaution", { candidateId?: string | null } | null | undefined>
>;

export type VisibleCards<T extends CardCandidate> = {
  recommended: T[];
  others: T[];
  recommendedIds: string[];
};

function normalizedId(candidateId: string | null | undefined): string {
  return candidateId?.trim() ?? "";
}

/**
 * Orders the three explicit recommendation picks, then keeps every other
 * unique candidate available for the collapsed, non-recommendation list.
 * Input arrays and candidate objects are never mutated.
 */
export function selectVisibleCards<T extends CardCandidate>(
  candidates: readonly T[] | null | undefined,
  picks: CardPicks | null | undefined,
): VisibleCards<T> {
  const byId = new Map<string, T>();
  const uniqueCandidates: T[] = [];

  for (const candidate of candidates ?? []) {
    const id = normalizedId(candidate.candidateId);
    if (id) {
      if (byId.has(id)) continue;
      byId.set(id, candidate);
    }
    uniqueCandidates.push(candidate);
  }

  const recommended: T[] = [];
  const recommendedIds: string[] = [];
  const selectedIds = new Set<string>();

  for (const key of RECOMMENDATION_PICK_KEYS) {
    const id = normalizedId(picks?.[key]?.candidateId);
    if (!id || selectedIds.has(id)) continue;

    const candidate = byId.get(id);
    if (!candidate) continue;

    selectedIds.add(id);
    recommendedIds.push(id);
    recommended.push(candidate);
  }

  const others = uniqueCandidates.filter((candidate) => {
    const id = normalizedId(candidate.candidateId);
    return !id || !selectedIds.has(id);
  });

  return { recommended, others, recommendedIds };
}
