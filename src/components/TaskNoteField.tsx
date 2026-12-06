"use client";

import { useRef, useState, useTransition } from "react";
import { updateAssignment } from "@/lib/firebase-data";

interface Props {
  assignmentId: string;
  date: string;
  initial: string | null;
}

export function TaskNoteField({ assignmentId, date, initial }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [value, setValue] = useState(initial ?? "");
  const [savedValue, setSavedValue] = useState(initial ?? "");
  const [pending, startTransition] = useTransition();
  const [justSaved, setJustSaved] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleExpand = () => {
    setExpanded(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    const current = e.target.value;
    if (current !== savedValue) {
      startTransition(async () => {
        await updateAssignment(date, assignmentId, { note: current.trim() || null });
        setSavedValue(current);
        setJustSaved(true);
        setTimeout(() => setJustSaved(false), 1500);
      });
    }
    setExpanded(false);
  };

  if (!expanded) {
    return (
      <div className="mt-4">
        <button
          type="button"
          onClick={handleExpand}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-base font-medium text-amber-900 transition-colors hover:border-amber-400 hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600"
        >
          <span aria-hidden="true">✎</span>
          <span>Note:</span>
          <span>{value || "Tap to add"}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="mt-3 flex items-center gap-2">
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={handleBlur}
        placeholder="Enter note"
        className="input-base mt-0 min-h-[40px] w-full text-base"
      />
      {pending && <span className="shrink-0 text-sm text-slate-400">Saving...</span>}
      {justSaved && !pending && <span className="shrink-0 text-sm text-emerald-600">Saved</span>}
    </div>
  );
}
