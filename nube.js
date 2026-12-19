/* nube.js — Fase 2: todo a la nube (docs/FLUJO.md).
 *
 * Lo que 18 EDGE guardaba solo en un celular viaja aquí a Supabase, una
 * fila por campo:
 *   round_state (por jugada): sistema (rayas/presiones), umbrales, 80%,
 *     salida por el 1 o el 10, PCC, mesa de la ronda, doble o nada,
 *     parejas, fivesomes, juegos, rayas manuales y drinks.
 *   group_state (por grupo, permanente): ajuste de ventajas acumulado y su
 *     historial, fondo (aportación, quién aporta, movimientos) y periodos.
 *
 * Mezcla por campo con base de 3 vías: cada celular sube solo las claves
 * que cambió desde lo último que vio; en las demás manda la nube. Así, si
 * dos celulares cambian cosas distintas, ninguno borra lo del otro, y si
 * cambian la misma, gana el último.
 *
 * No toca la sincronización que ya existía en supabase.js (scores,
 * jugadores, cfg compartido, Poya): corre después de ella.
 */
(function (root) {
  'use strict';
  var N = {};

  // ---------------------------------------------------------------- util
  function deepEq(a, b) {
    if (a === b) return true;
    if (a == null || b == null) return a === b;
    if (typeof a !== 'object' || typeof b !== 'object') return a === b;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    var ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) {
      if (ka[i] !== kb[i] || !deepEq(a[ka[i]], b[ka[i]])) return false;
    }
    return true;
  }
  N.deepEq = deepEq;
  var clone = function (v) { return v == null ? v : JSON.parse(JSON.stringify(v)); };
  // Reemplazar el contenido sin cambiar la identidad: las vistas abiertas
  // (Parejas, Fivesomes, Juegos) guardan referencias a estos objetos.
  function fillObj(target, src) {
    Object.keys(target).forEach(function (k) { delete target[k]; });
    Object.keys(src || {}).forEach(function (k) { target[k] = src[k]; });
    return target;
  }
  function fillArr(target, src) {
    target.splice.apply(target, [0, target.length].concat(src || []));
    return target;
  }
  var CFG_KEYS = ['mode', 'pct80', 'pressInd', 'pressTeam', 'start'];
  var BONUS = ['sandy', 'holeout', 'paraguas'];
  var GAMES = ['skins', 'stable', 'bb'];
  var splitLast = function (s) { var i = s.lastIndexOf('.'); return [s.slice(0, i), s.slice(i + 1)]; };
  var idTr = { toCloud: function (x) { return x; }, fromCloud: function (x) { return x; } };

  // Oyeses de parejas: arreglo de 18 (id o '') <-> objeto {hoyo: id}.
  function hoyToCloud(arr, tr) {
    var o = {};
    if (!arr) return o;
    Object.keys(arr).forEach(function (h) { if (arr[h]) o[h] = tr.toCloud(arr[h]); });
    return o;
  }
  function hoyFromCloud(o, tr) {
    var a = Array(18).fill('');
    Object.keys(o || {}).forEach(function (h) { if (+h >= 0 && +h < 18) a[+h] = tr.fromCloud(o[h]); });
    return a;
  }
  function teamsToCloud(teams, tr) {
    return (teams || []).map(function (t) { return { id: t.id, players: (t.players || []).map(tr.toCloud) }; });
  }
  function teamsFromCloud(teams, tr) {
    return (teams || []).map(function (t) { return { id: t.id, players: (t.players || []).map(tr.fromCloud) }; });
  }
  function gameToCloud(k, g, tr) {
    var o = clone(g) || {};
    if (k === 'bb') o.teams = teamsToCloud(g.teams, tr);
    else o.pl = g.pl == null ? null : g.pl.map(tr.toCloud);
    return o;
  }
  function gameFromCloud(k, g, tr) {
    var o = clone(g) || {};
    if (k === 'bb') o.teams = teamsFromCloud(g.teams, tr);
    else o.pl = g.pl == null ? null : g.pl.map(tr.fromCloud);
    return o;
  }

  // ------------------------------------------------- jugada <-> claves
  // ctx.teeNameOf(id) / ctx.teeIdOf(name): la mesa viaja por NOMBRE (el id
  // de mesa es distinto en cada aparato).
  N.flatRound = function (R, tr, ctx) {
    tr = tr || idTr; ctx = ctx || {};
    var o = {};
    if (!R) return o;
    var c = R.cfg || {};
    CFG_KEYS.forEach(function (k) { if (c[k] !== undefined) o['cfg.' + k] = c[k]; });
    if (R.pcc !== undefined && R.pcc !== null && R.pcc !== '') o['cfg.pcc'] = R.pcc;
    if (R.teeId && ctx.teeNameOf) { var tn = ctx.teeNameOf(R.teeId); if (tn) o['cfg.tee'] = tn; }
    Object.keys(R.dobles || {}).forEach(function (k) { if (R.dobles[k]) o['dobles.' + k] = true; });
    if ((R.teams || []).length) o.teams = teamsToCloud(R.teams, tr);
    Object.keys(R.teamBets || {}).forEach(function (k) {
      var v = R.teamBets[k];
      if (v && typeof v === 'object') o['teamBet.' + k] = clone(v);
    });
    Object.keys(R.teamHoyeses || {}).forEach(function (k) {
      var m = hoyToCloud(R.teamHoyeses[k], tr);
      if (Object.keys(m).length) o['teamHoy.' + k] = m;
    });
    Object.keys(R.fivesomes || {}).forEach(function (f) {
      var st = R.fivesomes[f] || {};
      var th = {};
      Object.keys(st.teamHoyeses || {}).forEach(function (k) {
        var m = hoyToCloud(st.teamHoyeses[k], tr);
        if (Object.keys(m).length) th[k] = m;
      });
      o['five.' + f] = { teams: teamsToCloud(st.teams, tr), teamBets: clone(st.teamBets || {}), teamHoyeses: th };
    });
    if (R.games) GAMES.forEach(function (k) { if (R.games[k]) o['game.' + k] = gameToCloud(k, R.games[k], tr); });
    Object.keys(R.bonusFlags || {}).forEach(function (pid) {
      (R.bonusFlags[pid] || []).forEach(function (f, h) {
        if (!f || !BONUS.some(function (b) { return b in f; })) return;
        var v = {};
        BONUS.forEach(function (b) { v[b] = !!f[b]; });
        o['bonus.' + tr.toCloud(pid) + '.' + h] = v;
      });
    });
    Object.keys(R.drinks || {}).forEach(function (pid) {
      var d = R.drinks[pid] || {};
      Object.keys(d).forEach(function (h) {
        if (Array.isArray(d[h]) && d[h].length) o['drinks.' + tr.toCloud(pid) + '.' + h] = d[h].slice();
      });
    });
    return o;
  };

  N.applyRound = function (R, map, tr, ctx) {
    tr = tr || idTr; ctx = ctx || {};
    if (!R) return;
    R.cfg = R.cfg || {};
    CFG_KEYS.forEach(function (k) { if (('cfg.' + k) in map) R.cfg[k] = map['cfg.' + k]; });
    if ('cfg.pcc' in map) R.pcc = map['cfg.pcc'];
    else if (R.pcc !== undefined) delete R.pcc;
    if ('cfg.tee' in map && ctx.teeIdOf) { var tid = ctx.teeIdOf(map['cfg.tee']); if (tid) R.teeId = tid; }
    var dob = {}, tb = {}, th = {}, fv = {}, bonus = {}, drinks = {}, games = {};
    Object.keys(map).forEach(function (key) {
      var v = map[key], i = key.indexOf('.'), pre = i < 0 ? key : key.slice(0, i), rest = i < 0 ? '' : key.slice(i + 1);
      if (pre === 'dobles') dob[rest] = true;
      else if (pre === 'teamBet') tb[rest] = clone(v);
      else if (pre === 'teamHoy') th[rest] = hoyFromCloud(v, tr);
      else if (pre === 'five') {
        var h2 = {};
        Object.keys((v && v.teamHoyeses) || {}).forEach(function (k) { h2[k] = hoyFromCloud(v.teamHoyeses[k], tr); });
        fv[rest] = { teams: teamsFromCloud(v && v.teams, tr), teamBets: clone((v && v.teamBets) || {}), teamHoyeses: h2 };
      } else if (pre === 'game') games[rest] = gameFromCloud(rest, v, tr);
      else if (pre === 'bonus' || pre === 'drinks') {
        var ph = splitLast(rest), pid = tr.fromCloud(ph[0]), h = +ph[1];
        if (pre === 'bonus') {
          bonus[pid] = bonus[pid] || Array(18).fill(null).map(function () { return {}; });
          bonus[pid][h] = clone(v);
        } else {
          drinks[pid] = drinks[pid] || {};
          drinks[pid][h] = (v || []).slice();
        }
      }
    });
    fillObj(R.dobles = R.dobles || {}, dob);
    fillArr(R.teams = R.teams || [], teamsFromCloud(map.teams, tr));
    fillObj(R.teamBets = R.teamBets || {}, tb);
    fillObj(R.teamHoyeses = R.teamHoyeses || {}, th);
    // Fivesomes: se conserva el objeto de cada uno que ya existía.
    R.fivesomes = R.fivesomes || {};
    Object.keys(R.fivesomes).forEach(function (f) { if (!(f in fv)) delete R.fivesomes[f]; });
    Object.keys(fv).forEach(function (f) {
      var cur = R.fivesomes[f];
      if (!cur) { R.fivesomes[f] = fv[f]; return; }
      fillArr(cur.teams = cur.teams || [], fv[f].teams);
      fillObj(cur.teamBets = cur.teamBets || {}, fv[f].teamBets);
      fillObj(cur.teamHoyeses = cur.teamHoyeses || {}, fv[f].teamHoyeses);
    });
    if (Object.keys(games).length) {
      if (!R.games) R.games = ctx.defGames ? ctx.defGames() : {};
      Object.keys(games).forEach(function (k) {
        if (R.games[k]) fillObj(R.games[k], games[k]); else R.games[k] = games[k];
      });
    }
    fillObj(R.bonusFlags = R.bonusFlags || {}, bonus);
    fillObj(R.drinks = R.drinks || {}, drinks);
  };

  // --------------------------------------------------- grupo <-> claves
  N.flatGroup = function (g, tr) {
    tr = tr || idTr;
    var o = {};
    if (!g) return o;
    var R = g.current || {};
    Object.keys(R.adj || {}).forEach(function (k) {
      var v = R.adj[k];
      if (typeof v === 'number' && v) o['adj.' + k] = v;
    });
    (g.adjHist || []).forEach(function (e) { if (e && e.id) o['adjlog.' + e.id] = clone(e); });
    if (g.fundAmt !== undefined && g.fundAmt !== null) o.fundAmt = +g.fundAmt || 0;
    Object.keys(g.fund || {}).forEach(function (pid) { if (g.fund[pid] === false) o['fundOff.' + tr.toCloud(pid)] = true; });
    (g.fundAdj || []).forEach(function (a) {
      if (a && a.id) o['fundmov.' + a.id] = { pid: tr.toCloud(a.pid), date: a.date, amount: +a.amount || 0, note: a.note || '' };
    });
    (Array.isArray(g.periods) ? g.periods : []).forEach(function (p) {
      if (p && p.id) o['period.' + p.id] = { start: p.start, end: p.end, closed: !!p.closed, closedOn: p.closedOn || null };
    });
    return o;
  };

  N.applyGroup = function (g, map, tr) {
    tr = tr || idTr;
    if (!g) return;
    var adj = {}, hist = [], fund = {}, movs = [], periods = [];
    Object.keys(map).forEach(function (key) {
      var v = map[key], i = key.indexOf('.'), pre = i < 0 ? key : key.slice(0, i), rest = i < 0 ? '' : key.slice(i + 1);
      if (pre === 'adj') adj[rest] = v;
      else if (pre === 'adjlog') hist.push(clone(v));
      else if (pre === 'fundOff') fund[tr.fromCloud(rest)] = false;
      else if (pre === 'fundmov') movs.push({ id: rest, pid: tr.fromCloud(v.pid), date: v.date, amount: v.amount, note: v.note || '' });
      else if (pre === 'period') periods.push({ id: rest, start: v.start, end: v.end, closed: !!v.closed, closedOn: v.closedOn || null });
    });
    if (g.current) fillObj(g.current.adj = g.current.adj || {}, adj);
    var byDate = function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')) || String(a.id).localeCompare(String(b.id)); };
    fillArr(g.adjHist = g.adjHist || [], hist.sort(byDate));
    if ('fundAmt' in map) g.fundAmt = map.fundAmt;
    fillObj(g.fund = g.fund || {}, fund);
    fillArr(g.fundAdj = g.fundAdj || [], movs.sort(byDate));
    if (periods.length || Array.isArray(g.periods)) {
      fillArr(g.periods = g.periods || [], periods.sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : 0; }));
    }
  };

  // ------------------------------------------------------ mezcla 3 vías
  // local: lo de este celular. cloud: lo de la nube. base: lo último que
  // este celular vio (null si nunca ha sincronizado esta jugada/grupo).
  // Devuelve merged (la verdad nueva) y up (claves a subir; null = borrar).
  N.merge3 = function (local, cloud, base) {
    var keys = {};
    [local, cloud, base || {}].forEach(function (m) { Object.keys(m).forEach(function (k) { keys[k] = true; }); });
    var merged = {}, up = {};
    Object.keys(keys).forEach(function (k) {
      var hasL = Object.prototype.hasOwnProperty.call(local, k);
      var hasC = Object.prototype.hasOwnProperty.call(cloud, k);
      var changed;
      if (base) {
        var hasB = Object.prototype.hasOwnProperty.call(base, k);
        changed = hasL !== hasB || (hasL && !deepEq(local[k], base[k]));
      } else {
        changed = hasL && !hasC; // sin base: solo aporta lo que la nube no tiene
      }
      if (changed) {
        if (hasL) {
          merged[k] = local[k];
          if (!(hasC && deepEq(local[k], cloud[k]))) up[k] = local[k];
        } else if (hasC) {
          up[k] = null;
        }
      } else if (hasC) {
        merged[k] = cloud[k];
      }
    });
    return { merged: merged, up: up };
  };

  // ------------------------------------------------------- sincronizar
  // Todo lo de abajo necesita el navegador y supabase.js (window.EDGE18).
  var E = null;
  var st = { running: false, again: false, timer: null, channel: null, chKey: null };

  function groupUuidOf(gk) {
    if (!gk) return null;
    if (String(gk).indexOf('sb:') === 0) return String(gk).slice(3);
    try { return E._groupUuidOf ? E._groupUuidOf(gk) : null; } catch (e) { return null; }
  }
  N._trFor = function (gid) {
    var players = function () { return (typeof S !== 'undefined' && S.players) || []; };
    var toCloud = function (lid) {
      if (lid == null || lid === '') return lid;
      var u = null;
      try { u = E && E._playerMapId ? E._playerMapId(lid, gid) : null; } catch (e) {}
      if (!u) {
        var p = players().find(function (x) { return x.id === lid; });
        if (p && p._sbUuidByGroup && p._sbUuidByGroup[gid]) u = p._sbUuidByGroup[gid];
      }
      if (!u && typeof lid === 'string' && lid.indexOf('sb:') === 0) u = lid.slice(3);
      return u || lid;
    };
    var fromCloud = function (cid) {
      if (cid == null || cid === '') return cid;
      var ps = players(), hit = null;
      ps.forEach(function (p) { if (!hit && p.id !== cid && toCloud(p.id) === cid) hit = p.id; });
      if (hit) return hit;
      if (ps.some(function (p) { return p.id === cid; })) return cid;
      if (ps.some(function (p) { return p.id === 'sb:' + cid; })) return 'sb:' + cid;
      return cid;
    };
    return { toCloud: toCloud, fromCloud: fromCloud };
  };
  function roundCtx(R) {
    var course = function () { return (typeof S !== 'undefined' && S.courses && R && S.courses[R.activeCourse]) || null; };
    var norm = function (s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); };
    return {
      teeNameOf: function (id) { var c = course(); var t = c && (c.tees || []).find(function (x) { return x.id === id; }); return t ? t.name : null; },
      teeIdOf: function (name) { var c = course(); var t = c && (c.tees || []).find(function (x) { return norm(x.name) === norm(name); }); return t ? t.id : null; },
      defGames: (typeof defGames === 'function') ? defGames : null,
    };
  }
  function rowsToMap(rows) {
    var m = {};
    (rows || []).forEach(function (r) { if (r.value !== null && r.value !== undefined) m[r.key] = r.value; });
    return m;
  }
  async function syncOne(table, idCol, id, local, base) {
    var res = await E.client.from(table).select('key, value').eq(idCol, id);
    if (res.error) throw res.error;
    var cloud = rowsToMap(res.data);
    var mr = N.merge3(local, cloud, base);
    var keys = Object.keys(mr.up), ok = true;
    if (keys.length) {
      var rows = keys.map(function (k) { var r = { key: k, value: mr.up[k] }; r[idCol] = id; return r; });
      var up = await E.client.from(table).upsert(rows, { onConflict: idCol + ',key' });
      if (up.error) { ok = false; try { console.warn('nube: no se pudo subir ' + table, up.error.message); } catch (e) {} }
    }
    return { merged: mr.merged, ok: ok };
  }

  N.syncNow = async function () {
    if (!E || !E.client || !E.session || !E.profile || E.isObserver || E.profile.status !== 'approved') return;
    if (typeof S === 'undefined' || !S.activeGroup || !S.groups || !S.groups[S.activeGroup]) return;
    if (st.running) { st.again = true; return; }
    st.running = true;
    try {
      do {
        st.again = false;
        var gk = S.activeGroup, g = S.groups[gk], gid = groupUuidOf(gk);
        if (!gid) break;
        var tr = N._trFor(gid), changed = false;
        var R = g.current, rid = R && R._sbRoundId;
        if (rid) {
          var ctx = roundCtx(R);
          var lr = N.flatRound(R, tr, ctx);
          var rr = await syncOne('round_state', 'round_id', rid, lr, R._stBase || null);
          if (S.groups[gk] !== g || g.current !== R) { st.again = true; continue; } // cambió la jugada mientras tanto
          if (!deepEq(lr, rr.merged)) { N.applyRound(R, rr.merged, tr, ctx); changed = true; }
          if (rr.ok) R._stBase = rr.merged;
        }
        var lg = N.flatGroup(g, tr);
        var gr = await syncOne('group_state', 'group_id', gid, lg, g._stBase || null);
        if (S.groups[gk] !== g) { st.again = true; continue; }
        if (!deepEq(lg, gr.merged)) { N.applyGroup(g, gr.merged, tr); changed = true; }
        if (gr.ok) g._stBase = gr.merged;
        N._ensureChannel(rid, gid);
        if (changed) {
          N._applying = true;
          try { if (typeof save === 'function') save(); } finally { N._applying = false; }
          try {
            if (E._overlayOpen && E._overlayOpen()) { E._pendingLiveReload = true; E._scheduleDeferredLive && E._scheduleDeferredLive(); }
            else if (E._renderLive) E._renderLive();
            else if (typeof render === 'function') render();
          } catch (e) {}
        }
      } while (st.again);
    } catch (e) {
      try { console.warn('nube: sync', e && e.message); } catch (x) {}
    } finally {
      st.running = false;
    }
  };
  N.schedule = function (ms) {
    if (st.timer) return;
    st.timer = setTimeout(function () { st.timer = null; N.syncNow(); }, ms == null ? 400 : ms);
  };
  N._ensureChannel = function (rid, gid) {
    var key = (rid || '') + '|' + gid;
    if (st.channel && st.chKey === key) return;
    try { if (st.channel) E.client.removeChannel(st.channel); } catch (e) {}
    st.chKey = key;
    var ch = E.client.channel('state-' + key);
    if (rid) ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: 'round_state', filter: 'round_id=eq.' + rid }, function () { N.schedule(250); });
    ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: 'group_state', filter: 'group_id=eq.' + gid }, function () { N.schedule(250); });
    st.channel = ch.subscribe();
  };

  N.install = function (edge) {
    E = edge;
    if (!E || N._installed) return;
    N._installed = true;
    // Después de cada subida de la jugada, de cada recarga desde la nube
    // y en el refresco de respaldo.
    ['syncCurrentRound', 'loadPlayerSnapshot'].forEach(function (fn) {
      var orig = E[fn];
      if (typeof orig !== 'function') return;
      E[fn] = function () {
        var p = orig.apply(this, arguments);
        var after = function () { N.schedule(); };
        if (p && typeof p.then === 'function') p.then(after, after); else after();
        return p;
      };
    });
    try { setInterval(function () { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') N.schedule(0); }, 15000); } catch (e) {}
  };

  root.EDGE18_NUBE = N;
  if (typeof module !== 'undefined' && module.exports) module.exports = N;
  if (root.EDGE18) N.install(root.EDGE18);
})(typeof window !== 'undefined' ? window : globalThis);
