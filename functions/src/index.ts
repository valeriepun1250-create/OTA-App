import { initializeApp } from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";
import { logger } from "firebase-functions";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { isAvailableForSlot } from "../../src/lib/attendance";
import { computeScore, dispatchTasksByLocation, type PendingTask } from "../../src/lib/allocation";
import { getTodayInHongKong, isBeforeS1BatchCutoff } from "../../src/lib/date";
import { Role, type AttendanceStatus, type TeamCode } from "../../src/types/db-enums";

// Firebase supplies the deployed project's databaseURL through FIREBASE_CONFIG.
initializeApp();

type StaffRecord = {
  id?: string;
  role?: string;
  active?: boolean;
  name?: string;
  team?: TeamCode | null;
  defaultStatus?: AttendanceStatus;
};

type AttendanceRecord = { status?: AttendanceStatus; note?: string | null };
type AssignmentRecord = {
  slot?: string;
  assistantId?: string | null;
  status?: string;
  createdAt?: number;
  ward: string;
  score?: number;
  content?: string | null;
  specialty?: string | null;
};

export const dispatchS1Tasks = onSchedule(
  {
    schedule: "55 8 * * *",
    timeZone: "Asia/Hong_Kong",
    region: "asia-east2",
    retryCount: 3,
    minBackoffSeconds: 60,
    maxBackoffSeconds: 300,
    timeoutSeconds: 300,
  },
  async () => {
    const date = getTodayInHongKong();
    const db = getDatabase();
    const [assignmentsSnapshot, staffSnapshot, attendanceSnapshot] = await Promise.all([
      db.ref(`assignments/${date}`).get(),
      db.ref("staff").get(),
      db.ref(`attendance/${date}`).get(),
    ]);

    const assignments = (assignmentsSnapshot.val() ?? {}) as Record<string, AssignmentRecord>;
    const staff = (staffSnapshot.val() ?? {}) as Record<string, StaffRecord>;
    const attendance = (attendanceSnapshot.val() ?? {}) as Record<string, AttendanceRecord>;
    const eligible = Object.entries(assignments).flatMap(([id, row]) =>
      row.slot === "S1" && !row.assistantId && row.status !== "CANCELLED" &&
      typeof row.createdAt === "number" && isBeforeS1BatchCutoff(row.createdAt, date)
        ? [{ id, row }]
        : []
    );

    const pool = Object.entries(staff)
      .filter(([, member]) => member.role === Role.ASSISTANT && member.active !== false)
      .filter(([id, member]) => {
        const record = attendance[id];
        return isAvailableForSlot(record?.status ?? member.defaultStatus ?? null, record?.note, "S1");
      })
      .map(([id, member]) => {
        const current = Object.values(assignments).filter((row) =>
          row.slot === "S1" && row.assistantId === id && row.status !== "CANCELLED" && row.status !== "DONE"
        );
        return {
          id,
          name: member.name ?? id,
          team: member.team ?? null,
          isRelieving: (member.name ?? "").trim().toLowerCase() === "medical relieving",
          currentPoints: current.reduce((sum, row) => sum + (row.score ?? computeScore(row.content)), 0),
          currentWards: current.map((row) => row.ward),
        };
      });

    if (eligible.length > 0 && pool.length === 0) {
      throw new Error(`S1 ${date}: ${eligible.length} eligible tasks but no assistants are on duty`);
    }

    const plan = dispatchTasksByLocation(
      eligible.map(({ id, row }): PendingTask => ({
        id,
        ward: row.ward,
        score: row.score ?? computeScore(row.content),
        specialty: row.specialty,
      })),
      pool.map((member) => ({
        id: member.id,
        currentWards: member.currentWards,
        currentScore: member.currentPoints,
        homeTeam: member.team,
        isRelieving: member.isRelieving,
      }))
    );

    let dispatched = 0;
    for (const assignment of plan) {
      const result = await db.ref(`assignments/${date}/${assignment.taskId}`).transaction((current) => {
        if (!current || current.assistantId || current.status === "CANCELLED") return;
        return { ...current, assistantId: assignment.assistantId, dispatchedAt: Date.now() };
      });
      if (result.committed) dispatched++;
    }

    logger.info("S1 daily distribution completed", {
      date,
      eligible: eligible.length,
      dispatched,
      availableAssistants: pool.length,
    });
  }
);
