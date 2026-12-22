import { expect, test } from "bun:test";
import { duration, summarizeIncidents } from "./src/overview";
import type { HistoryEntry } from "./src/team";

const event = (state: string, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id: "000",
  title: "Test incident",
  policy: "Production",
  created: 1000,
  attempts: [],
  state,
  ...extra,
});

test("Overview and Incidents count unanswered pages, excluding informational events and closed incidents", () => {
  const events = [
    event("open", { respondBy: 4000 }),
    event("exhausted", { respondBy: 10000 }),
    event("resolved", { respondBy: 3000 }),
    event("open", { informational: true, respondBy: 3000 }),
    event("cancelled"),
  ];
  expect(summarizeIncidents(events, 5000)).toEqual({ pending: 2, late: 1, median: "—" });
  expect(summarizeIncidents([], 5000)).toEqual({ pending: 0, late: 0, median: "—" });
});

test("Response time uses only completed acknowledgements and averages the middle pair", () => {
  const events = [
    event("acknowledged", { closedAt: 81000 }),
    event("acknowledged", { closedAt: 41000 }),
    event("acknowledged", { closedAt: 5000, informational: true }),
    event("resolved", { closedAt: 11000 }),
    event("acknowledged"),
  ];
  expect(summarizeIncidents(events, 95000).median).toBe("1m");
  events.push(event("acknowledged", { closedAt: 66000 }));
  expect(summarizeIncidents(events, 95000).median).toBe("1m 5s");
  expect(duration(45000)).toBe("45s");
});
