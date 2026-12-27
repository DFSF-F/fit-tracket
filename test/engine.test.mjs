import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays, mondayOf, diffDays, isWeekend, makeCycle, rangeOf, weekById, allSlots, currentSlot, ensureCycles, slotStatus, findSession,
  skipSlot, unskipSlot, skipWeek, repeatWeek, targetFor, judge, evaluate, missStreak, breakLevel, daysSinceLast, nextTrainingDay, forecast,
  proposedVariant, weeklyMuscleSets, epley, progressOf, makeState, makeVariant, migrate, loadingHistory,
} from "../js/engine.js";

const MON = "2026-01-05"; // понедельник

function fresh() {
  const state = makeState({ today: MON });
  for (const ex of Object.values(state.exercises)) for (const v of ex.variants) v.startWeight = 60;
  return state;
}

const W = (state, i, cycle = 0) => state.cycles[cycle].weeks[i].id; // неделя цикла по номеру (с нуля)
const EX = (state, day, i = 0) => state.exercises[state.days.find((d) => d.id === day).exercises[i]];
const at = (slot) => `${slot.weekId}/${slot.day}`;
const chest = (state) => EX(state, "chest").id;
const sets = (state, weekId, day, exId) => findSession(state, weekId, day).sets[exId];

function log(state, weekId, day, exId, reps, weight = 60, date = MON, variantId) {
  let s = state.sessions.find((x) => x.week === weekId && x.day === day);
  if (!s) state.sessions.push((s = { id: weekId + day, date, day, week: weekId, sets: {} }));
  s.sets[exId] = reps.map((r) => ({ w: weight, r, ...(variantId ? { v: variantId } : {}) }));
  return s;
}

const cardio = (state, weekId, date = MON, minutes = 30) => state.sessions.push({ id: weekId + "cardio", date, day: "cardio", week: weekId, sets: {}, cardio: { minutes } });
const fullWeek = (state, weekId, date = MON) => {
  for (const day of ["chest", "back", "legs"]) log(state, weekId, day, EX(state, day).id, [8, 8, 8], 60, date);
  cardio(state, weekId, date);
};

test("даты", () => {
  assert.equal(mondayOf("2026-01-11"), MON);
  assert.equal(addDays(MON, 7), "2026-01-12");
  assert.equal(diffDays(MON, "2026-02-09"), 35);
  assert.deepEqual([isWeekend(MON), isWeekend("2026-01-10"), isWeekend("2026-01-11")], [false, true, true]);
});

test("неделя из трёх тренировок и кардио: очередь идёт послотово, а не по датам", () => {
  const s = fresh();
  assert.equal(allSlots(s).length, 20);
  assert.deepEqual(allSlots(s).slice(0, 4).map((x) => x.day), ["chest", "back", "legs", "cardio"]);
  assert.equal(at(currentSlot(s)), `${W(s, 0)}/chest`);
  log(s, W(s, 0), "chest", chest(s), [10, 10, 10], 60, "2026-02-20"); // дата не важна
  assert.equal(at(currentSlot(s)), `${W(s, 0)}/back`);
  log(s, W(s, 0), "legs", EX(s, "legs").id, [10, 10, 10]); // порядок дней внутри недели свободный
  assert.equal(at(currentSlot(s)), `${W(s, 0)}/back`);
  log(s, W(s, 0), "back", EX(s, "back").id, [10, 10, 10]);
  assert.equal(at(currentSlot(s)), `${W(s, 0)}/cardio`);
  cardio(s, W(s, 0));
  assert.equal(slotStatus(s, W(s, 0), "cardio"), "done");
  assert.equal(at(currentSlot(s)), `${W(s, 1)}/chest`);
});

test("кардио можно выключить: неделя остаётся из трёх тренировок", () => {
  const s = fresh();
  s.settings.cardio = false;
  assert.equal(allSlots(s).length, 15);
  for (const day of ["chest", "back", "legs"]) log(s, W(s, 0), day, EX(s, day).id, [10, 10, 10]);
  assert.equal(at(currentSlot(s)), `${W(s, 1)}/chest`);
});

test("пропуск тренировки двигает план дальше, возврат отменяет", () => {
  const s = fresh();
  assert.equal(skipSlot(s, W(s, 0), "back", MON), true);
  assert.equal(slotStatus(s, W(s, 0), "back"), "skipped");
  assert.equal(at(currentSlot(s)), `${W(s, 0)}/chest`);
  log(s, W(s, 0), "chest", chest(s), [10, 10, 10]);
  assert.equal(at(currentSlot(s)), `${W(s, 0)}/legs`); // спина пропущена, идёт сразу ноги
  assert.equal(unskipSlot(s, W(s, 0), "back"), true);
  assert.equal(at(currentSlot(s)), `${W(s, 0)}/back`);
  log(s, W(s, 0), "back", EX(s, "back").id, [10, 10, 10]);
  assert.equal(skipSlot(s, W(s, 0), "back", MON), false); // записанную нельзя пропустить
});

test("пропустить неделю закрывает только оставшиеся тренировки, кардио в том числе", () => {
  const s = fresh();
  log(s, W(s, 0), "chest", chest(s), [10, 10, 10]);
  skipWeek(s, W(s, 0), MON);
  assert.deepEqual(["chest", "back", "legs", "cardio"].map((d) => slotStatus(s, W(s, 0), d)), ["done", "skipped", "skipped", "skipped"]);
  assert.equal(at(currentSlot(s)), `${W(s, 1)}/chest`);
  assert.equal(s.skips.length, 3);
});

test("закрытый цикл открывает следующий", () => {
  const s = fresh();
  for (const week of s.cycles[0].weeks) fullWeek(s, week.id);
  assert.equal(currentSlot(s), null);
  ensureCycles(s, "2026-03-01");
  assert.equal(s.cycles.length, 2);
  assert.equal(s.cycles[1].start, "2026-03-01");
  assert.deepEqual([currentSlot(s).cycleIdx, currentSlot(s).weekIdx, currentSlot(s).day], [1, 0, "chest"]);
  assert.equal(weekById(s, W(s, 0, 1)).cycleIdx, 1);
});

test("линейная схема по неделям и разгрузка", () => {
  const s = fresh();
  const ex = EX(s, "chest");
  const t = (i, date = MON) => targetFor(s, ex, W(s, i), "chest", date);
  assert.deepEqual([t(0).range.min, t(0).range.max, t(0).sets, t(0).weight, t(0).weekNo, t(0).totalWeeks], [10, 12, 3, 60, 1, 5]);
  assert.deepEqual([t(2).range.min, t(2).range.max], [8, 10]);
  assert.deepEqual([t(3).range.min, t(3).range.max], [6, 8]);
  assert.deepEqual([t(4).kind, t(4).sets, t(4).range.min, t(4).range.max, t(4).weight], ["deload", 2, 8, 10, 45]);
  ex.variants[0].startWeight = 0;
  assert.equal(t(0).weight, null);
  assert.equal(rangeOf(makeCycle(MON, 3, false).weeks[2]).min, 6);
});

test("двойная прогрессия по порядку тренировок, разгрузка не влияет, новый цикл тяжелее", () => {
  const s = fresh();
  const ex = EX(s, "chest");
  log(s, W(s, 0), "chest", ex.id, [10, 10, 10]); // нижняя граница: вес тот же
  assert.equal(targetFor(s, ex, W(s, 1), "chest", addDays(MON, 3)).weight, 60);
  log(s, W(s, 1), "chest", ex.id, [12, 12, 11]); // в диапазоне: вес тот же
  assert.equal(targetFor(s, ex, W(s, 2), "chest", addDays(MON, 7)).weight, 60);
  log(s, W(s, 2), "chest", ex.id, [10, 10, 10]); // верх новой границы 8–10: плюс шаг
  assert.equal(targetFor(s, ex, W(s, 3), "chest", addDays(MON, 10)).weight, 62.5);
  log(s, W(s, 3), "chest", ex.id, [8, 8, 7], 62.5, addDays(MON, 14));
  const d = targetFor(s, ex, W(s, 4), "chest", addDays(MON, 17));
  assert.deepEqual([d.kind, d.sets, d.weight, d.gap], ["deload", 2, 45, 3]);
  log(s, W(s, 4), "chest", ex.id, [10, 10], 45, addDays(MON, 17));
  s.cycles.push(makeCycle(addDays(MON, 21), 4, true)); // остальные дни цикла закрыты, открыт новый
  assert.equal(targetFor(s, ex, W(s, 0, 1), "chest", addDays(MON, 21)).weight, 62.5);
  log(s, W(s, 3), "chest", ex.id, [8, 8, 8], 62.5, addDays(MON, 14)); // верх на последней неделе
  assert.equal(targetFor(s, ex, W(s, 0, 1), "chest", addDays(MON, 21)).weight, 65);
});

test("не дошёл до нижней границы: повтор, затем минус 10%", () => {
  const s = fresh();
  const ex = EX(s, "chest");
  log(s, W(s, 0), "chest", ex.id, [9, 9, 8], 60, MON);
  const j0 = judge(s, ex, W(s, 0), "chest", sets(s, W(s, 0), "chest", ex.id));
  assert.deepEqual([j0.status, j0.streak, j0.nextWeight], ["miss", 1, 60]);
  log(s, W(s, 1), "chest", ex.id, [9, 9, 9], 60, addDays(MON, 7));
  const j1 = judge(s, ex, W(s, 1), "chest", sets(s, W(s, 1), "chest", ex.id));
  assert.deepEqual([j1.status, j1.streak, j1.nextWeight], ["miss", 2, 52.5]);
  assert.equal(targetFor(s, ex, W(s, 2), "chest", addDays(MON, 14)).weight, 52.5);
  log(s, W(s, 2), "chest", ex.id, [7, 7, 7], 52.5, addDays(MON, 14)); // снова неудача на сниженном весе
  assert.equal(judge(s, ex, W(s, 2), "chest", sets(s, W(s, 2), "chest", ex.id)).streak, 1);
  assert.equal(targetFor(s, ex, W(s, 3), "chest", addDays(MON, 21)).weight, 52.5);
});

test("перерыв после пропусков: минус подход без прибавки, долгий ещё и минус 10%", () => {
  const s = fresh();
  const ex = EX(s, "chest");
  log(s, W(s, 0), "chest", ex.id, [12, 12, 12], 60, MON); // верх: обычно плюс шаг
  const t = (date) => targetFor(s, ex, W(s, 1), "chest", date);
  assert.deepEqual([t(addDays(MON, 13)).brk, t(addDays(MON, 13)).sets, t(addDays(MON, 13)).weight], [0, 3, 62.5]);
  assert.deepEqual([t(addDays(MON, 14)).brk, t(addDays(MON, 14)).sets, t(addDays(MON, 14)).weight, t(addDays(MON, 14)).gap], [1, 2, 60, 14]);
  assert.deepEqual([t(addDays(MON, 27)).brk, t(addDays(MON, 27)).weight], [1, 60]);
  assert.deepEqual([t(addDays(MON, 28)).brk, t(addDays(MON, 28)).sets, t(addDays(MON, 28)).weight], [2, 2, 52.5]);
  assert.deepEqual([breakLevel(null), breakLevel(0), breakLevel(14), breakLevel(28)], [0, 0, 1, 2]);
  log(s, W(s, 1), "chest", ex.id, [10, 10], 60, addDays(MON, 20)); // в диапазоне после перерыва
  assert.deepEqual([targetFor(s, ex, W(s, 2), "chest", addDays(MON, 34)).sets, targetFor(s, ex, W(s, 2), "chest", addDays(MON, 34)).weight], [2, 60]);
});

test("варианты упражнения: у каждого своя прогрессия, предлагается последний или чередуется", () => {
  const s = fresh();
  const ex = EX(s, "chest", 4); // бицепс с двумя вариантами
  const [a, b] = ex.variants;
  assert.equal(ex.variants.length, 2);
  assert.equal(proposedVariant(s, ex, W(s, 0), "chest").id, a.id); // истории нет: первый
  b.startWeight = 40;
  log(s, W(s, 0), "chest", ex.id, [12, 12, 12], 30, MON, a.id);
  assert.equal(proposedVariant(s, ex, W(s, 1), "chest").id, a.id); // по умолчанию последний
  assert.equal(targetFor(s, ex, W(s, 1), "chest", addDays(MON, 7), a.id).weight, 32); // верх: плюс шаг 2
  assert.equal(targetFor(s, ex, W(s, 1), "chest", addDays(MON, 7), b.id).weight, 40); // свой стартовый вес
  ex.rotation = "alternate";
  assert.equal(proposedVariant(s, ex, W(s, 1), "chest").id, b.id);
  log(s, W(s, 1), "chest", ex.id, [10, 10, 10], 40, addDays(MON, 7), b.id);
  assert.equal(proposedVariant(s, ex, W(s, 2), "chest").id, a.id); // по кругу
  const j = judge(s, ex, W(s, 1), "chest", sets(s, W(s, 1), "chest", ex.id));
  assert.deepEqual([j.status, j.nextWeight], ["hold", 40]);
  assert.deepEqual(progressOf(s, ex.id, a.id).map((p) => p.date), [MON]);
  assert.deepEqual(progressOf(s, ex.id, b.id).map((p) => p.date), [addDays(MON, 7)]);
});

test("перерыв считается по упражнению, а не по варианту: мышца работала другим вариантом", () => {
  const s = fresh();
  const ex = EX(s, "legs", 3); // бицепс бедра с тремя вариантами
  const [a, b] = ex.variants;
  for (const v of ex.variants) v.startWeight = 50;
  log(s, W(s, 0), "legs", ex.id, [12, 12, 12], 50, MON, a.id);
  log(s, W(s, 1), "legs", ex.id, [12, 12, 12], 60, addDays(MON, 7), b.id); // чередование каждую неделю
  const t = targetFor(s, ex, W(s, 2), "legs", addDays(MON, 14), a.id);
  assert.deepEqual([t.gap, t.brk, t.sets, t.weight], [7, 0, 3, 52.5]); // своему варианту плюс шаг, перерыва нет
  const late = targetFor(s, ex, W(s, 2), "legs", addDays(MON, 30), a.id);
  assert.deepEqual([late.gap, late.brk, late.sets, late.weight], [23, 1, 2, 50]); // мышца отдыхала 23 дня
});

test("оценка подходов: нулевые повторы не считаются, минимум решает", () => {
  const range = { min: 8, max: 10 };
  assert.equal(evaluate([{ w: 60, r: 0 }, { w: 60, r: 10 }, { w: 60, r: 10 }], range), "up");
  assert.equal(evaluate([{ w: 60, r: 10 }, { w: 60, r: 10 }, { w: 60, r: 9 }], range), "hold");
  assert.equal(evaluate([{ w: 62.5, r: 5 }, { w: 60, r: 10 }], range), "miss");
  assert.equal(evaluate([], range), null);
  assert.equal(missStreak([]), 0);
});

test("тренировка в разгрузку оценивается как разгрузка и не влияет на прогрессию", () => {
  const s = fresh();
  const ex = EX(s, "chest");
  log(s, W(s, 0), "chest", ex.id, [10, 10, 10]);
  log(s, W(s, 4), "chest", ex.id, [2, 2]);
  assert.deepEqual(judge(s, ex, W(s, 4), "chest", sets(s, W(s, 4), "chest", ex.id)), { status: "deload", streak: 0, nextWeight: null });
  assert.equal(loadingHistory(s, ex.id).length, 1);
});

test("повторить неделю добавляет копию, записи остаются на местах", () => {
  const s = fresh();
  log(s, W(s, 0), "chest", chest(s), [10, 10, 10]);
  const copy = repeatWeek(s, W(s, 0));
  assert.equal(s.cycles[0].weeks.length, 6);
  assert.deepEqual(s.cycles[0].weeks.map((w) => w.rep ?? w.kind), [10, 10, 10, 8, 6, "deload"]);
  assert.ok(findSession(s, W(s, 0), "chest"));
  assert.equal(at(currentSlot(s)), `${W(s, 0)}/back`); // незакрытая спина исходной недели идёт раньше копии
});

test("день без упражнений не задерживает план", () => {
  const s = fresh();
  const legs = s.days.find((d) => d.id === "legs");
  for (const id of legs.exercises) delete s.exercises[id];
  legs.exercises.length = 0;
  assert.equal(slotStatus(s, W(s, 0), "legs"), "skipped");
  log(s, W(s, 0), "chest", chest(s), [10, 10, 10]);
  log(s, W(s, 0), "back", EX(s, "back").id, [10, 10, 10]);
  assert.equal(at(currentSlot(s)), `${W(s, 0)}/cardio`);
});

test("сколько дней прошло с последней тренировки", () => {
  const s = fresh();
  assert.equal(daysSinceLast(s, MON), null);
  log(s, W(s, 0), "chest", chest(s), [10, 10, 10], 60, addDays(MON, 2));
  assert.equal(daysSinceLast(s, addDays(MON, 20)), 18);
  assert.equal(daysSinceLast(s, MON), null); // будущие записи не считаются
});

test("прогноз дат: выходные перескакиваются, после записи сегодня дальше с завтра", () => {
  const s = fresh();
  assert.equal(nextTrainingDay(s, "2026-01-10"), "2026-01-12"); // суббота → понедельник
  assert.equal(nextTrainingDay(s, "2026-01-09", true), "2026-01-12"); // после пятницы → понедельник
  let f = forecast(s, "2026-01-09"); // пятница, ничего не записано
  assert.deepEqual(f.slice(0, 5).map((x) => [x.day, x.date]), [["chest", "2026-01-09"], ["back", "2026-01-12"], ["legs", "2026-01-13"], ["cardio", "2026-01-14"], ["chest", "2026-01-15"]]);
  log(s, W(s, 0), "chest", chest(s), [10, 10, 10], 60, "2026-01-09");
  f = forecast(s, "2026-01-09");
  assert.deepEqual(f.slice(0, 2).map((x) => x.date), ["2026-01-12", "2026-01-13"]);
  s.settings.weekendsOff = false;
  f = forecast(s, "2026-01-09");
  assert.deepEqual(f.slice(0, 3).map((x) => x.date), ["2026-01-10", "2026-01-11", "2026-01-12"]);
});

test("подходы на мышцу за неделю и прогресс упражнения", () => {
  const s = fresh();
  const dips = EX(s, "chest", 0);
  const curls = EX(s, "chest", 4);
  log(s, W(s, 0), "chest", dips.id, [10, 10, 10], 60, MON);
  log(s, W(s, 0), "chest", curls.id, [12, 12], 20, MON, curls.variants[0].id);
  log(s, W(s, 1), "chest", dips.id, [10, 10, 10], 60, addDays(MON, 7));
  assert.deepEqual(weeklyMuscleSets(s, addDays(MON, 3)), { chest: 3, triceps: 3, delts: 3, biceps: 2 });
  const p = progressOf(s, dips.id, dips.variants[0].id);
  assert.deepEqual(p.map((x) => [x.date, x.e1rm, x.volume]), [[MON, 80, 1800], [addDays(MON, 7), 80, 1800]]);
  assert.equal(p[0].best.w, 60);
  assert.equal(epley(100, 5), 116.7);
  assert.equal(epley(0, 5), 0);
});

test("миграция с первой версии: календарные недели получают тренировки по дате", () => {
  const s = fresh();
  log(s, W(s, 0), "chest", chest(s), [10, 10, 10], 60, addDays(MON, 8)); // вторая календарная неделя
  const old = {
    ...s, v: 1, skips: undefined, settings: { weeks: 4, deload: true }, days: s.days.filter((d) => d.kind !== "cardio"),
    cycles: s.cycles.map((c) => ({ ...c, id: undefined, start: MON, weeks: c.weeks.map(({ rep, kind }) => (kind === "deload" ? { kind } : { kind, rep })) })),
    sessions: s.sessions.map(({ week, ...rest }) => ({ ...rest, sets: Object.fromEntries(Object.entries(rest.sets).map(([k, list]) => [k, list.map(({ v, ...set }) => set)])) })),
    exercises: Object.fromEntries(Object.entries(s.exercises).map(([k, { variants, rotation, ...rest }]) => [k, rest])),
  };
  migrate(old, addDays(MON, 8));
  assert.equal(old.v, 3);
  assert.equal(old.sessions[0].week, old.cycles[0].weeks[1].id);
  assert.ok(old.days.some((d) => d.id === "cardio"));
  assert.equal(old.exercises[chest(old)].variants.length, 1);
  assert.equal(old.sessions[0].sets[chest(old)][0].v, old.exercises[chest(old)].variants[0].id);
  assert.equal(currentSlot(old).day, "chest"); // первая неделя не сделана, план ждёт
  assert.deepEqual(old.skips, []);
});

test("миграция со второй версии: варианты, кардио и выходные появляются, план не возвращается назад", () => {
  const s = fresh();
  fullWeek(s, W(s, 0), MON);
  log(s, W(s, 1), "chest", chest(s), [10, 10, 10], 60, addDays(MON, 5));
  const old = {
    ...s, v: 2, settings: { weeks: 4, deload: true }, days: s.days.filter((d) => d.kind !== "cardio"), skips: [],
    sessions: s.sessions.map((x) => ({ ...x, sets: Object.fromEntries(Object.entries(x.sets).map(([k, list]) => [k, list.map(({ v, ...set }) => set)])) })).filter((x) => Object.keys(x.sets).length),
  };
  assert.equal(at(currentSlot(old)), `${W(s, 1)}/back`);
  migrate(old, addDays(MON, 5));
  assert.equal(old.v, 3);
  assert.deepEqual([old.settings.cardio, old.settings.weekendsOff], [true, true]);
  assert.ok(old.days.some((d) => d.id === "cardio"));
  assert.equal(old.exercises[chest(old)].variants[0].startWeight, 60);
  assert.equal(old.sessions[0].sets[chest(old)][0].v, old.exercises[chest(old)].variants[0].id);
  assert.equal(at(currentSlot(old)), `${W(s, 1)}/back`); // текущая тренировка та же
  assert.deepEqual(old.skips.map((x) => x.day), ["cardio"]); // кардио нулевой недели уже позади
  assert.equal(makeVariant("x").name, "x");
});
