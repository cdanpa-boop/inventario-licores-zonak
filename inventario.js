// Lógica común de las páginas de inventario ZONA K (licores y vinos).
// Cada página define antes INV (qué inventario es) y DATA (catálogo de respaldo).
let categories = DATA.map((cat, ci) => ({
  name: cat.name,
  type: cat.type, // 'unit' or 'bottle'
  items: cat.items.map((it, ii) => ({
    ...it,
    id: ci + '-' + ii,
    full: 0,
    units: 0,
    tare: it.tare || 0,             // peso de la botella vacía (g) — viene de la hoja
    fullWeight: it.fullWeight || 0, // peso de la botella llena (g) — viene de la hoja
    weightUnits: 0,  // total acumulado (en botellas) a partir de los pesajes registrados
    log: []          // cada conteo individual sumado o restado para este producto
  }))
}));

// Categorías que no se cuentan por botella: por unidad (aguas, gaseosas, cervezas) o por litro (jugos).
const CONTEO_TIPOS = {
  unit:  { plural: 'unidades', titulo: 'Unidades', tag: 'por unidad', medida: 'Unidad', tipoTxt: 'Por unidad' },
  liter: { plural: 'litros',   titulo: 'Litros',   tag: 'por litro',  medida: 'Litro',  tipoTxt: 'Por litro' }
};
function porConteo(cat){ return cat.type === 'unit' || cat.type === 'liter'; }
function tipoConteo(cat){ return CONTEO_TIPOS[cat.type] || CONTEO_TIPOS.unit; }

// --- Persistencia local (para no perder el conteo al recargar la página) ---
const STORAGE_KEY = INV.claves.estado;
const THEME_KEY = 'zonak_inventario_tema_v1';
let storageAvailable = true;
try {
  const t = '__storage_test__';
  window.localStorage.setItem(t, t);
  window.localStorage.removeItem(t);
} catch(e){
  storageAvailable = false;
}

function saveState(){
  if(!storageAvailable) return;
  try{
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(categories));
  }catch(e){ /* almacenamiento lleno o no disponible: se ignora silenciosamente */ }
}

function loadState(){
  if(!storageAvailable) return false;
  try{
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if(!raw) return false;
    const parsed = JSON.parse(raw);
    if(!Array.isArray(parsed) || parsed.length === 0) return false;
    categories = parsed;
    return true;
  }catch(e){
    return false;
  }
}

const hadSavedState = loadState();

const catsEl = document.getElementById('categories');
const summaryEl = document.getElementById('summary');
const emptyMsg = document.getElementById('emptyMsg');

function fmt(n, d=2){
  return Number(n).toLocaleString('es-CO', {minimumFractionDigits:d, maximumFractionDigits:d});
}

function parseEntry(val){
  if(val === undefined || val === null) return 0;
  const cleaned = String(val).trim().replace(',', '.');
  const n = parseFloat(cleaned);
  return isNaN(n) ? 0 : n;
}

function fmtNum(n){
  // redondea a 2 decimales y usa coma como separador decimal, sin ceros de sobra
  const rounded = Math.round((n + Number.EPSILON) * 100) / 100;
  return rounded.toString().replace('.', ',');
}

function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function weightCapacity(item){
  return (item.fullWeight||0) - (item.tare||0);
}

// Convierte una lectura puntual de peso bruto (g) a fracción de botella (0–1)
function weightToFraction(item, grams){
  const capacity = weightCapacity(item);
  if (capacity <= 0 || !grams || grams <= 0) return 0;
  const net = grams - (item.tare||0);
  return Math.max(0, Math.min(1, net / capacity));
}

function weightHintText(item){
  const capacity = weightCapacity(item);
  if (capacity <= 0) return 'Falta tara/peso lleno en la hoja de Drive';
  return `Tara ${fmtNum(item.tare||0)} g · Llena ${fmtNum(item.fullWeight||0)} g · Capacidad ${fmtNum(capacity)} g`;
}

function equivBottles(item){
  return (item.full||0) + (item.weightUnits||0);
}

// --- Modo de conteo de la botella abierta: por peso o por tragos ---
const COUNT_MODE_KEY = INV.claves.modo;
let countMode = INV.modos[0]; // 'peso' | 'tragos' (en vinos, 'tragos' son copas)
if(storageAvailable){
  try{
    const savedMode = window.localStorage.getItem(COUNT_MODE_KEY);
    if(INV.modos.indexOf(savedMode) >= 0) countMode = savedMode;
  }catch(e){}
}
function saveCountMode(){
  if(!storageAvailable) return;
  try{ window.localStorage.setItem(COUNT_MODE_KEY, countMode); }catch(e){}
}
function tragosToFraction(item, tragosVal){
  const perBottle = item.tragos || 0;
  if(perBottle <= 0 || !tragosVal || tragosVal <= 0) return 0;
  return Math.max(0, Math.min(1, tragosVal / perBottle));
}
function tragosHintText(item){
  const perBottle = item.tragos || 0;
  if(perBottle <= 0) return `Falta ${INV.abierta.plural}/botella en la hoja de Drive`;
  return `${fmtNum(perBottle)} ${INV.abierta.plural} por botella`;
}
function openFieldLabel(){
  return countMode === 'tragos' ? `${INV.abierta.titulo} (botellas)` : 'Peso (botellas)';
}
function openFieldPlaceholder(){
  return countMode === 'tragos' ? `0 ${INV.abierta.plural}` : '0 g';
}
function openFieldHint(item){
  return countMode === 'tragos' ? tragosHintText(item) : weightHintText(item);
}

// --- Registro global de cada ingreso hecho (botellas y pesajes), convertido a botellas ---
const LOG_KEY = INV.claves.log;
let entryLog = [];
if(storageAvailable){
  try{
    const rawLog = window.localStorage.getItem(LOG_KEY);
    if(rawLog){
      const parsedLog = JSON.parse(rawLog);
      if(Array.isArray(parsedLog)) entryLog = parsedLog;
    }
  }catch(e){}
}
function saveLog(){
  if(!storageAvailable) return;
  try{ window.localStorage.setItem(LOG_KEY, JSON.stringify(entryLog)); }catch(e){}
}
function pushLogEntry(delta){
  if(!delta) return;
  entryLog.push(Math.round(delta * 100) / 100);
  saveLog();
}
function clearLog(){
  entryLog = [];
  saveLog();
}

// --- Datos del conteo: fecha del inventario y responsable ---
const META_KEY = INV.claves.meta;
let meta = { fecha: '', responsable: '' };
function loadMeta(){
  if(!storageAvailable) return;
  try{
    const raw = window.localStorage.getItem(META_KEY);
    if(!raw) return;
    const parsed = JSON.parse(raw);
    if(parsed && typeof parsed === 'object'){
      meta.fecha = parsed.fecha || '';
      meta.responsable = parsed.responsable || '';
    }
  }catch(e){}
}
function saveMeta(){
  if(!storageAvailable) return;
  try{ window.localStorage.setItem(META_KEY, JSON.stringify(meta)); }catch(e){}
}
function metaIsComplete(){
  return !!(meta.fecha && meta.responsable && meta.responsable.trim());
}
function formatFechaDisplay(iso){
  if(!iso) return '';
  const parts = iso.split('-');
  if(parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}
loadMeta();

const catFilterEl = document.getElementById('catFilter');
function refreshCatFilterOptions(){
  const current = catFilterEl.value;
  catFilterEl.innerHTML = '<option value="">Todas las categorías</option>';
  categories.forEach(cat=>{
    const opt = document.createElement('option');
    opt.value = cat.name;
    opt.textContent = cat.name;
    catFilterEl.appendChild(opt);
  });
  if (categories.some(c=>c.name===current)) catFilterEl.value = current;
}
refreshCatFilterOptions();

function render(filterText, catFilter){
  const q = (filterText || '').trim().toLowerCase();
  const cf = catFilter || '';
  catsEl.innerHTML = '';
  let anyVisible = false;

  categories.forEach((cat) => {
    if (cf && cat.name !== cf) return;
    const items = cat.items.filter(it =>
      !q || it.name.toLowerCase().includes(q) || it.code.toLowerCase().includes(q)
    );
    if (items.length === 0) return;
    anyVisible = true;

    const isUnit = porConteo(cat);
    const tc = tipoConteo(cat);
    let catSubText;
    if (isUnit){
      const subUnits = cat.items.reduce((s,it)=> s + (it.units||0), 0);
      catSubText = `<b>${fmtNum(subUnits)}</b> ${tc.plural}`;
    } else {
      const subBottles = cat.items.reduce((s,it)=> s + equivBottles(it), 0);
      catSubText = `<b>${fmt(subBottles)}</b> botellas`;
    }

    const catDiv = document.createElement('div');
    catDiv.className = 'cat';
    catDiv.dataset.cat = cat.name;

    catDiv.innerHTML = `
      <div class="cat-head">
        <div class="cat-title">
          <span class="name">${esc(cat.name)}</span>
          <span class="tag">${isUnit ? tc.tag : 'por botella'}</span>
          <span class="count">${items.length} ítem${items.length===1?'':'s'}</span>
        </div>
        <div class="cat-right">
          <div class="cat-sub">${catSubText}</div>
          <span class="chev">▾</span>
        </div>
      </div>
      <div class="cat-body"></div>
    `;

    const body = catDiv.querySelector('.cat-body');

    items.forEach(item => {
      const row = document.createElement('div');

      if (isUnit){
        row.className = 'row unit' + (item.units>0 ? ' has-value':'');
        row.dataset.id = item.id;
        row.innerHTML = `
          <div class="row-top">
            <input type="text" class="code-input" value="${esc(item.code)}" readonly tabindex="-1">
            <input type="text" class="name-input" value="${esc(item.name)}" readonly tabindex="-1">${item.orphan ? '<span class="tag-verify" title="Ya no está activo en la hoja; se conserva porque tiene conteo">fuera de la hoja</span>' : ''}
          </div>
          <div class="row-controls">
            <div class="field stepper-field">
              <label>${tc.titulo}</label>
              <div class="total-num">${fmtNum(item.units || 0)}</div>
              <div class="stepper">
                <button type="button" class="step-btn minus" data-field="units">−</button>
                <input type="text" inputmode="decimal" class="entry units" placeholder="0">
                <button type="button" class="step-btn plus" data-field="units">+</button>
              </div>
            </div>
          </div>
          <div class="row-log" style="display:none;"></div>
        `;
        body.appendChild(row);
        updateRowLog(row, item);
        row.querySelectorAll('.step-btn').forEach(btn=>{
          btn.addEventListener('click', ()=>{
            const entryInput = row.querySelector('.entry.units');
            const entryVal = parseEntry(entryInput.value);
            const delta = entryVal > 0 ? entryVal : 1;
            const sign = btn.classList.contains('plus') ? 1 : -1;
            const before = item.units || 0;
            item.units = Math.round(Math.max(0, before + sign*delta) * 100) / 100;
            const applied = item.units - before;
            entryInput.value = '';
            row.querySelector('.total-num').textContent = fmtNum(item.units);
            row.classList.toggle('has-value', item.units>0);
            if(applied){
              item.log = item.log || [];
              item.log.push(Math.round(applied * 100) / 100);
            }
            updateRowLog(row, item);
            updateCatSub(catDiv, cat);
            updateSummary();
          });
        });
      } else {
        const hasValue = (item.full>0) || (item.weightUnits>0);
        row.className = 'row bottle' + (hasValue ? ' has-value':'');
        row.dataset.id = item.id;

        row.innerHTML = `
          <div class="row-top">
            <input type="text" class="code-input" value="${esc(item.code)}" readonly tabindex="-1">
            <input type="text" class="name-input" value="${esc(item.name)}" readonly tabindex="-1">${item.orphan ? '<span class="tag-verify" title="Ya no está activo en la hoja; se conserva porque tiene conteo">fuera de la hoja</span>' : ''}
          </div>
          <div class="row-controls">
            <div class="field stepper-field">
              <label>Botellas</label>
              <div class="total-num" data-total="full">${fmtNum(item.full || 0)}</div>
              <div class="stepper">
                <button type="button" class="step-btn minus" data-field="full">−</button>
                <input type="text" inputmode="decimal" class="entry full" placeholder="0">
                <button type="button" class="step-btn plus" data-field="full">+</button>
              </div>
            </div>
            <div class="field stepper-field">
              <label>${openFieldLabel()}</label>
              <div class="total-num" data-total="weightUnits">${fmtNum(item.weightUnits || 0)}</div>
              <div class="stepper">
                <button type="button" class="wstep minus" title="Restar el valor ingresado">−</button>
                <input type="text" inputmode="decimal" class="entry weight-entry" placeholder="${openFieldPlaceholder()}">
                <button type="button" class="wstep plus" title="Sumar el valor ingresado">+</button>
              </div>
              <div class="weight-hint">${openFieldHint(item)}</div>
            </div>
            <div class="field result-field">
              <label>Equivalencia</label>
              <span class="result">${fmt(equivBottles(item))} bot.</span>
            </div>
          </div>
          <div class="row-log" style="display:none;"></div>
        `;
        body.appendChild(row);
        updateRowLog(row, item);

        row.querySelectorAll('.step-btn').forEach(btn=>{
          btn.addEventListener('click', ()=>{
            const field = btn.dataset.field;
            const entryInput = row.querySelector('.entry.'+field);
            const entryVal = parseEntry(entryInput.value);
            const delta = entryVal > 0 ? entryVal : 1;
            const sign = btn.classList.contains('plus') ? 1 : -1;
            const applied = Math.max(0, (item[field]||0) + sign*delta) - (item[field]||0);
            item[field] = Math.round(Math.max(0, (item[field]||0) + sign*delta) * 100) / 100;
            entryInput.value = '';
            row.querySelector('[data-total="'+field+'"]').textContent = fmtNum(item[field]);
            const appliedRounded = Math.round(applied * 100) / 100;
            if(appliedRounded){
              item.log = item.log || [];
              item.log.push(appliedRounded);
            }
            pushLogEntry(appliedRounded);
            recalcRow(row, item, catDiv, cat);
          });
        });
        row.querySelectorAll('.wstep').forEach(btn=>{
          btn.addEventListener('click', ()=>{
            const entryInput = row.querySelector('.weight-entry');
            const val = parseEntry(entryInput.value);
            if(val <= 0) return;
            let fraction;
            if(countMode === 'tragos'){
              if((item.tragos||0) <= 0){
                alert(`Falta configurar los ${INV.abierta.plural} por botella de este producto en la hoja de Drive (pestaña ${INV.hoja}).`);
                return;
              }
              fraction = Math.round(tragosToFraction(item, val) * 100) / 100;
            } else {
              const capacity = weightCapacity(item);
              if(capacity <= 0){
                alert(`Falta configurar la tara y el peso lleno de esta botella en la hoja de Drive (pestaña ${INV.hoja}).`);
                return;
              }
              fraction = Math.round(weightToFraction(item, val) * 100) / 100;
            }
            const sign = btn.classList.contains('plus') ? 1 : -1;
            const before = item.weightUnits || 0;
            item.weightUnits = Math.round(Math.max(0, before + sign*fraction) * 100) / 100;
            const applied = item.weightUnits - before;
            entryInput.value = '';
            row.querySelector('[data-total="weightUnits"]').textContent = fmtNum(item.weightUnits);
            if(applied){
              item.log = item.log || [];
              item.log.push(Math.round(applied * 100) / 100);
            }
            pushLogEntry(applied);
            recalcRow(row, item, catDiv, cat);
          });
        });
      }
    });

    catDiv.querySelector('.cat-head').addEventListener('click', ()=>{
      catDiv.classList.toggle('collapsed');
    });

    catsEl.appendChild(catDiv);
  });

  emptyMsg.style.display = anyVisible ? 'none' : 'block';
  updateSummary();
}

function recalcRow(row, item, catDiv, cat){
  const hasValue = (item.full>0) || (item.weightUnits>0);
  row.classList.toggle('has-value', hasValue);
  const resultEl = row.querySelector('.result');
  if(resultEl) resultEl.textContent = fmt(equivBottles(item)) + ' bot.';
  const hintEl = row.querySelector('.weight-hint');
  if(hintEl) hintEl.textContent = openFieldHint(item);
  updateRowLog(row, item);
  updateCatSub(catDiv, cat);
  updateSummary();
}

function updateCatSub(catDiv, cat){
  const isUnit = porConteo(cat);
  let text;
  if (isUnit){
    const subUnits = cat.items.reduce((s,it)=> s + (it.units||0), 0);
    text = `<b>${fmtNum(subUnits)}</b> ${tipoConteo(cat).plural}`;
  } else {
    const subBottles = cat.items.reduce((s,it)=> s + equivBottles(it), 0);
    text = `<b>${fmt(subBottles)}</b> botellas`;
  }
  catDiv.querySelector('.cat-sub').innerHTML = text;
}

function formatDeltaLog(log){
  let str = '';
  (log||[]).forEach((v, idx)=>{
    const abs = fmtNum(Math.abs(v));
    if (idx === 0){
      str += (v<0 ? '-' : '') + abs;
    } else {
      str += (v<0 ? ' - ' : ' + ') + abs;
    }
  });
  return str;
}

function formatEntryLog(log, total){
  const str = formatDeltaLog(log);
  return (str ? str + ' = ' : '') + fmt(total);
}

function updateRowLog(row, item){
  const logEl = row.querySelector('.row-log');
  if(!logEl) return;
  const hasLog = item.log && item.log.length > 0;
  logEl.style.display = hasLog ? 'block' : 'none';
  logEl.textContent = hasLog ? ('Conteos: ' + formatDeltaLog(item.log)) : '';
}

function hasUnitCats(){
  return categories.some(c => c.type === 'unit');
}

function updateSummary(){
  let totalItems = 0, counted = 0, bottles = 0, units = 0;
  categories.forEach(cat=>{
    cat.items.forEach(it=>{
      totalItems++;
      if (porConteo(cat)){
        if (it.units>0) counted++;
        if (cat.type === 'unit') units += (it.units||0);
      } else {
        if (it.full>0 || (it.weightUnits>0)) counted++;
        bottles += equivBottles(it);
      }
    });
  });

  const showUnits = hasUnitCats();
  summaryEl.innerHTML = `
    <div class="cell"><div class="num">${totalItems}</div><div class="lbl">Productos</div></div>
    <div class="cell"><div class="num">${counted}</div><div class="lbl">Con conteo</div></div>
    <div class="cell"><div class="num">${fmt(bottles)}</div><div class="lbl">Botellas equiv.</div></div>
    ${showUnits ? `<div class="cell"><div class="num">${units}</div><div class="lbl">Unidades</div></div>` : ''}
  `;
  document.getElementById('fUnits').parentElement.style.display = showUnits ? '' : 'none';
  document.getElementById('fCounted').textContent = counted;
  document.getElementById('fTotal').textContent = totalItems;
  document.getElementById('fBottles').textContent = fmt(bottles);
  document.getElementById('fUnits').textContent = units;
  document.getElementById('fBreakdown').textContent = entryLog.length ? formatEntryLog(entryLog, bottles) : '';
  saveState();
}

document.getElementById('search').addEventListener('input', e=> render(e.target.value, catFilterEl.value));
catFilterEl.addEventListener('change', e=> render(document.getElementById('search').value, e.target.value));

document.getElementById('expandAll').addEventListener('click', ()=>{
  document.querySelectorAll('.cat').forEach(c=>c.classList.remove('collapsed'));
});
document.getElementById('collapseAll').addEventListener('click', ()=>{
  document.querySelectorAll('.cat').forEach(c=>c.classList.add('collapsed'));
});

document.getElementById('resetAll').addEventListener('click', ()=>{
  if(!confirm('¿Poner en cero todas las cantidades contadas (botellas y pesajes acumulados)? Esta acción no se puede deshacer. La configuración de tara y peso lleno NO se pierde.')) return;
  categories.forEach(cat=> cat.items.forEach(it=>{ it.full=0; it.units=0; it.weightUnits=0; it.log=[]; }));
  clearLog();
  meta = { fecha: '', responsable: '' };
  saveMeta();
  render(document.getElementById('search').value, catFilterEl.value);
  renderMetaInfo();
  openMetaModal(true);
});

document.getElementById('reloadConfig').addEventListener('click', ()=> loadRemoteConfig(true));

document.getElementById('exportXlsx').addEventListener('click', ()=>{
  if(!metaIsComplete()){
    alert('Antes de exportar, registra la fecha del inventario y el responsable.');
    openMetaModal(true);
    return;
  }

  const rows = [];
  rows.push(['Fecha del inventario', formatFechaDisplay(meta.fecha)]);
  rows.push(['Responsable', meta.responsable]);
  rows.push([]);
  const conPeso = INV.modos.indexOf('peso') >= 0;
  rows.push(['Categoria','Codigo','Producto',INV.abierta.columna,'Botellas_llenas']
    .concat(conPeso ? ['Tara_g','Peso_lleno_g'] : [])
    .concat(['Botella_abierta_equiv','Cantidad','Unidad_de_medida']));
  categories.forEach(cat=>{
    const isUnit = porConteo(cat);
    cat.items.forEach(it=>{
      if (isUnit){
        rows.push([cat.name, it.code, it.name, '', ''].concat(conPeso ? ['', ''] : []).concat(['', it.units||0, tipoConteo(cat).medida]));
      } else {
        rows.push([cat.name, it.code, it.name, it.tragos, it.full||0]
          .concat(conPeso ? [it.tare||0, it.fullWeight||0] : [])
          .concat([it.weightUnits||0, Number(equivBottles(it).toFixed(2)), 'Botella']));
      }
    });
  });

  const wsMain = XLSX.utils.aoa_to_sheet(rows);
  wsMain['!cols'] = [{wch:20},{wch:10},{wch:42},{wch:16},{wch:14}]
    .concat(conPeso ? [{wch:10},{wch:12}] : [])
    .concat([{wch:18},{wch:12},{wch:14}]);

  const resumen = [
    ['Fecha del inventario', formatFechaDisplay(meta.fecha)],
    ['Responsable', meta.responsable],
    [],
    ['Categoria','Tipo','Cantidad total','Unidad_de_medida']
  ];
  categories.forEach(cat=>{
    const isUnit = porConteo(cat);
    if (isUnit){
      const subUnits = cat.items.reduce((s,it)=> s + (it.units||0), 0);
      resumen.push([cat.name, tipoConteo(cat).tipoTxt, Number(subUnits.toFixed(2)), tipoConteo(cat).medida]);
    } else {
      const subBottles = cat.items.reduce((s,it)=> s + equivBottles(it), 0);
      resumen.push([cat.name, 'Por botella', Number(subBottles.toFixed(2)), 'Botella']);
    }
  });
  const wsResumen = XLSX.utils.aoa_to_sheet(resumen);
  wsResumen['!cols'] = [{wch:18},{wch:14},{wch:16},{wch:14}];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsMain, 'Inventario');
  XLSX.utils.book_append_sheet(wb, wsResumen, 'Resumen');

  const fechaSlug = meta.fecha || new Date().toISOString().slice(0,10);
  const responsableSlug = (meta.responsable || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const fileName = responsableSlug
    ? `${INV.archivo}_${fechaSlug}_${responsableSlug}.xlsx`
    : `${INV.archivo}_${fechaSlug}.xlsx`;
  XLSX.writeFile(wb, fileName);
});

// --- Theme toggle ---
const themeToggleEl = document.getElementById('themeToggle');
function setTheme(theme){
  document.body.setAttribute('data-theme', theme);
  themeToggleEl.querySelectorAll('button').forEach(b=>{
    b.classList.toggle('active', b.dataset.themeBtn === theme);
  });
  if(storageAvailable){
    try{ window.localStorage.setItem(THEME_KEY, theme); }catch(e){}
  }
}
themeToggleEl.querySelectorAll('button').forEach(btn=>{
  btn.addEventListener('click', ()=> setTheme(btn.dataset.themeBtn));
});
let savedTheme = 'dark';
if(storageAvailable){
  try{
    const t = window.localStorage.getItem(THEME_KEY);
    if(t === 'dark' || t === 'light') savedTheme = t;
  }catch(e){}
}
setTheme(savedTheme);

// --- Toggle de modo de conteo (por peso / por tragos) ---
const countModeToggleEl = document.getElementById('countModeToggle');
if(INV.modos.length < 2) countModeToggleEl.style.display = 'none';
function setCountModeUI(){
  countModeToggleEl.querySelectorAll('button').forEach(b=>{
    b.classList.toggle('active', b.dataset.mode === countMode);
  });
}
setCountModeUI();
countModeToggleEl.querySelectorAll('button').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    if(btn.dataset.mode === countMode) return;
    countMode = btn.dataset.mode;
    saveCountMode();
    setCountModeUI();
    render(document.getElementById('search').value, catFilterEl.value);
  });
});

// --- Panel de pesos y tragos (solo lectura: se administran en la hoja de Drive) ---
const configBtn = document.getElementById('configBtn');
const configOverlay = document.getElementById('configOverlay');
const configListEl = document.getElementById('configList');
const configSearchEl = document.getElementById('configSearch');
const configCloseEl = document.getElementById('configClose');

function cfgVal(v, unit){
  return v > 0
    ? `<div class="cval">${fmtNum(v)}${unit}</div>`
    : `<div class="cval missing">—</div>`;
}

function renderConfigList(filterText){
  const q = (filterText || '').trim().toLowerCase();
  configListEl.innerHTML = '';
  categories.forEach(cat=>{
    if(cat.type !== 'bottle') return;
    const items = cat.items.filter(it =>
      !q || String(it.name).toLowerCase().includes(q) || String(it.code).toLowerCase().includes(q)
    );
    if(items.length === 0) return;

    const title = document.createElement('div');
    title.className = 'config-cat-title';
    title.textContent = cat.name;
    configListEl.appendChild(title);

    items.forEach(item=>{
      const row = document.createElement('div');
      row.className = 'config-row';
      row.innerHTML = `
        <div class="cinfo">
          <div class="ccode">${esc(item.code)}</div>
          <div class="cname">${esc(item.name)}${item.assumed ? '<span class="tag-verify" title="Valor por botella marcado para verificar en la hoja">verificar</span>' : ''}</div>
        </div>
        <div class="cfield"><label>${INV.abierta.abrev}</label>${cfgVal(item.tragos||0, '')}</div>
        ${INV.modos.indexOf('peso') >= 0 ? `<div class="cfield"><label>Tara (g)</label>${cfgVal(item.tare||0, '')}</div>
        <div class="cfield"><label>Peso lleno (g)</label>${cfgVal(item.fullWeight||0, '')}</div>` : ''}
      `;
      configListEl.appendChild(row);
    });
  });
  if(!configListEl.children.length){
    configListEl.innerHTML = '<div class="empty-msg" style="display:block;">No se encontraron productos.</div>';
  }
}

function openConfig(){
  configOverlay.style.display = 'flex';
  configSearchEl.value = '';
  renderConfigList('');
  configSearchEl.focus();
}
function closeConfig(){
  configOverlay.style.display = 'none';
  rerender();
}

configBtn.addEventListener('click', openConfig);
configSearchEl.addEventListener('input', e=> renderConfigList(e.target.value));
configCloseEl.addEventListener('click', closeConfig);
configOverlay.addEventListener('click', e=>{ if(e.target === configOverlay) closeConfig(); });

function rerender(){
  render(document.getElementById('search').value, catFilterEl.value);
  if(configOverlay.style.display === 'flex') renderConfigList(configSearchEl.value);
}

// --- Sincronización con la hoja de Google Drive (Apps Script) ---
const ZK = window.ZK_CONFIG || {};
let API = String(ZK.API_URL || '').trim();
if(!/^https:\/\/script\.google(usercontent)?\.com\//.test(API)) API = '';
const SHEET_URL = /^https:\/\/docs\.google\.com\//.test(String(ZK.SHEET_URL || '')) ? String(ZK.SHEET_URL) : '';
const CFG_KEY = INV.claves.config;
const PIN_KEY = INV.claves.pin;                   // sessionStorage: se olvida al cerrar el navegador
const PENDING_KEY = INV.claves.envio;             // id de un envío que no recibió respuesta
let remotePinRequired = false;
let scriptVersion = 0;

const syncEl = document.getElementById('syncStatus');
const syncTextEl = document.getElementById('syncText');
function setSync(state, html){
  syncEl.className = 'sync-status' + (state ? ' ' + state : '');
  syncTextEl.innerHTML = html;
}
function sheetLink(){
  return SHEET_URL ? ` · <a href="${esc(SHEET_URL)}" target="_blank" rel="noopener">Abrir hoja</a>` : '';
}
function fmtHora(iso){
  if(!iso) return '';
  try{
    return new Date(iso).toLocaleString('es-CO', {day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'});
  }catch(e){ return ''; }
}

if(SHEET_URL){
  document.getElementById('configNote').insertAdjacentHTML('beforeend', ` <a href="${esc(SHEET_URL)}" target="_blank" rel="noopener" style="color:var(--gold)">Abrir la hoja</a>`);
}

function apiGet(params){
  const q = Object.keys(params).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(params[k])).join('&');
  const ctrl = ('AbortController' in window) ? new AbortController() : null;
  const timer = setTimeout(()=>{ if(ctrl) ctrl.abort(); }, 20000);
  return fetch(API + (API.indexOf('?') < 0 ? '?' : '&') + q, {method:'GET', redirect:'follow', signal: ctrl ? ctrl.signal : undefined})
    .then(r => { clearTimeout(timer); if(!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
}
function apiPost(body){
  return fetch(API, {method:'POST', redirect:'follow', headers:{'Content-Type':'text/plain;charset=utf-8'}, body: JSON.stringify(body)})
    .then(r => { if(!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
}

function hasCount(it){
  return (it.full||0) > 0 || (it.units||0) > 0 || (it.weightUnits||0) > 0;
}

// Reemplaza el catálogo por el de la hoja, conservando lo que ya se contó (por código).
function applyConfig(cfgCats){
  const prev = {};
  categories.forEach(cat => cat.items.forEach(it => {
    const code = String(it.code);
    if(!prev[code]) prev[code] = { it, cat: cat.name, type: cat.type };
  }));
  const used = {};
  const next = cfgCats.map(c => ({
    name: String(c.name),
    type: (c.type === 'unit' || c.type === 'liter') ? c.type : 'bottle',
    items: (c.items || []).map(src => {
      const code = String(src.code);
      const old = prev[code] ? prev[code].it : null;
      used[code] = true;
      return {
        code,
        name: String(src.name),
        tragos: Number(src.tragos) || 0,
        tare: Number(src.tare) || 0,
        fullWeight: Number(src.fullWeight) || 0,
        assumed: !!src.assumed,
        id: 'c-' + code,
        full: old ? (old.full || 0) : 0,
        units: old ? (old.units || 0) : 0,
        weightUnits: old ? (old.weightUnits || 0) : 0,
        log: old && Array.isArray(old.log) ? old.log : []
      };
    })
  }));
  // Productos con conteo que ya no están (o están inactivos) en la hoja: se conservan para no perder lo contado.
  let kept = 0;
  Object.keys(prev).forEach(code => {
    if(used[code] || !hasCount(prev[code].it)) return;
    let target = next.find(c => c.name === prev[code].cat);
    if(!target){
      target = { name: prev[code].cat, type: prev[code].type, items: [] };
      next.push(target);
    }
    target.items.push({ ...prev[code].it, orphan: true });
    kept++;
  });
  categories = next;
  saveState();
  return kept;
}

function readCachedConfig(){
  try{
    const c = JSON.parse(window.localStorage.getItem(CFG_KEY) || 'null');
    return c && Array.isArray(c.categorias) && c.categorias.length ? c : null;
  }catch(e){ return null; }
}

// Al abrir, usa la última configuración descargada mientras llega la de la hoja.
(function(){
  const cached = readCachedConfig();
  if(cached && (Number(cached.version) || 0) >= (INV.versionScript || 1)){
    applyConfig(cached.categorias);
    remotePinRequired = !!cached.pin;
    scriptVersion = Number(cached.version) || 0;
  }
})();

let configLoading = false;
function loadRemoteConfig(manual){
  if(!API){
    setSync('warn', 'Página sin conectar a la hoja de Drive (falta la URL del Apps Script en config.js). Se usa la configuración incluida en la página.');
    if(manual) alert('La página aún no está conectada a la hoja de Google: falta la URL del Apps Script en config.js.');
    return Promise.resolve();
  }
  if(configLoading) return Promise.resolve();
  configLoading = true;
  const btn = document.getElementById('reloadConfig');
  btn.disabled = true;
  setSync('', 'Leyendo configuración de la hoja…');
  return apiGet({action:'config', inventario: INV.id}).then(res => {
    if(!res || !res.ok) throw new Error((res && res.error) || 'respuesta inválida');
    if((res.inventario || 'licores') !== INV.id) throw new Error(`el Apps Script de la hoja aún no tiene la versión con ${INV.nombre.toLowerCase()}`);
    scriptVersion = Number(res.version) || 1;
    if(scriptVersion < (INV.versionScript || 1)){
      const e = new Error('el Apps Script de la hoja necesita actualizarse');
      e.versionVieja = true;
      throw e;
    }
    if(!Array.isArray(res.categorias) || !res.categorias.length) throw new Error(`la pestaña ${INV.hoja} está vacía`);
    remotePinRequired = !!res.pin;
    const kept = applyConfig(res.categorias);
    try{
      window.localStorage.setItem(CFG_KEY, JSON.stringify({ categorias: res.categorias, pin: !!res.pin, version: scriptVersion, at: res.leido || new Date().toISOString() }));
    }catch(e){}
    refreshCatFilterOptions();
    rerender();
    setSync('ok', `Configuración tomada de la hoja: ${res.productos} productos · ${fmtHora(res.leido)}`
      + (kept ? ` · ${kept} producto(s) con conteo ya no están activos en la hoja` : '') + sheetLink());
  }).catch(err => {
    if(err && err.versionVieja){
      // La hoja ya tiene la estructura nueva pero el script no: se usa el catálogo de la página (conserva lo contado).
      applyConfig(DATA);
      refreshCatFilterOptions();
      rerender();
      setSync('err', `No se pudo leer la hoja (el Apps Script de la hoja necesita actualizarse). Se usa la configuración incluida en la página.` + sheetLink());
      if(manual) alert('El Apps Script de la hoja necesita actualizarse. Mientras tanto se usa la configuración incluida en la página.');
      return;
    }
    const c0 = readCachedConfig();
    const cached = c0 && (Number(c0.version) || 0) >= (INV.versionScript || 1) ? c0 : null; // la caché de una versión anterior no se usa
    const why = err && err.name === 'AbortError' ? 'la hoja tardó demasiado en responder' : (err && err.message || err);
    setSync('err', `No se pudo leer la hoja (${esc(why)}). `
      + (cached ? `Se usa la última configuración descargada (${fmtHora(cached.at)}).` : 'Se usa la configuración incluida en la página.')
      + sheetLink());
    if(manual) alert('No se pudo leer la hoja de Drive. Revisa la conexión e intenta de nuevo.');
  }).then(() => { configLoading = false; btn.disabled = false; });
}

// --- Enviar el inventario terminado a la hoja (pestañas Conteos y Envios) ---
const sendBtn = document.getElementById('sendInv');
let sending = false;

function inventoryTotals(){
  let counted = 0, bottles = 0, units = 0;
  categories.forEach(cat => cat.items.forEach(it => {
    if(porConteo(cat)){ if(cat.type === 'unit') units += (it.units || 0); if((it.units||0) > 0) counted++; }
    else { bottles += equivBottles(it); if((it.full||0) > 0 || (it.weightUnits||0) > 0) counted++; }
  }));
  return { counted, bottles, units };
}

function buildItems(){
  const items = [];
  categories.forEach(cat => cat.items.forEach(it => {
    const unit = porConteo(cat);
    items.push({
      categoria: cat.name, codigo: String(it.code), producto: it.name, tipo: unit ? cat.type : 'bottle',
      llenas: it.full || 0, abierta: it.weightUnits || 0, unidades: it.units || 0,
      cantidad: unit ? (it.units || 0) : Math.round(equivBottles(it) * 100) / 100,
      detalle: formatDeltaLog(it.log)
    });
  }));
  return items;
}

function sendId(signature){
  // Si el envío anterior de este mismo conteo se quedó sin respuesta, se reutiliza su id:
  // así la hoja no lo guarda dos veces.
  try{
    const p = JSON.parse(window.localStorage.getItem(PENDING_KEY) || 'null');
    if(p && p.sig === signature && p.id) return p.id;
  }catch(e){}
  const id = 'INV-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  try{ window.localStorage.setItem(PENDING_KEY, JSON.stringify({ id, sig: signature })); }catch(e){}
  return id;
}

sendBtn.addEventListener('click', ()=>{
  if(sending) return;
  if(!API){
    alert('La página aún no está conectada a la hoja de Google. Mientras tanto usa "Exportar Excel".');
    return;
  }
  if(scriptVersion < (INV.versionScript || 1)){
    alert(`El Apps Script de la hoja todavía no está actualizado para esta versión de la página. Mientras tanto usa "Exportar Excel".`);
    return;
  }
  if(!metaIsComplete()){
    alert('Antes de enviar, registra la fecha del inventario y el responsable.');
    openMetaModal(true);
    return;
  }
  const tot = inventoryTotals();
  const resumen = `${tot.counted} productos con conteo · ${fmt(tot.bottles)} botellas` + (hasUnitCats() ? ` · ${tot.units} unidades` : '');
  if(!confirm(`¿Enviar el inventario del ${formatFechaDisplay(meta.fecha)} (${meta.responsable}) a la hoja de Drive?\n\n${resumen}`)) return;

  const items = buildItems();
  const signature = JSON.stringify([meta.fecha, meta.responsable, items.map(i => [i.codigo, i.cantidad])]);
  const id = sendId(signature);
  let pin = '';
  try{ pin = window.sessionStorage.getItem(PIN_KEY) || ''; }catch(e){}
  if(remotePinRequired && !pin){
    const p = prompt('PIN para enviar el inventario:');
    if(p === null) return;
    pin = p.trim();
  }
  doSend({ action:'enviar', inventario: INV.id, id, fecha: meta.fecha, responsable: meta.responsable, modo: countMode === 'tragos' ? `Por ${INV.abierta.plural}` : 'Por peso', items }, pin);
});

function doSend(payload, pin){
  sending = true;
  sendBtn.disabled = true;
  sendBtn.textContent = 'Enviando…';
  let retryPin = null;
  apiPost({ ...payload, pin: pin || '' }).then(res => {
    if(res && res.ok){
      try{ if(pin) window.sessionStorage.setItem(PIN_KEY, pin); }catch(e){}
      try{ window.localStorage.removeItem(PENDING_KEY); }catch(e){}
      setSync('ok', `Inventario de ${INV.nombre.toLowerCase()} enviado a la hoja · ${fmtHora(new Date().toISOString())} · ${esc(payload.id)}` + sheetLink());
      alert(res.repetido ? 'Este conteo ya estaba guardado en la hoja.' : `Inventario de ${INV.nombre.toLowerCase()} enviado a la hoja de Drive.`);
    } else if(res && res.pinRequerido){
      remotePinRequired = true;
      try{ window.sessionStorage.removeItem(PIN_KEY); }catch(e){}
      const p = prompt((res.error || 'PIN requerido.') + ' Escribe el PIN para enviar:');
      if(p !== null && p.trim()) retryPin = p.trim();
    } else {
      alert('No se pudo enviar: ' + ((res && res.error) || 'respuesta inválida.'));
    }
  }).catch(() => {
    alert('Sin conexión: no se pudo enviar. El conteo sigue guardado en este dispositivo; intenta de nuevo cuando tengas internet.');
  }).then(() => {
    sending = false;
    sendBtn.disabled = false;
    sendBtn.textContent = 'Enviar inventario';
    if(retryPin) doSend(payload, retryPin);
  });
}

// --- Modal de datos del conteo (fecha / responsable) ---
const metaInfoEl = document.getElementById('metaInfo');
const metaOverlay = document.getElementById('metaOverlay');
const metaFechaEl = document.getElementById('metaFecha');
const metaResponsableEl = document.getElementById('metaResponsable');
const metaErrorEl = document.getElementById('metaError');
const metaSubmitEl = document.getElementById('metaSubmit');
const metaCancelEl = document.getElementById('metaCancel');

function renderMetaInfo(){
  if(!metaIsComplete()){
    metaInfoEl.innerHTML = '';
    return;
  }
  metaInfoEl.innerHTML = `📅 Fecha: <b>${formatFechaDisplay(meta.fecha)}</b> · 👤 Responsable: <b>${meta.responsable}</b> <button type="button" class="btn-edit-meta" id="metaEditBtn">✎ Editar</button>`;
  document.getElementById('metaEditBtn').addEventListener('click', ()=> openMetaModal(false));
}

function openMetaModal(mandatory){
  metaFechaEl.value = meta.fecha || new Date().toISOString().slice(0,10);
  metaResponsableEl.value = meta.responsable || '';
  metaErrorEl.style.display = 'none';
  metaCancelEl.style.display = mandatory ? 'none' : '';
  metaOverlay.dataset.mandatory = mandatory ? '1' : '0';
  metaOverlay.style.display = 'flex';
}
function closeMetaModal(){
  metaOverlay.style.display = 'none';
}
function metaShowError(msg){
  metaErrorEl.textContent = msg;
  metaErrorEl.style.display = 'block';
}

metaSubmitEl.addEventListener('click', ()=>{
  const fecha = metaFechaEl.value;
  const responsable = metaResponsableEl.value.trim();
  if(!fecha){ metaShowError('Selecciona la fecha del inventario.'); return; }
  if(!responsable){ metaShowError('Escribe el nombre del responsable.'); return; }
  meta.fecha = fecha;
  meta.responsable = responsable;
  saveMeta();
  renderMetaInfo();
  closeMetaModal();
});
metaCancelEl.addEventListener('click', ()=>{
  if(metaOverlay.dataset.mandatory === '1') return;
  closeMetaModal();
});
metaOverlay.addEventListener('click', e=>{
  if(e.target === metaOverlay && metaOverlay.dataset.mandatory !== '1') closeMetaModal();
});

refreshCatFilterOptions();
render('', '');
loadRemoteConfig(false);

if(hadSavedState){
  console.log('Inventario ZONA K: se recuperó el conteo guardado en este dispositivo.');
}

if(metaIsComplete()){
  renderMetaInfo();
} else {
  openMetaModal(true);
}

