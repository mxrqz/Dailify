import { describe, it, expect } from "vitest";
import { zonedEpoch, type Task } from "@dailify/shared";
import { mewAlert } from "../src/lib/mew";

const TZ = "America/Sao_Paulo";
const at = (day: number, hour: number, minute = 0) =>
  zonedEpoch({ year: 2026, month: 11, day, hour, minute, second: 0, ms: 0 }, TZ);
const now = at(1, 12);

const task = (over: Partial<Task> = {}): Task => ({
  id: "t",
  title: "Dentista",
  date: at(2, 15),
  duration: "10m",
  priority: 0,
  repeat: "Off",
  completed: [],
  ...over,
});
const alertOf = (t: Task, raw: string | null) => mewAlert(t, raw, TZ, now).alert;

describe("mewAlert", () => {
  it("defaults a timed task to 10 minutes before the start", () => {
    expect(alertOf(task(), null)).toBe(at(2, 14, 50));
  });

  it("takes minutes, hours and days before exactly, presets or not", () => {
    expect(alertOf(task(), "25m")).toBe(at(2, 14, 35));
    expect(alertOf(task(), "25 min")).toBe(at(2, 14, 35));
    expect(alertOf(task(), "1h")).toBe(at(2, 14));
    expect(alertOf(task(), "1h30m")).toBe(at(2, 13, 30));
    expect(alertOf(task(), "1d")).toBe(at(1, 15));
  });

  it("takes an absolute local time, the day before included", () => {
    expect(alertOf(task(), "2026-12-01T20:00:00")).toBe(at(1, 20));
  });

  it("drops the reminder on off", () => {
    expect(mewAlert(task(), "off", TZ, now)).not.toHaveProperty("alert");
    expect(alertOf(task({ undated: true, alert: at(2, 9) }), "off")).toBeUndefined();
  });

  it("falls back to the default when the asked time already passed or is unreadable", () => {
    expect(alertOf(task(), "2d")).toBe(at(2, 14, 50));
    expect(alertOf(task(), "2026-12-01T08:00:00")).toBe(at(2, 14, 50));
    expect(alertOf(task(), "amanhã cedo")).toBe(at(2, 14, 50));
    expect(alertOf(task(), "2026-12-02")).toBe(at(2, 14, 50));
  });

  it("rings at the start when 10 minutes before is past, and never for a past start", () => {
    expect(alertOf(task({ date: at(1, 12, 5) }), null)).toBe(at(1, 12, 5));
    expect(alertOf(task({ date: at(1, 11) }), null)).toBeUndefined();
  });

  it("keeps an undated day's 09:00 unless an absolute time was given", () => {
    const day = task({ undated: true, date: now, alert: at(2, 9) });
    expect(alertOf(day, null)).toBe(at(2, 9));
    expect(alertOf(day, "1h")).toBe(at(2, 9));
    expect(alertOf(day, "2026-12-02T07:30:00")).toBe(at(2, 7, 30));
  });

  it("gives a task with no day a reminder only for an absolute time", () => {
    const none = task({ undated: true, date: now });
    expect(alertOf(none, null)).toBeUndefined();
    expect(alertOf(none, "25m")).toBeUndefined();
    expect(alertOf(none, "2026-12-01T18:00:00")).toBe(at(1, 18));
  });
});
