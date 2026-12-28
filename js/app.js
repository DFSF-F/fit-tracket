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

// slotWeek и slotDay задают тренировку на «Сегодня»; null значит текущая по плану. variant — выбранный вариант упражнения
const ui = { screen: "today", slotWeek: null, slotDay: null, date: today, open: null, pending: {}, variant: {}, cardioMin: "", planCycle: null, progDay: null, progEx: null, progVariant: null, openForms: new Set(), notice: null };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtNum = (n) => (n == null ? "—" : String(n).replace(".", ","));
const fmtRange = ({ min, max }) => `${min}–${max}`;
const fmtSets = (sets) => sets.map((s) => `${fmtNum(s.w)}×${s.r}`).join(", ");
const fmtDate = (iso) => {
  const d = E.parseISO(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${WEEKDAYS[d.getDay()]}`;
};
const round1 = (x) => Math.round((x + Number.EPSILON) * 10) / 10;
const dayTitle = (id) => E.dayById(state, id)?.title || id;
const plural = (n, one, few, many) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? few : many; };
const num = (s) => Math.max(0, round1(Number(String(s).replace(",", ".")) || 0));

// Что показываем на «Сегодня»: текущая по плану тренировка или выбранная вручную
function view() {
  const cur = E.currentSlot(state);
  const loc = ui.slotWeek && E.weekById(state, ui.slotWeek) ? E.weekById(state, ui.slotWeek) : cur && E.weekById(state, cur.weekId);
  const weekId = loc?.week.id || null;
  const day = (loc && ui.slotDay) || cur?.day || E.slotDays(state)[0]?.id;
  const session = weekId ? E.findSession(state, weekId, day) : null;
  return { cur, loc, weekId, day, session, status: weekId ? E.slotStatus(state, weekId, day) : null, date: session?.date || ui.date, cardio: E.dayById(state, day)?.kind === "cardio" };
}

// Вариант упражнения для записи: уже записанный, выбранный вручную или предложенный планом
function variantFor(ex, v, sets) {
  const picked = ui.variant[ex.id] && ex.variants.find((x) => x.id === ui.variant[ex.id]);
  return (sets.length && E.variantOf(ex, sets[0].v)) || picked || E.proposedVariant(state, ex, v.weekId, v.day);
}

// Полоса цикла: пронумерованные недели, текущая на краске. head заменяет заголовок для чужого цикла
function cycleStrip(cycle, currentWeekId, viewWeekId, tag, head) {
  if (!cycle) return `<div class="cycle"><div class="cycle-head"><${tag}>План пуст</${tag}></div><p>Добавь упражнения в настройках.</p></div>`;
  const loc = viewWeekId && E.weekById(state, viewWeekId);
  const weekIdx = loc && loc.cycle === cycle ? loc.weekIdx : -1;
  const week = cycle.weeks[Math.max(0, weekIdx)];
  const deload = weekIdx >= 0 && week.kind === "deload";
  const slots = E.allSlots(state).filter((s) => s.cycle === cycle);
  const title = head || (deload ? "Неделя разгрузки" : `Неделя ${weekIdx + 1} из ${cycle.weeks.length}`);
  return `<div class="cycle">
    <div class="cycle-head"><${tag}>${title}</${tag}><p>${weekIdx < 0 ? "" : deload ? "половина подходов на 75% веса" : `${week.rep}–${week.rep + E.RANGE_PAD} повторов`}</p></div>
    <ol role="list">${cycle.weeks.map((w, i) => {
      const done = slots.filter((s) => s.week === w).every((s) => s.status !== "open");
      const attr = w.id === currentWeekId ? ' aria-current="step"' : w.id === viewWeekId ? ' data-view="true"' : "";
      return `<li class="${done ? "done" : ""}" data-kind="${w.kind}"${attr}><span class="no">${w.kind === "deload" ? "Р" : i + 1}</span><span class="reps">${w.kind === "deload" ? "разгрузка" : fmtRange(E.rangeOf(w))}</span></li>`;
    }).join("")}</ol>
  </div>`;
}

function empty(title, text, action = "") {
  return `<div class="empty"><h3>${title}</h3><p>${text}</p>${action}</div>`;
}

// ---------- Сегодня ----------

// Вердикт после тренировки и цель на следующую: диапазон может смениться, поэтому показываем её целиком
function verdictText(j, t) {
  const aim = (n) => `${n.sets} × ${fmtRange(n.range)}${n.weight == null ? "" : ` на ${fmtNum(n.weight)} кг`}`;
  const follow = !j.next ? "" : j.deload ? `Дальше разгрузка: ${aim(j.deload)}, затем новый цикл: ${aim(j.next)}` : `Следующая: ${aim(j.next)}`;
  if (j.status === "up") return `Все подходы от ${t.range.max} повторов. ${follow}`;
  if (j.status === "hold") return `В диапазоне. ${follow}`;
  if (j.status === "miss") return `${j.streak >= E.BACKOFF_AFTER ? `${j.streak}-я тренировка подряд ниже` : "Ниже"} ${t.range.min}. ${follow}`;
  return "";
}

function pendingFor(ex, t, sets) {
  return ui.pending[ex.id] || { w: sets.at(-1)?.w ?? t?.weight ?? ex.step, r: t?.range.min ?? 10 };
}

function renderEx(ex, v) {
  const sets = E.liveSets(E.setsIn(v.session, ex.id));
  const variant = variantFor(ex, v, sets);
  const t = E.targetFor(state, ex, v.weekId, v.day, v.date, variant.id);
  const open = ui.open === ex.id;
  const total = t?.sets ?? ex.sets;
  const p = pendingFor(ex, t, sets);
  const many = ex.variants.length > 1;
  let verdict = "";
  let status = "";
  if (sets.length) {
    if (t?.kind === "deload") verdict = "Разгрузка: на прогрессию не влияет";
    else if (sets.length < total) verdict = `Записано ${sets.length} из ${total}`;
    else {
      const j = E.judge(state, ex, v.weekId, v.day, sets, today);
      status = j.status;
      verdict = verdictText(j, t);
    }
  }
  const editor = !open ? "" : `<div class="ex-editor">
    ${many ? `<div class="seg seg--wrap" role="group" aria-label="Вариант">${ex.variants.map((x) => `<button type="button" data-action="variant" data-ex="${ex.id}" data-variant="${x.id}" aria-pressed="${x.id === variant.id}"${sets.length ? " disabled" : ""}>${esc(x.name)}</button>`).join("")}</div>${ex.rotation === "alternate" ? `<p class="hint">План чередует варианты каждую тренировку.</p>` : ""}` : ""}
    ${t && t.weight == null ? `<div class="field field--start"><label for="sw-${variant.id}">Стартовый вес, кг</label><input class="input" id="sw-${variant.id}" type="number" inputmode="decimal" min="0" step="${ex.step}" data-action="start-weight" data-ex="${ex.id}" data-variant="${variant.id}" value="${variant.startWeight || ""}" placeholder="60"><p class="hint">С него начнётся первая неделя, дальше вес ведёт правило прогрессии.</p></div>` : ""}
    ${sets.map((s, i) => `<div class="set"><span class="n">${i + 1}</span><span class="rec"><output>${fmtSets([s])}</output><span><button type="button" class="btn btn--quiet" data-action="edit-set" data-ex="${ex.id}" data-idx="${i}">Изменить</button><button type="button" class="btn btn--quiet" data-action="del-set" data-ex="${ex.id}" data-idx="${i}">Удалить</button></span></span></div>`).join("")}
    ${v.date <= today && sets.length < total + MAX_EXTRA_SETS ? `<div class="set"><span class="n">${sets.length + 1}</span><div class="pend">
      <div class="stepper"><button type="button" data-action="dec-w" data-ex="${ex.id}" aria-label="Минус шаг веса">−</button><output>${fmtNum(p.w)}</output><span class="unit">кг</span><button type="button" data-action="inc-w" data-ex="${ex.id}" aria-label="Плюс шаг веса">+</button></div>
      <div class="stepper stepper--reps"><button type="button" data-action="dec-r" data-ex="${ex.id}" aria-label="Минус повтор">−</button><output>${p.r}</output><button type="button" data-action="inc-r" data-ex="${ex.id}" aria-label="Плюс повтор">+</button></div>
      <button type="button" class="btn btn--primary" data-action="record" data-ex="${ex.id}">Записать</button>
    </div></div>` : ""}
    <div class="actions">
      ${v.date <= today && sets.length < total ? `<button type="button" class="btn" data-action="rest" data-ex="${ex.id}">Ещё ${total - sets.length} по плану</button>` : ""}
      ${sets.length ? `<button type="button" class="btn btn--danger" data-action="clear" data-ex="${ex.id}">Очистить</button>` : ""}
    </div>
    ${!t ? `<p class="hint">Цель не посчитана: тренировка вне плана.</p>` : ""}
  </div>`;
  const brk = t?.brk ? `<span class="ex-verdict">После перерыва ${t.gap} ${plural(t.gap, "день", "дня", "дней")}: минус ${E.BREAK.sets} ${plural(E.BREAK.sets, "подход", "подхода", "подходов")}, вес без прибавки${t.brk === 2 ? " и минус 10%" : ""}</span>` : "";
  return `<div class="ex">
    <button type="button" class="ex-row" data-action="open" data-ex="${ex.id}" aria-expanded="${open}">
      <span><span class="ex-name">${esc(ex.name)}</span>${many ? `<span class="ex-variant">${esc(variant.name)}</span>` : ""}${sets.length ? `<output class="ex-sets">${fmtSets(sets)}</output>` : ""}${verdict ? `<span class="ex-verdict"${status ? ` data-status="${status}"` : ""}>${verdict}</span>` : brk}</span>
      <span class="ex-aim">${t?.weight == null ? '<span class="w w--none">вес не задан</span>' : `<span class="w">${fmtNum(t.weight)}</span><span class="kg">кг</span>`}<span class="r">${t ? `${t.sets} × ${fmtRange(t.range)}` : `${ex.sets} подхода`}</span></span>
    </button>${editor}
  </div>`;
}

function renderCardio(v) {
  if (v.status === "skipped") return "";
  const minutes = v.session?.cardio?.minutes;
  return `<div class="ex-list"><div class="ex">
    <div class="ex-row ex-row--static"><span><span class="ex-name">Кардио</span>${v.status === "done" ? `<span class="ex-verdict">Выполнено ${fmtDate(v.date)}${minutes ? `, ${minutes} мин` : ""}. На прогрессию не влияет.</span>` : '<span class="ex-verdict">День между рабочими тренировками. На прогрессию не влияет.</span>'}</span></div>
    ${v.status === "done" ? `<div class="actions"><button type="button" class="btn btn--danger" data-action="cardio-clear">Очистить</button></div>` : `<div class="ex-editor">
      <div class="field field--start"><label for="cardio-min">Сколько минут, необязательно</label><input class="input" id="cardio-min" type="number" inputmode="numeric" min="0" data-action="cardio-min" value="${esc(ui.cardioMin)}"></div>
      <div class="actions"><button type="button" class="btn btn--primary" data-action="cardio-done">Кардио выполнено</button></div>
    </div>`}
  </div></div>`;
}

function renderToday() {
  const v = view();
  const list = E.exercisesOf(state, v.day, v.loc?.cycleIdx);
  const isCurrent = v.cur && v.cur.weekId === v.weekId && v.cur.day === v.day;
  const since = E.daysSinceLast(state, today);
  const split = v.loc && E.exercisesOf(state, v.day).some((x) => x.cycles && x.cycles !== "all"); // состав дня зависит от цикла
  const parity = v.loc?.cycleIdx % 2 ? "чётный" : "нечётный";
  const notice = ui.notice ? `<div class="notice" role="status"><p>${esc(ui.notice.text)}. <button type="button" class="btn btn--quiet" data-action="undo-skip">Вернуть</button></p></div>` : "";
  const gapNote = since >= E.BREAK.days && v.status === "open" && !v.cardio ? `<p class="hint">С последней тренировки прошло ${since} ${plural(since, "день", "дня", "дней")}. План ждал: можно продолжить с этой недели, нагрузка уже снижена, или пропустить.</p>` : "";
  const skipped = v.status === "skipped" ? `<div class="notice" role="status"><p>Эта тренировка пропущена, план идёт дальше. <button type="button" class="btn btn--quiet" data-action="restore" data-week="${v.weekId}" data-day="${v.day}">Вернуть в план</button></p></div>` : "";
  const plan = E.forecast(state, today).find((s) => s.weekId === v.weekId && s.day === v.day);
  const when = plan ? (plan.date === today ? "на сегодня" : `прогноз на ${fmtDate(plan.date)}`) : "";
  const weekend = isCurrent && state.settings.weekendsOff && E.isWeekend(today) ? " Сегодня выходной по настройкам: если всё же тренируешься, просто записывай, прогноз перестроится." : "";
  const head = v.status === "done" ? `Записана ${fmtDate(v.date)}.` : isCurrent ? `Следующая по плану, ${when}. Вес и повторы подставлены, записывай по мере выполнения.${weekend}` : `План на эту тренировку: ${esc(dayTitle(v.day))}, неделя ${v.loc ? v.loc.weekIdx + 1 : 1}${when ? `, ${when}` : ""}.`;
  return `${notice}${cycleStrip(v.loc?.cycle, v.cur?.weekId, v.weekId, "h1")}
    <div class="seg" role="group" aria-label="День">${E.slotDays(state).map((d) => {
      const st = v.weekId ? E.slotStatus(state, v.weekId, d.id) : "open";
      return `<button type="button" data-action="day" data-day="${d.id}" aria-pressed="${d.id === v.day}">${esc(d.short)}${st === "done" ? `<small data-state="done">${d.kind === "cardio" ? "выполнено" : "записана"}</small>` : st === "skipped" ? '<small data-state="skipped">пропуск</small>' : ""}</button>`;
    }).join("")}</div>
    ${skipped}
    <div class="dayhead">
      <p>${head}${v.status === "done" && !isCurrent ? ' <button type="button" class="btn" data-action="next">Следующая тренировка</button>' : ""}</p>
      ${v.cardio ? "" : `<div class="field"><label for="logdate">Дата записи</label><input class="input" id="logdate" type="date" data-action="date" value="${ui.date}" max="${today}"></div>`}
    </div>
    ${split ? `<p class="hint">Состав этого дня чередуется по циклам: сейчас ${parity} цикл, в следующем будут другие упражнения.</p>` : ""}
    ${v.cardio ? renderCardio(v) : list.length ? `<div class="ex-list">${list.map((ex) => renderEx(ex, v)).join("")}</div>` : empty("В этом дне нет упражнений", "Добавь упражнения в настройках, и здесь появится план с весами.", `<a class="btn" href="#settings">К упражнениям</a>`)}
    ${v.status === "open" && (v.cardio || list.length) ? `<div class="actions"><button type="button" class="btn btn--quiet btn--danger" data-action="skip">Пропустить ${v.cardio ? "кардио" : "эту тренировку"}</button></div>` : ""}
    ${gapNote}
    ${v.cardio ? "" : `<p class="hint">${esc(dayTitle(v.day))}: нажми на упражнение, чтобы записать подходы.</p>`}`;
}

// ---------- План ----------

function planCell(ex, weekId, now) {
  const session = E.findSession(state, weekId, ex.day);
  const week = E.weekById(state, weekId).week;
  const status = E.slotStatus(state, weekId, ex.day);
  let body;
  let kind;
  let said;
  let variant = "";
  if (session) {
    const sets = E.liveSets(E.setsIn(session, ex.id));
    body = sets.length ? `${fmtNum(E.weightOf(sets))}<small>${sets.map((s) => s.r).join(",")}</small>` : "—";
    kind = sets.length ? "log" : "blank";
    said = sets.length ? "записано" : "не записано";
    if (sets.length && ex.variants.length > 1) variant = `, ${E.variantOf(ex, sets[0].v).name}`;
  } else if (status === "skipped") {
    body = "пропуск";
    kind = "skip";
    said = "пропущено";
  } else {
    const proposed = E.proposedVariant(state, ex, weekId, ex.day);
    const t = E.targetFor(state, ex, weekId, ex.day, today, proposed.id);
    body = `${t.sets}×${fmtRange(t.range)}<small>${fmtNum(t.weight)}</small>`;
    kind = "plan";
    said = "план";
    if (ex.variants.length > 1) variant = `, ${proposed.name}`;
  }
  return `<td class="${kind}${now ? " now" : ""}"><button type="button" data-action="goto" data-week="${weekId}" data-day="${ex.day}" aria-label="${esc(ex.name)}${esc(variant)}, ${week.kind === "deload" ? "разгрузка" : `неделя ${E.weekNo(E.weekById(state, weekId))}`}: ${said}">${body}</button></td>`;
}

function renderPlan() {
  const cur = E.currentSlot(state);
  const ci = Math.min(ui.planCycle ?? cur?.cycleIdx ?? state.cycles.length - 1, state.cycles.length - 1);
  const cycle = state.cycles[ci];
  const current = cur?.cycle === cycle;
  const nowWeek = current ? cur.weekId : null;
  const kind = current ? cur.week.kind : null;
  const n = cycle.weeks.length;
  const open = E.allSlots(state).some((s) => s.cycle === cycle && s.status === "open");
  const fc = E.forecast(state, today);
  const inCycle = fc.filter((s) => s.cycle === cycle);
  const last = inCycle.at(-1)?.date;
  return `<h1>План по неделям</h1>
    <div class="cyclenav">
      <button type="button" class="btn" data-action="cycle-prev" data-idx="${ci - 1}"${ci === 0 ? " disabled" : ""} aria-label="Предыдущий цикл">‹</button>
      <h2>Цикл ${ci + 1} из ${state.cycles.length}${ci > 0 ? `, с ${fmtDate(cycle.start)}` : ""}</h2>
      <button type="button" class="btn" data-action="cycle-next" data-idx="${ci + 1}"${ci === state.cycles.length - 1 ? " disabled" : ""} aria-label="Следующий цикл">›</button>
    </div>
    ${cycleStrip(cycle, nowWeek, null, "h3", current ? null : open ? "Цикл не закрыт" : "Цикл пройден")}
    ${last ? `<p class="hint">По календарю: ${state.settings.weekendsOff ? "выходные пропускаются, " : ""}цикл до ${fmtDate(last)}.</p>` : ""}
    <div class="matrix-wrap"><table class="matrix">
      <thead><tr><th scope="col">Упражнение</th>${cycle.weeks.map((w) => `<th scope="col"${w.id === nowWeek ? ' class="now"' : ""}>${w.kind === "deload" ? "Р" : E.weekNo(E.weekById(state, w.id))}<small>${fmtRange(E.rangeOf(w))}</small></th>`).join("")}</tr></thead>
      <tbody>${state.days.filter((d) => d.kind !== "cardio").map((d) => {
        const split = E.exercisesOf(state, d.id).some((x) => x.cycles && x.cycles !== "all");
        return `<tr class="group"><td colspan="${n + 1}">${esc(d.title)}${split ? `, ${ci % 2 ? "чётные" : "нечётные"} циклы` : ""}</td></tr>${E.exercisesOf(state, d.id, ci).map((ex) => `<tr><th scope="row">${esc(ex.name)}${ex.variants.length > 1 ? `<small>${ex.variants.length} варианта</small>` : ""}</th>${cycle.weeks.map((w) => planCell(ex, w.id, w.id === nowWeek)).join("")}</tr>`).join("")}`;
      }).join("")}
      <tr class="group"><td colspan="${n + 1}">Кардио</td></tr><tr><th scope="row">День кардио</th>${cycle.weeks.map((w) => cardioCell(w.id, w.id === nowWeek)).join("")}</tr></tbody>
    </table></div>
    ${current ? `<div class="actions">
      <button type="button" class="btn" data-action="skip-week" data-week="${nowWeek}">${kind === "deload" ? "Начать новый цикл раньше" : "Пропустить неделю"}</button>
      ${kind === "load" ? `<button type="button" class="btn" data-action="repeat-week" data-week="${nowWeek}">Повторить неделю</button>` : ""}
    </div><p class="hint">${kind === "deload" ? "Разгрузка будет отмечена как пропущенной, следующая тренировка откроет новый цикл." : "Пропустить неделю: остальные её тренировки и кардио отмечаются пропущенными, план идёт со следующей недели. Неделя ждёт тебя, пока все её тренировки не записаны или не пропущены."}</p>` : ""}
    <ul class="rules">
      <li><b>Верх диапазона</b><p>Все подходы не ниже верхней границы, сделано больше — тоже годится: в следующий раз вес плюс шаг.</p></li>
      <li><b>В диапазоне</b><p>Все подходы от нижней до верхней границы: вес тот же, повторы растут.</p></li>
      <li><b>Ниже границы</b><p>Хотя бы один подход меньше нижней границы: вес тот же, тренировка повторяется.</p></li>
      <li><b>Две подряд</b><p>Две тренировки подряд ниже границы: вес минус 10% и снова вверх.</p></li>
      <li><b>Смена диапазона</b><p>Когда диапазон повторов меняется, вес пересчитывается по формуле Эпли, чтобы усилие осталось тем же: больше повторов, ниже вес. Поэтому новый цикл начинается легче, а не с веса последней недели.</p></li>
      <li><b>Перерыв</b><p>${E.BREAK.days} дней без тренировки мышцы: минус один подход, вес без прибавки. ${E.BREAK.longDays} дней и больше: ещё и минус 10% веса.</p></li>
      <li><b>Варианты</b><p>У каждого варианта упражнения своя прогрессия и свой вес. Перерыв считается по упражнению целиком: мышца работала, даже если другим вариантом.</p></li>
    </ul>`;
}

function cardioCell(weekId, now) {
  const status = E.slotStatus(state, weekId, "cardio");
  const session = E.findSession(state, weekId, "cardio");
  const kind = status === "done" ? "log" : status === "skipped" ? "skip" : "plan";
  const body = status === "done" ? "выполнено" : status === "skipped" ? "пропуск" : "кардио";
  const loc = E.weekById(state, weekId);
  return `<td class="${kind}${now ? " now" : ""}"><button type="button" data-action="goto" data-week="${weekId}" data-day="cardio" aria-label="Кардио, ${loc.week.kind === "deload" ? "разгрузка" : `неделя ${E.weekNo(loc)}`}: ${body}${session?.cardio?.minutes ? `, ${session.cardio.minutes} мин` : ""}">${body}${session?.cardio?.minutes ? `<small>${session.cardio.minutes} мин</small>` : ""}</button></td>`;
}

// ---------- Прогресс ----------

function chart(points) {
  const W = 320, H = 150, L = 44, R = 12, T = 18, B = 28;
  const xs = points.map((_, i) => (points.length === 1 ? W / 2 : L + (i * (W - L - R)) / (points.length - 1)));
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
    ${points.length > 1 ? `<text x="${xs[0]}" y="${H - 6}">${fmtDate(points[0].date)}</text><text x="${xs.at(-1)}" y="${H - 6}" text-anchor="end">${fmtDate(points.at(-1).date)}</text>` : `<text x="${W / 2}" y="${H - 6}" text-anchor="middle">${fmtDate(points[0].date)}</text>`}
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
    <p class="bars-note">Светлая полоса от ${E.VOLUME_BAND[0]} до ${E.VOLUME_BAND[1]}: недельный ориентир по позиции ACSM, дальше отдача выходит на плато. Считаются все подходы, где мышца работает, в том числе косвенно, а косвенный подход по данным мета-анализов стоит половину прямого.</p>`;
}

function renderProgress() {
  const lastLogged = [...state.sessions].filter((s) => s.date <= today && E.sessionHasData(s)).sort((a, b) => (a.date < b.date ? 1 : -1))[0]?.day;
  const id = ui.progDay || (lastLogged !== "cardio" ? lastLogged : null) || E.currentSlot(state)?.day || state.days[0].id;
  const list = E.exercisesOf(state, id);
  const ex = list.find((x) => x.id === ui.progEx) || list.find((x) => E.progressOf(state, x.id).length) || list[0];
  const variant = ex && (ex.variants.find((x) => x.id === ui.progVariant) || ex.variants.find((x) => E.progressOf(state, ex.id, x.id).length) || ex.variants[0]);
  const p = ex ? E.progressOf(state, ex.id, variant.id) : [];
  const last = p.at(-1);
  const first = p[0];
  const delta = p.length > 1 ? round1(last.e1rm - first.e1rm) : null;
  return `<h1>Прогресс</h1>
    <div class="seg" role="group" aria-label="День">${state.days.filter((d) => d.kind !== "cardio").map((d) => `<button type="button" data-action="prog-day" data-day="${d.id}" aria-pressed="${d.id === id}">${esc(d.short)}</button>`).join("")}</div>
    ${!ex ? empty("В этом дне нет упражнений", "Добавь их в настройках.", `<a class="btn" href="#settings">К упражнениям</a>`) : `
    <div class="seg" role="group" aria-label="Упражнение">${list.map((x) => `<button type="button" data-action="prog-ex" data-ex="${x.id}" aria-pressed="${x.id === ex.id}">${esc(x.name)}</button>`).join("")}</div>
    ${ex.variants.length > 1 ? `<div class="seg" role="group" aria-label="Вариант">${ex.variants.map((x) => `<button type="button" data-action="prog-variant" data-variant="${x.id}" aria-pressed="${x.id === variant.id}">${esc(x.name)}</button>`).join("")}</div>` : ""}
    ${!last ? empty("По этому варианту пока нет записей", "График появится после первой тренировки в неделю нагрузки.", `<a class="btn" href="#today">К сегодняшней</a>`) : `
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

// Что нашли источники и что из этого взято в приложение. Цифры, взятые как практическая настройка, помечены здесь же
const REFS = [
  ["ACSM, позиция 2026, Med Sci Sports Exerc (Currier и др.)", "обзор 137 систематических обзоров, больше 30 000 участников. Для гипертрофии доказаны объём от 10 подходов на мышцу в неделю и акцент на опускании веса. Вес от 30 до 100% 1ПМ, работа до отказа, периодизация и частота при равном объёме гипертрофию не меняют. Отказ не нужен: достаточно 2–3 повторов в запасе."],
  ["Lopez и др., 2021, Med Sci Sports Exerc", "сетевой мета-анализ, 28 исследований с подходами до отказа: гипертрофия одинакова при больше чем 15, при 9–15 и при 8 и меньше повторах в подходе. Сила растёт лучше от среднего и большого веса, чем от малого."],
  ["Currier и др., 2023, Br J Sports Med", "сетевой мета-анализ, 178 исследований: любой вес даёт сопоставимую гипертрофию, лучший ранг у нескольких подходов, а вес выше 80% 1ПМ максимизирует силу."],
  ["Lasevicius и др., 2018, Eur J Sport Sci и 2022, J Strength Cond Res", "20% 1ПМ даже до отказа дают меньше роста, 40–80% одинаковы. На 30% 1ПМ растёт только работа до отказа, на 80% отказ ничего не добавляет: 8,1% против 7,7%."],
  ["Refalo и др., 2023, Sports Med", "15 исследований: отказ против не до отказа даёт лишь небольшое преимущество (ES 0,19), полный отказ мышц против не до отказа без разницы (ES 0,12)."],
  ["Pelland и др., 2026, Sports Med", "67 исследований: гипертрофия растёт с недельным объёмом с убывающей отдачей, по оценке ACSM плато около 18–20 подходов. Лучше всего результат предсказывает подсчёт, где косвенный подход стоит половину прямого; частота при равном объёме не влияет."],
  ["Schoenfeld, Ogborn, Krieger, 2017, J Sports Sci", "15 исследований: каждый лишний недельный подход на мышцу добавляет около 0,37% прироста. Группа от 10 подходов впереди, но без статистической значимости."],
  ["Moesgaard и др., 2022, Sports Med; Harries и др., 2015, J Strength Cond Res", "периодизация даёт больше силы, чем без неё, но гипертрофию при равном объёме не увеличивает; линейная и волновая не различаются. Линейная здесь выбрана ради простоты и порядка прогрессии, а не потому что растит мышцы лучше."],
  ["Schoenfeld и др., 2019, J Sports Sci", "25 исследований: при равном недельном объёме частота тренировки мышцы на гипертрофию не влияет. Сплит с одной тренировкой мышцы в неделю допустим, если объём за неделю набран."],
  ["ACSM, позиция 2009, Med Sci Sports Exerc", "прежняя версия: диапазон 1–12 ПМ с акцентом на 6–12, прибавка 2–10% веса, когда сделано на 1–2 повтора больше цели. Отсюда диапазон цикла 10–12 → 6–8 и шаг веса; заменена позицией 2026."],
  ["Helms и др., 2018, Front Physiol", "вес по субъективной сложности за 8 недель даёт те же приросты силы и объёма, что проценты от 1ПМ. Вес в приложении тоже назначается по факту выполненных повторов."],
  ["Ogasawara и др., 2013, Eur J Appl Physiol", "24 недели непрерывных тренировок против блоков по 6 недель с 3 неделями перерыва между ними: итоговая гипертрофия и сила одинаковые, 14 мужчин, жим лёжа."],
  ["McMaster и др., 2013, Sports Med; Mujika и Padilla, 2001, Med Sci Sports Exerc", "обзоры детренированности: сила сохраняется без тренировок до 3–4 недель, дальше падает. Пороги перерыва в приложении, 14 и 28 дней, это осторожная практическая настройка, а не рекомендация из исследований."],
  ["Bell и др., 2022, Front Sports Act Living и 2023, Sports Med Open; Rogerson и др., 2024, Sports Med Open", "как разгружаются тренеры и спортсмены: раз в 4–6 недель на неделю, в основном за счёт меньшего объёма, часто и меньшего веса. Прямых сравнений мало, единого рецепта нет. Половина подходов на 75% веса в приложении это практический выбор внутри такой практики."],
  ["Epley, 1985", "эмпирическая формула расчётного максимума, вес × (1 + повторы / 30), не исследование. Нужна только чтобы пересчитывать вес между диапазонами повторов."],
];

function renderExForm(ex, i, n) {
  const many = ex.variants.length > 1;
  return `<details class="exform" data-ex="${ex.id}"${ui.openForms.has(ex.id) ? " open" : ""}>
    <summary><span>${esc(ex.name)}</span><small>${ex.sets} × шаг ${fmtNum(ex.step)}${ex.cycles && ex.cycles !== "all" ? `, ${ex.cycles === "odd" ? "нечётные" : "чётные"} циклы` : ""}, ${many ? `${ex.variants.length} варианта` : ex.variants[0].startWeight ? `${fmtNum(ex.variants[0].startWeight)} кг` : "вес не задан"}</small></summary>
    <div class="fields">
      <div class="field"><label for="n-${ex.id}">Название</label><input class="input" id="n-${ex.id}" data-action="ex-name" data-ex="${ex.id}" value="${esc(ex.name)}"></div>
      <div class="field"><span>Подходы</span><div class="stepper"><button type="button" data-action="ex-sets" data-ex="${ex.id}" data-d="-1" aria-label="Минус подход"${ex.sets <= 1 ? " disabled" : ""}>−</button><output>${ex.sets}</output><button type="button" data-action="ex-sets" data-ex="${ex.id}" data-d="1" aria-label="Плюс подход"${ex.sets >= 6 ? " disabled" : ""}>+</button></div></div>
      <div class="field"><label for="s-${ex.id}">Шаг веса, кг</label><select class="input" id="s-${ex.id}" data-action="ex-step" data-ex="${ex.id}">${[1, 2, 2.5, 5].map((s) => `<option value="${s}"${s === ex.step ? " selected" : ""}>${fmtNum(s)}</option>`).join("")}</select></div>
      <div class="field"><label for="c-${ex.id}">В каких циклах</label><select class="input" id="c-${ex.id}" data-action="ex-cycles" data-ex="${ex.id}">${E.CYCLE_SETS.map((c) => `<option value="${c.id}"${c.id === (ex.cycles || "all") ? " selected" : ""}>${c.title}</option>`).join("")}</select></div>
      <fieldset class="field field--wide"><legend>Варианты упражнения</legend>
        <p class="hint">Делаешь иногда другое движение вместо этого? Добавь его вариантом: у каждого варианта своя история и свой вес.</p>
        <div class="variants">${ex.variants.map((x, k) => `<div class="variant"><input class="input" aria-label="Название варианта" data-action="ex-variant-name" data-ex="${ex.id}" data-variant="${x.id}" value="${esc(x.name)}"><input class="input input--num" aria-label="Стартовый вес варианта, кг" type="number" inputmode="decimal" min="0" step="0.5" data-action="ex-variant-weight" data-ex="${ex.id}" data-variant="${x.id}" value="${x.startWeight || ""}" placeholder="кг">${ex.variants.length > 1 ? `<button type="button" class="btn btn--quiet btn--danger btn--x" data-action="ex-variant-del" data-ex="${ex.id}" data-variant="${x.id}" aria-label="Удалить вариант ${esc(x.name)}">×</button>` : ""}</div>`).join("")}</div>
        <div class="actions">${ex.variants.length < 4 ? `<button type="button" class="btn" data-action="ex-variant-add" data-ex="${ex.id}">Добавить вариант</button>` : ""}</div>
        ${many ? `<div class="field"><label for="r-${ex.id}">Какой вариант предлагать в плане</label><select class="input" id="r-${ex.id}" data-action="ex-rotation" data-ex="${ex.id}">${E.ROTATIONS.map((r) => `<option value="${r.id}"${r.id === ex.rotation ? " selected" : ""}>${r.title}</option>`).join("")}</select></div>` : ""}
      </fieldset>
      <fieldset class="field field--wide"><legend>Мышцы</legend><div class="chips">${E.MUSCLES.map((mu) => `<input type="checkbox" id="m-${ex.id}-${mu.id}" data-action="ex-muscle" data-ex="${ex.id}" data-m="${mu.id}"${ex.muscles.includes(mu.id) ? " checked" : ""}><label for="m-${ex.id}-${mu.id}">${mu.title}</label>`).join("")}</div></fieldset>
      <div class="rowbtns"><button type="button" class="btn btn--quiet" data-action="ex-move" data-ex="${ex.id}" data-d="-1"${i === 0 ? " disabled" : ""}>Вверх</button><button type="button" class="btn btn--quiet" data-action="ex-move" data-ex="${ex.id}" data-d="1"${i === n - 1 ? " disabled" : ""}>Вниз</button><button type="button" class="btn btn--quiet" data-action="ex-del" data-ex="${ex.id}">Удалить</button></div>
    </div>
  </details>`;
}

function renderSettings() {
  const reps = E.scheme(state.settings.weeks);
  return `<h1>Настройки</h1>
    <section class="section"><h2>Цикл и расписание</h2>
      <div class="form">
        <fieldset class="field"><legend>Недель нагрузки в новом цикле</legend><div class="seg seg--wrap">${[3, 4, 5, 6].map((w) => `<input type="radio" name="weeks" id="wk-${w}" value="${w}" data-action="weeks"${w === state.settings.weeks ? " checked" : ""}><label for="wk-${w}">${w}</label>`).join("")}</div><p class="hint">Схема по неделям: ${reps.map((r) => `${r}–${r + E.RANGE_PAD}`).join(", ")}. Текущий цикл не меняется.</p></fieldset>
        <label class="switch"><input type="checkbox" data-action="deload"${state.settings.deload ? " checked" : ""}>Неделя разгрузки после цикла</label>
        <label class="switch"><input type="checkbox" data-action="cardio-toggle"${state.settings.cardio ? " checked" : ""}>День кардио после трёх тренировок</label>
        <label class="switch"><input type="checkbox" data-action="weekends-toggle"${state.settings.weekendsOff ? " checked" : ""}>По умолчанию не тренируюсь в выходные</label>
        <p class="hint">Прогноз дат ставит следующую тренировку на ближайший день без выходных. Потренировался в выходной: просто запиши его, прогноз перестроится.</p>
      </div>
    </section>
    <section class="section"><h2>Упражнения</h2>
      <p class="hint">Переименуй под свои тренажёры, поставь стартовый вес для каждого варианта, с которого начнётся первый цикл, или удали лишнее. Два упражнения, которые чередуешь, объединяются вариантами внутри одного. Если день меняется от цикла к циклу, поставь упражнению «В нечётных циклах» или «В чётных циклах».</p>
      ${state.days.filter((d) => d.kind !== "cardio").map((d) => `<h3>${esc(d.title)}</h3>${E.exercisesOf(state, d.id).map((ex, i, all) => renderExForm(ex, i, all.length)).join("")}<div class="actions"><button type="button" class="btn" data-action="add-ex" data-day="${d.id}">Добавить упражнение</button></div>`).join("")}
    </section>
    <section class="section"><h2>Данные</h2>
      <p class="hint">Всё хранится в этом браузере. Резервная копия переносит дневник на другой телефон.</p>
      <div class="actions"><button type="button" class="btn" data-action="export">Скачать копию</button><label class="btn">Загрузить копию<input type="file" accept="application/json,.json" data-action="import" hidden></label></div>
      <div class="actions"><label class="field"><span>Для сброса напиши «сброс»</span><input class="input" id="reset" autocomplete="off" data-action="reset-text"></label><button type="button" class="btn btn--danger" data-action="reset" disabled>Сбросить всё</button></div>
    </section>
    <section class="section"><h2>Методика</h2>
      <ul class="rules">
        <li><b>Неделя</b><p>Неделя цикла это три тренировки и день кардио, а не семь дней. Не успел, и план ждёт; пропустил, и он идёт дальше.</p></li>
        <li><b>Повторы</b><p>Число повторов само по себе на гипертрофию не влияет: и 6–8, и 15–20 работают, если подход сделан с усилием. Средний и большой вес выбран, потому что не требуют отказа и лучше растят силу.</p></li>
        <li><b>Линейно</b><p>Диапазон повторов идёт от 10–12 к 6–8. Периодизация не добавляет гипертрофии по сравнению с простой прогрессией, она держит прогрессию в порядке, а недели тяжёлого веса дают силу.</p></li>
        <li><b>Прогрессия</b><p>Вес растёт, когда все подходы дошли до верха диапазона. Это прогрессирующая нагрузка: после первых месяцев тренировок без неё результат останавливается.</p></li>
        <li><b>Объём</b><p>Главный рычаг гипертрофии: от 10 подходов на мышцу в неделю, дальше отдача выходит на плато. Косвенные подходы тоже считаются.</p></li>
        <li><b>Разгрузка</b><p>После недель нагрузки: половина подходов на 75% веса последней рабочей недели, 8–10 повторов. На итоговую гипертрофию разгрузка не влияет, она для усталости и суставов, а числа здесь практический выбор.</p></li>
        <li><b>Циклы</b><p>Циклы идут один за другим без конца. Опорный уровень каждого варианта растёт, только когда выполняешь верх диапазона, поэтому из цикла в цикл план не уезжает сам по себе. Смена диапазона пересчитывает вес по Эпли, чтобы усилие оставалось тем же.</p></li>
        <li><b>Варианты</b><p>Разные движения в одном месте плана живут вариантами одного упражнения. Вес предсказывается по истории выбранного варианта, а перерыв считается по упражнению: мышца работала, каким бы вариантом ни.</p></li>
        <li><b>Ноги</b><p>В день ног всегда есть упражнения и на квадрицепс, и на бицепс бедра: мышца растёт от недельного объёма, поэтому чередование сторон по циклам надолго оставляет одну из них без роста. По умолчанию по 7 подходов на сторону за неделю, это ниже ориентира в 10: добрать можно лишним подходом или третьим упражнением. Если всё же хочется чередовать акцент, упражнению можно задать нечётные или чётные циклы.</p></li>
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
  const cur = E.currentSlot(state);
  const loc = cur && E.weekById(state, cur.weekId);
  const weekTitle = (loc) => (loc.week.kind === "deload" ? "неделя разгрузки" : `неделя ${loc.weekIdx + 1} из ${loc.cycle.weeks.length}`);
  // номер цикла в шапке: когда циклов несколько или состав дней зависит от цикла
  $(".topbar p").textContent = loc ? (state.cycles.length > 1 || E.hasCycleSplit(state) ? `Цикл ${loc.cycleIdx + 1}, ${weekTitle(loc)}` : loc.week.kind === "deload" ? "Неделя разгрузки" : `Неделя ${loc.weekIdx + 1} из ${loc.cycle.weeks.length}`) : "";
  $(".banner").hidden = !storageError;
  $(".banner p").textContent = storageError || "";
  for (const s of SCREENS) {
    $(`#${s.id}`).hidden = s.id !== ui.screen;
    if (s.id === ui.screen) $(`#${s.id}`).innerHTML = renderers[s.id]();
  }
  document.querySelectorAll(".tabs a").forEach((a) => (a.getAttribute("href") === `#${ui.screen}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  if (key) [...$(`#${ui.screen}`).querySelectorAll("[data-action]")].find((el) => focusKey(el) === key)?.focus({ preventScroll: true });
  // выбранная вкладка в прокручиваемом ряду не должна прятаться за краем
  for (const seg of $(`#${ui.screen}`).querySelectorAll(".seg")) {
    const on = seg.querySelector('[aria-pressed="true"], [aria-current]');
    if (on) seg.scrollLeft += on.offsetLeft - seg.offsetLeft - (seg.clientWidth - on.clientWidth) / 2;
  }
}

function commit() {
  E.ensureCycles(state, today);
  const ok = store.save(state);
  storageError = ok ? loaded.error || null : STORAGE_FULL;
  render();
}

function sessionFor(weekId, day, create) {
  let s = state.sessions.find((x) => x.week === weekId && x.day === day);
  if (!s && create) state.sessions.push((s = { id: E.uid("s"), date: ui.date, day, week: weekId, sets: {} }));
  return s;
}

function dropIfEmpty(session) {
  if (!E.sessionHasData(session)) state.sessions.splice(state.sessions.indexOf(session), 1);
}

function writeSets(session, exId, sets) {
  if (sets.length) session.sets[exId] = sets;
  else delete session.sets[exId];
  dropIfEmpty(session);
}

function insertPending(sets, p, variantId, count = 1) {
  const at = p.at != null && p.at <= sets.length ? p.at : sets.length;
  sets.splice(at, 0, ...Array.from({ length: count }, () => ({ w: p.w, r: p.r, v: variantId })));
}

// Запись закрепляет тренировку на экране: первый же подход закрывает слот, и план без этого перескочил бы дальше
function pinSlot(v) {
  ui.slotWeek = v.weekId;
  ui.slotDay = v.day;
}

// После пропуска или записи показываем тренировку, которая теперь текущая по плану
function resetSlot() {
  ui.slotWeek = null;
  ui.slotDay = null;
  ui.open = null;
  ui.pending = {};
  ui.variant = {};
}

function replaceState(next) {
  state = next;
  E.ensureCycles(state, today);
  Object.assign(ui, { date: today, open: null, pending: {}, variant: {}, planCycle: null, progDay: null, progEx: null, progVariant: null, openForms: new Set(), notice: null, slotWeek: null, slotDay: null });
  commit();
}

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el || el.disabled) return;
  const action = el.dataset.action;
  const ex = state.exercises[el.dataset.ex];
  if (!["undo-skip", "restore"].includes(action)) ui.notice = null;

  if (action === "day") { ui.slotDay = el.dataset.day; ui.open = null; ui.pending = {}; ui.variant = {}; render(); return; }
  if (action === "next") { resetSlot(); render(); return; }
  if (action === "open") { ui.open = ui.open === ex.id ? null : ex.id; render(); return; }
  if (action === "variant") { ui.variant[ex.id] = el.dataset.variant; ui.pending = {}; render(); return; }
  if (action === "goto") { ui.slotWeek = el.dataset.week; ui.slotDay = el.dataset.day; ui.date = today; ui.open = null; ui.pending = {}; ui.variant = {}; location.hash = "today"; if (ui.screen === "today") render(); return; }
  if (action === "cycle-prev" || action === "cycle-next") { ui.planCycle = Number(el.dataset.idx); render(); return; }
  if (action === "skip") {
    const v = view();
    if (v.status !== "open") return;
    E.skipSlot(state, v.weekId, v.day, today);
    ui.notice = { text: `«${dayTitle(v.day)}» пропущена`, undo: { weekId: v.weekId, day: v.day } };
    resetSlot();
    commit(); return;
  }
  if (action === "undo-skip" && ui.notice) { E.unskipSlot(state, ui.notice.undo.weekId, ui.notice.undo.day); ui.notice = null; resetSlot(); commit(); return; }
  if (action === "restore") { E.unskipSlot(state, el.dataset.week, el.dataset.day); resetSlot(); commit(); return; }
  if (action === "skip-week") { E.skipWeek(state, el.dataset.week, today); resetSlot(); commit(); return; }
  if (action === "repeat-week") { E.repeatWeek(state, el.dataset.week); resetSlot(); commit(); return; }
  if (action === "cardio-done") {
    const v = view();
    if (v.status !== "open") return;
    const s = sessionFor(v.weekId, v.day, true);
    s.cardio = { minutes: num(ui.cardioMin) || null };
    pinSlot(v);
    E.unskipSlot(state, v.weekId, v.day);
    ui.cardioMin = "";
    commit(); return;
  }
  if (action === "cardio-clear") {
    const v = view();
    if (v.session) { delete v.session.cardio; dropIfEmpty(v.session); }
    commit(); return;
  }
  if (action === "prog-day") { ui.progDay = el.dataset.day; ui.progEx = null; ui.progVariant = null; render(); return; }
  if (action === "prog-ex") { ui.progEx = el.dataset.ex; ui.progVariant = null; render(); return; }
  if (action === "prog-variant") { ui.progVariant = el.dataset.variant; render(); return; }
  if (action === "export") { store.exportFile(state, today); return; }
  if (action === "reset") { replaceState(E.makeState({ today })); return; }

  if (ex && ["dec-w", "inc-w", "dec-r", "inc-r", "record", "rest", "edit-set", "del-set", "clear"].includes(action)) {
    const v = view();
    const sets = v.session ? [...E.setsIn(v.session, ex.id)] : [];
    const variant = variantFor(ex, v, E.liveSets(sets));
    const t = E.targetFor(state, ex, v.weekId, v.day, v.date, variant.id);
    const p = pendingFor(ex, t, E.liveSets(sets));
    if (action === "dec-w" || action === "inc-w") { ui.pending[ex.id] = { ...p, w: round1(Math.max(ex.step, p.w + (action === "inc-w" ? ex.step : -ex.step))) }; render(); return; }
    if (action === "dec-r" || action === "inc-r") { ui.pending[ex.id] = { ...p, r: Math.min(MAX_REPS, Math.max(1, p.r + (action === "inc-r" ? 1 : -1))) }; render(); return; }
    if (action === "record") { insertPending(sets, p, variant.id); pinSlot(v); writeSets(sessionFor(v.weekId, v.day, true), ex.id, sets); E.unskipSlot(state, v.weekId, v.day); delete ui.pending[ex.id]; commit(); return; }
    if (action === "rest") { const left = (t?.sets ?? ex.sets) - E.liveSets(sets).length; insertPending(sets, p, variant.id, left); pinSlot(v); writeSets(sessionFor(v.weekId, v.day, true), ex.id, sets); E.unskipSlot(state, v.weekId, v.day); delete ui.pending[ex.id]; commit(); return; }
    if (action === "edit-set") { const [moved] = sets.splice(Number(el.dataset.idx), 1); ui.pending[ex.id] = { w: moved.w, r: moved.r, at: Number(el.dataset.idx) }; writeSets(v.session, ex.id, sets); commit(); return; }
    if (action === "del-set") { sets.splice(Number(el.dataset.idx), 1); delete ui.pending[ex.id]; writeSets(v.session, ex.id, sets); commit(); return; }
    if (action === "clear") { sets.length = 0; delete ui.pending[ex.id]; writeSets(v.session, ex.id, sets); commit(); return; }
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
  if (ex && action === "ex-variant-add") { const v = E.makeVariant(`Вариант ${ex.variants.length + 1}`); ex.variants.push(v); ui.variant = {}; commit(); return; }
  if (ex && action === "ex-variant-del") {
    const gone = ex.variants.find((x) => x.id === el.dataset.variant);
    ex.variants = ex.variants.filter((x) => x !== gone);
    for (const s of state.sessions) { const list = E.setsIn(s, ex.id).filter((set) => set.v !== gone.id); if (list.length !== E.setsIn(s, ex.id).length) writeSets(s, ex.id, list); }
    ui.variant = {};
    commit(); return;
  }
});

document.addEventListener("input", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  const ex = state.exercises[el.dataset.ex];
  if (action === "ex-name" && ex) { ex.name = el.value.trim() || "Упражнение"; store.save(state); return; }
  if (action === "ex-variant-name" && ex) { E.variantOf(ex, el.dataset.variant).name = el.value.trim() || "Вариант"; store.save(state); return; }
  if (action === "ex-variant-weight" && ex) { E.variantOf(ex, el.dataset.variant).startWeight = num(el.value); store.save(state); return; }
  if (action === "reset-text") { $('.btn[data-action="reset"]').disabled = el.value.trim().toLowerCase() !== "сброс"; return; }
  if (action === "cardio-min") { ui.cardioMin = el.value; return; }
});

document.addEventListener("change", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  const ex = state.exercises[el.dataset.ex];
  if (action === "date") { if (el.value) { ui.date = el.value; render(); } else el.value = ui.date; return; }
  if (action === "start-weight" && ex) { E.variantOf(ex, el.dataset.variant).startWeight = num(el.value); commit(); return; }
  if (action === "weeks") { state.settings.weeks = Number(el.value); commit(); return; }
  if (action === "deload") { state.settings.deload = el.checked; commit(); return; }
  if (action === "cardio-toggle") { state.settings.cardio = el.checked; resetSlot(); commit(); return; }
  if (action === "weekends-toggle") { state.settings.weekendsOff = el.checked; commit(); return; }
  if (action === "ex-step" && ex) { ex.step = Number(el.value); store.save(state); return; }
  if (action === "ex-rotation" && ex) { ex.rotation = el.value; ui.variant = {}; store.save(state); return; }
  if (action === "ex-cycles" && ex) { ex.cycles = el.value; resetSlot(); commit(); return; } // состав текущего дня мог измениться
  if (action === "ex-muscle" && ex) { const m = el.dataset.m; ex.muscles = el.checked ? [...ex.muscles, m] : ex.muscles.filter((x) => x !== m); store.save(state); return; }
  if (action === "import") {
    const file = el.files?.[0];
    el.value = "";
    if (!file) return;
    file.text().then((text) => replaceState(store.check(JSON.parse(text), today))).catch(() => { storageError = "Файл не похож на копию дневника, ничего не изменилось."; render(); });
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
