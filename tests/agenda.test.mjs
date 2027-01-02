// The first day of the week (A247, #174): Home Assistant's setting first_weekday is a weekday or "language".
// Started by the local model (Qwen4), finished by Claude: the browser's weekInfo is passed in, so every case is testable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { firstWeekday } = await import(LIB + "util.js");
const { periodStart } = await import(LIB + "water.js");
const H = (locale) => ({ locale });
// weekInfo().firstDay counts 1 = Monday … 7 = Sunday, like the browsers.
const browser = (map) => (tag) => map[tag] ?? null;

test("A247: language with weekInfo: en-US starts on Sunday, de on Monday; a named day always wins", () => {
  const wi = browser({ "en-US": 7, de: 1, "ar-EG": 6 });
  assert.equal(firstWeekday(H({ language: "en-US", first_weekday: "language" }), wi), 0);
  assert.equal(firstWeekday(H({ language: "de", first_weekday: "language" }), wi), 1);
  assert.equal(firstWeekday(H({ language: "ar-EG", first_weekday: "language" }), wi), 6, "Saturday");
  assert.equal(firstWeekday(H({ language: "en-US", first_weekday: "monday" }), wi), 1);
  assert.equal(firstWeekday(H({ language: "de", first_weekday: "sunday" }), wi), 0);
  assert.equal(firstWeekday(H({ language: "de", first_weekday: "saturday" }), wi), 6);
  ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
    .forEach((d, i) => assert.equal(firstWeekday(H({ language: "de", first_weekday: d }), wi), i, d));
});

test("A247: without weekInfo (Safari 15) a short list: Sunday for en-US, en-CA, ja, he; Monday for the rest and for nothing", () => {
  const none = () => null;
  for (const l of ["en-US", "en-CA", "ja", "he", "pt-BR"]) assert.equal(firstWeekday(H({ language: l, first_weekday: "language" }), none), 0, l);
  for (const l of ["de", "en-GB", "en", "sv", "pt"]) assert.equal(firstWeekday(H({ language: l, first_weekday: "language" }), none), 1, l);
  assert.equal(firstWeekday(H({ language: "de" }), none), 1, "no setting: the language");
  assert.equal(firstWeekday({}, none), 1);
  assert.equal(firstWeekday(undefined, none), 1);
});

test("A247: a week on the water and energy pages starts on that day", () => {
  const thu = new Date(2026, 11, 10, 15); // Thursday 10 Dec 2026
  assert.equal(periodStart("week", thu, 1).getDate(), 7, "Monday 7 Dec");
  assert.equal(periodStart("week", thu, 0).getDate(), 6, "Sunday 6 Dec");
  assert.equal(periodStart("week", thu, 6).getDate(), 5, "Saturday 5 Dec");
  assert.equal(periodStart("week", thu).getDate(), 7, "as before without a day");
});

test("A265: the week around a day, for Monday, Sunday and Saturday as first day, across month and year", async () => {
  const { weekRange, dayKey } = await import(LIB + "agenda.js");
  const keys = (r) => [dayKey(r.start), dayKey(r.end), r.days.length];
  // Thursday 31 Dec 2026
  const d = new Date(2026, 11, 31, 15, 30);
  assert.deepEqual(keys(weekRange(d, 1)), ["2026-12-28", "2027-01-04", 7], "Monday");
  assert.deepEqual(keys(weekRange(d, 0)), ["2026-12-27", "2027-01-03", 7], "Sunday");
  assert.deepEqual(keys(weekRange(d, 6)), ["2026-12-26", "2027-01-02", 7], "Saturday");
  // The first day itself starts its own week; month change inside the week.
  assert.equal(dayKey(weekRange(new Date(2026, 10, 30), 1).start), "2026-11-30");
  assert.equal(dayKey(weekRange(new Date(2026, 11, 6), 1).start), "2026-11-30", "Sunday 6 Dec belongs to the week of Monday 30 Nov");
});

test("A266: what a calendar allows and the fields for creating, changing and deleting an event", async () => {
  const { calFeatures, createEventData, updateEventMsg, deleteEventMsg } = await import(LIB + "agenda.js");
  assert.deepEqual(calFeatures({ attributes: { supported_features: 7 } }), { add: true, del: true, edit: true });
  assert.deepEqual(calFeatures({ attributes: { supported_features: 1 } }), { add: true, del: false, edit: false });
  assert.deepEqual(calFeatures({ attributes: {} }), { add: false, del: false, edit: false });
  // All day, 24 to 26 Dec: the end is the day after.
  assert.deepEqual(createEventData({ summary: " Trip ", allDay: true, start: new Date(2026, 11, 24), last: new Date(2026, 11, 26), location: "", description: " " }),
    { summary: "Trip", start_date: "2026-12-24", end_date: "2026-12-27" });
  assert.deepEqual(createEventData({ summary: "Dentist", allDay: false, start: new Date(2026, 11, 24, 9, 0), last: new Date(2026, 11, 24, 9, 45), location: "Town" }),
    { summary: "Dentist", start_date_time: "2026-12-24 09:00:00", end_date_time: "2026-12-24 09:45:00", location: "Town" });
  // An end before the start: one hour.
  assert.equal(createEventData({ summary: "x", allDay: false, start: new Date(2026, 0, 1, 10, 0), last: new Date(2026, 0, 1, 9, 0) }).end_date_time, "2026-01-01 11:00:00");
  const ev = { uid: "abc", recurrenceId: "20261224" };
  const m = updateEventMsg("calendar.family", ev, { summary: "Trip", allDay: true, start: new Date(2026, 11, 24), last: new Date(2026, 11, 24) });
  assert.deepEqual(m, { type: "calendar/event/update", entity_id: "calendar.family", uid: "abc", recurrence_id: "20261224",
    event: { summary: "Trip", dtstart: "2026-12-24", dtend: "2026-12-25", location: "", description: "" } });
  assert.equal(updateEventMsg("calendar.family", { uid: "x" }, { summary: "a", allDay: false, start: new Date(2026, 0, 2, 8, 0), last: new Date(2026, 0, 2, 9, 30) }).event.dtend, "2026-01-02T09:30:00");
  assert.deepEqual(deleteEventMsg("calendar.family", { uid: "abc" }), { type: "calendar/event/delete", entity_id: "calendar.family", uid: "abc" });
  assert.equal(deleteEventMsg("calendar.family", ev).recurrence_id, "20261224", "only this one of a series");
});
test("A305: the week view can start today (#219)", async () => {
  const { weekRange, dayKey } = await import(LIB + "agenda.js");
  const wed = new Date(2027, 0, 6, 15, 0);
  const keys = (r) => [dayKey(r.start), dayKey(r.end), r.days.length];
  assert.deepEqual(keys(weekRange(wed, 1)), ["2027-01-04", "2027-01-11", 7]);
  assert.deepEqual(keys(weekRange(wed, 1, true)), ["2027-01-06", "2027-01-13", 7]);
  assert.deepEqual(keys(weekRange(wed, 0)), ["2027-01-03", "2027-01-10", 7]);
  assert.deepEqual(keys(weekRange(wed, 0, true)), ["2027-01-06", "2027-01-13", 7]);
});

test("A306: today's birthdays out of a calendar, with the age when one year of birth is there (#193)", async () => {
  const { birthdaysToday } = await import(LIB + "agenda.js");
  const { birthdayText } = await import(LIB + "notices.js");
  const today = new Date(2027, 0, 6, 9, 30);
  const ev = (summary, description, o = {}) => ({ summary, description, allDay: true, start: new Date(2027, 0, 6), end: new Date(2027, 0, 7), ...o });
  assert.deepEqual(birthdaysToday([ev("Mia", "born 1987")], today), [{ name: "Mia", age: 40 }]);
  assert.deepEqual(birthdaysToday([ev("Tom (2015)")], today), [{ name: "Tom (2015)", age: 12 }]);
  assert.equal(birthdaysToday([ev("Mia")], today)[0].age, null);
  assert.equal(birthdaysToday([ev("Mia", "2031")], today)[0].age, null, "a year to come");
  assert.equal(birthdaysToday([ev("Mia", "1987 or 1988")], today)[0].age, null, "two years");
  // A trip over several days, a date with a time and somebody else's day are no birthday today.
  assert.deepEqual(birthdaysToday([ev("Trip", "", { end: new Date(2027, 0, 9) }), ev("Dinner", "", { allDay: false }), ev("Ben", "", { start: new Date(2027, 0, 7), end: new Date(2027, 0, 8) })], today), []);
  const two = birthdaysToday([ev("Mia", "1987"), ev("Ben")], today);
  assert.equal(two.length, 2);
  assert.deepEqual(birthdayText(two), ["Birthdays", "Mia (40), Ben"]);
  assert.deepEqual(birthdayText([two[0]]), ["Mia", "Birthday today · turns 40"]);
  assert.deepEqual(birthdaysToday(null, today), []);
});
