"use client";

import { Suspense, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { S1_SPECIALTY_OPTIONS, TEAM_LABEL, TEAM_ORDER, type TeamCode } from "@/types/db-enums";
import { S1_MAX_POINTS, type TeamPoolQuota } from "@/lib/allocation";
import { getTodayInHongKong, isBeforeS1BatchCutoff } from "@/lib/date";
import {
  assignFirebaseS1Task,
  assignFirebaseS1Tasks,
  createFirebaseS1Task,
  deleteFirebaseS1Task,
  dispatchFirebaseS1Tasks,
  getFirebaseS1Pool,
  getFirebaseS1Tasks,
  listenToFirebaseS1,
  reassignFirebaseS1Task,
  updateFirebaseS1Task,
} from "@/lib/firebase-s1";
import {
  getCachedFirebaseAttendancePage,
  listenToFirebaseAttendancePage,
} from "@/lib/firebase-attendance";
import { generateFirebaseAutoSchedule, getFirebasePcaState } from "@/lib/firebase-pca";

type Mode = "S1" | "PCA";
const MODE_OPTIONS: { value: Mode; label: string }[] = [
  { value: "S1", label: "S1 Task Distribution" },
  { value: "PCA", label: "S2-S5 PCA Distribution" },
];

const PCA_SLOT_TIME: Record<"S2" | "S3" | "S4" | "S5", string> = {
  S2: "10:00-11:15",
  S3: "11:15-12:30",
  S4: "13:30-15:15",
  S5: "15:15-17:00",
};
const PCA_SLOTS = ["S2", "S3", "S4", "S5"] as const;
const TASK_STATUS_META: Record<string, { label: string; className: string }> = {
  PENDING: {
    label: "Pending",
    className: "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200",
  },
  IN_PROGRESS: {
    label: "In Progress",
    className: "bg-yellow-100 text-yellow-800 ring-1 ring-inset ring-yellow-200",
  },
  DONE: {
    label: "Done",
    className: "bg-emerald-100 text-emerald-800 ring-1 ring-inset ring-emerald-200",
  },
};

function TaskStatusBadge({ status }: { status: string }) {
  const meta =
    TASK_STATUS_META[status] ?? {
      label: status.replace(/_/g, " "),
      className: "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200",
    };

  return <span className={`badge ${meta.className}`}>{meta.label}</span>;
}

function PencilIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M19 6l-1 14H6L5 6" />
      <path d="M10 11v5" />
      <path d="M14 11v5" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

interface TaskRow {
  id: string;
  ward: string;
  initial: string | null;
  hnPrefix: string | null;
  therapistName: string | null;
  specialty: string | null;
  content: string | null;
  score: number;
  status: string;
  assistantId: string | null;
  assistantName: string | null;
  assistantTeam: string | null;
  isPending: boolean;
  createdAt: number;
}

interface S1AssignmentPoolRow {
  id: string;
  name: string;
  team: TeamCode | null;
  isRelieving: boolean;
  currentPoints: number;
  currentWards: string[];
}

function assistantLeaveLabels(
  assistants: NonNullable<ReturnType<typeof getCachedFirebaseAttendancePage>>["assistants"]
) {
  return assistants.flatMap((assistant) => {
    if (assistant.todayStatus === "PRESENT") return [];
    if (assistant.todayStatus === "PM_ONLY") return [`${assistant.name} (AM)`];
    if (assistant.todayStatus === "AM_ONLY") return [`${assistant.name} (PM)`];
    if (assistant.todayStatus === "OTHER") {
      const slots = assistant.unavailableSlots ?? [];
      return slots.length > 0 ? [`${assistant.name} (${slots.join(", ")})`] : [assistant.name];
    }
    return [assistant.name];
  });
}

export default function AssignPage() {
  return (
    <Suspense fallback={<AssignPageSkeleton />}>
      <AssignPageContent />
    </Suspense>
  );
}

function AssignPageContent() {
  const searchParams = useSearchParams();
  const today = getTodayInHongKong();
  const [dateStr, setDateStr] = useState(searchParams.get("date") ?? today);
  const [mode, setMode] = useState<Mode>("S1");
  const [hongKongTime, setHongKongTime] = useState("");

  useEffect(() => {
    const updateTime = () => setHongKongTime(new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Hong_Kong", hour: "2-digit", minute: "2-digit", hour12: false,
    }).format(new Date()));
    updateTime();
    const timer = window.setInterval(updateTime, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const s1RequestIdRef = useRef(0);
  const selectedDateRef = useRef(dateStr);
  selectedDateRef.current = dateStr;
  const [s1AssignmentPool, setS1AssignmentPool] = useState<S1AssignmentPoolRow[]>([]);
  const [assistantLeaveStatus, setAssistantLeaveStatus] = useState<string[]>(() =>
    assistantLeaveLabels(getCachedFirebaseAttendancePage(dateStr)?.assistants ?? [])
  );
  const [lateAssigneeByTask, setLateAssigneeByTask] = useState<Record<string, string>>({});
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [bulkAssistantId, setBulkAssistantId] = useState("");
  const [quotas, setQuotas] = useState<{
    am: TeamPoolQuota[];
    pm: TeamPoolQuota[];
    amOnDuty: number;
    pmOnDuty: number;
  } | null>(null);
  const [usage, setUsage] = useState<Record<string, { am: number; pm: number }>>({});
  const [board, setBoard] = useState<
    Record<string, Record<string, { id: string; name: string; homeTeam: TeamCode | null }[]>> | null
  >(null);

  const [pending, startTransition] = useTransition();
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTask, setEditingTask] = useState({
    ward: "", initial: "", hnPrefix: "", therapistName: "", specialty: "Medical", content: "",
  });
  const [editingAssistantId, setEditingAssistantId] = useState("");
  const [isTaskSearchOpen, setIsTaskSearchOpen] = useState(false);
  const [taskSearch, setTaskSearch] = useState("");
  const [taskError, setTaskError] = useState("");
  const taskSearchInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    ward: "",
    initial: "",
    hnPrefix: "",
    therapistName: "",
    specialty: "Medical",
    content: "",
  });

  const isS1 = mode === "S1";
  const batchIsOpen = dateStr < today || (dateStr === today && hongKongTime >= "08:55");
  const pendingCount = tasks.filter((t) => t.isPending).length;
  const autoBatchCount = tasks.filter((task) =>
    task.isPending && isBeforeS1BatchCutoff(task.createdAt, dateStr)
  ).length;
  const selectedTasks = tasks.filter((task) => task.isPending && selectedTaskIds.includes(task.id));
  const selectedPoints = selectedTasks.reduce((total, task) => total + task.score, 0);
  const bulkAssistant = s1AssignmentPool.find((assistant) => assistant.id === bulkAssistantId);
  const taskSearchTerm = taskSearch.trim().toLowerCase();
  const filteredTasks = useMemo(() => {
    if (!taskSearchTerm) return tasks;

    return tasks.filter((task) =>
      [
        task.ward,
        task.initial,
        task.hnPrefix,
        task.therapistName,
        task.specialty ?? "Medical",
        task.content,
        String(task.score),
        task.assistantName,
        task.assistantTeam,
        task.status,
        task.isPending ? "pending" : "assigned",
      ].some((value) => value?.toLowerCase().includes(taskSearchTerm))
    );
  }, [tasks, taskSearchTerm]);
  const visiblePendingTasks = filteredTasks.filter((task) => task.isPending);
  const allVisiblePendingSelected = visiblePendingTasks.length > 0 &&
    visiblePendingTasks.every((task) => selectedTaskIds.includes(task.id));
  const isTaskFormComplete =
    !!form.ward.trim() &&
    !!form.initial.trim() &&
    !!form.hnPrefix.trim() &&
    !!form.therapistName.trim() &&
    !!form.specialty.trim() &&
    !!form.content.trim();

  const refreshS1 = () => {
    startTransition(async () => {
      await refreshS1Data();
    });
  };

  // All therapists share the same Firebase task pool.
  const refreshS1Data = async () => {
    const requestedDate = dateStr;
    const requestId = ++s1RequestIdRef.current;
    const [list, pool] = await Promise.all([
      getFirebaseS1Tasks(requestedDate),
      getFirebaseS1Pool(requestedDate),
    ]);
    if (selectedDateRef.current !== requestedDate || requestId !== s1RequestIdRef.current) return;
    setTasks(list);
    setSelectedTaskIds((current) => current.filter((id) => list.some((task) => task.id === id && task.isPending)));
    setS1AssignmentPool(pool as S1AssignmentPoolRow[]);
  };

  const refreshS2S5 = () => {
    startTransition(async () => {
      const state = await getFirebasePcaState(dateStr);
      setQuotas(state.quotas);
      setUsage(state.usage);
      setBoard(state.board);
    });
  };

  useEffect(() => {
    if (isS1) {
      setTasks([]);
      setS1AssignmentPool([]);
      refreshS1();
      return;
    }
    refreshS2S5();
  }, [dateStr, mode]);

  useEffect(() => {
    if (!isS1) return;
    const unsubscribe = listenToFirebaseS1(dateStr, () => {
      if (!pending) void refreshS1Data();
    }, (error) => setTaskError(error.message));
    return () => {
      unsubscribe();
    };
  }, [dateStr, isS1, pending]);

  useEffect(() => {
    if (!isS1) return;
    const cached = getCachedFirebaseAttendancePage(dateStr);
    setAssistantLeaveStatus(assistantLeaveLabels(cached?.assistants ?? []));
    return listenToFirebaseAttendancePage(
      dateStr,
      ({ assistants }) => {
        setAssistantLeaveStatus(assistantLeaveLabels(assistants));
        if (!pending) void refreshS1Data();
      },
      (error) => setTaskError(error.message)
    );
  }, [dateStr, isS1, pending]);

  useEffect(() => {
    if (isTaskSearchOpen) {
      taskSearchInputRef.current?.focus();
    }
  }, [isTaskSearchOpen]);

  const handleAddTask = () => {
    if (!isTaskFormComplete) return;
    startTransition(async () => {
      try {
        setTaskError("");
        await createFirebaseS1Task({
          date: dateStr,
          ward: form.ward.trim(),
          initial: form.initial.trim(),
          hnPrefix: form.hnPrefix.trim(),
          therapistName: form.therapistName.trim(),
          specialty: form.specialty.trim(),
          content: form.content.trim(),
        });
        setForm((f) => ({ ...f, ward: "", initial: "", hnPrefix: "", content: "" }));
        refreshS1();
      } catch (error) {
        setTaskError(error instanceof Error ? error.message : "Task submission failed");
      }
    });
  };

  const handleBatchDispatch = () => {
    if (!batchIsOpen) return;
    startTransition(async () => {
      try {
        setTaskError("");
        await dispatchFirebaseS1Tasks(dateStr);
        await refreshS1Data();
      } catch (error) {
        setTaskError(error instanceof Error ? error.message : "Auto batch failed");
      }
    });
  };

  const handleLateAssign = (task: TaskRow) => {
    const assistantId = lateAssigneeByTask[task.id];
    if (!assistantId) return;
    startTransition(async () => {
      try {
        setTaskError("");
        await assignFirebaseS1Task(dateStr, task.id, assistantId);
        setLateAssigneeByTask((current) => {
          const next = { ...current };
          delete next[task.id];
          return next;
        });
        refreshS1();
      } catch (error) {
        setTaskError(error instanceof Error ? error.message : "Direct assignment failed");
      }
    });
  };

  const handleBulkAssign = () => {
    if (!bulkAssistantId || selectedTasks.length === 0) return;
    const chosen = [...selectedTasks];
    startTransition(async () => {
      try {
        setTaskError("");
        const result = await assignFirebaseS1Tasks(dateStr, chosen.map((task) => task.id), bulkAssistantId);
        setSelectedTaskIds(result.failures.map((failure) => failure.assignmentId));
        if (result.failures.length > 0) {
          const failedWards = result.failures.map((failure) => chosen.find((task) => task.id === failure.assignmentId)?.ward ?? failure.assignmentId);
          setTaskError(`${result.assigned} assigned; ${result.failures.length} could not be assigned (${failedWards.join(", ")}). Refresh and try again.`);
        }
        await refreshS1Data();
      } catch (error) {
        setTaskError(error instanceof Error ? error.message : "Direct assignment failed");
      }
    });
  };

  const handleDeleteTask = (task: TaskRow) => {
    if (!confirm(`Delete S1 task for ${task.ward}?`)) return;
    startTransition(async () => {
      try {
        setTaskError("");
        await deleteFirebaseS1Task(dateStr, task.id);
        if (editingTaskId === task.id) {
          setEditingTaskId(null);
        }
        refreshS1();
      } catch (error) {
        setTaskError(error instanceof Error ? error.message : "Task deletion failed");
      }
    });
  };

  const startEditingTask = (task: TaskRow) => {
    setEditingTaskId(task.id);
    setEditingAssistantId(task.assistantId ?? "");
    setEditingTask({
      ward: task.ward,
      initial: task.initial ?? "",
      hnPrefix: task.hnPrefix ?? "",
      therapistName: task.therapistName ?? "",
      specialty: task.specialty ?? "Medical",
      content: task.content ?? "",
    });
  };

  const isEditingTaskComplete = Object.values(editingTask).every((value) => !!value.trim());
  const handleSaveTask = () => {
    if (!editingTaskId || !isEditingTaskComplete) return;
    const original = tasks.find((task) => task.id === editingTaskId);
    if (!original) return;
    startTransition(async () => {
      try {
        setTaskError("");
        if (original.assistantId && editingAssistantId !== original.assistantId) {
          if (!editingAssistantId) throw new Error("Choose a replacement assistance");
          await reassignFirebaseS1Task(dateStr, editingTaskId, original.assistantId, editingAssistantId, editingTask);
        } else {
          await updateFirebaseS1Task(dateStr, editingTaskId, editingTask);
        }
        setEditingTaskId(null);
        await refreshS1Data();
      } catch (error) {
        setTaskError(error instanceof Error ? error.message : "Task update failed");
      }
    });
  };

  return (
    <main className="app-shell">
      <header className="page-hero">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="badge bg-teal-100 text-teal-800">Therapist Workflow</p>
            <h1 className="mt-3 text-2xl font-bold sm:text-3xl">Therapist Assignment</h1>
          </div>
          <Link href="/" className="btn btn-secondary">
            ← Home
          </Link>
        </div>
      </header>

      <section className="panel">
        <div className="flex flex-wrap gap-4">
          <label className="block min-w-[180px] flex-[1_1_180px]">
            <span className="text-sm font-semibold">Date</span>
            <input
              type="date"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="input-base"
            />
          </label>
          <label className="block min-w-[260px] flex-[1_1_260px]">
            <span className="text-sm font-semibold">Mode</span>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as Mode)}
              className="input-base"
            >
              {MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section
        className={`mt-4 rounded-2xl border p-4 text-sm ${
          isS1
            ? "border-amber-200 bg-amber-50/90 text-amber-900"
            : "border-teal-200 bg-teal-50/90 text-teal-900"
        }`}
      >
        {isS1 ? (
          <>
            <strong>Assistance leave status:</strong>{" "}
            {assistantLeaveStatus.length > 0 ? assistantLeaveStatus.join(", ") : "None"}
          </>
        ) : (
          <strong>PCA Auto Distribution</strong>
        )}
      </section>

      {isS1 && (
        <>
          <section className="panel mt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">New Task</h2>
              <span className="badge bg-slate-100 text-slate-700">
                Preview Score: {/moca/i.test(form.content) ? 2 : 1}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-[repeat(16,minmax(0,1fr))]">
              <Field
                label="Ward / Bed no. *"
                value={form.ward}
                onChange={(v) => setForm((f) => ({ ...f, ward: v }))}
                placeholder="e.g. E8/19"
                className="md:col-span-2"
              />
              <Field
                label="Initial *"
                value={form.initial}
                onChange={(v) => setForm((f) => ({ ...f, initial: v }))}
                placeholder="e.g. Chan TM"
                className="md:col-span-2"
              />
              <Field
                label="NH no. *"
                value={form.hnPrefix}
                onChange={(v) => setForm((f) => ({ ...f, hnPrefix: v }))}
                placeholder="e.g. 296X"
                className="md:col-span-2"
              />
              <Field
                label="Therapist *"
                value={form.therapistName}
                onChange={(v) => setForm((f) => ({ ...f, therapistName: v }))}
                placeholder="e.g. Jamie"
                className="md:col-span-2"
              />
              <SpecialtyField
                value={form.specialty}
                onChange={(v) => setForm((f) => ({ ...f, specialty: v }))}
                className="md:col-span-2"
              />
              <Field
                label="Content *"
                value={form.content}
                onChange={(v) => setForm((f) => ({ ...f, content: v }))}
                placeholder="e.g. MoCA cognitive assessment"
                className="md:col-span-6"
              />
            </div>

            <div className="mt-4 flex flex-wrap justify-end gap-2">
              {taskError && (
                <div className="mr-auto rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
                  {taskError}
                </div>
              )}
              <button
                onClick={handleBatchDispatch}
                disabled={pending || autoBatchCount === 0 || !batchIsOpen}
                className="btn btn-secondary"
                title="Run the automatic S1 batch using specialty, location, and point balancing"
              >
                Retry Auto Batch ({autoBatchCount})
              </button>
              <button
                onClick={handleAddTask}
                disabled={pending || !isTaskFormComplete}
                className="btn btn-accent"
              >
                Submit Task
              </button>
            </div>
          </section>

          <section className="mt-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <h2 className="text-lg font-semibold">S1 Tasks · {dateStr}</h2>
                <span className="text-sm font-medium text-teal-700">Tasks submitted before 8:55am HKT enter the auto batch. Later tasks need Direct Assign.</span>
                <button
                  type="button"
                  onClick={() => {
                    if (isTaskSearchOpen) {
                      setTaskSearch("");
                      setIsTaskSearchOpen(false);
                      return;
                    }
                    setIsTaskSearchOpen(true);
                  }}
                  className="btn btn-secondary h-9 w-9 min-h-0 p-0"
                  aria-label={isTaskSearchOpen ? "Close S1 task search" : "Search S1 tasks"}
                  title={isTaskSearchOpen ? "Close search" : "Search"}
                >
                  <SearchIcon />
                </button>
                {isTaskSearchOpen && (
                  <div className="w-full sm:w-64">
                    <label htmlFor="s1-task-search" className="sr-only">
                      Search S1 tasks
                    </label>
                    <input
                      id="s1-task-search"
                      ref={taskSearchInputRef}
                      type="text"
                      value={taskSearch}
                      onChange={(e) => setTaskSearch(e.target.value)}
                      placeholder="Search tasks"
                      className="input-base mt-0 h-9"
                    />
                  </div>
                )}
              </div>
              <span className="text-sm text-slate-600">
                {taskSearchTerm ? `Showing ${filteredTasks.length} of ${tasks.length}` : `Total ${tasks.length}`} · Pending{" "}
                {pendingCount}
              </span>
            </div>

            {selectedTasks.length > 0 && <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-teal-200 bg-teal-50 p-3">
              <div className="min-w-40 text-sm font-semibold text-teal-900">
                Direct Assign · {selectedTasks.length} selected · {selectedPoints} pts
              </div>
              <label className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-700">
                <span className="whitespace-nowrap">Assign selected tasks to</span>
                <select
                  value={bulkAssistantId}
                  onChange={(event) => setBulkAssistantId(event.target.value)}
                  disabled={pending || s1AssignmentPool.length === 0}
                  className="input-base mt-0 w-52 max-w-full"
                >
                  <option value="">Choose assistance</option>
                  {s1AssignmentPool.map((assistant) => (
                    <option key={assistant.id} value={assistant.id}>
                      {assistant.name} · {assistant.currentPoints} pts
                    </option>
                  ))}
                </select>
              </label>
              {bulkAssistant && selectedTasks.length > 0 && (
                <span className={`text-sm font-medium ${bulkAssistant.currentPoints + selectedPoints > S1_MAX_POINTS ? "text-amber-800" : "text-teal-800"}`}>
                  After assign: {bulkAssistant.currentPoints + selectedPoints} pts
                  {bulkAssistant.currentPoints + selectedPoints > S1_MAX_POINTS ? " · over 10" : ""}
                </span>
              )}
              <button
                type="button"
                onClick={handleBulkAssign}
                disabled={pending || selectedTasks.length === 0 || !bulkAssistantId}
                className="btn btn-primary"
              >
                Direct Assign Selected
              </button>
            </div>}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select all visible pending S1 tasks"
                        checked={allVisiblePendingSelected}
                        disabled={pending || visiblePendingTasks.length === 0}
                        onChange={(event) => setSelectedTaskIds((current) => event.target.checked
                          ? [...new Set([...current, ...visiblePendingTasks.map((task) => task.id)])]
                          : current.filter((id) => !visiblePendingTasks.some((task) => task.id === id)))}
                        className="h-4 w-4 accent-teal-700"
                      />
                    </th>
                    <th>Ward</th>
                    <th>Initial</th>
                    <th>HN</th>
                    <th>Therapist</th>
                    <th>Specialty</th>
                    <th>Content</th>
                    <th>Pts</th>
                    <th>Assistant</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTasks.map((t) => {
                    const isEditing = editingTaskId === t.id;
                    return (
                      <tr key={t.id} className={t.isPending ? "bg-amber-50/50" : ""}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select S1 task at ${t.ward}`}
                            checked={selectedTaskIds.includes(t.id)}
                            disabled={pending || !t.isPending}
                            onChange={(event) => setSelectedTaskIds((current) => event.target.checked
                              ? [...current, t.id]
                              : current.filter((id) => id !== t.id))}
                            className="h-4 w-4 accent-teal-700"
                          />
                        </td>
                        <td className="font-mono font-semibold">{isEditing ? <input aria-label="Ward" value={editingTask.ward} onChange={(e) => setEditingTask((current) => ({ ...current, ward: e.target.value }))} className="input-base min-w-28" /> : t.ward}</td>
                        <td>{isEditing ? <input aria-label="Initial" value={editingTask.initial} onChange={(e) => setEditingTask((current) => ({ ...current, initial: e.target.value }))} className="input-base min-w-28" /> : t.initial ?? "—"}</td>
                        <td className="font-mono">{isEditing ? <input aria-label="HN" value={editingTask.hnPrefix} onChange={(e) => setEditingTask((current) => ({ ...current, hnPrefix: e.target.value }))} className="input-base min-w-28" /> : t.hnPrefix ?? "—"}</td>
                        <td>{isEditing ? <input aria-label="Therapist" value={editingTask.therapistName} onChange={(e) => setEditingTask((current) => ({ ...current, therapistName: e.target.value }))} className="input-base min-w-28" /> : t.therapistName ?? "—"}</td>
                        <td>{isEditing ? <select aria-label="Specialty" value={editingTask.specialty} onChange={(e) => setEditingTask((current) => ({ ...current, specialty: e.target.value }))} className="input-base min-w-28">{S1_SPECIALTY_OPTIONS.map((specialty) => <option key={specialty} value={specialty}>{specialty}</option>)}</select> : t.specialty ?? "Medical"}</td>
                        <td className="min-w-60">
                          {isEditing ? (
                            <input
                              type="text"
                              aria-label="Content"
                              value={editingTask.content}
                              onChange={(e) => setEditingTask((current) => ({ ...current, content: e.target.value }))}
                              className="input-base min-w-56"
                            />
                          ) : (
                            t.content ?? "—"
                          )}
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              t.score >= 2 ? "bg-rose-100 text-rose-700" : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {t.score}
                          </span>
                        </td>
                        <td>
                          {t.isPending ? (
                            <div className="flex min-w-56 flex-col gap-1.5">
                              <select
                                value={lateAssigneeByTask[t.id] ?? ""}
                                onChange={(event) =>
                                  setLateAssigneeByTask((current) => ({
                                    ...current,
                                    [t.id]: event.target.value,
                                  }))
                                }
                                disabled={pending || s1AssignmentPool.length === 0}
                                className="input-base mt-0 h-9 text-xs"
                                aria-label={`Choose assistant for S1 task at ${t.ward}`}
                              >
                                <option value="">No assistant available</option>
                                {s1AssignmentPool.map((assistant) => {
                                  const wouldExceed = assistant.currentPoints + t.score > S1_MAX_POINTS;
                                  return (
                                    <option key={assistant.id} value={assistant.id}>
                                      {assistant.name} · {assistant.currentPoints} pts
                                      {wouldExceed ? " · over 10" : ""}
                                    </option>
                                  );
                                })}
                              </select>
                              <button
                                type="button"
                                onClick={() => handleLateAssign(t)}
                                disabled={pending || !s1AssignmentPool.length || !lateAssigneeByTask[t.id]}
                                className="btn btn-secondary self-start px-2 py-1 text-xs"
                              >
                                Direct Assign
                              </button>
                            </div>
                          ) : isEditing && t.status !== "DONE" ? (
                            <select
                              value={editingAssistantId}
                              onChange={(event) => setEditingAssistantId(event.target.value)}
                              disabled={pending}
                              className="input-base mt-0 min-w-48"
                              aria-label={`Edit assistant for S1 task at ${t.ward}`}
                            >
                              {t.assistantId && !s1AssignmentPool.some((assistant) => assistant.id === t.assistantId) && (
                                <option value={t.assistantId}>{t.assistantName ?? "Current assistance"} · unavailable</option>
                              )}
                              {s1AssignmentPool.map((assistant) => (
                                <option key={assistant.id} value={assistant.id}>
                                  {assistant.name} · {assistant.currentPoints} pts
                                  {assistant.id !== t.assistantId && assistant.currentPoints + t.score > S1_MAX_POINTS ? " · over 10" : ""}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span>{t.assistantName}<span className="ml-1 text-xs text-slate-500">({t.assistantTeam})</span></span>
                          )}
                        </td>
                        <td>
                          <TaskStatusBadge status={t.status} />
                        </td>
                        <td className="whitespace-nowrap">
                          {isEditing ? (
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={handleSaveTask}
                                disabled={pending || !isEditingTaskComplete}
                                className="btn btn-primary px-2 py-1 text-xs"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTaskId(null);
                                }}
                                disabled={pending}
                                className="btn btn-secondary px-2 py-1 text-xs"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => startEditingTask(t)}
                                disabled={pending}
                                className="btn btn-secondary h-9 w-9 min-h-0 p-0"
                                aria-label={`Edit S1 task for ${t.ward}`}
                                title="Edit"
                              >
                                <PencilIcon />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTask(t)}
                                disabled={pending}
                                className="btn h-9 w-9 min-h-0 bg-rose-600 p-0 text-white hover:bg-rose-700"
                                aria-label={`Delete S1 task for ${t.ward}`}
                                title="Delete"
                              >
                                <TrashIcon />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}

                  {filteredTasks.length === 0 && !pending && (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-sm text-slate-400">
                        {tasks.length === 0 ? "No S1 tasks today" : "No matching S1 tasks"}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {!isS1 && quotas && (
        <>
          <section className="panel mt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">S2-S5 Distribution Board</h2>
              </div>
              <button
                onClick={() => {
                  if (
                    !confirm(
                      `Regenerate S2-S5 schedule for ${dateStr}?\n(Will overwrite existing S2-S5 assignments, S1 tasks not affected)`
                    )
                  ) {
                    return;
                  }
                  startTransition(async () => {
                    await generateFirebaseAutoSchedule(dateStr);
                    refreshS2S5();
                  });
                }}
                disabled={pending}
                className="btn btn-primary"
              >
                {pending ? "Computing..." : "Auto-generate Schedule"}
              </button>
            </div>

            {board && (
              <div className="table-wrap mt-4">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Team</th>
                      {PCA_SLOTS.map((s) => (
                        <th key={s}>
                          <div>{s}</div>
                          <div className="font-mono text-[10px] normal-case text-slate-400">
                            {PCA_SLOT_TIME[s]}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {TEAM_ORDER.map((team) => (
                      <tr key={team}>
                        <td className="font-semibold">{TEAM_LABEL[team]}</td>
                        {PCA_SLOTS.map((s) => {
                          const list = board[team]?.[s] ?? [];
                          return (
                            <td key={s}>
                              {list.length === 0 ? (
                                <span className="text-xs text-slate-300">—</span>
                              ) : (
                                <div className="flex flex-wrap gap-1">
                                  {list.map((p) => (
                                    <span
                                      key={p.id}
                                      className={`badge ${
                                        p.homeTeam === team
                                          ? "bg-emerald-100 text-emerald-800"
                                          : "bg-slate-100 text-slate-700"
                                      }`}
                                      title={
                                        p.homeTeam === team
                                          ? "Home team assistant"
                                          : `Cross-team support (${p.homeTeam ?? "—"})`
                                      }
                                    >
                                      {p.name}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="border-t border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                  Green = home team assistant, Gray = cross-team support.
                </p>
              </div>
            )}
          </section>

          <section className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
            {(["AM", "PM"] as const).map((pool) => (
              <div key={pool} className="panel">
                <h3 className="text-sm font-semibold">
                  {pool} Pool Quota · On Duty {pool === "AM" ? quotas.amOnDuty : quotas.pmOnDuty}
                </h3>
                <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-5">
                  {(pool === "AM" ? quotas.am : quotas.pm).map((q) => {
                    const used = usage[q.team]?.[pool === "AM" ? "am" : "pm"] ?? 0;
                    const remaining = q.quota - used;
                    const over = remaining < 0;
                    return (
                      <div key={q.team} className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs">
                        <div className="font-semibold">{TEAM_LABEL[q.team]}</div>
                        <div className="text-slate-600">Quota {q.quota}</div>
                        <div className="text-slate-600">Used {used}</div>
                        <div className={over ? "mt-1 font-semibold text-rose-600" : "mt-1 font-semibold text-emerald-700"}>
                          Left {remaining.toFixed(1)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>
        </>
      )}
    </main>
  );
}

function AssignPageSkeleton() {
  return (
    <main className="app-shell">
      <header className="page-hero">
        <div className="h-5 w-36 animate-pulse rounded-full bg-slate-200" />
        <div className="mt-3 h-9 w-64 animate-pulse rounded bg-slate-200" />
      </header>
      <section className="panel">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
        </div>
      </section>
    </main>
  );
}

function SpecialtyField({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className ?? ""}`}>
      <span className="text-xs font-semibold text-slate-600">Specialty *</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="input-base"
      >
        {S1_SPECIALTY_OPTIONS.map((specialty) => (
          <option key={specialty} value={specialty}>
            {specialty}
          </option>
        ))}
      </select>
    </label>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  list,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  list?: string;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className ?? ""}`}>
      <span className="text-xs font-semibold text-slate-600">{label}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        list={list}
        className="input-base"
      />
    </label>
  );
}
