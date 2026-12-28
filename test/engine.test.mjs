import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays, mondayOf, diffDays, isWeekend, makeCycle, rangeOf, weekById, allSlots, currentSlot, ensureCycles, slotStatus, findSession,
  skipSlot, unskipSlot, skipWeek, repeatWeek, targetFor, judge, evaluate, missStreak, breakLevel, daysSinceLast, nextTrainingDay, forecast,
  proposedVariant, weeklyMuscleSets, epley, progressOf, makeState, makeVariant, migrate, loadingHistory, exercisesOf, inCycle, hasCycleSplit, defaultExercise,
} from "../js/engine.js";

const MON = "2026-01-05"; // понедельник

function fresh() {
  const state = makeState({ today: MON });
  for (const ex of Object.values(state.exercises)) for (const v of ex.variants) v.startWeight = 60;
  return state;
}

const W = (state, i, cycle = 0) => state.cycles[cycle].weeks[i].id; // неделя цикла по номеру (с нуля)
const EX = (state, day, i = 0, cycleIdx = 0) => exercisesOf(state, day, cycleIdx)[i]; // упражнение дня так, как оно стоит в цикле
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

test("двойная прогрессия: в диапазоне вес держится, верх даёт плюс шаг, смена диапазона пересчитывает вес", () => {
  const s = fresh();
  const ex = EX(s, "chest");
  const t = (i, date, cycle = 0) => targetFor(s, ex, W(s, i, cycle), "chest", date);
  log(s, W(s, 0), "chest", ex.id, [10, 10, 10]); // нижняя граница: вес тот же
  assert.equal(t(1, addDays(MON, 3)).weight, 60);
  log(s, W(s, 1), "chest", ex.id, [12, 12, 11]); // в диапазоне: вес тот же
  assert.equal(t(2, addDays(MON, 7)).weight, 62.5); // 8–10: тот же уровень усилия при меньших повторах
  log(s, W(s, 2), "chest", ex.id, [10, 10, 10], 62.5, addDays(MON, 7)); // верх 8–10
  assert.equal(t(3, addDays(MON, 10)).weight, 67.5); // 6–8: выше
  log(s, W(s, 3), "chest", ex.id, [8, 8, 7], 67.5, addDays(MON, 10));
  const d = t(4, addDays(MON, 14));
  assert.deepEqual([d.kind, d.sets, d.weight, d.gap], ["deload", 2, 50, 4]); // 75% от 67,5
  log(s, W(s, 4), "chest", ex.id, [10, 10], 50, addDays(MON, 14));
  s.cycles.push(makeCycle(addDays(MON, 17), 4, true));
  assert.equal(t(0, addDays(MON, 17), 1).weight, 60); // новый цикл: 10–12 снова с уровня 60, не с 67,5×10
  log(s, W(s, 3), "chest", ex.id, [8, 8, 8], 67.5, addDays(MON, 10)); // верх на последней неделе
  assert.equal(t(0, addDays(MON, 17), 1).weight, 62.5); // уровень вырос: новый цикл начался тяжелее
});

test("долгосрочно: без прогресса веса те же цикл в цикл, с прогрессом растут", () => {
  const MIN = [10, 10, 8, 6], MAX = [12, 12, 10, 8];
  const run = (topper) => {
    const s = fresh();
    const ex = EX(s, "chest");
    const out = [];
    for (let c = 0; c < 3; c++) {
      if (c) s.cycles.push(makeCycle(addDays(MON, 35 * c), 4, true));
      const row = [];
      for (let i = 0; i < 4; i++) {
        const date = addDays(MON, 35 * c + 7 * i);
        const w = targetFor(s, ex, W(s, i, c), "chest", date).weight;
        row.push(String(w).replace(".", ","));
        const r = topper ? MAX[i] : MIN[i];
        log(s, W(s, i, c), "chest", ex.id, [r, r, r], w, date);
      }
      log(s, W(s, 4, c), "chest", ex.id, [10, 10], 40, addDays(MON, 35 * c + 28)); // разгрузка
      out.push(row.join("/"));
    }
    return out;
  };
  assert.deepEqual(run(false), ["60/60/62,5/65", "60/60/62,5/65", "60/60/62,5/65"]);
  assert.deepEqual(run(true), ["60/62,5/67,5/72,5", "67,5/70/75/80", "72,5/75/80/85"]);
});

test("не дошёл до нижней границы: повтор, затем минус 10%", () => {
  const s = fresh();
  const ex = EX(s, "chest");
  log(s, W(s, 0), "chest", ex.id, [9, 9, 8], 60, MON);
  const j0 = judge(s, ex, W(s, 0), "chest", sets(s, W(s, 0), "chest", ex.id), MON);
  assert.deepEqual([j0.status, j0.streak, j0.next.weight], ["miss", 1, 60]);
  log(s, W(s, 1), "chest", ex.id, [9, 9, 9], 60, addDays(MON, 7));
  const j1 = judge(s, ex, W(s, 1), "chest", sets(s, W(s, 1), "chest", ex.id), addDays(MON, 7));
  assert.deepEqual([j1.status, j1.streak, j1.next.range.min, j1.next.weight], ["miss", 2, 8, 55]); // минус 10% от уровня
  assert.equal(targetFor(s, ex, W(s, 2), "chest", addDays(MON, 14)).weight, 55);
  log(s, W(s, 2), "chest", ex.id, [7, 7, 7], 55, addDays(MON, 14)); // снова неудача на сниженном весе
  assert.equal(judge(s, ex, W(s, 2), "chest", sets(s, W(s, 2), "chest", ex.id), addDays(MON, 14)).streak, 1);
  assert.equal(targetFor(s, ex, W(s, 3), "chest", addDays(MON, 21)).weight, 60);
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
  assert.deepEqual([targetFor(s, ex, W(s, 2), "chest", addDays(MON, 34)).sets, targetFor(s, ex, W(s, 2), "chest", addDays(MON, 34)).weight], [2, 65]);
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
  assert.deepEqual(judge(s, ex, W(s, 4), "chest", sets(s, W(s, 4), "chest", ex.id), MON), { status: "deload", streak: 0, next: null });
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

// День ног, какой был до чередования по циклам: четыре упражнения по порядку
function oldLegs(state) {
  const byName = (n) => Object.values(state.exercises).find((x) => x.day === "legs" && x.name === n);
  const keep = ["Разгибания ног", "Присед в гаке", "Икры"].map(byName);
  const ham = defaultExercise("Бицепс бедра", "legs", 3, 2.5, ["hamstrings"], [["Сгибания ног"], ["Сгибания по одной ноге"], ["Ягодичный мостик"]]);
  for (const ex of Object.values(state.exercises)) if (ex.day === "legs" && !keep.includes(ex)) delete state.exercises[ex.id];
  state.exercises[ham.id] = ham;
  state.days.find((d) => d.id === "legs").exercises = [...keep.map((ex) => ex.id), ham.id];
  return [...keep, ham];
}

test("миграция с первой версии: календарные недели получают тренировки по дате", () => {
  const s = fresh();
  log(s, W(s, 0), "chest", chest(s), [10, 10, 10], 60, addDays(MON, 8)); // вторая календарная неделя
  const legs = oldLegs(s);
  const old = {
    ...s, v: 1, skips: undefined, settings: { weeks: 4, deload: true }, days: s.days.filter((d) => d.kind !== "cardio"),
    cycles: s.cycles.map((c) => ({ ...c, id: undefined, start: MON, weeks: c.weeks.map(({ rep, kind }) => (kind === "deload" ? { kind } : { kind, rep })) })),
    sessions: s.sessions.map(({ week, ...rest }) => ({ ...rest, sets: Object.fromEntries(Object.entries(rest.sets).map(([k, list]) => [k, list.map(({ v, ...set }) => set)])) })),
    exercises: Object.fromEntries(Object.entries(s.exercises).map(([k, { variants, rotation, cycles, ...rest }]) => [k, rest])),
  };
  migrate(old, addDays(MON, 8));
  assert.equal(old.v, 5);
  assert.equal(old.sessions[0].week, old.cycles[0].weeks[1].id);
  assert.ok(old.days.some((d) => d.id === "cardio"));
  assert.equal(old.exercises[chest(old)].variants.length, 1);
  assert.equal(old.sessions[0].sets[chest(old)][0].v, old.exercises[chest(old)].variants[0].id);
  assert.equal(currentSlot(old).day, "chest"); // первая неделя не сделана, план ждёт
  assert.deepEqual(old.skips, []);
  // день ног не тронут: становится сбалансированным, «бицепс бедра» без записей разбит на сгибания ног и мостик
  assert.deepEqual(exercisesOf(old, "legs", 0).map((x) => x.name), ["Разгибания ног", "Присед в гаке", "Сгибания ног", "Ягодичный мостик", "Икры"]);
  assert.deepEqual(exercisesOf(old, "legs", 1).map((x) => x.name), exercisesOf(old, "legs", 0).map((x) => x.name));
  assert.equal(old.exercises[legs[3].id], undefined);
  assert.deepEqual([old.exercises[legs[0].id].cycles, old.exercises[chest(old)].cycles], ["all", "all"]);
  assert.equal(hasCycleSplit(old), false);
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
  assert.equal(old.v, 5);
  assert.deepEqual(exercisesOf(old, "legs", 1).map((x) => x.name), ["Разгибания ног", "Присед в гаке", "Сгибания ног", "Ягодичный мостик", "Икры"]);
  assert.deepEqual([old.settings.cardio, old.settings.weekendsOff], [true, true]);
  assert.ok(old.days.some((d) => d.id === "cardio"));
  assert.equal(old.exercises[chest(old)].variants[0].startWeight, 60);
  assert.equal(old.sessions[0].sets[chest(old)][0].v, old.exercises[chest(old)].variants[0].id);
  assert.equal(at(currentSlot(old)), `${W(s, 1)}/back`); // текущая тренировка та же
  assert.deepEqual(old.skips.map((x) => x.day), ["cardio"]); // кардио нулевой недели уже позади
  assert.equal(makeVariant("x").name, "x");
});

test("день ног одинаков в каждом цикле: квадрицепс и бицепс бедра каждую неделю", () => {
  const s = fresh();
  const names = ["Разгибания ног", "Присед в гаке", "Сгибания ног", "Ягодичный мостик", "Икры"];
  assert.equal(s.v, 5);
  assert.deepEqual(exercisesOf(s, "legs", 0).map((x) => x.name), names);
  assert.deepEqual(exercisesOf(s, "legs", 1).map((x) => x.name), names);
  assert.equal(hasCycleSplit(s), false);
  assert.deepEqual(weeklyMuscleSets(s, MON), {});
  log(s, W(s, 0), "legs", EX(s, "legs", 0).id, [10, 10, 10], 60);
  log(s, W(s, 0), "legs", EX(s, "legs", 1).id, [8, 8, 8, 8], 100);
  log(s, W(s, 0), "legs", EX(s, "legs", 2).id, [10, 10, 10, 10], 40);
  log(s, W(s, 0), "legs", EX(s, "legs", 3).id, [10, 10, 10], 60);
  log(s, W(s, 0), "legs", EX(s, "legs", 4).id, [12, 12, 12, 12], 80);
  assert.deepEqual(weeklyMuscleSets(s, MON), { quads: 7, glutes: 7, hamstrings: 7, calves: 4 });
  // чередование сторон по циклам остаётся настройкой
  EX(s, "legs", 1).cycles = "odd";
  EX(s, "legs", 3).cycles = "even";
  assert.deepEqual(exercisesOf(s, "legs", 0).map((x) => x.name), [names[0], names[1], names[2], names[4]]);
  assert.deepEqual(exercisesOf(s, "legs", 1).map((x) => x.name), [names[0], names[2], names[3], names[4]]);
  assert.equal(exercisesOf(s, "legs").length, 5); // без цикла: все, например для настроек и прогресса
  assert.ok(hasCycleSplit(s));
  assert.deepEqual([0, 1, 2, 3].map((i) => inCycle({ cycles: "even" }, i)), [false, true, false, true]);
  assert.ok(inCycle({}, 5) && inCycle({ cycles: "all" }, 5));
});

test("если в этом цикле у дня нет упражнений, план проходит его мимо", () => {
  const s = fresh();
  for (const ex of exercisesOf(s, "legs")) ex.cycles = "odd"; // в чётных циклах дня ног нет
  s.cycles.push(makeCycle(addDays(MON, 35), 4, true));
  assert.equal(slotStatus(s, W(s, 0), "legs"), "open");
  assert.deepEqual(["chest", "legs", "cardio"].map((d) => slotStatus(s, W(s, 0, 1), d)), ["open", "skipped", "open"]);
  assert.deepEqual(allSlots(s).filter((x) => x.cycleIdx === 1 && x.day === "legs").map((x) => x.status), Array(5).fill("skipped"));
  // запись в такой день всё равно возможна и остаётся записью
  log(s, W(s, 0, 1), "legs", EX(s, "legs", 0).id, [10, 10, 10]);
  assert.equal(slotStatus(s, W(s, 0, 1), "legs"), "done");
});

test("миграция с третьей версии: тронутый день ног не переписывается", () => {
  const s = fresh();
  const legs = oldLegs(s);
  legs[0].name = "Разгибания ног в тренажёре"; // пользователь переименовал
  log(s, W(s, 0), "legs", legs[0].id, [10, 10, 10], 45);
  const old = { ...s, v: 3, exercises: Object.fromEntries(Object.entries(s.exercises).map(([k, { cycles, ...rest }]) => [k, rest])) };
  migrate(old, MON);
  assert.equal(old.v, 5);
  assert.deepEqual(exercisesOf(old, "legs").map((x) => [x.name, x.cycles]), [
    ["Разгибания ног в тренажёре", "all"], ["Присед в гаке", "all"], ["Икры", "all"], ["Бицепс бедра", "all"],
  ]);
  assert.equal(findSession(old, W(old, 0), "legs").sets[legs[0].id].length, 3);
  assert.equal(slotStatus(old, W(old, 0), "legs"), "done");
});


test("миграция с чередования по циклам: день ног сбалансирован, записи бицепса бедра разошлись по упражнениям", () => {
  const s = fresh();
  const [ext, hack, curls, bridge, calves] = exercisesOf(s, "legs");
  const ham = defaultExercise("Бицепс бедра", "legs", 3, 2.5, ["hamstrings"], [["Сгибания ног"], ["Сгибания по одной ноге"], ["Ягодичный мостик"]]);
  [45, 25, 0].forEach((w, i) => (ham.variants[i].startWeight = w));
  // четвёртая версия: гак и бицепс бедра в нечётных циклах, сгибания и мостик в чётных
  hack.cycles = ham.cycles = "odd";
  curls.cycles = bridge.cycles = "even";
  s.exercises[ham.id] = ham;
  s.days.find((d) => d.id === "legs").exercises = [curls.id, bridge.id, ext.id, hack.id, calves.id, ham.id];
  for (const v of [...curls.variants, ...bridge.variants]) v.startWeight = 0; // у новых упражнений старт ещё не задан
  s.cycles.push(makeCycle(addDays(MON, 35), 4, true));
  log(s, W(s, 0), "legs", ham.id, [10, 10, 10], 45, MON, ham.variants[0].id); // нечётный цикл: сгибания двумя ногами
  log(s, W(s, 1), "legs", ham.id, [12, 12, 12], 25, addDays(MON, 7), ham.variants[1].id); // по одной ноге
  log(s, W(s, 2, 1), "legs", curls.id, [8, 8, 8, 8], 47.5, addDays(MON, 49), curls.variants[0].id); // чётный цикл уже новым упражнением
  const old = { ...s, v: 4 };
  migrate(old, MON);
  assert.equal(old.v, 5);
  assert.equal(old.exercises[ham.id], undefined);
  assert.deepEqual(exercisesOf(old, "legs").map((x) => x.name), ["Разгибания ног", "Присед в гаке", "Сгибания ног", "Ягодичный мостик", "Икры"]);
  assert.ok(exercisesOf(old, "legs").every((x) => x.cycles === "all"));
  const c = old.exercises[curls.id];
  assert.deepEqual(old.sessions.map((x) => [x.day, Object.keys(x.sets)]), [["legs", [c.id]], ["legs", [c.id]], ["legs", [c.id]]]);
  assert.deepEqual(progressOf(old, c.id, c.variants[0].id).map((x) => [x.date, x.best.w]), [[MON, 45], [addDays(MON, 49), 47.5]]); // обе ноги: одна история
  assert.deepEqual(progressOf(old, c.id, c.variants[1].id).map((x) => x.best.w), [25]);
  assert.deepEqual([c.variants[0].startWeight, c.variants[1].startWeight], [45, 25]);
  assert.deepEqual(exercisesOf(old, "legs").map((x) => x.sets), [3, 4, 4, 3, 4]); // прежние три подхода подняты до новых умолчаний
  // цель третьей недели чётного цикла опирается на обе перенесённые записи, перерыва нет
  const t = targetFor(old, c, W(old, 3, 1), "legs", addDays(MON, 56), c.variants[0].id);
  assert.deepEqual([t.sets, t.weight, t.brk], [4, 50, 0]);
});
