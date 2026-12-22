import { parseWard, wardGroupKey } from "./allocation";
import type { AssignmentStatus } from "../types/db-enums";

type AssistantTask = {
  id: string;
  ward: string;
  score: number;
  createdAt: number;
  status: AssignmentStatus;
};

function compareLocation(a: string, b: string): number {
  let first: ReturnType<typeof parseWard> | null = null;
  let second: ReturnType<typeof parseWard> | null = null;
  try { first = parseWard(a); } catch { /* sort unrecognized wards by name */ }
  try { second = parseWard(b); } catch { /* sort unrecognized wards by name */ }
  if (first && second) {
    return first.cluster.localeCompare(second.cluster) ||
      first.floor - second.floor ||
      first.room.localeCompare(second.room);
  }
  if (first) return -1;
  if (second) return 1;
  return wardGroupKey(a).localeCompare(wardGroupKey(b));
}

/** Keep each ward together, following the same cluster and floor ordering used by S1 dispatch. */
export function sortAssistantS1Tasks<T extends AssistantTask>(tasks: readonly T[]): T[] {
  return [...tasks].sort((a, b) => {
    const aFinished = a.status === "DONE" || a.status === "CANCELLED";
    const bFinished = b.status === "DONE" || b.status === "CANCELLED";
    if (aFinished !== bFinished) return Number(aFinished) - Number(bFinished);

    const aWard = wardGroupKey(a.ward);
    const bWard = wardGroupKey(b.ward);
    if (aWard !== bWard) return compareLocation(a.ward, b.ward) || aWard.localeCompare(bWard);

    return b.score - a.score || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  });
}
