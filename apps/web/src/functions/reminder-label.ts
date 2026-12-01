import { isSameDay } from "date-fns";
import type { Task } from "@dailify/shared";

import { copy } from "@/components/dashboard/copy";
import { clockAt, dayComma } from "./date-label";
import { fill } from "./functions";
import { reminderBefore } from "./task-options";
import { zoned } from "./zone";

/** 15 → "15 min", 60 → "1h", 90 → "1h30": a duração embaixo do horário. */
export function durationText(minutes: number): string {
  if (minutes < 60) return fill(copy.day.minutes, { n: minutes });
  const m = minutes % 60;
  return fill(copy.day.hours, {
    h: Math.floor(minutes / 60),
    m: m ? String(m).padStart(2, "0") : "",
  });
}

/**
 * "Lembrete 10 min antes"; an alert on another day, or an undated task's, as its own day and time
 * ("Lembrete Seg, 30 nov · 20:00"). `undefined` without an alert.
 */
export function reminderLabel(task: Task, hour12: boolean): string | undefined {
  if (task.alert === undefined) return undefined;
  if (task.undated || !isSameDay(zoned(task.alert), zoned(task.date)))
    return fill(copy.day.reminderAt, {
      day: dayComma(zoned(task.alert)),
      time: clockAt(task.alert, hour12),
    });
  const before = reminderBefore(task) ?? 0;
  return before <= 0
    ? copy.day.reminderOnTime
    : fill(copy.day.reminderBefore, { n: durationText(before) });
}
