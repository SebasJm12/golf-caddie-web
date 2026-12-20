/* historial.js — Historial del grupo en la nube.
 *
 * Antes, g.history (rondas archivadas) vivía solo en el celular que
 * archivaba. Aquí cada celular lo arma con group_history() (rounds +
 * round_results + round_archive), traduciendo los ids de jugador del
 * celular que archivó a los de ESTE celular, y lo mezcla con lo local:
 *   - la versión de la nube gana (por cloudId = round_id);
 *   - lo archivado sin red (solo local) se queda, marcado localOnly;
 *   - lo que vino de la nube y ya no está, se quita.
 * Todo lo derivado (Poya histórica, Estadísticas, WHS, invitados, ajustes,
 * última salida) sale de g.history sin cambios: aquí no se calcula dinero.
 */
(function (root) {
  'use strict';
  var H = {};
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var has = function (o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); };
  var clone = function (v) { return v == null ? v : JSON.parse(JSON.stringify(v)); };
  // Campos de trabajo de la sincronización que no sirven en una ronda
  // archivada y solo ocupan espacio en el localStorage de cada celular.
  var JUNK = ['_stBase', '_puttsBase', '_sbSent', '_sbFail', 'poyaLive', '_sbPoyaCfg', '_sbGrpMap', '_sbGrpMapLocal', '_sbRecorders', '_sbPlayingIds', '_sbKey', '_sbFmt', '_sbRoundId'];

  // ------------------------------------------------- traducción de ids
  // ids: id local del celular que archivó -> uuid de players (snapshot.ids).
  // resolve(uuid): uuid -> id local de ESTE celular.
  // Devuelve tr(str): traduce un id suelto, 'sb:<uuid>' o una clave de
  // pareja 'a|b'. Lo demás (uuids de perfil = stablePid, ids de equipo,
  // nombres) se queda igual: ya es el mismo en todos los celulares.
  H.translator = function (ids, resolve) {
    ids = ids || {};
    var one = function (s) {
      if (has(ids, s) && ids[s]) return resolve(ids[s]);
      if (s.indexOf('sb:') === 0 && UUID_RE.test(s.slice(3))) return resolve(s.slice(3));
      return s;
    };
    return function (s) {
      if (typeof s !== 'string' || !s) return s;
      if (s.indexOf('|') > 0) {
        var parts = s.split('|'), out = parts.map(one);
        if (out.join('|') === s) return s;
        // Clave de pareja: mismo orden canónico que pkey/adjKey (x<y).
        if (out.length === 2 && out[1] < out[0]) out.reverse();
        return out.join('|');
      }
      return one(s);
    };
  };
  // Copia profunda traduciendo claves, valores y elementos de listas.
  H.deepTr = function (v, tr) {
    if (Array.isArray(v)) return v.map(function (x) { return H.deepTr(x, tr); });
    if (v && typeof v === 'object') {
      var o = {};
      Object.keys(v).forEach(function (k) { o[tr(k)] = H.deepTr(v[k], tr); });
      return o;
    }
    return typeof v === 'string' ? tr(v) : v;
  };

  // ------------------------------------------- fila de la nube -> entrada
  // row: una fila de group_history(). ctx:
  //   resolve(uuid) -> id local (obligatorio)
  //   courseKeyFor(course) -> clave local del campo o null (opcional)
  //   localPlayer(id) -> jugador local o null (opcional; da profile_id)
  // Devuelve una entrada con la misma forma que arma archiveRound().
  H.entryFromRow = function (row, ctx) {
    ctx = ctx || {};
    var resolve = ctx.resolve || function (u) { return 'sb:' + u; };
    var snapshot = row.snapshot || null;
    var tr = H.translator(snapshot && snapshot.ids, resolve);
    var info = {};
    (row.players || []).forEach(function (p) { info[p.id] = p; });
    var e = {
      id: row.round_id, cloudId: row.round_id, src: 'cloud', date: String(row.date || '').slice(0, 10),
      closedAt: row.closed_at || null, courseName: row.course_name || null,
      totals: {}, poyaTotals: {}, adjLog: [],
    };
    // Total y Poya: los oficiales de round_results (los mismos de Totales).
    (row.totals || []).forEach(function (t) {
      var pid = resolve(t.player_id);
      e.totals[pid] = Number(t.amount) || 0;
      e.poyaTotals[pid] = Number(t.poya_amount) || 0;
    });
    var results = Array.isArray(row.results) ? row.results : null;
    if (results && results.length) {
      e.gains = {}; e.losses = {}; e.poyaGains = {}; e.poyaLosses = {}; e.fund = {};
      var played = {}, anyPlayed = false;
      results.forEach(function (r) {
        var pid = resolve(r.player_id), d = r.detail || {};
        if (!has(e.totals, pid)) { e.totals[pid] = Number(r.amount) || 0; e.poyaTotals[pid] = Number(r.poya_amount) || 0; }
        e.gains[pid] = Number(d.gains) || 0;
        e.losses[pid] = Number(d.losses) || 0;
        e.poyaGains[pid] = Number(d.poyaPrize) || 0;
        e.poyaLosses[pid] = Number(d.poyaEntry) || 0;
        e.fund[pid] = Number(d.fund) || 0;
        if (has(d, 'played')) { played[pid] = !!d.played; anyPlayed = true; }
      });
      if (anyPlayed) e.played = played;
    }
    if (snapshot && snapshot.round) {
      var R = H.deepTr(snapshot.round, tr);
      JUNK.forEach(function (k) { delete R[k]; });
      if (ctx.courseKeyFor && snapshot.course) {
        var ck = ctx.courseKeyFor(snapshot.course, R.activeCourse);
        if (ck) R.activeCourse = ck;
      }
      e.snap = R;
      e.poyaEnabled = !!(R.poya && R.poya.enabled);
      e.tees = H.deepTr(snapshot.tees || {}, tr);
      e.tee = null;
      e.adjLog = clone(snapshot.adjLog || []);
      e.playersSnap = (snapshot.players || []).map(function (p) {
        var uuid = snapshot.ids && snapshot.ids[p.id];
        var id = tr(p.id), lp = ctx.localPlayer ? ctx.localPlayer(id) : null;
        var o = { id: id, name: p.name, username: p.username, hp: p.hp, grp: p.grp, guest: !!p.guest };
        // Para que stablePid (claves de duelos, DQ, Emergencia) coincida al
        // recalcular el detalle del día con este celular.
        var prof = (lp && (lp.profile_id || lp._sbProfileId)) || (uuid && info[uuid] && info[uuid].profile_id) || null;
        if (prof) o._sbProfileId = prof;
        if (uuid) o._sbUuid = uuid;
        if (lp && lp.username && !o.username) o.username = lp.username;
        return o;
      });
      if (!e.played) {
        // Rondas archivadas antes de guardar "played": jugó quien tiene
        // scores o salió por Emergencia/Castigo.
        e.played = {};
        var ex = (R.cfg && R.cfg.exit) || {};
        e.playersSnap.forEach(function (p) {
          var sc = (R.scores || {})[p.id];
          var out = !!(ex[p.id] || (p._sbProfileId && ex[p._sbProfileId]) || (p._sbUuid && ex[p._sbUuid]));
          e.played[p.id] = !!(Array.isArray(sc) && sc.some(function (x) { return +x > 0; })) || out;
        });
      }
    } else {
      // Sin copia del día (ronda anterior a la Fase 3, o el observador):
      // solo total y Poya, sin tarjeta.
      e.poyaEnabled = Object.keys(e.poyaTotals).some(function (k) { return e.poyaTotals[k] !== 0; });
      e.playersSnap = (row.players || []).map(function (p) {
        var id = resolve(p.id), lp = ctx.localPlayer ? ctx.localPlayer(id) : null;
        var o = { id: id, name: (lp && lp.name) || p.name, guest: !!p.guest, hp: lp ? lp.hp : null };
        if (lp && lp.username) o.username = lp.username;
        if (p.profile_id) o._sbProfileId = p.profile_id;
        o._sbUuid = p.id;
        return o;
      });
    }
    return e;
  };

  // ---------------------------------------------------------- mezcla
  // Clave de nube de una entrada local: cloudId (desde esta versión) o el
  // _sbRoundId que trae la copia de la jugada (entradas archivadas antes).
  H.cloudKey = function (h) {
    return (h && (h.cloudId || (h.snap && h.snap._sbRoundId))) || null;
  };
  H.merge = function (local, cloud) {
    local = Array.isArray(local) ? local : [];
    var byId = {}, used = {};
    (cloud || []).forEach(function (c) { byId[c.cloudId] = c; });
    var out = [];
    local.forEach(function (h, i) {
      if (!h) return;
      var k = H.cloudKey(h);
      if (k && byId[k] && !used[k]) {
        // Gana la nube; se conserva el id local (hiLog y el día elegido en
        // Estadísticas apuntan a él).
        var c = Object.assign({}, byId[k], { id: h.id || byId[k].id });
        used[k] = true;
        out.push({ e: c, d: c.date, o: i });
        return;
      }
      if (k && byId[k]) return; // duplicada en este celular
      if (h.src === 'cloud') return; // venía de la nube y ya no está
      var l = Object.assign({}, h, { localOnly: true });
      out.push({ e: l, d: String(h.date || ''), o: i });
    });
    (cloud || []).forEach(function (c, j) {
      if (used[c.cloudId]) return;
      out.push({ e: c, d: c.date, o: local.length + j });
    });
    out.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : a.o - b.o; });
    return out.map(function (x) { return x.e; });
  };
  H.cloudCount = function (hist) {
    return (hist || []).filter(function (h) { return h && h.src === 'cloud'; }).length;
  };

  // ------------------------------------------------------ navegador
  var E = null;
  var st = { busy: {}, again: {}, loaded: {}, timer: null, lastGk: null };
  function groupUuidOf(gk) {
    if (!gk) return null;
    if (String(gk).indexOf('sb:') === 0) return String(gk).slice(3);
    try { return E && E._groupUuidOf ? E._groupUuidOf(gk) : null; } catch (e) { return null; }
  }
  function players() { return (typeof S !== 'undefined' && S.players) || []; }
  H._ctxFor = function (gid) {
    var N = root.EDGE18_NUBE, tr = N && N._trFor ? N._trFor(gid) : null;
    var norm = function (s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); };
    return {
      resolve: function (uuid) {
        var lid = tr ? tr.fromCloud(uuid) : uuid;
        if (lid && lid !== uuid) return lid;
        if (players().some(function (p) { return p.id === uuid; })) return uuid;
        // Jugador que este celular no tiene (p. ej. borrado del grupo): el
        // mismo id que le daría loadPlayerSnapshot, sin volver a darlo de
        // alta; su nombre viaja en playersSnap.
        return 'sb:' + uuid;
      },
      localPlayer: function (id) { return players().find(function (p) { return p.id === id; }) || null; },
      courseKeyFor: function (course, key) {
        var cs = (typeof S !== 'undefined' && S.courses) || {};
        if (key && cs[key] && norm(cs[key].name) === norm(course.name)) return key;
        var hit = Object.keys(cs).filter(function (k) { return norm(cs[k].name) === norm(course.name); })[0];
        return hit || null;
      },
    };
  };
  // Trae el historial de un grupo de la nube y lo mezcla con lo local.
  // Devuelve true si cambió algo.
  H.refresh = async function (gk) {
    if (!E || !E.client || !E.session || !E.profile || E.isObserver) return false;
    if (typeof S === 'undefined' || !S.groups || !S.groups[gk]) return false;
    var gid = groupUuidOf(gk);
    if (!gid) return false;
    if (st.busy[gk]) { st.again[gk] = true; return st.busy[gk]; }
    var run = (async function () {
      var changed = false;
      do {
        st.again[gk] = false;
        var g = S.groups[gk];
        if (!g) break;
        var res = await E.client.rpc('group_history', { p_group_id: gid });
        if (res.error || !Array.isArray(res.data)) { try { console.warn('historial:', res.error && res.error.message); } catch (e) {} break; }
        if (S.groups[gk] !== g) { st.again[gk] = true; continue; }
        var ctx = H._ctxFor(gid);
        var cloud = res.data.map(function (row) { return H.entryFromRow(row, ctx); });
        var merged = H.merge(g.history || [], cloud);
        st.loaded[gk] = true;
        if (JSON.stringify(merged) !== JSON.stringify(g.history || [])) {
          g.history = merged;
          changed = true;
        }
      } while (st.again[gk]);
      if (changed) {
        try { if (typeof save === 'function') save(); } catch (e) {}
        try {
          if (E._overlayOpen && E._overlayOpen()) { E._pendingLiveReload = true; E._scheduleDeferredLive && E._scheduleDeferredLive(); }
          else if (typeof render === 'function') render();
        } catch (e) {}
      }
      return changed;
    })();
    st.busy[gk] = run;
    try { return await run; } catch (e) { try { console.warn('historial:', e && e.message); } catch (x) {} return false; }
    finally { st.busy[gk] = null; }
  };
  // Conteo de cerradas por grupo (refreshClosedCounts, index.html): si la
  // nube tiene otra cantidad de la que ya bajó este celular, o aún no se
  // trae en esta sesión, se refresca ese grupo.
  H.onClosedCounts = function (counts) {
    if (!E || E.isObserver || typeof S === 'undefined' || !S.groups) return;
    Object.keys(S.groups).forEach(function (gk) {
      var u = groupUuidOf(gk);
      if (!u) return;
      var n = counts && counts[u] ? counts[u].n : 0;
      if (!st.loaded[gk] || n !== H.cloudCount(S.groups[gk].history)) H.refresh(gk);
    });
  };
  // Se llama cuando este celular ve que la jugada en curso quedó cerrada
  // (otro la archivó): se baja el historial sin esperar al conteo.
  H.onRoundClosed = function (gk) { if (gk) H.refresh(gk); };
  H.tick = function () {
    if (typeof S === 'undefined' || !S || !S.unlocked) return;
    var gk = S.activeGroup;
    if (gk && (gk !== st.lastGk || !st.loaded[gk])) { st.lastGk = gk; H.refresh(gk); }
    try { if (typeof refreshClosedCounts === 'function') refreshClosedCounts(); } catch (e) {}
  };
  H.install = function (edge) {
    E = edge;
    if (!E || H._installed) return;
    H._installed = true;
    try {
      st.timer = setInterval(function () { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') H.tick(); }, 5000);
      if (st.timer && st.timer.unref) st.timer.unref(); // en Node (pruebas) no detiene la salida
    } catch (e) {}
  };

  root.EDGE18_HIST = H;
  if (typeof module !== 'undefined' && module.exports) module.exports = H;
  if (root.EDGE18) H.install(root.EDGE18);
})(typeof window !== 'undefined' ? window : globalThis);
