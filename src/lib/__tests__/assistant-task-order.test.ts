import { describe, expect, it } from "vitest";
import { sortAssistantS1Tasks } from "../assistant-task-order";

const task = (id: string, ward: string, score = 1, status: "PENDING" | "IN_PROGRESS" | "DONE" = "PENDING", createdAt = 1) => ({
  id,
  ward,
  score,
  status,
  createdAt,
});

describe("sortAssistantS1Tasks", () => {
  it("keeps the same ward together and orders tasks there by dispatch score", () => {
    const sorted = sortAssistantS1Tasks([
      task("f8", "F8/1"),
      task("e8-low", "E8/19", 1),
      task("e8-high", "E8/42", 2),
    ]);

    expect(sorted.map((row) => row.id)).toEqual(["e8-high", "e8-low", "f8"]);
  });

  it("moves finished tasks below every unfinished task", () => {
    const sorted = sortAssistantS1Tasks([
      task("done", "A3", 1, "DONE"),
      task("in-progress", "E8", 1, "IN_PROGRESS"),
      task("pending", "F8"),
    ]);

    expect(sorted.map((row) => row.id)).toEqual(["in-progress", "pending", "done"]);
    expect(sortAssistantS1Tasks([
      task("done", "A3", 1, "DONE"),
      task("in-progress", "E8", 1, "DONE"),
      task("pending", "F8"),
    ]).map((row) => row.id)).toEqual(["pending", "done", "in-progress"]);
  });
});
