// Экраны и события. Весь расчёт в engine.js, хранение в store.js.
import * as E from "./engine.js";
import * as store from "./store.js";

const SCREENS = [
  { id: "today", title: "Сегодня" },
  { id: "plan", title: "План" },
  { id: "progress", title: "Прогресс" },
  { id: "settings", title: "Настройки" },
];
const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const WEEKDAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const MAX_EXTRA_SETS = 2;
const MAX_REPS = 30;
const STORAGE_FULL = "Не получилось сохранить: хранилище браузера переполнено. Экспортируй резервную копию в настройках.";

const today = E.todayISO();
const loaded = store.load(today);
let state = loaded.state;
let storageError = loaded.error || null;
let dayId = null; // день на «Сегодня»; null значит следующий по ротации

const ui = { screen: "today", date: today, open: null, pending: {}, planCycle: null, progDay: null, progEx: null, openForms: new Set() };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtNum = (n) => (n == null ? "—" : String(n).replace(".", ","));
const fmtRange = ({ min, max }) => `${min}–${max}`;
const fmtSets = (sets) => sets.map((s) => `${fmtNum(s.w)}×${s.r}`).join(", ");
const fmtDate = (iso) => {
  const d = E.parseISO(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${WEEKDAYS[d.getDay()]}`;
};
const currentDay = () => dayId || E.nextDayId(state, ui.date);
const round1 = (x) => Math.round((x + Number.EPSILON) * 10) / 10;

function cycleStrip(loc, tag) {
  if (!loc) return `<div class="cycle"><div class="cycle-head"><${tag}>Цикл ещё не начался</${tag}></div><p>Начало цикла меняется в настройках.</p></div>`;
  const { cycle, weekIdx } = loc;
  const week = cycle.weeks[weekIdx];
  const deload = week.kind === "deload";
  return `<div class="cycle">
    <div class="cycle-head"><${tag}>${deload ? "Неделя разгрузки" : `Неделя ${weekIdx + 1} из ${cycle.weeks.length}`}</${tag}><p>${deload ? "половина подходов на 75% веса" : `${week.rep}–${week.rep + E.RANGE_PAD} повторов`}</p></div>
    <ol role="list">${cycle.weeks.map((w, i) => `<li class="${i < weekIdx ? "done" : ""}" data-kind="${w.kind}"${i === weekIdx ? ' aria-current="step"' : ""}><span class="no">${w.kind === "deload" ? "Р" : i + 1}</span><span class="reps">${w.kind === "deload" ? "разгрузка" : fmtRange(E.rangeOf(w))}</span></li>`).join("")}</ol>
  </div>`;
}

function empty(title, text, action = "") {
  return `<div class="empty"><h3>${title}</h3><p>${text}</p>${action}</div>`;
}

// ---------- Сегодня ----------

function verdictText(j, t, sets) {
  const next = j.next?.weight == null || j.next.weight === E.weightOf(sets) ? "вес тот же" : `${fmtNum(j.next.weight)} кг`;
  if (j.status === "up") return `Все подходы по ${t.range.max}. В следующий раз ${next}`;
  if (j.status === "hold") return `В диапазоне. В следующий раз ${next}`;
  if (j.status === "miss") return j.streak >= E.BACKOFF_AFTER ? `${j.streak}-я тренировка подряд ниже ${t.range.min}. В следующий раз ${next}` : `Ниже ${t.range.min} в одном из подходов. В следующий раз ${next}`;
  return "";
}

function pendingFor(ex, t, sets) {
  return ui.pending[ex.id] || { w: sets.at(-1)?.w ?? t?.weight ?? ex.step, r: t?.range.min ?? 10 };
}

function renderEx(ex, loc, session) {
  const t = E.targetFor(state, ex, ui.date);
  const sets = E.liveSets(E.setsIn(session, ex.id));
  const open = ui.open === ex.id;
  const total = t?.sets ?? ex.sets;
  const p = pendingFor(ex, t, sets);
  let verdict = "";
  let status = "";
  if (sets.length) {
    if (t?.kind === "deload") verdict = "Разгрузка: на прогрессию не влияет";
    else if (sets.length < total) verdict = `Записано ${sets.length} из ${total}`;
    else {
      const j = E.judge(state, ex, ui.date, sets);
      status = j.status;
      verdict = verdictText(j, t, sets);
    }
  }
  const editor = !open ? "" : `<div class="ex-editor">
    ${t && t.weight == null ? `<div class="field field--start"><label for="sw-${ex.id}">Стартовый вес, кг</label><input class="input" id="sw-${ex.id}" type="number" inputmode="decimal" min="0" step="${ex.step}" data-action="start-weight" data-ex="${ex.id}" value="${ex.startWeight || ""}" placeholder="60"><p class="hint">С него начнётся первая неделя, дальше вес ведёт правило прогрессии.</p></div>` : ""}
    ${sets.map((s, i) => `<div class="set"><span class="n">${i + 1}</span><span class="rec"><output>${fmtSets([s])}</output><span><button type="button" class="btn btn--quiet" data-action="edit-set" data-ex="${ex.id}" data-idx="${i}">Изменить</button><button type="button" class="btn btn--quiet" data-action="del-set" data-ex="${ex.id}" data-idx="${i}">Удалить</button></span></span></div>`).join("")}
    ${ui.date <= today && sets.length < total + MAX_EXTRA_SETS ? `<div class="set"><span class="n">${sets.length + 1}</span><div class="pend">
      <div class="stepper"><button type="button" data-action="dec-w" data-ex="${ex.id}" aria-label="Минус шаг веса">−</button><output>${fmtNum(p.w)}</output><span class="unit">кг</span><button type="button" data-action="inc-w" data-ex="${ex.id}" aria-label="Плюс шаг веса">+</button></div>
      <div class="stepper stepper--reps"><button type="button" data-action="dec-r" data-ex="${ex.id}" aria-label="Минус повтор">−</button><output>${p.r}</output><button type="button" data-action="inc-r" data-ex="${ex.id}" aria-label="Плюс повтор">+</button></div>
      <button type="button" class="btn btn--primary" data-action="record" data-ex="${ex.id}">Записать</button>
    </div></div>` : ""}
    <div class="actions">
      ${ui.date <= today && sets.length < total ? `<button type="button" class="btn" data-action="rest" data-ex="${ex.id}">Ещё ${total - sets.length} по плану</button>` : ""}
      ${sets.length ? `<button type="button" class="btn btn--danger" data-action="clear" data-ex="${ex.id}">Очистить</button>` : ""}
    </div>
    ${ui.date > today ? `<p class="hint">Эта дата ещё не наступила: записать можно не раньше неё.</p>` : ""}
    ${!t ? `<p class="hint">Дата вне цикла: цель не посчитана.</p>` : ""}
  </div>`;
  return `<div class="ex">
    <button type="button" class="ex-row" data-action="open" data-ex="${ex.id}" aria-expanded="${open}">
      <span><span class="ex-name">${esc(ex.name)}</span>${sets.length ? `<output class="ex-sets">${fmtSets(sets)}</output>` : ""}${verdict ? `<span class="ex-verdict"${status ? ` data-status="${status}"` : ""}>${verdict}</span>` : ""}</span>
      <span class="ex-aim">${t?.weight == null ? '<span class="w w--none">вес не задан</span>' : `<span class="w">${fmtNum(t.weight)}</span><span class="kg">кг</span>`}<span class="r">${t ? `${t.sets} × ${fmtRange(t.range)}` : `${ex.sets} подхода`}</span></span>
    </button>${editor}
  </div>`;
}

function renderToday() {
  const loc = E.locate(state, ui.date);
  dayId = dayId || E.nextDayId(state, ui.date); // день закрепляется, чтобы запись первого подхода не перескочила на следующий
  const id = dayId;
  const session = E.findSession(state, ui.date, id);
  const list = E.exercisesOf(state, id);
  return `${cycleStrip(loc, "h1")}
    <div class="seg" role="group" aria-label="День">${state.days.map((d) => `<button type="button" data-action="day" data-day="${d.id}" aria-pressed="${d.id === id}">${esc(d.short)}</button>`).join("")}</div>
    <div class="dayhead">
      <p>${ui.date === today ? "Сегодня запись по мере выполнения: вес и повторы подставлены из плана." : `Показан план на ${fmtDate(ui.date)}.`}</p>
      <div class="field"><label for="logdate">Дата записи</label><input class="input" id="logdate" type="date" data-action="date" value="${ui.date}" max="${E.addDays(today, 28)}"></div>
    </div>
    ${list.length ? `<div class="ex-list">${list.map((ex) => renderEx(ex, loc, session)).join("")}</div>` : empty("В этом дне нет упражнений", "Добавь упражнения в настройках, и здесь появится план с весами.", `<a class="btn" href="#settings">К упражнениям</a>`)}
    <p class="hint">${esc(state.days.find((d) => d.id === id)?.title || "")}: нажми на упражнение, чтобы записать подходы.</p>`;
}

// ---------- План ----------

function planCell(ex, cycle, weekIdx, now) {
  const from = E.addDays(cycle.start, weekIdx * 7);
  const logged = E.exercisesOn(state, from).map((s) => E.liveSets(E.setsIn(s, ex.id))).filter((sets) => sets.length);
  const week = cycle.weeks[weekIdx];
  let body;
  let kind;
  if (logged.length) {
    const sets = logged.at(-1);
    body = `${fmtNum(E.weightOf(sets))}<small>${sets.map((s) => s.r).join(",")}</small>`;
    kind = "log";
  } else if (from <= today) {
    body = "—";
    kind = "blank";
  } else {
    const t = E.targetFor(state, ex, from);
    body = `${t.sets}×${fmtRange(t.range)}<small>${fmtNum(t.weight)}</small>`;
    kind = "plan";
  }
  const said = kind === "plan" ? "план" : kind === "blank" ? "не записано" : "записано";
  return `<td class="${kind}${now ? " now" : ""}"><button type="button" data-action="goto" data-day="${ex.day}" data-ex="${ex.id}" data-date="${from}" aria-label="${esc(ex.name)}, ${week.kind === "deload" ? "разгрузка" : `неделя ${weekIdx + 1}`}: ${said}">${body}</button></td>`;
}

function renderPlan() {
  const loc = E.locate(state, today);
  const ci = Math.min(ui.planCycle ?? loc?.cycleIdx ?? state.cycles.length - 1, state.cycles.length - 1);
  const cycle = state.cycles[ci];
  const current = loc?.cycle === cycle;
  const weekIdx = current ? loc.weekIdx : -1;
  const n = cycle.weeks.length;
  const kind = cycle.weeks[weekIdx]?.kind;
  return `<h1>План по неделям</h1>
    <div class="cyclenav">
      <button type="button" class="btn" data-action="cycle-prev" data-idx="${ci - 1}"${ci === 0 ? " disabled" : ""} aria-label="Предыдущий цикл">‹</button>
      <h2>Цикл ${ci + 1}, с ${fmtDate(cycle.start)}</h2>
      <button type="button" class="btn" data-action="cycle-next" data-idx="${ci + 1}"${ci === state.cycles.length - 1 ? " disabled" : ""} aria-label="Следующий цикл">›</button>
    </div>
    ${cycleStrip(current ? loc : { cycle, weekIdx: -1 }, "h3")}
    <div class="matrix-wrap"><table class="matrix">
      <thead><tr><th scope="col">Упражнение</th>${cycle.weeks.map((w, i) => `<th scope="col"${i === weekIdx ? ' class="now"' : ""}>${w.kind === "deload" ? "Р" : i + 1}<small>${fmtRange(E.rangeOf(w))}</small></th>`).join("")}</tr></thead>
      <tbody>${state.days.map((d) => `<tr class="group"><td colspan="${n + 1}">${esc(d.title)}</td></tr>${E.exercisesOf(state, d.id).map((ex) => `<tr><th scope="row">${esc(ex.name)}</th>${cycle.weeks.map((_, i) => planCell(ex, cycle, i, i === weekIdx)).join("")}</tr>`).join("")}`).join("")}</tbody>
    </table></div>
    ${current ? `<div class="actions">
      ${kind === "load" ? `<button type="button" class="btn" data-action="repeat-week">Повторить неделю</button>` : ""}
      ${kind === "deload" ? `<button type="button" class="btn" data-action="skip-deload">Начать новый цикл раньше</button>` : ""}
    </div><p class="hint">${kind === "deload" ? "Разгрузка закончится сама в воскресенье, новый цикл начнётся с понедельника." : "Повторить неделю: следующая неделя пройдёт с теми же повторами, остаток цикла сдвинется на неделю."}</p>` : ""}
    <ul class="rules">
      <li><b>Верх диапазона</b><p>Все подходы на верхней границе повторов: в следующий раз вес плюс шаг.</p></li>
      <li><b>В диапазоне</b><p>Все подходы от нижней до верхней границы: вес тот же, повторы растут.</p></li>
      <li><b>Ниже границы</b><p>Хотя бы один подход меньше нижней границы: вес тот же, тренировка повторяется.</p></li>
      <li><b>Две подряд</b><p>Две тренировки подряд ниже границы: вес минус 10% и снова вверх.</p></li>
    </ul>`;
}

// ---------- Прогресс ----------

function chart(points) {
  const W = 320, H = 150, L = 44, R = 12, T = 18, B = 28;
  const xs = points.map((_, i) => L + (i * (W - L - R)) / Math.max(1, points.length - 1));
  const vals = points.map((p) => p.e1rm);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max((hi - lo) * 0.5, 2.5);
  const yMin = Math.max(0, Math.floor((lo - pad) / 5) * 5);
  const yMax = Math.ceil((hi + pad) / 5) * 5;
  const y = (v) => T + ((yMax - v) / (yMax - yMin || 1)) * (H - T - B);
  const ticks = [yMin, (yMin + yMax) / 2, yMax];
  const path = points.map((p, i) => `${i ? "L" : "M"}${xs[i].toFixed(1)} ${y(p.e1rm).toFixed(1)}`).join(" ");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Расчётный 1ПМ по тренировкам: от ${fmtNum(vals[0])} до ${fmtNum(vals.at(-1))} кг">
    ${ticks.map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/><text x="${L - 6}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end">${fmtNum(t)}</text>`).join("")}
    ${yMin > 0 ? `<text x="${L}" y="${T - 6}">ось от ${fmtNum(yMin)} кг</text>` : ""}
    ${points.length > 1 ? `<path class="line" d="${path}"/>` : ""}
    ${points.map((p, i) => `<circle class="dot" cx="${xs[i].toFixed(1)}" cy="${y(p.e1rm).toFixed(1)}" r="3"><title>${fmtDate(p.date)}: ${fmtNum(p.e1rm)} кг</title></circle>`).join("")}
    <text x="${xs[0]}" y="${H - 6}">${fmtDate(points[0].date)}</text><text x="${xs.at(-1)}" y="${H - 6}" text-anchor="end">${fmtDate(points.at(-1).date)}</text>
  </svg>`;
}

function renderBars() {
  const counts = E.weeklyMuscleSets(state, today);
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return `<h2>Подходы на мышцу за эту неделю</h2>${empty("На этой неделе пока нет записей", "Полосы появятся после первой тренировки.")}`;
  const max = Math.max(E.VOLUME_BAND[1] + 4, ...entries.map((e) => e[1]));
  const pct = (v) => `${(v / max) * 100}%`;
  return `<h2>Подходы на мышцу за эту неделю</h2>
    <ul class="bars" role="list">${entries.map(([m, n]) => `<li><span>${E.MUSCLES.find((x) => x.id === m)?.title || m}</span><span class="track"><span class="band" style="left:${pct(E.VOLUME_BAND[0])};width:${pct(E.VOLUME_BAND[1] - E.VOLUME_BAND[0])}"></span><span class="bar" style="width:${pct(n)}"></span></span><output>${n}</output></li>`).join("")}</ul>
    <p class="bars-note">Светлая полоса от ${E.VOLUME_BAND[0]} до ${E.VOLUME_BAND[1]}: ориентир прямых подходов на мышцу за неделю. Больше 20–25 подходов пользы не добавляет.</p>`;
}

function renderProgress() {
  const lastLogged = [...state.sessions].filter((s) => s.date <= today && E.sessionHasData(s)).at(-1)?.day;
  const id = ui.progDay || lastLogged || currentDay();
  const list = E.exercisesOf(state, id);
  const ex = list.find((x) => x.id === ui.progEx) || list.find((x) => E.progressOf(state, x.id).length) || list[0];
  const p = ex ? E.progressOf(state, ex.id) : [];
  const last = p.at(-1);
  const first = p[0];
  const delta = p.length > 1 ? round1(last.e1rm - first.e1rm) : null;
  return `<h1>Прогресс</h1>
    <div class="seg" role="group" aria-label="День">${state.days.map((d) => `<button type="button" data-action="prog-day" data-day="${d.id}" aria-pressed="${d.id === id}">${esc(d.short)}</button>`).join("")}</div>
    ${!ex ? empty("В этом дне нет упражнений", "Добавь их в настройках.", `<a class="btn" href="#settings">К упражнениям</a>`) : `
    <div class="seg" role="group" aria-label="Упражнение">${list.map((x) => `<button type="button" data-action="prog-ex" data-ex="${x.id}" aria-pressed="${x.id === ex.id}">${esc(x.name)}</button>`).join("")}</div>
    ${!last ? empty("По этому упражнению пока нет записей", "График появится после первой тренировки в неделю нагрузки.", `<a class="btn" href="#today">К сегодняшней</a>`) : `
    <div class="stats">
      <div><output>${fmtNum(last.e1rm)}</output><span>расчётный 1ПМ${delta == null ? "" : delta ? `, ${delta > 0 ? "плюс" : "минус"} ${fmtNum(Math.abs(delta))} за период` : ", без изменений"}</span></div>
      <div><output>${fmtNum(last.best.w)}×${last.best.r}</output><span>лучший подход</span></div>
      <div><output>${fmtNum(last.volume)}</output><span>объём, кг</span></div>
    </div>
    ${chart(p)}
    <h2>Тренировки</h2><table class="logtable"><thead><tr><th scope="col">Дата</th><th scope="col">Подходы</th><th scope="col">1ПМ</th></tr></thead>
      <tbody>${p.slice(-8).reverse().map((x) => `<tr><td>${fmtDate(x.date)}</td><td class="sets">${fmtSets(x.sets)}</td><td>${fmtNum(x.e1rm)}</td></tr>`).join("")}</tbody></table>`}`}
    ${renderBars()}`;
}

// ---------- Настройки ----------

const REFS = [
  ["Rhea и др., 2002, J Strength Cond Res", "линейная периодизация против волновой при равном объёме: для силы волновая чуть впереди, для новичков и на сплите с одной тренировкой мышцы в неделю линейная проще и предсказуемее."],
  ["Harries и др., 2015, J Strength Cond Res", "мета-анализ: периодизованные программы дают больше силы, чем непериодизованные; разница между моделями периодизации не значима."],
  ["Schoenfeld, Ogborn, Krieger, 2017, J Sports Sci", "доза и ответ: гипертрофия растёт с числом тяжёлых подходов на мышцу в неделю, ориентир от 10 до 20."],
  ["Schoenfeld и др., 2017, J Strength Cond Res и 2021, Strength Cond J", "нагрузка от 5 до 30 повторов даёт схожую гипертрофию, если подход доведён близко к отказу; практический диапазон 6–12 повторов."],
  ["Schoenfeld и др., 2016, Sports Med", "частота: две тренировки мышцы в неделе дали больше гипертрофии, чем одна, но эффект смешан с недельным объёмом."],
  ["Helms и др., 2018, Front Physiol", "нагрузка по субъективной сложности (RPE) даёт тот же результат, что проценты от 1ПМ."],
  ["Ogasawara и др., 2013, Eur J Appl Physiol", "три недели нагрузки и одна лёгкая против непрерывной работы: за полгода гипертрофия одинаковая. Разгрузка не вредит и не обязательна."],
  ["Bell и др., 2022, Sports Med Open", "обзор разгрузок: практика сильно расходится, прямых сравнений мало. Половина подходов на 75% веса внутри привычного диапазона."],
  ["Epley, 1985", "формула расчётного максимума: вес × (1 + повторы / 30)."],
];

function renderExForm(ex, i, n) {
  return `<details class="exform" data-ex="${ex.id}"${ui.openForms.has(ex.id) ? " open" : ""}>
    <summary><span>${esc(ex.name)}</span><small>${ex.sets} × шаг ${fmtNum(ex.step)}, ${ex.startWeight ? `${fmtNum(ex.startWeight)} кг` : "вес не задан"}</small></summary>
    <div class="fields">
      <div class="field"><label for="n-${ex.id}">Название</label><input class="input" id="n-${ex.id}" data-action="ex-name" data-ex="${ex.id}" value="${esc(ex.name)}"></div>
      <div class="field"><span>Подходы</span><div class="stepper"><button type="button" data-action="ex-sets" data-ex="${ex.id}" data-d="-1" aria-label="Минус подход"${ex.sets <= 1 ? " disabled" : ""}>−</button><output>${ex.sets}</output><button type="button" data-action="ex-sets" data-ex="${ex.id}" data-d="1" aria-label="Плюс подход"${ex.sets >= 6 ? " disabled" : ""}>+</button></div></div>
      <div class="field"><label for="s-${ex.id}">Шаг веса, кг</label><select class="input" id="s-${ex.id}" data-action="ex-step" data-ex="${ex.id}">${[1, 2, 2.5, 5].map((s) => `<option value="${s}"${s === ex.step ? " selected" : ""}>${fmtNum(s)}</option>`).join("")}</select></div>
      <div class="field"><label for="w-${ex.id}">Стартовый вес, кг</label><input class="input" id="w-${ex.id}" type="number" inputmode="decimal" min="0" step="0.5" data-action="ex-weight" data-ex="${ex.id}" value="${ex.startWeight || ""}" placeholder="60"></div>
      <fieldset class="field field--wide"><legend>Мышцы</legend><div class="chips">${E.MUSCLES.map((mu) => `<input type="checkbox" id="m-${ex.id}-${mu.id}" data-action="ex-muscle" data-ex="${ex.id}" data-m="${mu.id}"${ex.muscles.includes(mu.id) ? " checked" : ""}><label for="m-${ex.id}-${mu.id}">${mu.title}</label>`).join("")}</div></fieldset>
      <div class="rowbtns"><button type="button" class="btn btn--quiet" data-action="ex-move" data-ex="${ex.id}" data-d="-1"${i === 0 ? " disabled" : ""}>Вверх</button><button type="button" class="btn btn--quiet" data-action="ex-move" data-ex="${ex.id}" data-d="1"${i === n - 1 ? " disabled" : ""}>Вниз</button><button type="button" class="btn btn--quiet" data-action="ex-del" data-ex="${ex.id}">Удалить</button></div>
    </div>
  </details>`;
}

function renderSettings() {
  const loc = E.locate(state, today);
  const cycle = loc?.cycle || state.cycles.at(-1);
  const reps = E.scheme(state.settings.weeks);
  return `<h1>Настройки</h1>
    <section class="section"><h2>Цикл</h2>
      <div class="form">
        <fieldset class="field"><legend>Недель нагрузки в новом цикле</legend><div class="seg seg--wrap">${[3, 4, 5, 6].map((w) => `<input type="radio" name="weeks" id="wk-${w}" value="${w}" data-action="weeks"${w === state.settings.weeks ? " checked" : ""}><label for="wk-${w}">${w}</label>`).join("")}</div><p class="hint">Схема по неделям: ${reps.map((r) => `${r}–${r + E.RANGE_PAD}`).join(", ")}. Текущий цикл не меняется.</p></fieldset>
        <label class="switch"><input type="checkbox" data-action="deload"${state.settings.deload ? " checked" : ""}>Неделя разгрузки после цикла</label>
        <div class="field"><label for="cstart">Начало текущего цикла</label><input class="input" id="cstart" type="date" data-action="cstart" value="${cycle.start}"><p class="hint">Понедельник, с которого считается первая неделя. Сейчас ${fmtDate(cycle.start)}.</p></div>
      </div>
    </section>
    <section class="section"><h2>Упражнения</h2>
      <p class="hint">Шаблон под сплит: переименуй под свои, поставь стартовый вес, с которого начнётся первый цикл, или удали лишнее.</p>
      ${state.days.map((d) => `<h3>${esc(d.title)}</h3>${E.exercisesOf(state, d.id).map((ex, i, all) => renderExForm(ex, i, all.length)).join("")}<div class="actions"><button type="button" class="btn" data-action="add-ex" data-day="${d.id}">Добавить упражнение</button></div>`).join("")}
    </section>
    <section class="section"><h2>Данные</h2>
      <p class="hint">Всё хранится в этом браузере. Резервная копия переносит дневник на другой телефон.</p>
      <div class="actions"><button type="button" class="btn" data-action="export">Скачать копию</button><label class="btn">Загрузить копию<input type="file" accept="application/json,.json" data-action="import" hidden></label></div>
      <div class="actions"><label class="field"><span>Для сброса напиши «сброс»</span><input class="input" id="reset" autocomplete="off" data-action="reset-text"></label><button type="button" class="btn btn--danger" data-action="reset" disabled>Сбросить всё</button></div>
    </section>
    <section class="section"><h2>Методика</h2>
      <ul class="rules">
        <li><b>Линейно</b><p>Диапазон повторов идёт от 10–12 к 6–8, вес растёт за счёт прогрессии. Интенсивность растёт, объём падает.</p></li>
        <li><b>Разгрузка</b><p>После недель нагрузки: половина подходов на 75% веса последней рабочей недели, 8–10 повторов. На прогрессию не влияет.</p></li>
        <li><b>1ПМ</b><p>Расчётный максимум одного повтора по Эпли, чтобы сравнивать тренировки с разным числом повторов.</p></li>
      </ul>
      <ul class="refs">${REFS.map(([who, what]) => `<li><b>${who}</b><br>${what}</li>`).join("")}</ul>
    </section>`;
}

const renderers = { today: renderToday, plan: renderPlan, progress: renderProgress, settings: renderSettings };

// ---------- рендер и события ----------

const $ = (sel) => document.querySelector(sel);
const focusKey = (el) => el?.dataset?.action ? JSON.stringify(el.dataset) : null;

function render() {
  const key = focusKey(document.activeElement); // клавиатура не теряет кнопку после перерисовки
  const loc = E.locate(state, today);
  $(".topbar p").textContent = loc ? (loc.cycle.weeks[loc.weekIdx].kind === "deload" ? "Неделя разгрузки" : `Неделя ${loc.weekIdx + 1} из ${loc.cycle.weeks.length}`) : "";
  $(".banner").hidden = !storageError;
  $(".banner p").textContent = storageError || "";
  for (const s of SCREENS) {
    $(`#${s.id}`).hidden = s.id !== ui.screen;
    if (s.id === ui.screen) $(`#${s.id}`).innerHTML = renderers[s.id]();
  }
  document.querySelectorAll(".tabs a").forEach((a) => (a.getAttribute("href") === `#${ui.screen}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  if (key) [...$(`#${ui.screen}`).querySelectorAll("[data-action]")].find((el) => focusKey(el) === key)?.focus({ preventScroll: true });
}

function commit() {
  const ok = store.save(state);
  storageError = ok ? loaded.error || null : STORAGE_FULL;
  render();
}

function sessionFor(date, day, create) {
  let s = E.findSession(state, date, day);
  if (!s && create) {
    s = { id: E.uid("s"), date, day, sets: {} };
    state.sessions.push(s);
    state.sessions.sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  return s;
}

function writeSets(session, exId, sets) {
  if (sets.length) session.sets[exId] = sets;
  else {
    delete session.sets[exId];
    if (!E.sessionHasData(session)) state.sessions.splice(state.sessions.indexOf(session), 1);
  }
}

function insertPending(sets, p, count = 1) {
  const at = p.at != null && p.at <= sets.length ? p.at : sets.length;
  sets.splice(at, 0, ...Array.from({ length: count }, () => ({ w: p.w, r: p.r })));
}

function replaceState(next) {
  E.ensureCycles(next, today);
  state = next;
  Object.assign(ui, { date: today, open: null, pending: {}, planCycle: null, progDay: null, progEx: null, openForms: new Set() });
  commit();
}

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el || el.disabled) return;
  const action = el.dataset.action;
  const ex = state.exercises[el.dataset.ex];
  const id = currentDay();
  const session = E.findSession(state, ui.date, id);
  const loc = E.locate(state, today);

  if (action === "open") { ui.open = ui.open === ex.id ? null : ex.id; render(); return; }
  if (action === "day") { dayId = el.dataset.day; ui.open = null; ui.pending = {}; render(); return; }
  if (action === "goto") { ui.date = el.dataset.date <= today ? el.dataset.date : today; dayId = el.dataset.day; ui.open = el.dataset.date <= today ? el.dataset.ex : null; ui.pending = {}; location.hash = "today"; return; }
  if (action === "cycle-prev" || action === "cycle-next") { ui.planCycle = Number(el.dataset.idx); render(); return; }
  if (action === "repeat-week") { E.repeatWeek(loc.cycle, loc.weekIdx); commit(); return; }
  if (action === "skip-deload") { E.skipDeload(loc.cycle); E.ensureCycles(state, today); commit(); return; }
  if (action === "prog-day") { ui.progDay = el.dataset.day; ui.progEx = null; render(); return; }
  if (action === "prog-ex") { ui.progEx = el.dataset.ex; render(); return; }
  if (action === "export") { store.exportFile(state, today); return; }
  if (action === "reset") { replaceState(E.makeState({ today })); return; }

  if (ex && ["dec-w", "inc-w", "dec-r", "inc-r", "record", "rest", "edit-set", "del-set", "clear"].includes(action)) {
    const t = E.targetFor(state, ex, ui.date);
    const sets = session ? [...E.setsIn(session, ex.id)] : [];
    const p = pendingFor(ex, t, sets);
    if (action === "dec-w" || action === "inc-w") { ui.pending[ex.id] = { ...p, w: round1(Math.max(ex.step, p.w + (action === "inc-w" ? ex.step : -ex.step))) }; render(); return; }
    if (action === "dec-r" || action === "inc-r") { ui.pending[ex.id] = { ...p, r: Math.min(MAX_REPS, Math.max(1, p.r + (action === "inc-r" ? 1 : -1))) }; render(); return; }
    if (action === "record") { insertPending(sets, p); writeSets(sessionFor(ui.date, id, true), ex.id, sets); delete ui.pending[ex.id]; commit(); return; }
    if (action === "rest") { const left = (t?.sets ?? ex.sets) - sets.length; insertPending(sets, p, left); writeSets(sessionFor(ui.date, id, true), ex.id, sets); delete ui.pending[ex.id]; commit(); return; }
    if (action === "edit-set") { const [moved] = sets.splice(Number(el.dataset.idx), 1); ui.pending[ex.id] = { w: moved.w, r: moved.r, at: Number(el.dataset.idx) }; writeSets(session, ex.id, sets); commit(); return; }
    if (action === "del-set") { sets.splice(Number(el.dataset.idx), 1); delete ui.pending[ex.id]; writeSets(session, ex.id, sets); commit(); return; }
    if (action === "clear") { sets.length = 0; delete ui.pending[ex.id]; writeSets(session, ex.id, sets); commit(); return; }
  }

  if (ex && action === "ex-sets") { ex.sets = Math.min(6, Math.max(1, ex.sets + Number(el.dataset.d))); commit(); return; }
  if (ex && action === "ex-move") {
    const list = state.days.find((d) => d.id === ex.day).exercises;
    const i = list.indexOf(ex.id), j = i + Number(el.dataset.d);
    if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
    commit(); return;
  }
  if (ex && action === "ex-del") {
    const day = state.days.find((d) => d.id === ex.day);
    day.exercises.splice(day.exercises.indexOf(ex.id), 1);
    delete state.exercises[ex.id];
    for (const s of state.sessions) delete s.sets[ex.id];
    state.sessions = state.sessions.filter(E.sessionHasData);
    ui.openForms.delete(ex.id);
    commit(); return;
  }
  if (action === "add-ex") {
    const day = el.dataset.day;
    const nex = E.defaultExercise("Новое упражнение", day, 3, 2.5, []);
    state.exercises[nex.id] = nex;
    state.days.find((d) => d.id === day).exercises.push(nex.id);
    ui.openForms.add(nex.id);
    commit();
    $(`details[data-ex="${nex.id}"]`)?.scrollIntoView({ block: "center" });
    return;
  }
});

document.addEventListener("input", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  const ex = state.exercises[el.dataset.ex];
  if (action === "ex-name" && ex) { ex.name = el.value.trim() || "Упражнение"; store.save(state); return; }
  if (action === "ex-weight" && ex) { ex.startWeight = Math.max(0, round1(Number(el.value.replace(",", ".")) || 0)); store.save(state); return; }
  if (action === "reset-text") { $('.btn[data-action="reset"]').disabled = el.value.trim().toLowerCase() !== "сброс"; return; }
});

document.addEventListener("change", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  const ex = state.exercises[el.dataset.ex];
  if (action === "date") { if (el.value) { ui.date = el.value; dayId = null; ui.open = null; ui.pending = {}; render(); } return; }
  if (action === "start-weight" && ex) { ex.startWeight = Math.max(0, round1(Number(el.value.replace(",", ".")) || 0)); commit(); return; }
  if (action === "weeks") { state.settings.weeks = Number(el.value); commit(); return; }
  if (action === "deload") { state.settings.deload = el.checked; commit(); return; }
  if (action === "cstart") {
    if (!el.value) { el.value = (E.locate(state, today)?.cycle || state.cycles.at(-1)).start; return; }
    const cycle = E.locate(state, today)?.cycle || state.cycles.at(-1);
    cycle.start = E.mondayOf(el.value);
    commit(); return;
  }
  if (action === "ex-step" && ex) { ex.step = Number(el.value); store.save(state); return; }
  if (action === "ex-muscle" && ex) { const m = el.dataset.m; ex.muscles = el.checked ? [...ex.muscles, m] : ex.muscles.filter((x) => x !== m); store.save(state); return; }
  if (action === "import") {
    const file = el.files?.[0];
    el.value = "";
    if (!file) return;
    file.text().then((text) => replaceState(store.check(JSON.parse(text)))).catch(() => { storageError = "Файл не похож на копию дневника, ничего не изменилось."; render(); });
    return;
  }
});

document.addEventListener("toggle", (e) => {
  const d = e.target;
  if (d instanceof HTMLDetailsElement && d.dataset.ex) d.open ? ui.openForms.add(d.dataset.ex) : ui.openForms.delete(d.dataset.ex);
}, true);

window.addEventListener("hashchange", () => { ui.screen = location.hash.slice(1) in renderers ? location.hash.slice(1) : "today"; render(); });

// Приложение висит на телефоне днями: если дата ушла, перечитать всё заново
const refreshIfStale = () => { if (E.todayISO() !== today) location.reload(); };
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshIfStale(); });
window.addEventListener("pageshow", refreshIfStale);

if ("serviceWorker" in navigator && location.protocol !== "file:") window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));

ui.screen = location.hash.slice(1) in renderers ? location.hash.slice(1) : "today";
commit();
