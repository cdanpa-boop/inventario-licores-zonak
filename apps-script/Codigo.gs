/**
 * Inventario de Licores ZONA K — Apps Script de la hoja de configuración.
 *
 * La página (GitHub Pages) llama a este script para:
 *   GET  ?action=config   → lee la pestaña "Configuracion" (tragos, tara y peso lleno por botella)
 *   POST {action:"enviar"} → guarda un inventario terminado en "Conteos" y "Envios"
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

var INVENTARIO = 'licores';
var VERSION = 2; // 2: tipo "Litro" (jugos) además de Botella y Unidad
var HOJA_CONFIG = 'Configuracion';
var HOJA_CONTEOS = 'Conteos';
var HOJA_ENVIOS = 'Envios';
var HOJA_AJUSTES = 'Ajustes';

function doGet(e) {
  var action = String((e && e.parameter && e.parameter.action) || '').toLowerCase();
  try {
    if (action === 'config') return json_(leerConfig_());
    if (action === 'ping') return json_({ ok: true, inventario: INVENTARIO, version: VERSION, pin: !!pinConteo_() });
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

function leerConfig_() {
  var sh = hoja_(HOJA_CONFIG);
  var values = sh.getDataRange().getValues();
  if (values.length < 2) return { ok: true, inventario: INVENTARIO, version: VERSION, categorias: [], productos: 0 };
  var col = indices_(values[0], ['Categoria', 'Tipo', 'Codigo', 'Producto', 'Tragos_por_botella', 'Tara_g', 'Peso_lleno_g', 'Activo', 'Tragos_por_verificar']);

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

    var tipoTxt = String(row[col.Tipo] || '').trim().toLowerCase();
    var tipo = tipoTxt.indexOf('uni') === 0 ? 'unit' : (tipoTxt.indexOf('lit') === 0 ? 'liter' : 'bottle');
    var key = categoria.toUpperCase();
    if (!porNombre[key]) {
      porNombre[key] = { name: categoria, type: tipo, items: [] };
      orden.push(porNombre[key]);
    }
    porNombre[key].items.push({
      code: codigo,
      name: nombre,
      tragos: num_(row[col.Tragos_por_botella]),
      tare: num_(row[col.Tara_g]),
      fullWeight: num_(row[col.Peso_lleno_g]),
      assumed: col.Tragos_por_verificar >= 0 && String(row[col.Tragos_por_verificar] || '').trim().toUpperCase() === 'SI'
    });
    total++;
  }
  return { ok: true, inventario: INVENTARIO, version: VERSION, categorias: orden, productos: total, pin: !!pinConteo_(), leido: new Date().toISOString() };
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
    var medida = { unit: 'Unidad', liter: 'Litro' };
    var filas = items.map(function (it) {
      var porConteo = !!medida[it.tipo]; // por unidad o por litro: sin botellas llenas ni abierta
      var unidadMedida = medida[it.tipo] || 'Botella';
      return [
        id, ahora, fecha, responsable,
        texto_(it.categoria), "'" + texto_(it.codigo), texto_(it.producto),
        unidadMedida,
        porConteo ? '' : num_(it.llenas),
        porConteo ? '' : num_(it.abierta),
        porConteo ? num_(it.unidades) : '',
        num_(it.cantidad),
        unidadMedida,
        texto_(it.detalle)
      ];
    });
    var conteos = hoja_(HOJA_CONTEOS);
    conteos.getRange(conteos.getLastRow() + 1, 1, filas.length, filas[0].length).setValues(filas);

    var contados = 0, botellas = 0, unidades = 0;
    items.forEach(function (it) {
      var c = num_(it.cantidad);
      if (c > 0) contados++;
      if (it.tipo === 'unit') unidades += c; else if (it.tipo !== 'liter') botellas += c;
    });
    envios.appendRow([id, ahora, fecha, responsable, texto_(b.modo), contados,
      Math.round(botellas * 100) / 100, Math.round(unidades * 100) / 100]);

    return { ok: true, id: id, filas: filas.length };
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------- utilidades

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

function indices_(header, nombres) {
  var norm = header.map(function (h) { return String(h).trim().toLowerCase(); });
  var out = {};
  nombres.forEach(function (n) { out[n] = norm.indexOf(n.toLowerCase()); });
  ['Categoria', 'Codigo', 'Producto'].forEach(function (n) {
    if (out[n] < 0) throw new Error('Falta la columna "' + n + '" en la pestaña ' + HOJA_CONFIG + '.');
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
