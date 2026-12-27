import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays, mondayOf, diffDays, makeCycle, cycleEnd, locate, ensureCycles, repeatWeek, skipDeload,
  targetFor, judge, evaluate, missStreak, loadingHistory, nextDayId, weeklyMuscleSets, epley, progressOf, makeState,
} from "../js/engine.js";

const MON = "2026-01-05"; // понедельник
const W = (n) => addDays(MON, 7 * n); // понедельник недели n (с нуля)

function fresh() {
  const state = makeState({ today: MON });
  for (const ex of Object.values(state.exercises)) ex.startWeight = 60;
  return state;
}

function log(state, date, day, exId, reps, weight = 60) {
  let s = state.sessions.find((x) => x.date === date && x.day === day);
  if (!s) state.sessions.push((s = { id: date + day, date, day, sets: {} }));
  s.sets[exId] = reps.map((r) => ({ w: weight, r }));
  state.sessions.sort((a, b) => (a.date < b.date ? -1 : 1));
  return s;
}

test("даты: понедельник недели и сдвиги", () => {
  assert.equal(mondayOf("2026-01-11"), MON); // воскресенье
  assert.equal(mondayOf("2026-01-05"), MON);
  assert.equal(addDays(MON, 7), "2026-01-12");
  assert.equal(diffDays(MON, "2026-02-09"), 35);
});

test("цикл 4+1: недели и конец", () => {
  const c = makeCycle(MON, 4, true);
  assert.deepEqual(c.weeks.map((w) => w.rep ?? w.kind), [10, 10, 8, 6, "deload"]);
  assert.equal(cycleEnd(c), "2026-02-09");
  const s = fresh();
  assert.equal(locate(s, MON).weekIdx, 0);
  assert.equal(locate(s, "2026-01-11").weekIdx, 0);
  assert.equal(locate(s, W(1)).weekIdx, 1);
  assert.equal(locate(s, W(4)).cycle.weeks[4].kind, "deload");
  assert.equal(locate(s, W(5)), null);
});

test("циклы достраиваются подряд до нужной даты", () => {
  const s = fresh();
  ensureCycles(s, "2026-03-01");
  assert.deepEqual(s.cycles.map((c) => c.start), [MON, "2026-02-09"]);
  assert.equal(locate(s, "2026-03-01").cycleIdx, 1);
});

test("повторить неделю и убрать разгрузку", () => {
  const c = makeCycle(MON, 4, true);
  repeatWeek(c, 2);
  assert.deepEqual(c.weeks.map((w) => w.rep ?? w.kind), [10, 10, 8, 8, 6, "deload"]);
  skipDeload(c);
  assert.equal(cycleEnd(c), "2026-02-09");
  assert.equal(cycleEnd(makeCycle(MON, 4, false)), "2026-02-02");
});

test("без истории: стартовый вес и диапазон недели", () => {
  const s = fresh();
  const ex = s.exercises[s.days[0].exercises[0]];
  const t = targetFor(s, ex, MON);
  assert.deepEqual([t.kind, t.sets, t.range.min, t.range.max, t.weight], ["load", 3, 10, 12, 60]);
  ex.startWeight = 0;
  assert.equal(targetFor(s, ex, MON).weight, null);
});

test("двойная прогрессия: диапазон, верх, разгрузка, новый цикл", () => {
  const s = fresh();
  const ex = s.exercises[s.days[0].exercises[0]];
  const day = s.days[0].id;

  log(s, W(0), day, ex.id, [10, 10, 10]); // нижняя граница: вес тот же
  assert.equal(targetFor(s, ex, W(1)).weight, 60);
  assert.deepEqual([targetFor(s, ex, W(1)).range.min, targetFor(s, ex, W(1)).range.max], [10, 12]);

  log(s, W(1), day, ex.id, [12, 12, 11]); // в диапазоне: вес тот же
  assert.equal(targetFor(s, ex, W(2)).weight, 60);

  log(s, W(2), day, ex.id, [10, 10, 10]); // верх новой границы 8–10: плюс шаг
  assert.equal(targetFor(s, ex, W(3)).weight, 62.5);

  log(s, W(3), day, ex.id, [8, 8, 7], 62.5);
  const d = targetFor(s, ex, W(4));
  assert.deepEqual([d.kind, d.sets, d.range.min, d.range.max, d.weight], ["deload", 2, 8, 10, 45]);

  log(s, W(4), day, ex.id, [10, 10], 45); // разгрузка не влияет на прогрессию
  ensureCycles(s, W(5));
  const n = targetFor(s, ex, W(5));
  assert.deepEqual([n.kind, n.range.min, n.weight], ["load", 10, 62.5]);

  log(s, W(3), day, ex.id, [8, 8, 8], 62.5); // верх на последней неделе: новый цикл тяжелее
  assert.equal(targetFor(s, ex, W(5)).weight, 65);
});

test("не дошёл до нижней границы: повтор, затем минус 10%", () => {
  const s = fresh();
  const ex = s.exercises[s.days[0].exercises[0]];
  const day = s.days[0].id;

  log(s, W(0), day, ex.id, [9, 9, 8]);
  assert.equal(targetFor(s, ex, W(1)).weight, 60);
  assert.equal(judge(s, ex, W(0), loadingHistory(s, ex.id, W(1)).at(-1).sets).streak, 1);

  log(s, W(1), day, ex.id, [9, 9, 9]);
  assert.equal(targetFor(s, ex, W(2)).weight, 52.5); // 60 × 0.9 = 54 → вниз до шага 2.5

  log(s, W(2), day, ex.id, [7, 7, 7], 52.5); // снова неудача, но на сниженном весе: счётчик с нуля
  assert.equal(judge(s, ex, W(2), loadingHistory(s, ex.id, W(3)).at(-1).sets).streak, 1);
  assert.equal(targetFor(s, ex, W(3)).weight, 52.5);
});

test("оценка подходов: нулевые повторы не считаются, минимум решает", () => {
  const range = { min: 8, max: 10 };
  assert.equal(evaluate([{ w: 60, r: 0 }, { w: 60, r: 10 }, { w: 60, r: 10 }], range), "up");
  assert.equal(evaluate([{ w: 60, r: 10 }, { w: 60, r: 10 }, { w: 60, r: 9 }], range), "hold");
  assert.equal(evaluate([{ w: 62.5, r: 5 }, { w: 60, r: 10 }], range), "miss");
  assert.equal(evaluate([], range), null);
  assert.equal(missStreak([]), 0);
});

test("тренировка в разгрузку оценивается как разгрузка", () => {
  const s = fresh();
  const ex = s.exercises[s.days[0].exercises[0]];
  const sets = log(s, W(4), s.days[0].id, ex.id, [2, 2]).sets[ex.id];
  assert.equal(judge(s, ex, W(4), sets).status, "deload");
});

test("ротация дней после последней тренировки", () => {
  const s = fresh();
  assert.equal(nextDayId(s, MON), "chest");
  log(s, MON, "chest", s.days[0].exercises[0], [10, 10]);
  assert.equal(nextDayId(s, MON), "back");
  log(s, W(1), "legs", s.days[2].exercises[0], [10, 10]);
  assert.equal(nextDayId(s, W(2)), "chest");
  assert.equal(nextDayId(s, MON), "back"); // позже даты тренировки не смотрим
});

test("подходы на мышцу за неделю и прогресс упражнения", () => {
  const s = fresh();
  const bench = s.days[0].exercises[0];
  const hammer = s.days[0].exercises[4];
  log(s, W(0), "chest", bench, [10, 10, 10], 60);
  log(s, W(0), "chest", hammer, [12, 12], 20);
  log(s, W(1), "chest", bench, [10, 10, 10], 60);
  const counts = weeklyMuscleSets(s, W(0));
  assert.deepEqual(counts, { chest: 3, triceps: 3, delts: 3, biceps: 2, forearms: 2 });
  assert.equal(weeklyMuscleSets(s, addDays(MON, 3)).chest, 3); // середина недели считает ту же неделю

  const p = progressOf(s, bench);
  assert.deepEqual(p.map((x) => [x.date, x.e1rm, x.volume]), [[W(0), 80, 1800], [W(1), 80, 1800]]);
  assert.deepEqual(p[0].best, { w: 60, r: 10 });
  assert.equal(epley(100, 5), 116.7);
  assert.equal(epley(0, 5), 0);
});
