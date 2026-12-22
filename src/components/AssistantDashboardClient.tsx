"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AssignmentStatusToggle } from "@/components/AssignmentStatusToggle";
import { TaskNoteField } from "@/components/TaskNoteField";
import { TEAM_LABEL, type SlotCode, type TeamCode } from "@/types/db-enums";
import { formatDateDDMMYY, getTodayInHongKong } from "@/lib/date";
import { getFirebaseAssistantSchedule, listenToFirebaseAssistant } from "@/lib/firebase-assistant";

const SLOT_TIME: Record<SlotCode, string> = { S1: "08:30 – 10:00", S2: "10:00 – 11:15", S3: "11:15 – 12:30", S4: "13:30 – 15:15", S5: "15:15 – 17:00" };
const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
function mondayOf(date: string) { const value = new Date(`${date}T00:00:00.000Z`); value.setUTCDate(value.getUTCDate() - ((value.getUTCDay() + 6) % 7)); return value.toISOString().slice(0, 10); }

type S1Task = Awaited<ReturnType<typeof getFirebaseAssistantSchedule>>["s1Tasks"][number];

function S1TaskCard({ task, date }: { task: S1Task; date: string }) {
  const finished = task.status === "DONE" || task.status === "CANCELLED";
  return <li className={`panel ${finished ? "border-slate-200 bg-slate-50" : ""}`}>
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1">
        <h3 className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xl font-semibold text-slate-900 sm:text-2xl">
          <span className="text-teal-800">{task.ward}</span>
          <span>{task.initial || "Patient name not provided"}</span>
          {task.hnPrefix && <span className="text-slate-700">HN {task.hnPrefix}</span>}
        </h3>
        <div className="mt-3 rounded-xl border border-teal-100 bg-teal-50 px-4 py-3">
          <div className="whitespace-pre-wrap break-words text-lg font-semibold text-slate-900 sm:text-xl">
            {task.content || "(Not specified)"}
          </div>
        </div>
        {task.therapistName && <div className="mt-0.5 text-sm text-slate-500">by {task.therapistName}</div>}
      </div>
      <AssignmentStatusToggle assignmentId={task.id} date={date} current={task.status} />
    </div>
    <TaskNoteField assignmentId={task.id} date={date} initial={task.note} />
  </li>;
}

export function AssistantDashboardClient({ assistantId }: { assistantId: string }) {
  const router = useRouter();
  const search = useSearchParams();
  const dateStr = search.get("date") ?? getTodayInHongKong();
  const [data, setData] = useState<Awaited<ReturnType<typeof getFirebaseAssistantSchedule>> | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    const load = () => getFirebaseAssistantSchedule(assistantId, dateStr)
      .then((nextData) => { if (active) setData(nextData); })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "Firebase connection failed"); });
    load();
    const unsubscribe = listenToFirebaseAssistant(assistantId, dateStr, load, (reason) => {
      if (active) setError(reason.message);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [assistantId, dateStr]);
  if (error) return <section className="panel border-rose-200 bg-rose-50 text-rose-700">{error}</section>;
  if (!data) return <section className="panel text-sm text-slate-500">Connecting to Firebase...</section>;
  const { assistant, s1Tasks, teamSchedule, weekly } = data;
  const activeS1Tasks = s1Tasks.filter((task) => task.status !== "DONE" && task.status !== "CANCELLED");
  const finishedS1Tasks = s1Tasks.filter((task) => task.status === "DONE" || task.status === "CANCELLED");
  return <main className="app-shell max-w-5xl">
    <header className="page-hero page-hero-solid sticky top-3 z-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="badge bg-emerald-100 text-emerald-800">Personal Dashboard</p>
          <h1 className="mt-3 text-2xl font-bold sm:text-3xl">{assistant.name}</h1>
          <p className="muted mt-2 text-sm sm:text-base">{assistant.team ? TEAM_LABEL[assistant.team as TeamCode] : "—"} · {formatDateDDMMYY(dateStr)}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block text-sm font-semibold">
            <span className="mb-1 block">Date</span>
            <input
              type="date"
              value={dateStr}
              onChange={(event) => router.replace(`/assistant?assistantId=${assistantId}&date=${event.target.value}`)}
              className="input-base w-auto"
            />
          </label>
          <Link href={`/assistant?date=${dateStr}`} className="btn btn-secondary">← Select Assistant</Link>
        </div>
      </div>
    </header>
    <section className="mb-6">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-lg font-semibold"><span className="badge bg-amber-100 text-amber-800">S1</span><span className="ml-2">Independent Tasks</span></h2>
        <span className="text-sm text-slate-500">{SLOT_TIME.S1}</span>
      </div>
      {s1Tasks.length === 0 ? (
        <p className="panel text-center text-base text-slate-500">No S1 tasks today</p>
      ) : (
        <ul className="space-y-3">
          <li className="text-sm font-semibold text-slate-600">To do ({activeS1Tasks.length})</li>
          {activeS1Tasks.map((task) => <S1TaskCard key={task.id} task={task} date={dateStr} />)}
          {finishedS1Tasks.length > 0 && <li className="border-t border-slate-200 pt-4 text-sm font-semibold text-slate-500">
            {finishedS1Tasks.some((task) => task.status === "CANCELLED") ? "Completed / Cancelled" : "Completed"} ({finishedS1Tasks.length})
          </li>}
          {finishedS1Tasks.map((task) => <S1TaskCard key={task.id} task={task} date={dateStr} />)}
        </ul>
      )}
    </section>
    <section><h2 className="mb-3 text-lg font-semibold"><span className="badge bg-teal-100 text-teal-800">S2-S5</span><span className="ml-2">Team Support</span></h2>{teamSchedule.length === 0 ? <p className="panel text-center text-base text-slate-500">Schedule not yet generated.</p> : <ul className="grid gap-3 sm:grid-cols-2">{teamSchedule.map((item, index) => <li key={index} className="rounded-2xl border border-teal-200 bg-teal-50 p-4"><div className="font-mono text-base font-semibold text-teal-900">{item.timeRange}</div><div className="mt-1 text-sm text-slate-700">Support <strong>{TEAM_LABEL[item.team]}</strong> Team</div><div className="mt-1 text-xs text-slate-500">{item.slots.join(" + ")}</div></li>)}</ul>}</section>
    <section className="mt-6"><div className="mb-3 flex flex-wrap items-end justify-between gap-2"><h2 className="text-lg font-semibold">Weekly Schedule</h2><span className="text-sm text-slate-500">{formatDateDDMMYY(mondayOf(dateStr))} to {weekly.days[4] ? formatDateDDMMYY(weekly.days[4].date) : "—"}</span></div><div className="grid gap-3 md:grid-cols-5">{weekly.days.map((day, index) => <div key={day.date} className="rounded-xl border border-slate-200 bg-white p-3"><div className="flex items-center justify-between"><div><div className="text-xs font-semibold uppercase text-slate-400">{WEEKDAY_LABELS[index]}</div><div className="font-mono text-sm font-semibold">{formatDateDDMMYY(day.date)}</div></div>{day.leave && day.leave.status !== "PRESENT" && <span className="badge bg-rose-100 text-rose-700">Leave</span>}</div><div className="mt-3 space-y-1.5">{(["S2", "S3", "S4", "S5"] as SlotCode[]).map((slot) => { const assignment = day.assignments.find((row) => row.slot === slot); return <div key={slot} className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs ${assignment ? "bg-slate-100 text-slate-700" : "bg-slate-50 text-slate-400"}`}><span className="font-mono font-semibold">{slot}</span><span className="truncate font-semibold">{assignment?.supportTeam ? TEAM_LABEL[assignment.supportTeam] : "—"}</span></div>; })}</div></div>)}</div></section>
  </main>;
}
