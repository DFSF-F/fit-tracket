// Движок плана. Чистые функции над состоянием: циклы, недели, цели по упражнениям
// и правило двойной прогрессии. Без DOM и хранилища, чтобы гонять тесты в node.

export const DAYS = [
  { id: "chest", title: "Грудь и бицепс", short: "Грудь" },
  { id: "back", title: "Спина и трицепс", short: "Спина" },
  { id: "legs", title: "Ноги", short: "Ноги" },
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
export const VOLUME_BAND = [10, 20]; // прямые подходы на мышцу в неделю, ориентир из мета-анализов объёма

// Разгрузка: половина подходов, 75% веса последней рабочей недели, 8–10 повторов.
export const DELOAD = { sets: 0.5, weight: 0.75, reps: 8 };
// Две тренировки подряд ниже нижней границы: вес минус 10% и снова вверх.
export const BACKOFF = 0.9;
export const BACKOFF_AFTER = 2;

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

const round1 = (x) => Math.round((x + Number.EPSILON) * 10) / 10;
const floorStep = (x, step) => round1(Math.floor((x + 1e-9) / step) * step);

export function scheme(weeks) {
  return SCHEME[weeks] || SCHEME[4];
}

export function makeCycle(startMonday, weeks, deload) {
  const list = scheme(weeks).map((rep) => ({ kind: "load", rep }));
  if (deload) list.push({ kind: "deload" });
  return { id: uid(), start: startMonday, weeks: list };
}

export function cycleEnd(cycle) {
  return addDays(cycle.start, cycle.weeks.length * 7);
}

export function rangeOf(week) {
  const min = week.kind === "load" ? week.rep : DELOAD.reps;
  return { min, max: min + RANGE_PAD };
}

// Где лежит дата: цикл, его номер и индекс недели. null, если дата вне всех циклов.
export function locate(state, date) {
  for (let cycleIdx = 0; cycleIdx < state.cycles.length; cycleIdx++) {
    const cycle = state.cycles[cycleIdx];
    const day = diffDays(cycle.start, date);
    if (day >= 0 && day < cycle.weeks.length * 7) return { cycle, cycleIdx, weekIdx: Math.floor(day / 7) };
  }
  return null;
}

// Достраивает циклы подряд, пока дата не попадёт в один из них.
export function ensureCycles(state, date) {
  let last = state.cycles[state.cycles.length - 1];
  while (last && diffDays(cycleEnd(last), date) >= 0) {
    last = makeCycle(cycleEnd(last), state.settings.weeks, state.settings.deload);
    state.cycles.push(last);
  }
  return state;
}

// Повторить неделю: её копия встаёт следующей, остальные сдвигаются, цикл длинится на неделю.
export function repeatWeek(cycle, weekIdx) {
  cycle.weeks.splice(weekIdx + 1, 0, { ...cycle.weeks[weekIdx] });
}

// Убрать разгрузку: цикл кончается раньше, следующий начнётся сразу.
export function skipDeload(cycle) {
  const last = cycle.weeks.length - 1;
  if (cycle.weeks[last].kind === "deload") cycle.weeks.pop();
}

export function setsIn(session, exId) {
  return session?.sets?.[exId] || [];
}

export const liveSets = (sets) => sets.filter((s) => s.r > 0);

// Рабочий вес тренировки: самый тяжёлый записанный подход.
export const weightOf = (sets) => Math.max(...liveSets(sets).map((s) => s.w));

export const sessionHasData = (session) => Object.values(session.sets).some((sets) => liveSets(sets).length);

export function findSession(state, date, day) {
  return state.sessions.find((s) => s.date === date && s.day === day) || null;
}

// Все тренировки упражнения в неделях нагрузки строго до даты, по возрастанию.
export function loadingHistory(state, exId, beforeISO) {
  const out = [];
  for (const session of state.sessions) {
    if (beforeISO && session.date >= beforeISO) continue;
    const sets = liveSets(setsIn(session, exId));
    if (!sets.length) continue;
    const loc = locate(state, session.date);
    if (!loc || loc.cycle.weeks[loc.weekIdx].kind !== "load") continue;
    out.push({ session, sets, range: rangeOf(loc.cycle.weeks[loc.weekIdx]) });
  }
  return out.sort((a, b) => (a.session.date < b.session.date ? -1 : a.session.date > b.session.date ? 1 : 0));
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

// Цель упражнения на дату: подходы, диапазон повторов и вес.
export function targetFor(state, ex, date) {
  const loc = locate(state, date);
  if (!loc) return null;
  const week = loc.cycle.weeks[loc.weekIdx];
  const range = rangeOf(week);
  const history = loadingHistory(state, ex.id, date);
  const base = { range, step: ex.step, weekIdx: loc.weekIdx, weekNo: loc.weekIdx + 1, totalWeeks: loc.cycle.weeks.length };
  const last = history.at(-1);

  if (week.kind === "deload") {
    const from = last ? weightOf(last.sets) : ex.startWeight;
    return { ...base, kind: "deload", sets: Math.max(1, Math.ceil(ex.sets * DELOAD.sets)), weight: from ? floorStep(from * DELOAD.weight, ex.step) : null };
  }

  let weight = ex.startWeight || null;
  let note = "start";
  if (last) {
    const w = weightOf(last.sets);
    const status = evaluate(last.sets, last.range);
    note = status;
    if (status === "up") weight = round1(w + ex.step);
    else if (status === "miss" && missStreak(history) >= BACKOFF_AFTER) weight = floorStep(w * BACKOFF, ex.step);
    else weight = w;
  }
  return { ...base, kind: "load", sets: ex.sets, weight, note };
}

// Оценка записанной тренировки: статус, счётчик неудач и цель на следующую неделю.
export function judge(state, ex, date, sets) {
  const loc = locate(state, date);
  if (!loc) return null;
  const week = loc.cycle.weeks[loc.weekIdx];
  const following = addDays(mondayOf(date), 7);
  ensureCycles(state, following); // цель нужна и на первой неделе нового цикла
  if (week.kind === "deload") return { status: "deload", streak: 0, next: targetFor(state, ex, following) };
  const range = rangeOf(week);
  const status = evaluate(sets, range);
  const history = loadingHistory(state, ex.id, date);
  return { status, streak: status === "miss" ? missStreak([...history, { sets, range }]) : 0, next: targetFor(state, ex, following) };
}

// Какой день следующий по ротации: после последней записанной тренировки не позже даты.
export function nextDayId(state, date) {
  const order = state.days.map((d) => d.id);
  let last = null;
  for (const s of state.sessions) if (s.date <= date && sessionHasData(s)) last = s;
  return last ? order[(order.indexOf(last.day) + 1) % order.length] : order[0];
}

export function exercisesOf(state, dayId) {
  return state.days.find((d) => d.id === dayId)?.exercises.map((id) => state.exercises[id]).filter(Boolean) || [];
}

export function exercisesOn(state, date) {
  const loc = locate(state, date);
  if (!loc) return [];
  const from = addDays(loc.cycle.start, loc.weekIdx * 7);
  const to = addDays(from, 7);
  return state.sessions.filter((s) => s.date >= from && s.date < to);
}

// Формула Эпли: расчётный максимум одного повторения из веса и повторов.
export function epley(weight, reps) {
  return weight ? round1(weight * (1 + reps / 30)) : 0;
}

// История упражнения по тренировкам в неделях нагрузки: лучший подход, расчётный 1ПМ, объём.
export function progressOf(state, exId) {
  return loadingHistory(state, exId).map(({ session, sets }) => {
    const live = liveSets(sets);
    const best = live.reduce((a, b) => (epley(b.w, b.r) > epley(a.w, a.r) ? b : a));
    return { date: session.date, sets: live, best, e1rm: epley(best.w, best.r), volume: round1(live.reduce((sum, s) => sum + s.w * s.r, 0)) };
  });
}

// Прямые подходы на каждую мышцу за неделю с понедельника.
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

let counter = 0;
export function uid(prefix = "id") {
  return `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;
}

export function defaultExercise(name, day, sets, step, muscles) {
  return { id: uid("ex"), name, day, sets, step, startWeight: 0, muscles };
}

// Стартовый шаблон под сплит грудь-бицепс, спина-трицепс, ноги. Веса пользователь ставит сам.
export function makeState({ today }) {
  const start = mondayOf(today);
  const template = [
    ["Жим штанги лёжа", "chest", 3, 2.5, ["chest", "triceps", "delts"]],
    ["Жим гантелей на наклонной", "chest", 3, 2, ["chest", "delts"]],
    ["Сведение в кроссовере", "chest", 3, 2.5, ["chest"]],
    ["Подъём штанги на бицепс", "chest", 3, 2.5, ["biceps"]],
    ["Молотки с гантелями", "chest", 3, 2, ["biceps", "forearms"]],
    ["Подтягивания или тяга верхнего блока", "back", 3, 2.5, ["back", "biceps"]],
    ["Тяга штанги в наклоне", "back", 3, 2.5, ["back"]],
    ["Тяга горизонтального блока", "back", 3, 2.5, ["back"]],
    ["Жим узким хватом", "back", 3, 2.5, ["triceps", "chest", "delts"]],
    ["Разгибания на блоке", "back", 3, 2.5, ["triceps"]],
    ["Приседания со штангой", "legs", 3, 2.5, ["quads", "glutes"]],
    ["Румынская тяга", "legs", 3, 2.5, ["hamstrings", "glutes"]],
    ["Жим ногами", "legs", 3, 5, ["quads", "glutes"]],
    ["Подъёмы на носки", "legs", 4, 2.5, ["calves"]],
  ];
  const exercises = {};
  const days = DAYS.map((d) => ({ ...d, exercises: [] }));
  for (const [name, day, sets, step, muscles] of template) {
    const ex = defaultExercise(name, day, sets, step, muscles);
    exercises[ex.id] = ex;
    days.find((d) => d.id === day).exercises.push(ex.id);
  }
  return { v: 1, settings: { weeks: 4, deload: true }, days, exercises, cycles: [makeCycle(start, 4, true)], sessions: [] };
}
