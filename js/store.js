// Состояние живёт в localStorage телефона. Экспорт и импорт — просто тот же JSON.
import { makeCycle, makeState, WEEKS_MAX, WEEKS_MIN } from "./engine.js";

const KEY = "fit-tracket.v1";

// Возвращает состояние и текст ошибки, если сохранение или чтение не сработали.
export function load(today) {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return { state: makeState({ today }), error: "Хранилище браузера недоступно: записи не сохранятся между сеансами." };
  }
  if (!raw) return { state: makeState({ today }) };
  try {
    return { state: check(JSON.parse(raw)) };
  } catch {
    try { localStorage.setItem(`${KEY}.broken`, raw); } catch { /* оставить как есть */ }
    return { state: makeState({ today }), error: "Сохранённые данные не читаются, начат новый дневник. Старая копия оставлена в хранилище браузера." };
  }
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

// Минимальная проверка формы, чтобы импорт или битые данные не уронили экран.
export function check(obj) {
  const fail = () => new Error("Это не файл дневника");
  if (!obj || typeof obj !== "object" || !obj.settings || !obj.cycles?.length || !obj.days?.length || !obj.exercises || !Array.isArray(obj.sessions)) throw fail();
  const weeks = Number(obj.settings.weeks);
  obj.settings.weeks = Math.min(WEEKS_MAX, Math.max(WEEKS_MIN, weeks || 4));
  obj.settings.deload = !!obj.settings.deload;
  for (const cycle of obj.cycles) if (!cycle.start || !Array.isArray(cycle.weeks) || !cycle.weeks.length) throw fail();
  for (const day of obj.days) if (!day.id || !Array.isArray(day.exercises)) throw fail();
  for (const ex of Object.values(obj.exercises)) if (!ex.id || !ex.day || !ex.name) throw fail();
  for (const s of obj.sessions) if (!s.date || !s.day || typeof s.sets !== "object") throw fail();
  for (const cycle of obj.cycles) if (!cycle.id) cycle.id = makeCycle(cycle.start, 4, true).id;
  return obj;
}

export function exportFile(state, today) {
  const blob = new Blob([JSON.stringify(state, null, 1)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: `fit-tracket-${today}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
