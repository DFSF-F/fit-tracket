// Движок плана. Чистые функции над состоянием: циклы из недель, неделя из трёх тренировок и дня кардио,
// цели по вариантам упражнений, двойная прогрессия и поправки на пропуски. Без DOM и хранилища.

export const DAYS = [
  { id: "chest", title: "Грудь и бицепс", short: "Грудь", kind: "workout" },
  { id: "back", title: "Спина и трицепс", short: "Спина", kind: "workout" },
  { id: "legs", title: "Ноги", short: "Ноги", kind: "workout" },
  { id: "cardio", title: "Кардио", short: "Кардио", kind: "cardio" },
];

export const MUSCLES = [
  { id: "chest", title: "Грудь" },
  { id: "back", title: "Спина" },
  { id: "delts", title: "Плечи" },
  { id: "biceps", title: "Бицепс" },
  { id: "triceps", title: "Трицепс" },
  { id: "quads", title: "Квадрицепс" },
  { id: "hamstrings", title: "Бицепс бедра" },
  { id: "glutes", title: "Ягодицы" },
  { id: "calves", title: "Икры" },
  { id: "abs", title: "Пресс" },
  { id: "forearms", title: "Предплечья" },
];

// Линейная схема: нижняя граница повторов по неделям нагрузки, верхняя на RANGE_PAD больше.
// Цикл идёт от 10–12 к 6–8: интенсивность растёт за счёт веса, объём падает за счёт повторов.
const SCHEME = { 3: [10, 8, 6], 4: [10, 10, 8, 6], 5: [10, 10, 8, 8, 6], 6: [10, 10, 10, 8, 8, 6] };
export const WEEKS_MIN = 3;
export const WEEKS_MAX = 6;
export const RANGE_PAD = 2;
export const VOLUME_BAND = [10, 20]; // подходы на мышцу в неделю: от 10 по позиции ACSM 2026, плато около 18–20 (Pelland и др., 2026)

// Разгрузка: половина подходов, 75% веса последней рабочей недели, 8–10 повторов.
// Практическая настройка внутри обычной практики (объём режут сильнее веса), а не рецепт из исследований.
export const DELOAD = { sets: 0.5, weight: 0.75, reps: 8 };
// Две тренировки подряд ниже нижней границы: вес минус 10% и снова вверх.
export const BACKOFF = 0.9;
export const BACKOFF_AFTER = 2;
// Перерыв в тренировках мышцы: от days суток минус подход и без прибавки, от longDays ещё и вес минус weight.
// Пороги практические: обзоры детренированности сообщают, что сила сохраняется до 3–4 недель, здесь запас вдвое меньше.
export const BREAK = { days: 14, longDays: 28, sets: 1, weight: 0.9 };
// Какой вариант упражнения предлагать: последний выполнявшийся или чередовать по кругу
export const ROTATIONS = [
  { id: "last", title: "Последний" },
  { id: "alternate", title: "Чередовать" },
];

// В каких циклах стоит упражнение: во всех, только в нечётных (1, 3, 5…) или только в чётных (2, 4, 6…).
// Так день чередуется от цикла к циклу, например ноги на квадрицепс и на бицепс бедра.
export const CYCLE_SETS = [
  { id: "all", title: "Во всех циклах" },
  { id: "odd", title: "В нечётных циклах" },
  { id: "even", title: "В чётных циклах" },
];
export const inCycle = (ex, cycleIdx) => cycleIdx == null || !ex.cycles || ex.cycles === "all" || (ex.cycles === "odd") === (cycleIdx % 2 === 0);
export const hasCycleSplit = (state) => Object.values(state.exercises).some((ex) => ex.cycles && ex.cycles !== "all");

const DAY_MS = 86400000;

export function parseISO(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function toISO(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const todayISO = () => toISO(new Date());

export function addDays(iso, n) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function mondayOf(iso) {
  const d = parseISO(iso);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return toISO(d);
}

export function diffDays(from, to) {
  return Math.round((parseISO(to) - parseISO(from)) / DAY_MS);
}

export const isWeekend = (iso) => {
  const d = parseISO(iso).getDay();
  return d === 0 || d === 6;
};

const round1 = (x) => Math.round((x + Number.EPSILON) * 10) / 10;
const floorStep = (x, step) => round1(Math.floor((x + 1e-9) / step) * step);

let counter = 0;
export function uid(prefix = "id") {
  return `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;
}

export function scheme(weeks) {
  return SCHEME[weeks] || SCHEME[4];
}

export const makeWeek = (rep) => ({ id: uid("w"), kind: "load", rep });
export const makeDeload = () => ({ id: uid("w"), kind: "deload" });

export function makeCycle(startISO, weeks, deload) {
  const list = scheme(weeks).map(makeWeek);
  if (deload) list.push(makeDeload());
  return { id: uid("c"), start: startISO, weeks: list };
}

export function rangeOf(week) {
  const min = week.kind === "load" ? week.rep : DELOAD.reps;
  return { min, max: min + RANGE_PAD };
}

// ---------- упражнения и варианты ----------

// Упражнения дня; с номером цикла только те, что стоят в этом цикле
export function exercisesOf(state, dayId, cycleIdx = null) {
  const ids = state.days.find((d) => d.id === dayId)?.exercises || [];
  return ids.map((id) => state.exercises[id]).filter((ex) => ex && inCycle(ex, cycleIdx));
}

export const liveSets = (sets) => sets.filter((s) => s.r > 0);
export const setsIn = (session, exId) => session?.sets?.[exId] || [];
export const sessionHasData = (session) => !!session.cardio || Object.values(session.sets).some((sets) => liveSets(sets).length);
export const weightOf = (sets) => Math.max(...liveSets(sets).map((s) => s.w));

export const makeVariant = (name, startWeight = 0) => ({ id: uid("v"), name, startWeight });
export const variantOf = (ex, id) => ex.variants.find((v) => v.id === id) || ex.variants[0];
export const variantIdOf = (set, ex) => variantOf(ex, set.v).id;

export function defaultExercise(name, day, sets, step, muscles, variants = [], cycles = "all") {
  const list = variants.length ? variants : [[name]];
  return { id: uid("ex"), name, day, sets, step, startWeight: 0, muscles, rotation: "last", cycles, variants: list.map(([n, w]) => makeVariant(n, w || 0)) };
}

// ---------- недели и слоты ----------

// Неделя это три тренировки и день кардио, а не семь дней: слот (неделя, день) ждёт своей очереди.
export function weekById(state, weekId) {
  for (let cycleIdx = 0; cycleIdx < state.cycles.length; cycleIdx++) {
    const cycle = state.cycles[cycleIdx];
    const weekIdx = cycle.weeks.findIndex((w) => w.id === weekId);
    if (weekIdx >= 0) return { cycle, cycleIdx, week: cycle.weeks[weekIdx], weekIdx };
  }
  return null;
}

export const weekNo = (loc) => loc.weekIdx + 1;
export const dayById = (state, dayId) => state.days.find((d) => d.id === dayId);

// Дни, из которых состоит неделя плана: кардио входит, только если оно включено
export const slotDays = (state) => state.days.filter((d) => d.kind !== "cardio" || state.settings.cardio);

// Тренировка слота: записанная, с хотя бы одним подходом или отметкой кардио.
export function findSession(state, weekId, day) {
  return state.sessions.find((s) => s.week === weekId && s.day === day && sessionHasData(s)) || null;
}

export function isSkipped(state, weekId, day) {
  return state.skips.some((s) => s.week === weekId && s.day === day);
}

export function slotStatus(state, weekId, day) {
  if (findSession(state, weekId, day)) return "done";
  const info = dayById(state, day);
  const cycleIdx = weekById(state, weekId)?.cycleIdx;
  // день без упражнений в этом цикле (все стоят в другом) план проходит мимо
  if (isSkipped(state, weekId, day) || (info?.kind === "workout" && !exercisesOf(state, day, cycleIdx).length)) return "skipped";
  return "open";
}

// Номер первой тренировки каждой недели в общем порядке плана и номер дня внутри недели
function slotIndex(state) {
  const days = slotDays(state);
  const dayIdx = new Map(days.map((d, i) => [d.id, i]));
  const base = new Map();
  let n = 0;
  for (const cycle of state.cycles) for (const week of cycle.weeks) { base.set(week.id, n); n += days.length; }
  return { days, dayIdx, base };
}

function makeSlot(cycle, cycleIdx, week, weekIdx, day, state) {
  return { cycle, cycleIdx, week, weekIdx, weekId: week.id, day: day.id, kind: day.kind, status: slotStatus(state, week.id, day.id) };
}

export function allSlots(state) {
  const { days } = slotIndex(state);
  const out = [];
  state.cycles.forEach((cycle, cycleIdx) => cycle.weeks.forEach((week, weekIdx) => {
    for (const day of days) out.push(makeSlot(cycle, cycleIdx, week, weekIdx, day, state));
  }));
  return out;
}

export function slotOrder(state, weekId, day) {
  const { dayIdx, base } = slotIndex(state);
  return base.has(weekId) ? base.get(weekId) + (dayIdx.get(day) ?? 0) : -1;
}

// Первая непройденная и непропущенная тренировка. Все закрыты: null.
export function currentSlot(state) {
  const { days } = slotIndex(state);
  for (let cycleIdx = 0; cycleIdx < state.cycles.length; cycleIdx++) {
    const cycle = state.cycles[cycleIdx];
    for (let weekIdx = 0; weekIdx < cycle.weeks.length; weekIdx++) {
      for (const day of days) {
        const slot = makeSlot(cycle, cycleIdx, cycle.weeks[weekIdx], weekIdx, day, state);
        if (slot.status === "open") return slot;
      }
    }
  }
  return null;
}

// Следующая неделя нагрузки после данной, в этом цикле или в следующем. Нет: null.
export function nextLoadWeek(state, weekId) {
  let found = false;
  for (const cycle of state.cycles) {
    for (const week of cycle.weeks) {
      if (week.id === weekId) found = true;
      else if (found && week.kind === "load") return week;
    }
  }
  return null;
}

// Добавляет цикл, когда в последнем не осталось открытых тренировок.
export function ensureCycles(state, today) {
  if (!currentSlot(state)) state.cycles.push(makeCycle(today, state.settings.weeks, state.settings.deload));
  return state;
}

export function skipSlot(state, weekId, day, date) {
  if (slotStatus(state, weekId, day) !== "open") return false;
  state.skips.push({ week: weekId, day, date });
  return true;
}

export function unskipSlot(state, weekId, day) {
  const i = state.skips.findIndex((s) => s.week === weekId && s.day === day);
  if (i < 0) return false;
  state.skips.splice(i, 1);
  return true;
}

// Пропустить все оставшиеся тренировки недели.
export function skipWeek(state, weekId, date) {
  for (const day of slotDays(state)) skipSlot(state, weekId, day.id, date);
}

// Неделя снова попадает в план после текущей; записанное остаётся на своих местах.
export function repeatWeek(state, weekId) {
  const loc = weekById(state, weekId);
  if (!loc) return null;
  const copy = { ...loc.week, id: uid("w") };
  loc.cycle.weeks.splice(loc.weekIdx + 1, 0, copy);
  return copy;
}

// ---------- расписание ----------

// Ближайший день, в который тренируешься по настройкам; strict значит строго после from.
export function nextTrainingDay(state, from, strict = false) {
  let d = strict ? addDays(from, 1) : from;
  while (state.settings.weekendsOff && isWeekend(d)) d = addDays(d, 1);
  return d;
}

// Сколько суток прошло с последней записанной тренировки.
export function daysSinceLast(state, date) {
  let last = null;
  for (const s of state.sessions) if (sessionHasData(s) && s.date <= date && (!last || s.date > last)) last = s.date;
  return last ? diffDays(last, date) : null;
}

// Прогноз дат открытых тренировок: следующая попадает на ближайший тренировочный день после последней записи.
export function forecast(state, from) {
  let d = nextTrainingDay(state, from, daysSinceLast(state, from) === 0);
  return allSlots(state)
    .filter((s) => s.status === "open")
    .map((s) => {
      const slot = { ...s, date: d };
      d = nextTrainingDay(state, d, true);
      return slot;
    });
}

// ---------- прогрессия ----------

// Тренировки варианта упражнения в неделях нагрузки строго до слота, по порядку плана.
export function loadingHistory(state, exId, before, variantId) {
  const ex = state.exercises[exId];
  if (!ex) return [];
  const limit = before ? slotOrder(state, before.weekId, before.day) : Infinity;
  const out = [];
  for (const session of state.sessions) {
    const sets = liveSets(setsIn(session, exId));
    if (!sets.length) continue;
    const loc = weekById(state, session.week);
    if (!loc || loc.week.kind !== "load") continue;
    const order = slotOrder(state, session.week, session.day);
    if (order >= limit) continue;
    const own = variantId ? sets.filter((s) => variantIdOf(s, ex) === variantId) : sets;
    if (!own.length) continue;
    out.push({ session, sets: own, range: rangeOf(loc.week), order });
  }
  return out.sort((a, b) => a.order - b.order || (a.session.date < b.session.date ? -1 : 1));
}

// Когда упражнение делали в последний раз, любым вариантом, разгрузка в том числе: от этого считается перерыв мышцы.
export function lastDone(state, exId, before) {
  const limit = before ? slotOrder(state, before.weekId, before.day) : Infinity;
  let best = null;
  for (const session of state.sessions) {
    const sets = liveSets(setsIn(session, exId));
    if (!sets.length || !weekById(state, session.week)) continue;
    const order = slotOrder(state, session.week, session.day);
    if (order >= limit || (best && (order < best.order || (order === best.order && session.date <= best.session.date)))) continue;
    best = { session, sets, order };
  }
  return best;
}

// Двойная прогрессия: верх диапазона во всех подходах, диапазон или ниже нижней границы.
export function evaluate(sets, range) {
  const live = liveSets(sets);
  if (!live.length) return null;
  const min = Math.min(...live.map((s) => s.r));
  if (min >= range.max) return "up";
  if (min >= range.min) return "hold";
  return "miss";
}

// Сколько тренировок подряд не дошли до нижней границы. Снижение веса отсчитывает счётчик заново.
export function missStreak(history) {
  let streak = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (evaluate(history[i].sets, history[i].range) !== "miss") break;
    streak++;
    if (i > 0 && weightOf(history[i].sets) < weightOf(history[i - 1].sets)) break;
  }
  return streak;
}

// Поправка на перерыв: 0 без перерыва, 1 от BREAK.days суток, 2 от BREAK.longDays.
export const breakLevel = (gapDays) => (gapDays == null || gapDays < BREAK.days ? 0 : gapDays < BREAK.longDays ? 1 : 2);

// Какой вариант предложить в слоте: последний выполнявшийся или следующий по кругу.
export function proposedVariant(state, ex, weekId, day) {
  if (ex.variants.length === 1) return ex.variants[0];
  const last = lastDone(state, ex.id, { weekId, day });
  if (!last) return ex.variants[0];
  const used = variantOf(ex, last.sets.at(-1).v);
  if (ex.rotation !== "alternate") return used;
  return ex.variants[(ex.variants.indexOf(used) + 1) % ex.variants.length];
}

// Опорный уровень варианта: вес, с которым выполняется нижняя граница диапазона повторов, в единицах
// расчётного 1ПМ. Растёт только за счёт выполненной прогрессии (верх диапазона), поэтому от цикла к циклу
// план не уезжает сам по себе; откат на 10% после двух неудач его снижает.
export function anchorOf(ex, variant, history, range) {
  let a = variant.startWeight * (1 + (history[0]?.range ?? range).min / 30);
  history.forEach((h, i) => {
    const w = weightOf(h.sets);
    const k = 1 + h.range.min / 30;
    const verdict = evaluate(h.sets, h.range);
    if (verdict === "up") a = Math.max(a, (w + ex.step) * k);
    else if (verdict === "hold") a = Math.max(a, w * k);
    else if (missStreak(history.slice(0, i + 1)) >= BACKOFF_AFTER) a = BACKOFF * w * k;
  });
  return a;
}

// Вес и подходы недели нагрузки для варианта: от опорного уровня через формулу Эпли.
// При смене диапазона вес пересчитывается, чтобы усилие осталось тем же: больше повторов, ниже вес.
function loadPlan(state, ex, variant, history, range, brk, last) {
  let weight = variant.startWeight || null;
  if (last) {
    let a = anchorOf(ex, variant, history, range);
    if (brk && evaluate(last.sets, last.range) === "up") a -= ex.step * (1 + last.range.min / 30); // после перерыва прибавку откладываем
    if (brk === 2) a *= BREAK.weight; // долгий перерыв: минус 10%
    weight = floorStep(a / (1 + range.min / 30), ex.step);
  }
  return { sets: Math.max(1, ex.sets - (brk ? BREAK.sets : 0)), weight };
}

// Цель варианта упражнения в слоте на дату: подходы, диапазон повторов и вес.
export function targetFor(state, ex, weekId, day, date, variantId) {
  const loc = weekById(state, weekId);
  if (!loc) return null;
  const variant = variantOf(ex, variantId);
  const range = rangeOf(loc.week);
  const before = { weekId, day };
  const history = loadingHistory(state, ex.id, before, variant.id);
  const base = { range, step: ex.step, weekId, weekIdx: loc.weekIdx, weekNo: loc.weekIdx + 1, totalWeeks: loc.cycle.weeks.length, cycleIdx: loc.cycleIdx, variantId: variant.id, variantName: variant.name };
  const last = history.at(-1);
  const done = lastDone(state, ex.id, before); // перерыв мышцы считают по любому варианту
  const gap = done ? diffDays(done.session.date, date) : null;
  const brk = breakLevel(gap);

  if (loc.week.kind === "deload") {
    const from = last ? weightOf(last.sets) : variant.startWeight;
    return { ...base, kind: "deload", sets: Math.max(1, Math.ceil(ex.sets * DELOAD.sets)), weight: from ? floorStep(from * DELOAD.weight, ex.step) : null, gap, brk: 0 };
  }
  return { ...base, kind: "load", ...loadPlan(state, ex, variant, history, range, brk, last), gap, brk };
}

// Оценка записанной тренировки: статус, счётчик неудач и цель на следующую неделю нагрузки этого дня.
export function judge(state, ex, weekId, day, sets, date) {
  const loc = weekById(state, weekId);
  if (!loc) return null;
  if (loc.week.kind === "deload") return { status: "deload", streak: 0, next: null };
  const variant = sets.length ? variantIdOf(sets[0], ex) : null;
  const range = rangeOf(loc.week);
  const status = evaluate(sets, range);
  const entry = { sets, range }; // эта тренировка уже записана и участвует в расчёте следующей цели
  const history = [...loadingHistory(state, ex.id, { weekId, day }, variant), entry];
  const streak = status === "miss" ? missStreak(history) : 0;
  const next = nextLoadWeek(state, weekId);
  const first = scheme(state.settings.weeks)[0]; // после последней недели цикла новая начинается с этого диапазона
  const nextRange = next ? rangeOf(next) : { min: first, max: first + RANGE_PAD };
  const sessionDate = findSession(state, weekId, day)?.date || date;
  const after = loc.cycle.weeks[loc.weekIdx + 1]; // разгрузка между этой неделей и целью нового цикла
  const deload = after?.kind === "deload" ? targetFor(state, ex, after.id, day, date, variant) : null;
  return {
    status,
    streak,
    next: { range: nextRange, ...loadPlan(state, ex, variantOf(ex, variant), history, nextRange, breakLevel(diffDays(sessionDate, date)), entry) },
    deload: deload ? { sets: deload.sets, range: deload.range, weight: deload.weight } : null,
  };
}

// Формула Эпли: расчётный максимум одного повторения из веса и повторов.
export function epley(weight, reps) {
  return weight ? round1(weight * (1 + reps / 30)) : 0;
}

// История варианта по тренировкам в неделях нагрузки: лучший подход, расчётный 1ПМ, объём.
export function progressOf(state, exId, variantId) {
  return loadingHistory(state, exId, null, variantId).map(({ session, sets }) => {
    const best = sets.reduce((a, b) => (epley(b.w, b.r) > epley(a.w, a.r) ? b : a));
    return { date: session.date, sets, best, e1rm: epley(best.w, best.r), volume: round1(sets.reduce((sum, s) => sum + s.w * s.r, 0)) };
  });
}

// Прямые подходы на каждую мышцу за календарную неделю с понедельника.
export function weeklyMuscleSets(state, date) {
  const from = mondayOf(date);
  const to = addDays(from, 7);
  const counts = {};
  for (const session of state.sessions) {
    if (session.date < from || session.date >= to) continue;
    for (const [exId, sets] of Object.entries(session.sets)) {
      const n = liveSets(sets).length;
      for (const m of state.exercises[exId]?.muscles || []) counts[m] = (counts[m] || 0) + n;
    }
  }
  return counts;
}

// Стартовый шаблон под сплит пользователя: грудь и бицепс, спина и трицепс, ноги. День ног одинаков в каждом
// цикле: и квадрицепс, и бицепс бедра получают объём каждую неделю, потому что мышца растёт от недельного объёма.
const TEMPLATE = [
  ["Отжимания от брусьев с весом", "chest", 3, 2.5, ["chest", "triceps", "delts"]],
  ["Тренажёр, имитирующий брусья", "chest", 3, 2.5, ["chest", "triceps", "delts"]],
  ["Бабочка с согнутыми руками", "chest", 3, 2.5, ["chest"]],
  ["Жим в тренажёре", "chest", 3, 2.5, ["chest", "triceps", "delts"]],
  ["Бицепс", "chest", 3, 2, ["biceps"], [["По одной руке"], ["В тренажёре"]]],
  ["Тяга Т-грифа", "back", 3, 2.5, ["back"]],
  ["Тяга в тренажёре", "back", 3, 2.5, ["back"]],
  ["Подтягивания с весом", "back", 3, 2.5, ["back", "biceps"]],
  ["Трицепс, разгибания из-за головы", "back", 3, 2.5, ["triceps"]],
  ["Трицепс, разгибания в Смите из-за головы", "back", 3, 2.5, ["triceps"]],
  ["Разгибания ног", "legs", 3, 2.5, ["quads"]],
  ["Присед в гаке", "legs", 4, 5, ["quads", "glutes"]],
  ["Сгибания ног", "legs", 4, 2.5, ["hamstrings"], [["Двумя ногами"], ["По одной ноге"]]],
  ["Ягодичный мостик", "legs", 3, 5, ["glutes", "hamstrings"]],
  ["Икры", "legs", 4, 2.5, ["calves"]],
];
const LEGS = TEMPLATE.filter((t) => t[1] === "legs");

export function makeState({ today }) {
  const exercises = {};
  const days = DAYS.map((d) => ({ ...d, exercises: [] }));
  for (const t of TEMPLATE) {
    const ex = defaultExercise(...t);
    exercises[ex.id] = ex;
    days.find((d) => d.id === ex.day).exercises.push(ex.id);
  }
  return { v: 5, settings: { weeks: 4, deload: true, cardio: true, weekendsOff: true }, days, exercises, cycles: [makeCycle(today, 4, true)], sessions: [], skips: [] };
}

// День ног прежних версий: с одним упражнением на бицепс бедра (третья) или с чередованием сторон по циклам (четвёртая).
// Если он не тронут, приводится к текущему шаблону, а записи «бицепса бедра» уходят в сгибания ног и ягодичный мостик
// по названию варианта, так что история и стартовые веса не теряются.
const LEGS_OLD = [
  ["Разгибания ног", "Присед в гаке", "Икры", "Бицепс бедра"],
  ["Сгибания ног", "Ягодичный мостик", "Разгибания ног", "Присед в гаке", "Икры", "Бицепс бедра"],
];

function balanceLegs(state) {
  const legs = dayById(state, "legs");
  const list = exercisesOf(state, "legs");
  const names = list.map((ex) => ex.name);
  if (!legs || !LEGS_OLD.some((old) => old.join("|") === names.join("|"))) return;
  const by = (name) => list.find((ex) => ex.name === name);
  const ham = by("Бицепс бедра");
  const keep = LEGS.map(([name]) => by(name) || defaultExercise(...LEGS.find((t) => t[0] === name)));
  const [, , curls, bridge] = keep;
  // настройки сохраняются, кроме подходов по прежнему умолчанию: гак и сгибания получают по четыре, как в шаблоне
  for (const ex of keep) if (ex.sets === 3) ex.sets = LEGS.find((t) => t[0] === ex.name)[2];
  if (!by("Сгибания ног")) curls.step = ham.step; // новое упражнение наследует шаг прежнего
  const to = { "Сгибания ног": [curls, 0], "Сгибания по одной ноге": [curls, 1], "Ягодичный мостик": [bridge, 0] };
  let clean = true;
  for (const s of state.sessions) {
    const sets = setsIn(s, ham.id);
    if (!sets.length) continue;
    const slot = to[variantOf(ham, sets[0].v).name];
    if (!slot || setsIn(s, slot[0].id).length) { clean = false; continue; } // незнакомый вариант или уже записано это упражнение: остаётся как было
    s.sets[slot[0].id] = sets.map((set) => ({ ...set, v: slot[0].variants[slot[1]].id }));
    delete s.sets[ham.id];
  }
  for (const [name, [ex, i]] of Object.entries(to)) {
    const from = ham.variants.find((x) => x.name === name);
    if (from && !ex.variants[i].startWeight) ex.variants[i].startWeight = from.startWeight || 0;
  }
  if (clean) delete state.exercises[ham.id];
  for (const ex of keep) {
    ex.cycles = "all";
    state.exercises[ex.id] = ex;
  }
  legs.exercises = [...keep.map((ex) => ex.id), ...(clean ? [] : [ham.id])];
  state.sessions = state.sessions.filter(sessionHasData);
}

// Приводит данные к текущей форме. В первой версии недели считались по календарю, во второй не было
// кардио и вариантов: тренировки получают недели по дате, варианты и дни кардио дополняются на месте.
// В третьей не было поля циклов у упражнений, в четвёртой день ног чередовался по циклам: теперь он сбалансирован.
export function migrate(state, today) {
  const fromV1 = ![2, 3, 4, 5].includes(state.v);
  state.skips = Array.isArray(state.skips) ? state.skips : [];
  for (const cycle of state.cycles) {
    cycle.id ||= uid("c");
    if (fromV1) cycle.start = mondayOf(cycle.start);
    for (const week of cycle.weeks) week.id ||= uid("w");
  }
  for (const s of state.sessions) {
    if (s.week) continue;
    for (const cycle of state.cycles) {
      const day = diffDays(cycle.start, s.date);
      const week = cycle.weeks[Math.floor(day / 7)];
      if (day >= 0 && week) { s.week = week.id; break; }
    }
  }
  state.sessions = state.sessions.filter((s) => s.week && sessionHasData(s));
  if (![3, 4, 5].includes(state.v)) {
    const cur = currentSlot(state); // считаем до добавления дня кардио
    state.settings.cardio ??= true;
    state.settings.weekendsOff ??= true;
    for (const ex of Object.values(state.exercises)) {
      if (!ex.variants?.length) ex.variants = [makeVariant(ex.name, ex.startWeight || 0)];
      ex.rotation ||= "last";
      for (const s of state.sessions) for (const set of setsIn(s, ex.id)) if (!set.v) set.v = ex.variants[0].id;
    }
    if (!dayById(state, "cardio")) state.days.push({ ...DAYS[3], exercises: [] });
    // кардио-дни до текущей тренировки уже прошли: отмечаем их пропущенными, чтобы план не вернулся назад
    if (cur) for (const s of allSlots(state)) if (s.day === "cardio" && slotOrder(state, s.weekId, s.day) < slotOrder(state, cur.weekId, cur.day)) skipSlot(state, s.weekId, s.day, today);
    state.v = 3;
  }
  if (state.v !== 4) {
    for (const ex of Object.values(state.exercises)) ex.cycles = CYCLE_SETS.some((c) => c.id === ex.cycles) ? ex.cycles : "all";
    state.v = 4;
  }
  if (state.v !== 5) {
    balanceLegs(state);
    state.v = 5;
  }
  return ensureCycles(state, today);
}
