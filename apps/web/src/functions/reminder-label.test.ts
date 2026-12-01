import { afterEach, describe, expect, it } from "vitest";
import type { Task } from "@dailify/shared";

import { durationText, reminderLabel } from "./reminder-label";
import { setAppTimeZone, zonedAt } from "./zone";

afterEach(() => setAppTimeZone(null));

const at = (day: number, hour: number, minute = 0) => +zonedAt(2026, 10, day, hour, minute);
const task = (over: Partial<Task>): Task => ({
  id: "t",
  title: "Dentista",
  date: at(2, 15),
  duration: "10m",
  priority: 0,
  repeat: "Off",
  completed: [],
  ...over,
});

describe("reminderLabel", () => {
  it("says how long before a same-day alert rings, on time included", () => {
    setAppTimeZone("America/Sao_Paulo");
    expect(reminderLabel(task({ alert: at(2, 14, 35) }), false)).toBe("Lembrete 25 min antes");
    expect(reminderLabel(task({ alert: at(2, 15) }), false)).toBe("Lembrete na hora");
    expect(reminderLabel(task({}), false)).toBeUndefined();
  });

  it("shows an alert on another day, or an undated one, as its day and time", () => {
    setAppTimeZone("America/Sao_Paulo");
    expect(reminderLabel(task({ alert: at(1, 20) }), false)).toBe("Lembrete Dom, 1 nov · 20:00");
    expect(reminderLabel(task({ undated: true, alert: at(2, 9) }), true)).toBe(
      "Lembrete Seg, 2 nov · 09:00 AM",
    );
  });
});

describe("durationText", () => {
  it("writes minutes, hours and hours with minutes", () => {
    expect([15, 60, 90, 125].map(durationText)).toEqual(["15 min", "1h", "1h30", "2h05"]);
  });
});
