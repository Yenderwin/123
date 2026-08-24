/* ═══════════════════════════════════════════════════════════════
   TRT · Control de Valuación y Cronograma de Obra — app.js
   ═══════════════════════════════════════════════════════════════ */

'use strict';

/* ── STATE ───────────────────────────────────────────────────────── */
let partidas = [];
let editingId = null;
let currentFilter = 'todas';
let searchQuery = '';
let sortKey = null;
let sortDir = 1;
let currentView = 'valuacion'; // 'valuacion' | 'cronograma'

// Gantt settings
let ganttConfig = {
  startDate: getDefaultStartDate(),
  visibleWeeks: 4,
  workDaysOnly: 'todos' // 'todos' | 'habiles'
};

/* ── STORAGE ─────────────────────────────────────────────────────── */
const STORAGE_KEY = 'trt_partidas_v2';
const GANTT_CONFIG_KEY = 'trt_gantt_config_v1';

function saveData() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(partidas));
    localStorage.setItem(GANTT_CONFIG_KEY, JSON.stringify(ganttConfig));
  } catch (err) {
    console.error('Error al guardar datos:', err);
  }
}

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) partidas = JSON.parse(raw);

    const rawG = localStorage.getItem(GANTT_CONFIG_KEY);
    if (rawG) ganttConfig = { ...ganttConfig, ...JSON.parse(rawG) };
  } catch (err) {
    console.error('Error al cargar datos:', err);
    partidas = [];
  }
}

/* ── DATE HELPERS ────────────────────────────────────────────────── */
function getDefaultStartDate() {
  const d = new Date();
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(d.setDate(diff));
  return monday.toISOString().slice(0, 10);
}

function parseYMD(ymdStr) {
  if (!ymdStr) return new Date();
  const [y, m, d] = ymdStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function toYMD(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortDate(dateObj) {
  if (!dateObj || isNaN(dateObj.getTime())) return '--/--/--';
  const d = dateObj.getDate();
  const m = dateObj.getMonth() + 1;
  const y = dateObj.getFullYear();
  return `${d}/${m}/${y}`;
}

function formatDMY2(dateObj) {
  if (!dateObj || isNaN(dateObj.getTime())) return '--/--/--';
  const d = String(dateObj.getDate()).padStart(2, '0');
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const y = String(dateObj.getFullYear()).slice(-2);
  return `${d}/${m}/${y}`;
}

function addDays(dateObj, days) {
  const res = new Date(dateObj);
  res.setDate(res.getDate() + days);
  return res;
}

function calculateEndDate(startDateStr, durationDays, workDaysOnly = 'todos') {
  const start = parseYMD(startDateStr);
  const dur = Math.max(1, parseInt(durationDays) || 1);

  if (workDaysOnly === 'habiles') {
    let added = 0;
    let curr = new Date(start);
    while (added < dur - 1) {
      curr.setDate(curr.getDate() + 1);
      const day = curr.getDay();
      if (day !== 0 && day !== 6) {
        added++;
      }
    }
    return curr;
  } else {
    return addDays(start, dur - 1);
  }
}

/* ── NUMBER & FORMAT HELPERS ─────────────────────────────────────── */
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function fmt(n) {
  if (n === null || n === undefined || n === '' || isNaN(n)) return '$0,00';
  return '$' + Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtNum(n) {
  if (n === null || n === undefined || n === '' || isNaN(n)) return '0,00';
  return Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function autoEstado(p) {
  if (p.estado === 'no_valuada') return 'no_valuada';
  const cv = parseFloat(p.cantValuada) || 0;
  const ca = parseFloat(p.cantidad) || 0;
  if (ca === 0) return 'pendiente';
  if (cv <= 0) return 'pendiente';
  if (cv >= ca) return 'valuada';
  return 'parcial';
}

function estadoLabel(e) {
  switch (e) {
    case 'valuada':    return '🟢 Valuada';
    case 'parcial':    return '🟡 Parcial';
    case 'no_valuada': return '🚫 No Valuada';
    default:           return '🔴 Pendiente';
  }
}

function estadoClass(e) {
  switch (e) {
    case 'valuada':    return 'badge-valuada';
    case 'parcial':    return 'badge-parcial';
    case 'no_valuada': return 'badge-novaluada';
    default:           return 'badge-pendiente';
  }
}

/* ── BUSINESS LOGIC: AUMENTOS & DISMINUCIONES AUTOMÁTICOS ───────── */
function getPartidaAumento(p) {
  if (p.estado !== 'valuada') return 0;
  const manual = parseFloat(p.aumento) || 0;
  if (manual > 0) return manual;

  const cant = parseFloat(p.cantidad) || 0;
  const cantV = parseFloat(p.cantValuada) || 0;
  const pu = parseFloat(p.pu) || 0;

  // Si la cantidad valuada superó la contratada, es un Aumento automático
  if (cantV > cant && pu > 0) {
    return (cantV - cant) * pu;
  }
  return 0;
}

function getPartidaDisminucion(p) {
  const cant = parseFloat(p.cantidad) || 0;
  const cantV = parseFloat(p.cantValuada) || 0;
  const pu = parseFloat(p.pu) || 0;
  const total = cant * pu;

  // Si es No Valuada, se deduce el 100% de la partida
  if (p.estado === 'no_valuada') {
    return total;
  }

  // Si está marcada como Valuada (cerrada)
  if (p.estado === 'valuada') {
    const manual = parseFloat(p.disminucion) || 0;
    if (manual > 0) return manual;

    // Si no llegó a la cantidad contratada completa, el saldo no ejecutado es Disminución
    if (cantV < cant && pu > 0) {
      return (cant - cantV) * pu;
    }
  }
  return 0;
}

/* ── FORM CONDITIONAL SECTION ───────────────────────────────────── */
function updateAumentoSection() {
  const estadoElem = document.getElementById('fieldEstado');
  const section = document.getElementById('formAumentoSection');
  if (!estadoElem || !section) return;

  const estado = estadoElem.value;
  const labelElem = section.querySelector('.form-aumento-label');

  if (estado === 'valuada') {
    section.classList.remove('disabled');
    if (labelElem) labelElem.innerHTML = '⚡ Cálculo automático o ajuste manual para partidas <strong>Valuadas</strong>';
  } else {
    section.classList.add('disabled');
    if (labelElem) {
      if (estado === 'no_valuada') {
        labelElem.innerHTML = '🔒 Partida <strong>No Valuada</strong> (su monto total cuenta automáticamente como disminución)';
      } else {
        labelElem.innerHTML = '🔒 Solo disponible cuando la partida está <strong>Valuada</strong>';
      }
    }
  }
}

function recalcForm() {
  const cantElem = document.getElementById('fieldCantidad');
  const puElem = document.getElementById('fieldPU');
  const cantVElem = document.getElementById('fieldCantValuada');
  const aumElem = document.getElementById('fieldAumento');
  const disElem = document.getElementById('fieldDisminucion');
  const totElem = document.getElementById('fieldTotal');
  const montoValElem = document.getElementById('fieldMontoValuado');
  const netoElem = document.getElementById('fieldNeto');
  const estadoElem = document.getElementById('fieldEstado');

  const cant = parseFloat(cantElem ? cantElem.value : 0) || 0;
  const pu = parseFloat(puElem ? puElem.value : 0) || 0;
  const cantV = parseFloat(cantVElem ? cantVElem.value : 0) || 0;
  let aum = parseFloat(aumElem ? aumElem.value : 0) || 0;
  let dis = parseFloat(disElem ? disElem.value : 0) || 0;
  const estado = estadoElem ? estadoElem.value : 'pendiente';

  const total = cant * pu;
  const montoVal = (estado === 'no_valuada') ? 0 : (cantV * pu);

  // Auto-sugerencia si está en Valuada y no se ha escrito valor manual
  if (estado === 'valuada') {
    if (!aum && cantV > cant && pu > 0) {
      if (aumElem) aumElem.placeholder = `Sugerido: ${((cantV - cant) * pu).toLocaleString('es-AR', { minimumFractionDigits: 2 })}`;
    }
    if (!dis && cantV < cant && pu > 0) {
      if (disElem) disElem.placeholder = `Sugerido: ${((cant - cantV) * pu).toLocaleString('es-AR', { minimumFractionDigits: 2 })}`;
    }
  }

  const effectiveAum = aum || (estado === 'valuada' && cantV > cant ? (cantV - cant) * pu : 0);
  const effectiveDis = dis || (estado === 'no_valuada' ? total : (estado === 'valuada' && cantV < cant ? (cant - cantV) * pu : 0));
  const neto = effectiveAum - effectiveDis;

  if (totElem) totElem.value = total ? total.toLocaleString('es-AR', { minimumFractionDigits: 2 }) : '';
  if (montoValElem) montoValElem.value = montoVal ? montoVal.toLocaleString('es-AR', { minimumFractionDigits: 2 }) : '';
  if (netoElem) {
    netoElem.value = (effectiveAum || effectiveDis)
      ? (neto >= 0 ? '+' : '') + neto.toLocaleString('es-AR', { minimumFractionDigits: 2 })
      : '';
  }

  updateAumentoSection();
}

/* ── FILTERING (VALUACIONES) ────────────────────────────────────── */
function filteredPartidas() {
  let list = [...partidas];

  if (currentFilter === 'con-aumento') {
    list = list.filter(p => getPartidaAumento(p) > 0);
  } else if (currentFilter === 'con-disminucion') {
    list = list.filter(p => getPartidaDisminucion(p) > 0);
  } else if (currentFilter !== 'todas') {
    list = list.filter(p => p.estado === currentFilter);
  }

  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    list = list.filter(p =>
      (p.descripcion || '').toLowerCase().includes(q) ||
      (p.codigo || '').toLowerCase().includes(q) ||
      (p.num || '').toString().includes(q)
    );
  }

  if (sortKey) {
    list.sort((a, b) => {
      let va = a[sortKey], vb = b[sortKey];
      if (sortKey === 'aumento') {
        va = getPartidaAumento(a);
        vb = getPartidaAumento(b);
      } else if (sortKey === 'disminucion') {
        va = getPartidaDisminucion(a);
        vb = getPartidaDisminucion(b);
      } else if (!isNaN(parseFloat(va)) && !isNaN(parseFloat(vb))) {
        va = parseFloat(va); vb = parseFloat(vb);
      } else {
        va = String(va ?? '').toLowerCase();
        vb = String(vb ?? '').toLowerCase();
      }
      return va < vb ? -sortDir : va > vb ? sortDir : 0;
    });
  }

  return list;
}

/* ── KPI UPDATE (VALUACIONES) ───────────────────────────────────── */
function updateKPIs() {
  const total = partidas.length;
  const valuadas = partidas.filter(p => p.estado === 'valuada').length;
  const parciales = partidas.filter(p => p.estado === 'parcial').length;
  const pend = partidas.filter(p => p.estado === 'pendiente').length;
  const noValuadas = partidas.filter(p => p.estado === 'no_valuada').length;

  const montoTotal = partidas.reduce((s, p) => s + (parseFloat(p.total) || 0), 0);
  const montoValuado = partidas
    .filter(p => p.estado !== 'no_valuada')
    .reduce((s, p) => s + (parseFloat(p.montoValuado) || 0), 0);

  // Aumentos calculados (manuales o por sobre-ejecución)
  const totalAumento = partidas.reduce((s, p) => s + getPartidaAumento(p), 0);

  // Disminuciones calculadas (por partidas cerradas con menor ejecución + No Valuadas)
  const totalDisminucion = partidas.reduce((s, p) => s + getPartidaDisminucion(p), 0);

  const conAumento = partidas.filter(p => getPartidaAumento(p) > 0).length;
  const conDisminucion = partidas.filter(p => getPartidaDisminucion(p) > 0).length;

  const setTxt = (id, val, titleVal) => {
    const el = document.getElementById(id);
    if (el) {
      el.textContent = val;
      if (titleVal !== undefined) el.title = titleVal;
    }
  };

  setTxt('kpiTotal', total);
  setTxt('kpiValuada', valuadas);
  setTxt('kpiParcial', parciales);
  setTxt('kpiPendiente', pend);
  setTxt('kpiNoValuada', noValuadas);
  setTxt('kpiMontoTotal', fmt(montoTotal), `Monto Total: ${fmt(montoTotal)}`);
  setTxt('kpiMontoValuado', fmt(montoValuado), `Monto Valuado: ${fmt(montoValuado)}`);
  setTxt('kpiAumento', fmt(totalAumento), `Total Aumentos: ${fmt(totalAumento)}`);
  setTxt('kpiDisminucion', fmt(totalDisminucion), `Total Disminuciones: ${fmt(totalDisminucion)}`);

  // Badges on tabs
  setTxt('badgeTodas', total);
  setTxt('badgeValuada', valuadas);
  setTxt('badgeParcial', parciales);
  setTxt('badgePendiente', pend);
  setTxt('badgeNoValuada', noValuadas);
  setTxt('badgeConAumento', conAumento);
  setTxt('badgeConDisminucion', conDisminucion);

  // Badge on Cronograma Nav Tab (Pending + Partial ONLY)
  const cronCount = pend + parciales;
  setTxt('badgeCronogramaCount', cronCount);

  // Progress bars
  const barV = document.getElementById('barValuada');
  const barP = document.getElementById('barParcial');
  const barNV = document.getElementById('barNoValuada');
  const pctV = total ? (valuadas / total) * 100 : 0;
  const pctP = total ? (parciales / total) * 100 : 0;
  const pctNV = total ? (noValuadas / total) * 100 : 0;

  if (barV) barV.style.width = pctV + '%';
  if (barP) barP.style.width = pctP + '%';
  if (barNV) barNV.style.width = pctNV + '%';

  const pctMoney = montoTotal ? (montoValuado / montoTotal * 100) : 0;
  setTxt('progressPct', pctMoney.toFixed(1) + '%');
}

/* ── RENDER TABLE (VALUACIONES) ─────────────────────────────────── */
function renderTable() {
  const tbody = document.getElementById('tableBody');
  const empty = document.getElementById('tableEmpty');
  if (!tbody) return;

  const list = filteredPartidas();
  tbody.innerHTML = '';

  if (list.length === 0) {
    if (empty) empty.classList.add('visible');
    return;
  }
  if (empty) empty.classList.remove('visible');

  list.forEach(p => {
    const tr = document.createElement('tr');
    tr.dataset.id = p.id;

    const total = parseFloat(p.total) || 0;
    const montoValuado = (p.estado === 'no_valuada') ? 0 : (parseFloat(p.montoValuado) || 0);
    const aumento = getPartidaAumento(p);
    const disminucion = getPartidaDisminucion(p);
    const pct = total ? (montoValuado / total * 100).toFixed(0) : '0';

    const esValuada = p.estado === 'valuada';
    const esNoValuada = p.estado === 'no_valuada';

    const celAumento = esValuada
      ? (aumento > 0 ? `<span class="cell-aumento" title="Aumento de obra: +${fmt(aumento)}">+${fmt(aumento)}</span>` : `<span class="cell-zero">–</span>`)
      : `<span class="cell-zero" title="Solo aplica si está valuada">—</span>`;

    let celDisminucion;
    if (esNoValuada) {
      celDisminucion = `<span class="cell-disminucion" title="Partida No Valuada: deducción del 100% de la partida">-${fmt(disminucion)}</span>`;
    } else if (esValuada) {
      celDisminucion = (disminucion > 0 ? `<span class="cell-disminucion" title="Disminución por menor ejecución: -${fmt(disminucion)}">-${fmt(disminucion)}</span>` : `<span class="cell-zero">–</span>`);
    } else {
      celDisminucion = `<span class="cell-zero" title="Solo aplica si está valuada">—</span>`;
    }

    tr.innerHTML = `
      <td class="num-cell">${escHtml(p.num ?? '')}</td>
      <td><code style="color:var(--accent);font-size:0.8rem">${escHtml(p.codigo)}</code></td>
      <td style="max-width:320px">
        <div style="font-weight:600;line-height:1.4">${escHtml(p.descripcion)}</div>
        ${p.observaciones ? `<div style="font-size:0.75rem;color:var(--text-muted);margin-top:2px">${escHtml(p.observaciones)}</div>` : ''}
      </td>
      <td style="text-align:center;color:var(--text-muted)">${escHtml(p.unidad)}</td>
      <td class="money-cell">${fmtNum(p.cantidad)}</td>
      <td class="money-cell">${fmt(p.pu)}</td>
      <td class="money-cell" style="font-weight:700">${fmt(p.total)}</td>
      <td class="money-cell">
        <div>${esNoValuada ? '0,00' : fmtNum(p.cantValuada)}</div>
        <div style="font-size:0.72rem;color:var(--text-muted)">${esNoValuada ? '0%' : pct + '%'}</div>
      </td>
      <td class="money-cell money-highlight">${fmt(montoValuado)}</td>
      <td class="money-cell">${celAumento}</td>
      <td class="money-cell">${celDisminucion}</td>
      <td style="text-align:center">
        <select class="quick-estado q-${p.estado}" data-action="quickstate" data-id="${p.id}">
          <option value="pendiente"  ${p.estado === 'pendiente'  ? 'selected' : ''}>🔴 Pendiente</option>
          <option value="parcial"    ${p.estado === 'parcial'    ? 'selected' : ''}>🟡 Parcial</option>
          <option value="valuada"    ${p.estado === 'valuada'    ? 'selected' : ''}>🟢 Valuada</option>
          <option value="no_valuada" ${p.estado === 'no_valuada' ? 'selected' : ''}>🚫 No Valuada</option>
        </select>
      </td>
      <td style="text-align:center">
        <div style="display:flex;gap:5px;justify-content:center">
          <button class="btn btn-icon btn-ghost" data-action="edit" data-id="${p.id}" title="Editar">✏️</button>
          <button class="btn btn-icon btn-danger" data-action="delete" data-id="${p.id}" title="Eliminar">🗑️</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

/* ══════════════════════════════════════════════════════════════════ */
/* ── CRONOGRAMA GANTT SPLIT-PANE ENGINE (60FPS ULTRA-SMOOTH) ─────── */
/* ══════════════════════════════════════════════════════════════════ */

function ensureGanttProps() {
  let defaultDate = ganttConfig.startDate || getDefaultStartDate();
  let defaultDurations = [5, 4, 7, 7, 7, 10, 7, 5, 10, 7, 5, 5, 10, 7, 7];

  partidas.forEach((p, idx) => {
    if (!p.ganttInicio) {
      p.ganttInicio = defaultDate;
    }
    if (!p.ganttDuracion || p.ganttDuracion < 1) {
      p.ganttDuracion = defaultDurations[idx % defaultDurations.length] || 5;
    }
  });
}

function renderGantt() {
  ensureGanttProps();

  const gContainer = document.getElementById('ganttSplitContainer');
  const gDataBody = document.getElementById('ganttDataBody');
  const gTimelineHead = document.getElementById('ganttTimelineHead');
  const gTimelineBody = document.getElementById('ganttTimelineBody');
  const gEmpty = document.getElementById('ganttEmpty');

  if (!gDataBody || !gTimelineHead || !gTimelineBody) return;

  // Filter ONLY items that need completion (Pendiente & Parcial). No Valuadas & Valuadas excluded.
  const itemsToSchedule = partidas.filter(p => p.estado === 'pendiente' || p.estado === 'parcial');

  // Update KPI cards in Gantt view
  const totalMontoFaltante = itemsToSchedule.reduce((sum, p) => {
    const cant = parseFloat(p.cantidad) || 0;
    const cantV = parseFloat(p.cantValuada) || 0;
    const pu = parseFloat(p.pu) || 0;
    const faltante = Math.max(0, cant - cantV);
    return sum + (faltante * pu);
  }, 0);

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setTxt('ganttKpiPartidas', itemsToSchedule.length);
  setTxt('ganttKpiMonto', fmt(totalMontoFaltante));

  // Find project bounds
  let minStart = null;
  let maxEnd = null;

  itemsToSchedule.forEach(p => {
    const start = parseYMD(p.ganttInicio || ganttConfig.startDate);
    const end = calculateEndDate(p.ganttInicio || ganttConfig.startDate, p.ganttDuracion || 5, ganttConfig.workDaysOnly);

    if (!minStart || start < minStart) minStart = start;
    if (!maxEnd || end > maxEnd) maxEnd = end;
  });

  if (minStart && maxEnd) {
    const totalDays = Math.max(1, Math.round((maxEnd - minStart) / (1000 * 60 * 60 * 24)) + 1);
    setTxt('ganttKpiDuracion', `${totalDays} días`);
    setTxt('ganttKpiFechaFin', formatShortDate(maxEnd));
  } else {
    setTxt('ganttKpiDuracion', '0 días');
    setTxt('ganttKpiFechaFin', '--/--/----');
  }

  if (itemsToSchedule.length === 0) {
    if (gContainer) gContainer.style.display = 'none';
    if (gEmpty) gEmpty.style.display = 'flex';
    return;
  }
  if (gContainer) gContainer.style.display = 'flex';
  if (gEmpty) gEmpty.style.display = 'none';

  // Generate Calendar timeline columns
  const projStart = parseYMD(ganttConfig.startDate || getDefaultStartDate());
  const weeksCount = parseInt(ganttConfig.visibleWeeks) || 4;
  const totalCalendarDays = weeksCount * 7;

  const timelineDays = [];
  for (let i = 0; i < totalCalendarDays; i++) {
    const d = addDays(projStart, i);
    timelineDays.push({
      dateObj: d,
      ymd: toYMD(d),
      dayNum: d.getDate(),
      dayOfWeek: d.getDay(),
      dayNameShort: ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá'][d.getDay()],
      isWeekend: d.getDay() === 0 || d.getDay() === 6,
      isToday: toYMD(d) === toYMD(new Date())
    });
  }

  // 1. Build Right Timeline Header (Weeks on top, Days underneath)
  let weekColsHtml = '';
  for (let w = 0; w < weeksCount; w++) {
    const weekStartDate = timelineDays[w * 7].dateObj;
    weekColsHtml += `
      <th colspan="7" class="gantt-th-week">
        Semana ${w + 1} (${formatShortDate(weekStartDate)})
      </th>
    `;
  }

  let dayColsHtml = '';
  timelineDays.forEach(td => {
    const weekendCls = td.isWeekend ? 'day-weekend' : '';
    const todayCls = td.isToday ? 'day-today' : '';
    dayColsHtml += `
      <th class="gantt-th-day ${weekendCls} ${todayCls}" title="${formatShortDate(td.dateObj)}">
        <span class="day-num">${td.dayNum}</span>
        <span class="day-name">${td.dayNameShort}</span>
      </th>
    `;
  });

  gTimelineHead.innerHTML = `
    <tr>${weekColsHtml}</tr>
    <tr>${dayColsHtml}</tr>
  `;

  // 2. Build Left Data Body and Right Timeline Body in sync
  gDataBody.innerHTML = '';
  gTimelineBody.innerHTML = '';

  itemsToSchedule.forEach((p, rowIdx) => {
    const cant = parseFloat(p.cantidad) || 0;
    const cantV = parseFloat(p.cantValuada) || 0;
    const cantFaltante = Math.max(0, cant - cantV);

    const startYMD = p.ganttInicio || ganttConfig.startDate;
    const durDays = Math.max(1, parseInt(p.ganttDuracion) || 5);
    const endDateObj = calculateEndDate(startYMD, durDays, ganttConfig.workDaysOnly);
    const endYMD = toYMD(endDateObj);
    const endFormatted = formatDMY2(endDateObj);
    const startFormatted = formatShortDate(parseYMD(startYMD));

    // A. Left Data Row
    const trData = document.createElement('tr');
    trData.dataset.id = p.id;
    trData.innerHTML = `
      <td class="num-cell" style="font-weight:700">${escHtml(p.num || (rowIdx + 1))}</td>
      <td><code style="color:var(--accent);font-size:0.75rem">${escHtml(p.codigo || '-')}</code></td>
      <td style="line-height:1.2;max-width:250px">
        <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${escHtml(p.descripcion)}">${escHtml(p.descripcion)}</div>
      </td>
      <td style="text-align:center">
        <span class="badge-estado ${estadoClass(p.estado)}">${estadoLabel(p.estado)}</span>
      </td>
      <td class="money-cell" style="color:#f59e0b;font-weight:700">
        ${fmtNum(cantFaltante)} <span style="font-size:0.72rem;color:var(--text-muted)">${escHtml(p.unidad || '')}</span>
      </td>
      <td style="text-align:center">
        <input type="date" class="gantt-input-date" data-id="${p.id}" value="${startYMD}" />
      </td>
      <td style="text-align:center">
        <input type="number" min="1" max="180" class="gantt-input-dur" data-id="${p.id}" value="${durDays}" />
      </td>
      <td style="text-align:center;font-weight:700;color:#93c5fd;font-size:0.78rem">
        ${endFormatted}
      </td>
    `;
    gDataBody.appendChild(trData);

    // B. Right Timeline Row
    const trTime = document.createElement('tr');
    trTime.dataset.id = p.id;

    let timelineCellsHtml = '';
    timelineDays.forEach((td) => {
      const isStartDay = td.ymd === startYMD;
      const isEndDay = td.ymd === endYMD;
      const isInRange = td.ymd >= startYMD && td.ymd <= endYMD;

      let cellContent = '';
      if (isInRange) {
        let blockCls = 'gantt-bar-block';
        if (isStartDay) blockCls += ' gantt-bar-start';
        if (isEndDay) blockCls += ' gantt-bar-end';

        cellContent = `
          <div class="${blockCls}" title="${escHtml(p.descripcion)} | ${startFormatted} al ${formatShortDate(endDateObj)} (${durDays} días)">
          </div>
        `;
      }

      const cellWeekendCls = td.isWeekend ? 'weekend' : '';
      const cellTodayCls = td.isToday ? 'today' : '';

      timelineCellsHtml += `
        <td class="gantt-cell-day ${cellWeekendCls} ${cellTodayCls}">
          ${cellContent}
        </td>
      `;
    });

    trTime.innerHTML = timelineCellsHtml;
    gTimelineBody.appendChild(trTime);
  });
}

/* ── GANTT AUTO-SCHEDULING ACTIONS ──────────────────────────────── */
function scheduleCascade() {
  const items = partidas.filter(p => p.estado === 'pendiente' || p.estado === 'parcial');
  if (items.length === 0) return;

  let currentStart = parseYMD(ganttConfig.startDate || getDefaultStartDate());

  items.forEach(p => {
    const startStr = toYMD(currentStart);
    p.ganttInicio = startStr;
    const dur = Math.max(1, parseInt(p.ganttDuracion) || 5);
    const endObj = calculateEndDate(startStr, dur, ganttConfig.workDaysOnly);
    currentStart = addDays(endObj, 1);
  });

  saveData();
  renderGantt();
}

function scheduleParallel() {
  const baseStart = ganttConfig.startDate || getDefaultStartDate();
  partidas.forEach(p => {
    if (p.estado === 'pendiente' || p.estado === 'parcial') {
      p.ganttInicio = baseStart;
    }
  });

  saveData();
  renderGantt();
}

/* ── MODAL OPEN/CLOSE ────────────────────────────────────────────── */
function openModal() {
  const modalOverlay = document.getElementById('modalOverlay');
  if (modalOverlay) modalOverlay.classList.add('open');
}

function closeModal() {
  const modalOverlay = document.getElementById('modalOverlay');
  const formPartida = document.getElementById('formPartida');
  if (modalOverlay) modalOverlay.classList.remove('open');
  if (formPartida) formPartida.reset();
  editingId = null;

  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
  };
  setVal('fieldTotal', '');
  setVal('fieldMontoValuado', '');
  setVal('fieldNeto', '');
  setVal('modalTitle', 'Nueva Partida');
}

function openEditModal(id) {
  const p = partidas.find(x => x.id === id);
  if (!p) return;
  editingId = id;

  const setVal = (fid, v) => {
    const el = document.getElementById(fid);
    if (el) el.value = v ?? '';
  };

  setVal('fieldId', p.id);
  setVal('fieldNum', p.num);
  setVal('fieldCodigo', p.codigo);
  setVal('fieldDesc', p.descripcion);
  setVal('fieldUnidad', p.unidad);
  setVal('fieldCantidad', p.cantidad);
  setVal('fieldPU', p.pu);
  setVal('fieldCantValuada', p.cantValuada);
  setVal('fieldEstado', p.estado ?? 'pendiente');
  setVal('fieldAumento', p.aumento || '');
  setVal('fieldDisminucion', p.disminucion || '');
  setVal('fieldObs', p.observaciones);

  const titleEl = document.getElementById('modalTitle');
  if (titleEl) titleEl.textContent = 'Editar Partida';

  recalcForm();
  openModal();
}

function deletePartida(id) {
  if (!confirm('¿Eliminar esta partida?')) return;
  partidas = partidas.filter(p => p.id !== id);
  saveData();
  refresh();
}

function refresh() {
  updateKPIs();
  if (currentView === 'valuacion') {
    renderTable();
  } else {
    renderGantt();
  }
}

/* ── REPORT BUILDER ──────────────────────────────────────────────── */
function buildReport() {
  const total = partidas.length;
  const valuadas = partidas.filter(p => p.estado === 'valuada');
  const parciales = partidas.filter(p => p.estado === 'parcial');
  const pendientes = partidas.filter(p => p.estado === 'pendiente');
  const noValuadas = partidas.filter(p => p.estado === 'no_valuada');

  const montoTotal = partidas.reduce((s, p) => s + (parseFloat(p.total) || 0), 0);
  const montoValuado = partidas.filter(p => p.estado !== 'no_valuada').reduce((s, p) => s + (parseFloat(p.montoValuado) || 0), 0);
  
  const totalAumento = partidas.reduce((s, p) => s + getPartidaAumento(p), 0);
  const totalDisminucion = partidas.reduce((s, p) => s + getPartidaDisminucion(p), 0);

  const pct = montoTotal ? (montoValuado / montoTotal * 100).toFixed(1) : '0,0';
  const now = new Date().toLocaleString('es-AR');

  const tableRows = (list) => list.map(p => {
    const esVal = p.estado === 'valuada';
    const esNV = p.estado === 'no_valuada';

    const aum = getPartidaAumento(p);
    const dism = getPartidaDisminucion(p);

    const aumCell = esVal && aum > 0
      ? `<span style="color:#34d399;font-weight:700">+${fmt(aum)}</span>`
      : `<span style="color:var(--text-dim)">–</span>`;
    
    let disCell;
    if (esNV || (esVal && dism > 0)) {
      disCell = `<span style="color:#f87171;font-weight:700">-${fmt(dism)}</span>`;
    } else {
      disCell = `<span style="color:var(--text-dim)">–</span>`;
    }

    return `
    <tr>
      <td style="text-align:center;font-family:var(--font-mono)">${escHtml(p.num ?? '')}</td>
      <td><code>${escHtml(p.codigo)}</code></td>
      <td style="font-weight:600">${escHtml(p.descripcion)}</td>
      <td style="text-align:center">${escHtml(p.unidad)}</td>
      <td style="text-align:right;font-family:var(--font-mono)">${fmtNum(p.cantidad)}</td>
      <td style="text-align:right;font-family:var(--font-mono)">${fmt(p.total)}</td>
      <td style="text-align:right;font-family:var(--font-mono)">${esNV ? '0,00' : fmtNum(p.cantValuada)}</td>
      <td style="text-align:right;font-family:var(--font-mono);color:var(--green);font-weight:700">${fmt(esNV ? 0 : p.montoValuado)}</td>
      <td style="text-align:right">${aumCell}</td>
      <td style="text-align:right">${disCell}</td>
      <td style="text-align:center"><span class="badge-estado ${estadoClass(p.estado)}">${estadoLabel(p.estado)}</span></td>
    </tr>
  `;
  }).join('');

  const tHead = `<thead><tr>
    <th>#</th><th>Código</th><th>Descripción</th><th>Unidad</th>
    <th style="text-align:right">Cantidad</th><th style="text-align:right">Total $</th>
    <th style="text-align:right">Cant.Val.</th><th style="text-align:right">Monto Val.</th>
    <th style="text-align:right;color:#34d399">⬆ Aumento</th>
    <th style="text-align:right;color:#f87171">⬇ Dismin.</th>
    <th style="text-align:center">Estado</th>
  </tr></thead>`;

  const reportContainer = document.getElementById('reportBody');
  if (!reportContainer) return;

  reportContainer.innerHTML = `
    <p style="font-size:0.8rem;color:var(--text-muted);margin-bottom:16px">Generado el: ${now}</p>

    <div class="report-section">
      <div class="report-section-title">Resumen Ejecutivo</div>
      <div class="report-grid">
        <div class="report-kpi">
          <div class="report-kpi-label">Total Partidas</div>
          <div class="report-kpi-value">${total}</div>
        </div>
        <div class="report-kpi" style="border-color:rgba(34,197,94,0.3)">
          <div class="report-kpi-label">Valuadas</div>
          <div class="report-kpi-value" style="color:var(--green)">${valuadas.length}</div>
        </div>
        <div class="report-kpi" style="border-color:rgba(245,158,11,0.3)">
          <div class="report-kpi-label">Parciales</div>
          <div class="report-kpi-value" style="color:var(--yellow)">${parciales.length}</div>
        </div>
        <div class="report-kpi" style="border-color:rgba(239,68,68,0.3)">
          <div class="report-kpi-label">Pendientes</div>
          <div class="report-kpi-value" style="color:var(--red)">${pendientes.length}</div>
        </div>
        <div class="report-kpi" style="border-color:rgba(168,85,247,0.3)">
          <div class="report-kpi-label">No Valuadas</div>
          <div class="report-kpi-value" style="color:var(--novaluada)">${noValuadas.length}</div>
        </div>
        <div class="report-kpi">
          <div class="report-kpi-label">Monto Total</div>
          <div class="report-kpi-value" style="font-size:1.1rem">${fmt(montoTotal)}</div>
        </div>
        <div class="report-kpi" style="border-color:rgba(79,142,247,0.3)">
          <div class="report-kpi-label">Monto Valuado</div>
          <div class="report-kpi-value" style="font-size:1.1rem;color:var(--accent)">${fmt(montoValuado)}</div>
        </div>
        <div class="report-kpi" style="border-color:rgba(52,211,153,0.3)">
          <div class="report-kpi-label">⬆ Total Aumentos</div>
          <div class="report-kpi-value" style="font-size:1.1rem;color:#34d399">${fmt(totalAumento)}</div>
        </div>
        <div class="report-kpi" style="border-color:rgba(248,113,113,0.3)">
          <div class="report-kpi-label">⬇ Total Disminuciones</div>
          <div class="report-kpi-value" style="font-size:1.1rem;color:#f87171">${fmt(totalDisminucion)}</div>
        </div>
        <div class="report-kpi" style="background:linear-gradient(135deg,rgba(79,142,247,0.12),rgba(124,58,237,0.12))">
          <div class="report-kpi-label">Avance Financiero</div>
          <div class="report-kpi-value" style="background:linear-gradient(135deg,#60a5fa,#a78bfa);-webkit-background-clip:text;-webkit-text-fill-color:transparent">${pct}%</div>
        </div>
      </div>
    </div>

    ${pendientes.length > 0 ? `
    <div class="report-section">
      <div class="report-section-title" style="color:var(--red)">🔴 Partidas Pendientes (${pendientes.length})</div>
      <div style="overflow-x:auto">
        <table class="report-table">${tHead}<tbody>${tableRows(pendientes)}</tbody></table>
      </div>
    </div>` : ''}

    ${parciales.length > 0 ? `
    <div class="report-section">
      <div class="report-section-title" style="color:var(--yellow)">🟡 Partidas Parciales (${parciales.length})</div>
      <div style="overflow-x:auto">
        <table class="report-table">${tHead}<tbody>${tableRows(parciales)}</tbody></table>
      </div>
    </div>` : ''}

    ${noValuadas.length > 0 ? `
    <div class="report-section">
      <div class="report-section-title" style="color:var(--novaluada)">🚫 Partidas No Valuadas (Disminución / Cancelación de Obra: ${noValuadas.length})</div>
      <div style="overflow-x:auto">
        <table class="report-table">${tHead}<tbody>${tableRows(noValuadas)}</tbody></table>
      </div>
    </div>` : ''}

    ${valuadas.length > 0 ? `
    <div class="report-section">
      <div class="report-section-title" style="color:var(--green)">🟢 Partidas Valuadas (${valuadas.length})</div>
      <div style="overflow-x:auto">
        <table class="report-table">${tHead}<tbody>${tableRows(valuadas)}</tbody></table>
      </div>
    </div>` : ''}
  `;
}

/* ── DEMO DATA ───────────────────────────────────────────────────── */
function loadDemoIfEmpty() {
  if (partidas.length > 0) return;
  const demos = [
    { num: '1', codigo: '1.01', descripcion: 'DESMONTAJE DE TABIQUE DE DRY WALL', unidad: 'm2', cantidad: 108.45, pu: 15.00, cantValuada: 108.45, estado: 'valuada', aumento: 0, disminucion: 0, ganttInicio: '2026-07-06', ganttDuracion: 5 },
    { num: '2', codigo: '2.01', descripcion: 'REMOCIÓN SIN RECUPERACIÓN DE TUBERÍAS Y CABLES DE ELECTRICIDAD', unidad: 'm', cantidad: 1454.00, pu: 4.20, cantValuada: 1454.00, estado: 'valuada', aumento: 0, disminucion: 0, ganttInicio: '2026-07-06', ganttDuracion: 4 },
    { num: '3', codigo: '2.02', descripcion: 'REMOCIÓN SIN RECUPERACIÓN DE TOMACORRIENTES E INTERRUPTORES', unidad: 'pza', cantidad: 102.00, pu: 5.20, cantValuada: 102.00, estado: 'valuada', aumento: 150.00, disminucion: 0, ganttInicio: '2026-07-06', ganttDuracion: 7 },
    { num: '4', codigo: '3.01', descripcion: 'SUMINISTRO, TRANSPORTE E INSTALACIÓN DE EQUIPO COMPACTO DE 20 TR', unidad: 'und', cantidad: 1.00, pu: 1050.29, cantValuada: 0, estado: 'pendiente', aumento: 0, disminucion: 0, ganttInicio: '2026-07-06', ganttDuracion: 5 },
    { num: '5', codigo: '3.02', descripcion: 'SUMINISTRO E INSTALACIÓN DE DUCTOS DE AIRE ACONDICIONADO A/C Y VENTILACIÓN', unidad: 'kgf', cantidad: 2554.16, pu: 9.30, cantValuada: 1000.00, estado: 'parcial', aumento: 0, disminucion: 0, ganttInicio: '2026-07-06', ganttDuracion: 4 },
    { num: '6', codigo: '4.01', descripcion: 'AISLAMIENTO DE FIBRA DE VIDRIO (AISLANTE TÉRMICO) EN DUCTERÍA DE AIRE', unidad: 'm2', cantidad: 220.00, pu: 18.30, cantValuada: 0, estado: 'pendiente', aumento: 0, disminucion: 0, ganttInicio: '2026-07-06', ganttDuracion: 7 },
    { num: '7', codigo: '4.02', descripcion: 'SUMINISTRO E INSTALACIÓN DE AISLAMIENTO TÉRMICO AUTO EXTINGUIBLE', unidad: 'm2', cantidad: 424.56, pu: 18.00, cantValuada: 0, estado: 'pendiente', aumento: 0, disminucion: 0, ganttInicio: '2026-07-06', ganttDuracion: 7 },
    { num: '8', codigo: '4.03', descripcion: 'SUMINISTRO Y APLICACIÓN DE PRODUCTO IMPERMEABILIZANTE TIPO PROTECAPA', unidad: 'm2', cantidad: 14.19, pu: 13.54, cantValuada: 0, estado: 'pendiente', aumento: 0, disminucion: 0, ganttInicio: '2026-07-06', ganttDuracion: 7 },
    { num: '9', codigo: '5.01', descripcion: 'SUMINISTRO E INSTALACIÓN DE MANTO ASFÁLTICO REAL AUTOADHESIVO ALUMINIZADO', unidad: 'm2', cantidad: 350.00, pu: 22.40, cantValuada: 120.00, estado: 'parcial', aumento: 0, disminucion: 0, ganttInicio: '2026-07-06', ganttDuracion: 10 },
    { num: '10', codigo: '5.02', descripcion: 'FABRICACIÓN E INSTALACIÓN DE BASES METÁLICAS PARA EQUIPOS DE AIRE ACONDICIONADO', unidad: 'pza', cantidad: 8.00, pu: 320.00, cantValuada: 0, estado: 'pendiente', aumento: 0, disminucion: 0, ganttInicio: '2026-07-06', ganttDuracion: 7 },
    { num: '11', codigo: '6.01', descripcion: 'SUMINISTRO E INSTALACIÓN DE SISTEMA DE DRENAJE EN TUBERÍA PAVCO (NO SE EJECUTARÁ)', unidad: 'm', cantidad: 87.00, pu: 9.71, cantValuada: 0, estado: 'no_valuada', aumento: 0, disminucion: 0, ganttInicio: '2026-07-06', ganttDuracion: 5 },
  ];

  demos.forEach(d => {
    const total = d.cantidad * d.pu;
    const montoValuado = (d.estado === 'no_valuada') ? 0 : (d.cantValuada || 0) * d.pu;
    partidas.push({
      id: uid(),
      observaciones: '',
      ...d,
      total,
      montoValuado
    });
  });
  saveData();
}

/* ── ATTACH ALL EVENT LISTENERS ──────────────────────────────────── */
function setupEventListeners() {
  // Navigation tabs between Valuacion and Cronograma
  const tabVal = document.getElementById('navTabValuacion');
  const tabCron = document.getElementById('navTabCronograma');
  const viewVal = document.getElementById('viewValuacion');
  const viewCron = document.getElementById('viewCronograma');

  function switchView(viewName) {
    currentView = viewName;
    if (viewName === 'valuacion') {
      if (tabVal) tabVal.classList.add('active');
      if (tabCron) tabCron.classList.remove('active');
      if (viewVal) viewVal.classList.add('active');
      if (viewCron) viewCron.classList.remove('active');
      renderTable();
    } else {
      if (tabVal) tabVal.classList.remove('active');
      if (tabCron) tabCron.classList.add('active');
      if (viewVal) viewVal.classList.remove('active');
      if (viewCron) viewCron.classList.add('active');
      renderGantt();
    }
  }

  if (tabVal) tabVal.addEventListener('click', () => switchView('valuacion'));
  if (tabCron) tabCron.addEventListener('click', () => switchView('cronograma'));

  // Table click actions (edit / delete)
  const tbody = document.getElementById('tableBody');
  if (tbody) {
    tbody.addEventListener('click', e => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const id = btn.dataset.id;
      if (btn.dataset.action === 'edit') openEditModal(id);
      if (btn.dataset.action === 'delete') deletePartida(id);
    });

    // Quick-estado change dropdown in table
    tbody.addEventListener('change', e => {
      const sel = e.target.closest('[data-action="quickstate"]');
      if (!sel) return;
      const id = sel.dataset.id;
      const nuevo = sel.value;
      const idx = partidas.findIndex(p => p.id === id);
      if (idx === -1) return;

      partidas[idx].estado = nuevo;
      sel.className = `quick-estado q-${nuevo}`;
      saveData();
      refresh();
    });
  }

  // Gantt Table interactions (Inline Date and Duration Changes)
  const ganttDataBody = document.getElementById('ganttDataBody');
  if (ganttDataBody) {
    ganttDataBody.addEventListener('change', e => {
      const dateInput = e.target.closest('.gantt-input-date');
      const durInput = e.target.closest('.gantt-input-dur');

      if (dateInput) {
        const id = dateInput.dataset.id;
        const p = partidas.find(x => x.id === id);
        if (p) {
          p.ganttInicio = dateInput.value;
          saveData();
          renderGantt();
        }
      }

      if (durInput) {
        const id = durInput.dataset.id;
        const p = partidas.find(x => x.id === id);
        if (p) {
          p.ganttDuracion = Math.max(1, parseInt(durInput.value) || 1);
          saveData();
          renderGantt();
        }
      }
    });
  }

  // Gantt Drag-to-Scroll & Shift-Wheel Scroll on Timeline Pane
  const timelinePane = document.getElementById('ganttTimelinePane');
  if (timelinePane) {
    let isDown = false;
    let startX, scrollLeft;

    timelinePane.addEventListener('mousedown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'BUTTON') return;
      isDown = true;
      startX = e.pageX - timelinePane.offsetLeft;
      scrollLeft = timelinePane.scrollLeft;
    });

    window.addEventListener('mouseup', () => { isDown = false; });

    timelinePane.addEventListener('mousemove', (e) => {
      if (!isDown) return;
      e.preventDefault();
      const x = e.pageX - timelinePane.offsetLeft;
      const walk = (x - startX) * 1.5;
      timelinePane.scrollLeft = scrollLeft - walk;
    });

    // Horizontal wheel scroll without shift
    timelinePane.addEventListener('wheel', (e) => {
      if (e.deltaY !== 0 && Math.abs(e.deltaX) < 1) {
        e.preventDefault();
        timelinePane.scrollLeft += e.deltaY * 0.8;
      }
    }, { passive: false });
  }

  // Gantt Toolbar Controls
  const ganttStartDateInput = document.getElementById('ganttStartDateInput');
  if (ganttStartDateInput) {
    ganttStartDateInput.value = ganttConfig.startDate || getDefaultStartDate();
    ganttStartDateInput.addEventListener('change', e => {
      ganttConfig.startDate = e.target.value;
      saveData();
      renderGantt();
    });
  }

  const ganttWeeksSelect = document.getElementById('ganttWeeksSelect');
  if (ganttWeeksSelect) {
    ganttWeeksSelect.value = ganttConfig.visibleWeeks || 4;
    ganttWeeksSelect.addEventListener('change', e => {
      ganttConfig.visibleWeeks = parseInt(e.target.value) || 4;
      saveData();
      renderGantt();
    });
  }

  const ganttWorkDaysOnly = document.getElementById('ganttWorkDaysOnly');
  if (ganttWorkDaysOnly) {
    ganttWorkDaysOnly.value = ganttConfig.workDaysOnly || 'todos';
    ganttWorkDaysOnly.addEventListener('change', e => {
      ganttConfig.workDaysOnly = e.target.value;
      saveData();
      renderGantt();
    });
  }

  // Gantt Timeline Horizontal Navigation Buttons
  const btnPrevWeek = document.getElementById('btnGanttPrevWeek');
  if (btnPrevWeek) {
    btnPrevWeek.addEventListener('click', () => {
      const current = parseYMD(ganttConfig.startDate || getDefaultStartDate());
      const prev = addDays(current, -7);
      ganttConfig.startDate = toYMD(prev);
      if (ganttStartDateInput) ganttStartDateInput.value = ganttConfig.startDate;
      saveData();
      renderGantt();
    });
  }

  const btnNextWeek = document.getElementById('btnGanttNextWeek');
  if (btnNextWeek) {
    btnNextWeek.addEventListener('click', () => {
      const current = parseYMD(ganttConfig.startDate || getDefaultStartDate());
      const next = addDays(current, 7);
      ganttConfig.startDate = toYMD(next);
      if (ganttStartDateInput) ganttStartDateInput.value = ganttConfig.startDate;
      saveData();
      renderGantt();
    });
  }

  const btnGanttToday = document.getElementById('btnGanttToday');
  if (btnGanttToday) {
    btnGanttToday.addEventListener('click', () => {
      ganttConfig.startDate = getDefaultStartDate();
      if (ganttStartDateInput) ganttStartDateInput.value = ganttConfig.startDate;
      saveData();
      renderGantt();
    });
  }

  const btnGanttCascade = document.getElementById('btnGanttCascade');
  if (btnGanttCascade) {
    btnGanttCascade.addEventListener('click', scheduleCascade);
  }

  const btnGanttParallel = document.getElementById('btnGanttParallel');
  if (btnGanttParallel) {
    btnGanttParallel.addEventListener('click', scheduleParallel);
  }

  const btnPrintGantt = document.getElementById('btnPrintGantt');
  if (btnPrintGantt) {
    btnPrintGantt.addEventListener('click', () => window.print());
  }

  // Nueva Partida button
  const btnAdd = document.getElementById('btnAddPartida');
  if (btnAdd) {
    btnAdd.addEventListener('click', () => {
      editingId = null;
      const form = document.getElementById('formPartida');
      if (form) form.reset();

      const setVal = (fid, val) => {
        const el = document.getElementById(fid);
        if (el) el.value = val;
      };
      setVal('fieldTotal', '');
      setVal('fieldMontoValuado', '');
      setVal('fieldNeto', '');
      setVal('fieldEstado', 'pendiente');

      const maxNum = partidas.reduce((m, p) => Math.max(m, parseInt(p.num) || 0), 0);
      setVal('fieldNum', maxNum + 1);

      const titleEl = document.getElementById('modalTitle');
      if (titleEl) titleEl.textContent = 'Nueva Partida';

      updateAumentoSection();
      openModal();
    });
  }

  const btnAddEmpty = document.getElementById('btnAddEmpty');
  if (btnAddEmpty) {
    btnAddEmpty.addEventListener('click', () => {
      if (btnAdd) btnAdd.click();
    });
  }

  // Modal close buttons
  const modalClose = document.getElementById('modalClose');
  if (modalClose) modalClose.addEventListener('click', closeModal);

  const btnCancelModal = document.getElementById('btnCancelModal');
  if (btnCancelModal) btnCancelModal.addEventListener('click', closeModal);

  const modalOverlay = document.getElementById('modalOverlay');
  if (modalOverlay) {
    modalOverlay.addEventListener('click', e => {
      if (e.target === modalOverlay) closeModal();
    });
  }

  // Form input live calculations
  ['fieldCantidad', 'fieldPU', 'fieldCantValuada', 'fieldAumento', 'fieldDisminucion'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', recalcForm);
  });

  const fieldEstado = document.getElementById('fieldEstado');
  if (fieldEstado) {
    fieldEstado.addEventListener('change', updateAumentoSection);
  }

  // Save Partida Button
  const btnSave = document.getElementById('btnSavePartida');
  if (btnSave) {
    btnSave.addEventListener('click', () => {
      const getVal = (fid) => {
        const el = document.getElementById(fid);
        return el ? el.value.trim() : '';
      };
      const getNum = (fid) => {
        const el = document.getElementById(fid);
        return el ? parseFloat(el.value) || 0 : 0;
      };

      const num = getVal('fieldNum');
      const codigo = getVal('fieldCodigo');
      const desc = getVal('fieldDesc');
      const unidad = getVal('fieldUnidad');
      const cantidad = getNum('fieldCantidad');
      const pu = getNum('fieldPU');
      const cantV = getNum('fieldCantValuada');
      const estado = getVal('fieldEstado') || 'pendiente';
      const obs = getVal('fieldObs');

      const aumento = estado === 'valuada' ? getNum('fieldAumento') : 0;
      const disminucion = estado === 'valuada' ? getNum('fieldDisminucion') : 0;

      if (!desc) {
        const descEl = document.getElementById('fieldDesc');
        if (descEl) {
          descEl.focus();
          descEl.style.borderColor = 'var(--red)';
          setTimeout(() => { descEl.style.borderColor = ''; }, 1500);
        }
        return;
      }

      const total = cantidad * pu;
      const montoValuado = (estado === 'no_valuada') ? 0 : (cantV * pu);

      const obj = {
        id: editingId || uid(),
        num,
        codigo,
        descripcion: desc,
        unidad,
        cantidad,
        pu,
        total,
        cantValuada: (estado === 'no_valuada') ? 0 : cantV,
        montoValuado,
        estado,
        aumento,
        disminucion,
        observaciones: obs,
        ganttInicio: ganttConfig.startDate || getDefaultStartDate(),
        ganttDuracion: 5
      };

      if (editingId) {
        const idx = partidas.findIndex(p => p.id === editingId);
        if (idx !== -1) {
          obj.ganttInicio = partidas[idx].ganttInicio || obj.ganttInicio;
          obj.ganttDuracion = partidas[idx].ganttDuracion || obj.ganttDuracion;
          partidas[idx] = obj;
        }
      } else {
        partidas.push(obj);
      }

      saveData();
      closeModal();
      refresh();
    });
  }

  // Filter Tabs (Valuaciones)
  document.querySelectorAll('.filter-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-tab').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.dataset.filter;
      refresh();
    });
  });

  // Search input
  const searchInput = document.getElementById('searchInput');
  if (searchInput) {
    searchInput.addEventListener('input', e => {
      searchQuery = e.target.value.trim();
      refresh();
    });
  }

  // Table header sorting
  document.querySelectorAll('th[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (sortKey === key) {
        sortDir *= -1;
      } else {
        sortKey = key;
        sortDir = 1;
      }
      refresh();
    });
  });

  // Import CSV Button & File Input
  const btnImportCSV = document.getElementById('btnImportCSV');
  const csvFileInput = document.getElementById('csvFileInput');

  if (btnImportCSV && csvFileInput) {
    btnImportCSV.addEventListener('click', () => {
      csvFileInput.value = '';
      csvFileInput.click();
    });

    csvFileInput.addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();

      reader.onload = ev => {
        const rawLines = ev.target.result.split(/\r?\n/).filter(l => l.trim());
        if (rawLines.length < 2) {
          alert('El archivo CSV está vacío o no tiene encabezado.');
          return;
        }

        const delim = rawLines[0].includes(';') ? ';' : ',';
        const parseLine = (line) => line.split(delim).map(c => c.trim().replace(/^"|"$/g, ''));

        const rawHeader = parseLine(rawLines[0]);
        const header = rawHeader.map(h =>
          h.toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]/g, '')
        );

        const col = (names) => {
          for (const n of names) {
            const idx = header.indexOf(n);
            if (idx !== -1) return idx;
          }
          for (const n of names) {
            const idx = header.findIndex(h => h.includes(n));
            if (idx !== -1) return idx;
          }
          return -1;
        };

        const iPartida = col(['partida', 'num', 'nro', 'n']);
        const iCodigo = col(['codigo', 'cod', 'code']);
        const iDesc = col(['descripcion', 'desc', 'description', 'item']);
        const iUnidad = col(['unidad', 'unit', 'und', 'unid']);
        const iCantidad = col(['cantidad', 'cant', 'qty', 'quantity']);
        const iPU = col(['pu', 'preciounitario', 'precio', 'pu_']);
        const iCantVal = col(['cantvaluada', 'cantidadvaluada', 'valuada', 'cantval', 'cv']);
        const iEstado = col(['estado', 'status']);
        const iAumento = col(['aumento', 'aumentos']);
        const iDismin = col(['disminucion', 'disminuciones', 'dism']);

        let imported = 0;
        for (let i = 1; i < rawLines.length; i++) {
          const cols = parseLine(rawLines[i]);
          if (cols.length < 2) continue;

          const get = (idx) => (idx !== -1 && cols[idx] !== undefined) ? cols[idx] : '';
          const toNum = (s) => parseFloat(String(s).replace(',', '.')) || 0;

          const desc = get(iDesc);
          if (!desc) continue;

          const cantidad = toNum(get(iCantidad));
          const pu = toNum(get(iPU));
          const cantV = toNum(get(iCantVal));
          const total = cantidad * pu;

          let rawEst = get(iEstado).toLowerCase().replace(/\s+/g, '_');
          let estado = 'pendiente';
          if (rawEst.includes('no') || rawEst.includes('novaluada')) {
            estado = 'no_valuada';
          } else if (cantidad > 0) {
            if (cantV >= cantidad) estado = 'valuada';
            else if (cantV > 0) estado = 'parcial';
          }

          const montoValuado = (estado === 'no_valuada') ? 0 : (cantV * pu);
          const aumento = (estado === 'valuada') ? toNum(get(iAumento)) : 0;
          const disminucion = (estado === 'valuada') ? toNum(get(iDismin)) : 0;

          partidas.push({
            id: uid(),
            num: get(iPartida) || String(i),
            codigo: get(iCodigo),
            descripcion: desc,
            unidad: get(iUnidad),
            cantidad,
            pu,
            total,
            cantValuada: (estado === 'no_valuada') ? 0 : cantV,
            montoValuado,
            estado,
            aumento,
            disminucion,
            observaciones: '',
            ganttInicio: ganttConfig.startDate || getDefaultStartDate(),
            ganttDuracion: 5
          });
          imported++;
        }

        saveData();
        refresh();
        alert(`✅ ${imported} partidas importadas correctamente.`);
        e.target.value = '';
      };
      reader.readAsText(file, 'utf-8');
    });
  }

  // Export CSV Button
  const btnExportCSV = document.getElementById('btnExportCSV');
  if (btnExportCSV) {
    btnExportCSV.addEventListener('click', () => {
      const list = filteredPartidas();
      const bom = '\uFEFF';
      const header = 'Partida;Codigo;Descripcion;Unidad;Cantidad;P.U.;Total;Cant.Valuada;Monto.Valuado;Aumento;Disminucion;Estado;Inicio_Cronograma;Duracion_Dias;Observaciones\n';
      const rows = list.map(p =>
        [
          p.num,
          p.codigo,
          `"${p.descripcion}"`,
          p.unidad,
          p.cantidad,
          p.pu,
          p.total,
          p.cantValuada,
          p.montoValuado,
          getPartidaAumento(p),
          getPartidaDisminucion(p),
          p.estado,
          p.ganttInicio || '',
          p.ganttDuracion || 5,
          `"${p.observaciones || ''}"`
        ].join(';')
      ).join('\n');

      const blob = new Blob([bom + header + rows], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `TRT_Valuacion_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  // Generate Report Modal
  const btnGenerateReport = document.getElementById('btnGenerateReport');
  const reportOverlay = document.getElementById('reportOverlay');
  const reportClose = document.getElementById('reportClose');
  const btnCloseReport = document.getElementById('btnCloseReport');
  const btnPrintReport = document.getElementById('btnPrintReport');

  if (btnGenerateReport && reportOverlay) {
    btnGenerateReport.addEventListener('click', () => {
      buildReport();
      reportOverlay.classList.add('open');
    });
  }

  if (reportClose && reportOverlay) {
    reportClose.addEventListener('click', () => {
      reportOverlay.classList.remove('open');
    });
  }

  if (btnCloseReport && reportOverlay) {
    btnCloseReport.addEventListener('click', () => {
      reportOverlay.classList.remove('open');
    });
  }

  if (reportOverlay) {
    reportOverlay.addEventListener('click', e => {
      if (e.target === reportOverlay) reportOverlay.classList.remove('open');
    });
  }

  if (btnPrintReport) {
    btnPrintReport.addEventListener('click', () => window.print());
  }
}

/* ── INITIALIZATION ──────────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', () => {
  loadData();
  loadDemoIfEmpty();
  setupEventListeners();
  refresh();
});

if (document.readyState === 'complete' || document.readyState === 'interactive') {
  loadData();
  loadDemoIfEmpty();
  setupEventListeners();
  refresh();
}
