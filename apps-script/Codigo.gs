/**
 * Inventario de Licores ZONA K — Apps Script de la hoja de configuración.
 *
 * Las páginas (GitHub Pages) llaman a este script para:
 *   GET  ?action=config                     → licores: pestaña "Configuracion" (tragos, tara y peso lleno)
 *   GET  ?action=config&inventario=vinos    → vinos: pestaña "Vinos" (copas por botella)
 *   POST {action:"enviar", inventario:...}  → guarda un inventario terminado en "Conteos" y "Envios"
 *
 * INSTALACIÓN (una sola vez):
 * 1. Abre la hoja "Inventario Licores ZONA K - Configuración" en Drive.
 * 2. Extensiones → Apps Script. Borra lo que haya y pega todo este archivo. Guarda.
 * 3. Implementar → Nueva implementación → tipo "Aplicación web".
 *      Ejecutar como: Yo        Quién tiene acceso: Cualquier usuario
 * 4. Autoriza los permisos y copia la URL que termina en /exec.
 * 5. Esa URL va en config.js de la página (API_URL).
 *
 * Si cambias este código más adelante: Implementar → Gestionar implementaciones →
 * editar (lápiz) → Versión: "Nueva versión". Así la URL no cambia.
 */

var VERSION = 2;
var HOJAS_CONFIG = { licores: 'Configuracion', vinos: 'Vinos' };
var NOMBRES_INVENTARIO = { licores: 'Licores', vinos: 'Vinos' };
var HOJA_CONTEOS = 'Conteos';
var HOJA_ENVIOS = 'Envios';
var HOJA_AJUSTES = 'Ajustes';

function doGet(e) {
  var action = String((e && e.parameter && e.parameter.action) || '').toLowerCase();
  try {
    if (action === 'config') return json_(leerConfig_(inventario_(e.parameter.inventario)));
    if (action === 'ping') return json_({ ok: true, version: VERSION, pin: !!pinConteo_() });
    return json_({ ok: false, error: 'Acción desconocida.' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'Datos inválidos.' });
  }
  try {
    if (body.action === 'enviar') return json_(guardarConteo_(body));
    return json_({ ok: false, error: 'Acción desconocida.' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

// ---------------------------------------------------------------- lectura

function leerConfig_(inventario) {
  var nombreHoja = HOJAS_CONFIG[inventario];
  var sh = hoja_(nombreHoja);
  var values = sh.getDataRange().getValues();
  if (values.length < 2) return { ok: true, inventario: inventario, version: VERSION, categorias: [], productos: 0 };
  var col = indices_(values[0], ['Categoria', 'Tipo', 'Codigo', 'Producto', 'Tragos_por_botella', 'Copas_por_botella', 'Tara_g', 'Peso_lleno_g', 'Activo', 'Tragos_por_verificar'], nombreHoja);
  if (col.Tragos_por_botella < 0) col.Tragos_por_botella = col.Copas_por_botella;

  var orden = [], porNombre = {}, vistos = {}, total = 0;
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var codigo = String(row[col.Codigo] == null ? '' : row[col.Codigo]).trim();
    var nombre = String(row[col.Producto] || '').trim();
    var categoria = String(row[col.Categoria] || '').trim();
    if (!codigo || !nombre || !categoria) continue;
    if (col.Activo >= 0 && String(row[col.Activo] || '').trim().toUpperCase() === 'NO') continue;
    if (vistos[codigo]) continue; // código repetido: se usa la primera fila
    vistos[codigo] = true;

    var tipo = col.Tipo >= 0 && String(row[col.Tipo] || '').trim().toLowerCase().indexOf('uni') === 0 ? 'unit' : 'bottle';
    var key = categoria.toUpperCase();
    if (!porNombre[key]) {
      porNombre[key] = { name: categoria, type: tipo, items: [] };
      orden.push(porNombre[key]);
    }
    porNombre[key].items.push({
      code: codigo,
      name: nombre,
      tragos: col.Tragos_por_botella >= 0 ? num_(row[col.Tragos_por_botella]) : 0,
      tare: col.Tara_g >= 0 ? num_(row[col.Tara_g]) : 0,
      fullWeight: col.Peso_lleno_g >= 0 ? num_(row[col.Peso_lleno_g]) : 0,
      assumed: col.Tragos_por_verificar >= 0 && String(row[col.Tragos_por_verificar] || '').trim().toUpperCase() === 'SI'
    });
    total++;
  }
  return { ok: true, inventario: inventario, version: VERSION, categorias: orden, productos: total, pin: !!pinConteo_(), leido: new Date().toISOString() };
}

// ---------------------------------------------------------------- escritura

function guardarConteo_(b) {
  var pin = pinConteo_();
  if (pin && String(b.pin || '').trim() !== pin) {
    return { ok: false, error: b.pin ? 'PIN incorrecto.' : 'PIN requerido.', pinRequerido: true };
  }
  var id = String(b.id || '').trim();
  var responsable = String(b.responsable || '').trim();
  var fecha = String(b.fecha || '').trim();
  var items = Array.isArray(b.items) ? b.items : [];
  var inventario = NOMBRES_INVENTARIO[inventario_(b.inventario)];
  if (!id || !responsable || !fecha) return { ok: false, error: 'Faltan la fecha o el responsable.' };
  if (!items.length) return { ok: false, error: 'El inventario no tiene productos.' };

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var envios = hoja_(HOJA_ENVIOS);
    var last = envios.getLastRow();
    if (last > 1) {
      var ids = envios.getRange(2, 1, last - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (String(ids[i][0]) === id) return { ok: true, id: id, repetido: true };
      }
    }

    var ahora = new Date();
    var filas = items.map(function (it) {
      return [
        id, ahora, fecha, responsable,
        texto_(it.categoria), "'" + texto_(it.codigo), texto_(it.producto),
        it.tipo === 'unit' ? 'Unidad' : 'Botella',
        it.tipo === 'unit' ? '' : num_(it.llenas),
        it.tipo === 'unit' ? '' : num_(it.abierta),
        it.tipo === 'unit' ? num_(it.unidades) : '',
        num_(it.cantidad),
        it.tipo === 'unit' ? 'Unidad' : 'Botella',
        texto_(it.detalle),
        inventario
      ];
    });
    var conteos = hoja_(HOJA_CONTEOS);
    conteos.getRange(conteos.getLastRow() + 1, 1, filas.length, filas[0].length).setValues(filas);

    var contados = 0, botellas = 0, unidades = 0;
    items.forEach(function (it) {
      var c = num_(it.cantidad);
      if (c > 0) contados++;
      if (it.tipo === 'unit') unidades += c; else botellas += c;
    });
    envios.appendRow([id, ahora, fecha, responsable, texto_(b.modo), contados,
      Math.round(botellas * 100) / 100, Math.round(unidades * 100) / 100, inventario]);

    return { ok: true, id: id, filas: filas.length };
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------- utilidades

function inventario_(v) {
  var s = String(v || '').trim().toLowerCase();
  return HOJAS_CONFIG[s] ? s : 'licores';
}

function pinConteo_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(HOJA_AJUSTES);
  if (!sh || sh.getLastRow() < 2) return '';
  var v = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
  for (var i = 0; i < v.length; i++) {
    if (String(v[i][0]).trim().toUpperCase() === 'PIN_CONTEO') return String(v[i][1] == null ? '' : v[i][1]).trim();
  }
  return '';
}

function hoja_(nombre) {
  var sh = SpreadsheetApp.getActive().getSheetByName(nombre);
  if (!sh) throw new Error('No existe la pestaña "' + nombre + '" en la hoja.');
  return sh;
}

function indices_(header, nombres, nombreHoja) {
  var norm = header.map(function (h) { return String(h).trim().toLowerCase(); });
  var out = {};
  nombres.forEach(function (n) { out[n] = norm.indexOf(n.toLowerCase()); });
  ['Categoria', 'Codigo', 'Producto'].forEach(function (n) {
    if (out[n] < 0) throw new Error('Falta la columna "' + n + '" en la pestaña ' + nombreHoja + '.');
  });
  return out;
}

function num_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  var n = parseFloat(String(v == null ? '' : v).trim().replace(',', '.'));
  return isFinite(n) ? n : 0;
}

function texto_(v) {
  var s = String(v == null ? '' : v);
  return /^[=+\-@]/.test(s) ? "'" + s : s; // evita que un texto se lea como fórmula
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
