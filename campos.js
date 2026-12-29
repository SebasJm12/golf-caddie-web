/* campos.js — catálogo de campos de la nube.
 * Los campos se llenan solos una vez al mes (Edge Function sync-campos,
 * GolfCore). Aquí: 1) se agregan a la lista de este celular sin tocar lo
 * que ya tenía y 2) la tarjeta "Campos" del panel del administrador.
 */
(function (root) {
  'use strict';
  var C = {}, E = null, ultimo = 0, cargando = null;
  var norm = function (t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var url = function (u) { return /^https:\/\/(www\.)?golfcore\.(org|app)\//.test(String(u || '')) ? u : 'https://www.golfcore.org/'; };

  // Mezcla el catálogo con los campos del celular. Nunca cambia el par, las
  // ventajas ni los ratings de un campo que ya estaba (moverían apuestas y
  // el historial). Devuelve true si algo cambió.
  C.applyCatalog = function (courses, rows) {
    var changed = false;
    var set = function (c, k, v) { if (v ? c[k] !== v : c[k] !== undefined) { if (v) c[k] = v; else delete c[k]; changed = true; } };
    (rows || []).forEach(function (r) {
      if (!r || !r.id || !r.name || !Array.isArray(r.par) || r.par.length !== 18 || !Array.isArray(r.vent) || r.vent.length !== 18) return;
      var keys = Object.keys(courses);
      var k = keys.filter(function (x) { return courses[x].cloudId === r.id; })[0] ||
        keys.filter(function (x) { return !courses[x].cloudId && norm(courses[x].name) === norm(r.name); })[0];
      if (!k) {
        if (r.active === false) return;
        k = 'cat_' + r.id;
        courses[k] = { name: r.name, par: r.par.slice(), vent: r.vent.slice(), cloudId: r.id,
          tees: (r.tees || []).map(function (t, i) {
            var o = { id: 'c' + r.id.slice(0, 8) + '_' + i, name: t.name, cr: t.cr == null ? '' : t.cr, slope: t.slope == null ? '' : t.slope, adj: '', src: 'GolfCore' };
            if (Array.isArray(t.yds)) o.yds = t.yds.slice();
            return o;
          }) };
        changed = true;
      }
      var c = courses[k];
      set(c, 'cloudId', r.id);
      set(c, 'hidden', r.active === false);
      set(c, 'city', r.city || '');
      set(c, 'region', r.region || '');
      set(c, 'srcUrl', r.source_slug ? url(r.source_url) : '');
    });
    return changed;
  };

  // Campos que se ofrecen: los ocultos solo salen si son el que está en uso.
  C.visibles = function (courses, enUso) {
    return Object.keys(courses || {}).filter(function (k) { return !courses[k].hidden || k === enUso; }).map(function (k) { return [k, courses[k]]; });
  };
  C.credito = function (c) {
    return c && c.srcUrl ? '<p class="mu gc-credit" style="text-align:center;margin:10px 0;font-size:12px">Datos del campo: <a href="' + esc(url(c.srcUrl)) + '" target="_blank" rel="noopener">GolfCore</a></p>' : '';
  };

  C.load = function (force) {
    if (!E || !E.client || !E.session || !E.profile || E.profile.status !== 'approved' || typeof S === 'undefined') return Promise.resolve(false);
    if (cargando) return cargando;
    if (!force && Date.now() - ultimo < 6 * 3600e3) return Promise.resolve(false);
    cargando = (async function () {
      try {
        var r = await E.client.from('courses').select('id,name,par,vent,tees,city,region,active,source_slug,source_url').order('name');
        if (r.error || !Array.isArray(r.data)) return false; // sin red: se queda lo que había
        ultimo = Date.now();
        if (!C.applyCatalog(S.courses, r.data)) return false;
        try { if (typeof autoTees === 'function') autoTees(); } catch (e) {} // las mesas de la asociación mandan
        try { if (typeof save === 'function') save(); } catch (e) {}
        try {
          if (E._overlayOpen && E._overlayOpen()) { E._pendingLiveReload = true; E._scheduleDeferredLive && E._scheduleDeferredLive(); }
          else if (E._renderLive) E._renderLive();
          else if (typeof render === 'function') render();
        } catch (e) {}
        return true;
      } catch (e) { return false; }
      finally { cargando = null; }
    })();
    return cargando;
  };

  // ------------------------------------------------ panel del administrador
  var llama = async function (body) {
    var r = await E.client.functions.invoke('sync-campos', { body: body });
    if (r.error) {
      var m = '';
      try { m = (await r.error.context.json()).error; } catch (e) {}
      throw new Error(m || 'No se pudo conectar. Inténtalo de nuevo.');
    }
    return r.data;
  };
  var ESTADO = { cambio: 'Cambió: revísalo', revisar: 'Por revisar', pendiente: 'Por bajar', publicado: 'En la app', ya_cargado: 'Ya lo tenían', incompleto: 'Incompleto' };
  var ORDEN = Object.keys(ESTADO);

  C.adminHtml = function (fuentes, run) {
    var n = function (f) { return fuentes.filter(f).length; };
    var tarea = fuentes.filter(function (s) { return s.allowed && s.proposals && s.proposals.length; });
    var otros = fuentes.filter(function (s) { return tarea.indexOf(s) < 0; }).sort(function (a, b) {
      return (b.allowed - a.allowed) || ORDEN.indexOf(a.status) - ORDEN.indexOf(b.status) || String(a.name).localeCompare(String(b.name), 'es');
    });
    var lugar = function (s) { return esc([s.city, s.region].filter(Boolean).join(', ')); };
    var h = '<p class="mu">Se actualizan solos el día 1 de cada mes. Los jugadores solo ven los que están «En la app».</p>' +
      '<p><b>' + n(function (s) { return s.allowed && (s.status === 'publicado' || s.status === 'cambio'); }) + '</b> en la app · <b>' + tarea.length + '</b> por revisar · <b>' +
      n(function (s) { return s.allowed && s.status === 'incompleto'; }) + '</b> incompletos</p>';
    if (run) h += '<p class="mu">' + (run.finished_at ? 'Al día: ' + new Date(run.finished_at).toLocaleDateString('es-MX') : 'Actualización de este mes en proceso') + ' · ' + run.requests + ' consultas usadas este mes</p>' +
      (run.last_error ? '<p class="neg">' + esc(run.last_error) + '</p>' : '');
    h += '<div class="row"><button class="pri" data-gc="sync">Actualizar ahora</button></div><p class="mu" id="gcMsg" role="status"></p>';
    tarea.forEach(function (s) {
      s.proposals.forEach(function (p) {
        h += '<div style="border-top:1px solid var(--bd);padding:10px 0"><b>' + esc(s.name + (p.ruta ? ' – ' + p.ruta : '')) + '</b><div class="mu">' + lugar(s) + '</div><p style="margin:6px 0">' +
          esc(p.tipo === 'cambio' ? 'GolfCore trae datos distintos: ' : 'No se publicó: ') + esc(p.nota) + '.</p><div class="row">' +
          '<button class="pri" data-gc="aceptar" data-slug="' + esc(s.slug) + '" data-ruta="' + esc(p.ruta) + '">' + (p.tipo === 'cambio' ? 'Usar los nuevos' : 'Es otro campo: publicar') + '</button>' +
          '<button data-gc="descartar" data-slug="' + esc(s.slug) + '" data-ruta="' + esc(p.ruta) + '">' + (p.tipo === 'cambio' ? 'Dejar los actuales' : 'Es el mismo: ignorar') + '</button></div></div>';
      });
    });
    h += '<details><summary>Todos los campos (' + fuentes.length + ')</summary>' + otros.map(function (s) {
      return '<div class="row" style="justify-content:space-between;gap:8px;border-top:1px solid var(--bd);padding:8px 0"><span style="flex:1;min-width:0"><b>' + esc(s.name) + '</b><br><span class="mu">' + lugar(s) + ' · ' +
        (s.allowed ? ESTADO[s.status] || '' : 'Oculto') + (s.note ? '. ' + esc(s.note) : '') + '</span></span>' +
        '<button data-gc="permitir" data-slug="' + esc(s.slug) + '" data-si="' + (s.allowed ? '' : '1') + '">' + (s.allowed ? 'Ocultar' : 'Permitir') + '</button></div>';
    }).join('') + '</details>' +
      '<div class="row" style="margin-top:10px"><input class="n" id="gcSlug" placeholder="Enlace del campo en GolfCore" aria-label="Enlace del campo en GolfCore" style="flex:1;min-width:180px"><button data-gc="agregar">Agregar campo</button></div>' +
      '<p class="mu" style="font-size:12px">Datos: <a href="https://www.golfcore.org/" target="_blank" rel="noopener">GolfCore</a></p>';
    return h;
  };

  C.adminCard = async function (el, msg) {
    if (!el || !E || !E.isAdmin) return;
    var r = await Promise.all([
      E.client.from('course_sources').select('*').order('name'),
      E.client.from('course_sync_runs').select('*').order('month', { ascending: false }).limit(1),
    ]);
    if (r[0].error) { el.innerHTML = '<p class="mu">No se pudo cargar la lista de campos.</p>'; return; }
    el.innerHTML = C.adminHtml(r[0].data || [], (r[1].data || [])[0]);
    if (msg) el.querySelector('#gcMsg').textContent = msg;
    el.querySelectorAll('[data-gc]').forEach(function (b) {
      b.onclick = async function () {
        var a = b.dataset.gc, txt = '';
        el.querySelectorAll('[data-gc]').forEach(function (x) { x.disabled = true; });
        el.querySelector('#gcMsg').textContent = 'Un momento…';
        try {
          if (a === 'sync') {
            var d = await llama({ accion: 'sincronizar' });
            txt = d.ocupado ? 'Ya hay una actualización en curso. Espera un par de minutos.' : d.error ? d.error : d.falta ? 'Faltan ' + d.falta + ' por revisar. Vuelve a tocar «Actualizar ahora» en un minuto.' : 'Listo, los campos están al día.';
          } else if (a === 'agregar') {
            await llama({ accion: a, slug: el.querySelector('#gcSlug').value });
            txt = 'Agregado. Toca «Actualizar ahora» para bajarlo.';
          } else {
            await llama({ accion: a, slug: b.dataset.slug, ruta: b.dataset.ruta || '', si: !!b.dataset.si });
            txt = 'Guardado.';
          }
          await C.load(true);
        } catch (e) { txt = e.message; }
        // C.load pudo repintar la pantalla: se busca la tarjeta de nuevo.
        await C.adminCard(document.getElementById('admCampos'), txt);
      };
    });
  };

  C.install = function (edge) {
    E = edge;
    if (!E || C._installed) return;
    C._installed = true;
    var orig = E.refreshSession;
    if (typeof orig === 'function') E.refreshSession = function () {
      var p = orig.apply(this, arguments);
      if (p && typeof p.then === 'function') p.then(function () { C.load(); }, function () {});
      return p;
    };
    var adm = root.vAdmin;
    if (typeof adm === 'function') root.vAdmin = function () {
      adm.apply(this, arguments);
      var v = document.getElementById('v');
      if (!v || !E.isAdmin) return;
      var d = document.createElement('div');
      d.className = 'card';
      d.innerHTML = '<h2>⛳ Campos</h2><div id="admCampos"><p class="mu">Cargando…</p></div>';
      v.appendChild(d);
      C.adminCard(d.querySelector('#admCampos')).catch(function () {});
    };
  };

  root.EDGE18_CAMPOS = C;
  if (typeof module !== 'undefined' && module.exports) module.exports = C;
  if (root.EDGE18) C.install(root.EDGE18);
})(typeof window !== 'undefined' ? window : globalThis);
