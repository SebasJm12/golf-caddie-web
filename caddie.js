// caddie.js — funciones de Golf Caddy sobre 18 EDGE (Fase 4).
//
// Parte pura (se prueba con node, sin navegador):
//   combo27      combinación de dos vueltas de un campo de 27 hoyos con la
//                ventaja renumerada 1-18 (igual que course_combo en SQL).
//   symbol       simbología de un score contra el par (birdie, bogey…).
//   cardTotals   OUT / IN / TOT de una fila de 18 hoyos (sumas parciales).
//   leaderboard  posiciones en bruto o neto contra par, con empates.
//   clampPutts   putts entre 0 y los golpes del hoyo.
//
// Parte de nube (necesita window.EDGE18 de supabase.js): amigos, fotos,
// datos opcionales del perfil e historial. Nunca pide ni muestra correos.
(function (root) {
  'use strict';
  var C = {};

  // ------------------------------------------------------------- puras
  C.combo27 = function (nines, a, b) {
    var holes = [];
    [a, b].forEach(function (n, k) {
      var nine = (nines || [])[n - 1] || {};
      for (var i = 0; i < 9; i++) {
        var v = nine.vent && nine.vent[i];
        holes.push({
          ord: k * 9 + i,
          par: +(nine.par && nine.par[i]) || 4,
          v: (v == null || v === '' || !isFinite(+v)) ? null : +v,
        });
      }
    });
    var ranked = holes.slice().sort(function (x, y) {
      if (x.v == null && y.v == null) return x.ord - y.ord;
      if (x.v == null) return 1;
      if (y.v == null) return -1;
      return x.v - y.v || x.ord - y.ord;
    });
    var vent = Array(18);
    ranked.forEach(function (h, i) { vent[h.ord] = i + 1; });
    return { par: holes.map(function (h) { return h.par; }), vent: vent };
  };
  C.COMBOS = [[1, 2], [2, 3], [3, 1]];

  C.SYMBOLS = {
    ace: { label: 'Hoyo en uno', short: 'HIO' },
    albatross: { label: 'Albatros', short: '−3' },
    eagle: { label: 'Águila', short: '−2' },
    birdie: { label: 'Birdie', short: '−1' },
    par: { label: 'Par', short: 'E' },
    bogey: { label: 'Bogey', short: '+1' },
    double: { label: 'Doble bogey', short: '+2' },
    triple: { label: 'Triple o más', short: '+3' },
  };
  C.symbol = function (gross, par) {
    gross = +gross; par = +par;
    if (!(gross > 0) || !(par > 0)) return null;
    if (gross === 1) return 'ace';
    var d = gross - par;
    if (d <= -3) return 'albatross';
    if (d === -2) return 'eagle';
    if (d === -1) return 'birdie';
    if (d === 0) return 'par';
    if (d === 1) return 'bogey';
    if (d === 2) return 'double';
    return 'triple';
  };

  // Sumas parciales: un hoyo sin score no suma (Golf Caddy muestra el
  // total que va; 18 EDGE solo lo muestra con la vuelta completa).
  // allowZero: para putts (0 putts sí cuenta); en golpes 0 = sin score.
  C.cardTotals = function (arr, allowZero) {
    var part = function (from, to) {
      var s = 0, n = 0;
      for (var i = from; i < to; i++) {
        var v = arr && arr[i];
        if (v != null && v !== '' && isFinite(+v) && (+v > 0 || (allowZero && +v === 0))) { s += +v; n++; }
      }
      return n ? s : null;
    };
    var o = part(0, 9), i = part(9, 18);
    return { out: o, in: i, tot: (o == null && i == null) ? null : (o || 0) + (i || 0) };
  };

  // Golpes de ventaja de un hoyo con el handicap de juego (como gNet de
  // index.html): floor(hcp/18) + 1 si la ventaja del hoyo <= hcp % 18.
  C.strokesOn = function (hcp, vent) {
    var n = Math.max(0, Math.round(+hcp || 0));
    return Math.floor(n / 18) + ((+vent) <= n % 18 ? 1 : 0);
  };

  // entries: [{id, name, scores:[18], hcp}]; par/vent: [18].
  // mode 'gross' | 'net'. Devuelve filas ordenadas con pos ('1', 'T2'…),
  // thru (hoyos jugados), gross, net, toPar (del modo) y toParGross/Net.
  // Quien no ha jugado ningún hoyo va al final sin posición.
  C.leaderboard = function (entries, par, vent, mode) {
    var rows = (entries || []).map(function (e) {
      var thru = 0, gross = 0, net = 0, parPlayed = 0;
      for (var h = 0; h < 18; h++) {
        var g = e.scores && e.scores[h];
        if (!(g > 0)) continue;
        thru++; gross += +g; parPlayed += +par[h];
        net += +g - C.strokesOn(e.hcp, vent[h]);
      }
      return {
        id: e.id, name: e.name, thru: thru,
        gross: thru ? gross : null, net: thru ? net : null,
        toParGross: thru ? gross - parPlayed : null,
        toParNet: thru ? net - parPlayed : null,
      };
    });
    rows.forEach(function (r) { r.toPar = mode === 'net' ? r.toParNet : r.toParGross; });
    rows.sort(function (a, b) {
      if (a.toPar == null && b.toPar == null) return String(a.name).localeCompare(String(b.name));
      if (a.toPar == null) return 1;
      if (b.toPar == null) return -1;
      return a.toPar - b.toPar || b.thru - a.thru || String(a.name).localeCompare(String(b.name));
    });
    rows.forEach(function (r, i) {
      if (r.toPar == null) { r.pos = '—'; return; }
      var first = rows.findIndex(function (x) { return x.toPar === r.toPar; });
      var tied = rows.filter(function (x) { return x.toPar === r.toPar; }).length > 1;
      r.pos = (tied ? 'T' : '') + (first + 1);
    });
    return rows;
  };
  C.fmtToPar = function (n) { return n == null ? '' : n === 0 ? 'E' : (n > 0 ? '+' + n : String(n)); };

  // Números del perfil (función 7, perfil de un amigo). Recibe las rondas
  // archivadas ({date, course_name, holes, gross, par, putts}); promedio,
  // mejor ronda y putts salen solo de rondas de 18 hoyos completas, para
  // no mezclar 9 hoyos con 18.
  C.profileStats = function (rows) {
    rows = (rows || []).filter(function (r) { return r && +r.holes > 0; });
    var full = rows.filter(function (r) { return +r.holes === 18; });
    var best = null;
    full.forEach(function (r) {
      if (!best || +r.gross < +best.gross || (+r.gross === +best.gross && String(r.date) > String(best.date))) best = r;
    });
    var wp = full.filter(function (r) { return r.putts != null; });
    var avg = function (arr, k) { return arr.length ? Math.round(arr.reduce(function (t, r) { return t + (+r[k] || 0); }, 0) / arr.length * 10) / 10 : null; };
    return {
      rounds: rows.length,
      full: full.length,
      avgGross: avg(full, 'gross'),
      avgToPar: full.length ? Math.round(full.reduce(function (t, r) { return t + (+r.gross - +r.par); }, 0) / full.length * 10) / 10 : null,
      best: best ? { gross: +best.gross, toPar: +best.gross - +best.par, date: best.date, course: best.course_name || '' } : null,
      avgPutts: avg(wp, 'putts'),
      last: rows.length ? rows.reduce(function (m, r) { return String(r.date) > String(m) ? r.date : m; }, rows[0].date) : null,
    };
  };

  // Yardas por hoyo (función 8). Se guardan por mesa: tee.yds = 18
  // números o null. Un valor fuera de 30–800 no se guarda (se deja vacío).
  C.YD_MIN = 30; C.YD_MAX = 800;
  C.cleanYard = function (v) {
    if (v == null) return null;
    var t = String(v).trim().replace(/[,\s]/g, '');
    if (t === '' || !/^[0-9]+$/.test(t)) return null;
    var n = +t;
    return n >= C.YD_MIN && n <= C.YD_MAX ? n : null;
  };
  C.yardsArr = function (tee) {
    var a = tee && Array.isArray(tee.yds) ? tee.yds : [];
    var out = [];
    for (var i = 0; i < 18; i++) out.push(C.cleanYard(a[i]));
    return out;
  };
  C.hasYards = function (tee) { return C.yardsArr(tee).some(function (x) { return x != null; }); };

  C.clampPutts = function (putts, gross) {
    if (putts == null || putts === '') return null;
    var p = Math.max(0, Math.round(+putts || 0));
    var g = +gross || 0;
    if (!(g > 0)) return null;
    return Math.min(p, g);
  };

  C.validPhone = function (s) { return s == null || s === '' || /^[0-9]{10}$/.test(String(s).replace(/[\s-]/g, '')); };
  C.validBirthdate = function (s, today) {
    if (s == null || s === '') return true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + 'T00:00:00'), t = today ? new Date(today + 'T00:00:00') : new Date();
    if (isNaN(d) || d.getFullYear() < 1900) return false;
    var adult = new Date(d); adult.setFullYear(d.getFullYear() + 18);
    return adult <= t;
  };

  // ------------------------------------------------ partida rápida
  // Foursomes automáticos (asistente de Golf Caddy): hasta 6 en un solo
  // foursome (como 18 EDGE); con más, grupos parejos de 3 a 4.
  // ids en orden -> {id: número de foursome (1..n)}.
  C.autoFoursomes = function (ids) {
    ids = ids || [];
    var n = ids.length, out = {};
    if (!n) return out;
    var k = n <= 6 ? 1 : Math.ceil(n / 4);
    var base = Math.floor(n / k), extra = n % k, i = 0;
    for (var g = 1; g <= k; g++) {
      var size = base + (g <= extra ? 1 : 0);
      for (var j = 0; j < size; j++) out[ids[i++]] = g;
    }
    return out;
  };
  // Grupos donde ya están todos los elegidos. rows: [{group_id, profile_id}]
  // (group_members que ve este usuario). Devuelve los group_id ordenados del
  // más chico al más grande (el que coincide exacto, primero).
  C.groupsContaining = function (rows, profileIds) {
    var by = {};
    (rows || []).forEach(function (r) {
      if (r.status && r.status !== 'active') return; // salió o lo sacaron
      (by[r.group_id] = by[r.group_id] || {})[r.profile_id] = true;
    });
    var want = (profileIds || []).filter(Boolean);
    return Object.keys(by)
      .filter(function (g) { return want.length && want.every(function (p) { return by[g][p]; }); })
      .sort(function (a, b) { return Object.keys(by[a]).length - Object.keys(by[b]).length || (a < b ? -1 : 1); });
  };
  C.groupSize = function (rows, gid) {
    return (rows || []).filter(function (r) { return r.group_id === gid && (!r.status || r.status === 'active'); }).length;
  };

  // ------------------------------------------------ roles en el grupo
  // Mismas reglas que las funciones group_* de la base (migración
  // 20261221000000_roles_grupo.sql); aquí solo deciden qué botones salen.
  // me: {id, role ('owner'|'admin'|'member'|null), appAdmin, observer}
  // t: fila de group_member_list {profile_id, role, status, is_observer, is_app_admin}
  C.ROLE_LABEL = { owner: 'Dueño', admin: 'Admin', member: 'Miembro' };
  C.memberActions = function (me, t) {
    me = me || {}; t = t || {};
    var out = [];
    var self = !!me.id && t.profile_id === me.id;
    var acts = !!me.appAdmin || (!me.observer && !!me.role);
    var owner = !!me.appAdmin || (acts && me.role === 'owner');
    var mgr = !!me.appAdmin || (acts && (me.role === 'owner' || me.role === 'admin'));
    if (t.status === 'removed') return mgr ? ['readmit'] : [];
    if (t.status && t.status !== 'active') return [];
    if (self) return ['leave'];
    if (owner && t.role !== 'owner' && !t.is_observer) {
      out.push(t.role === 'admin' ? 'demote' : 'promote');
      out.push('owner');
    }
    if (mgr && t.role !== 'owner' && !t.is_app_admin && (me.appAdmin || me.role === 'owner' || t.role === 'member')) out.push('remove');
    return out;
  };

  // ------------------------------------------------------------- nube
  var E = function () { return root.EDGE18 || null; };
  var cli = function () {
    var e = E();
    if (!e || !e.client || !e.session) throw new Error('Inicia sesión para usar esta función.');
    return e.client;
  };
  var rpc = async function (fn, args) {
    var r = await cli().rpc(fn, args || {});
    if (r.error) throw new Error(r.error.message || 'Error en ' + fn);
    return r.data;
  };

  C.searchPeople = function (q) { return rpc('search_people', { p_q: String(q || '') }); };
  C.myFriends = function () { return rpc('my_friends'); };
  C.friendRequest = function (pid) { return rpc('friend_request', { p_to: pid }); };
  C.friendRespond = function (id, accept) { return rpc('friend_respond', { p_id: id, p_accept: !!accept }); };
  C.friendCancel = function (id) { return rpc('friend_cancel', { p_id: id }); };
  C.history = function (limit) { return rpc('my_round_history', { p_limit: limit || 50 }); };
  // Attest (2026-12-29): otro jugador de la misma jugada confirma que el
  // resultado es el real; basta uno. Se confirma con la jugada archivada.
  C.attestRound = function (id) { return rpc('attest_round', { p_round_id: id }); };
  C.pendingAttests = function () { return rpc('my_pending_attests'); };
  C.roundCard = function (id) { return rpc('round_card', { p_round_id: id }); };
  // Porcentaje de mis rondas confirmadas por otro jugador. Solo cuentan las
  // rondas con más de un jugador (jugando solo no hay quién confirme).
  C.attestPct = function (rows) {
    var t = (rows || []).filter(function (r) { return +r.players > 1 && +r.holes > 0; });
    if (!t.length) return null;
    return Math.round(100 * t.filter(function (r) { return !!r.attested_by; }).length / t.length);
  };
  C.friendProfile = async function (pid) { var d = await rpc('friend_profile', { p_other: pid }); return (d && d[0]) || null; };
  C.friendHistory = function (pid, limit) { return rpc('friend_round_history', { p_other: pid, p_limit: limit || 50 }); };
  // Miembros de mis grupos (RLS: solo los grupos que puedo ver).
  C.groupMembers = async function () {
    var r = await cli().from('group_members').select('group_id, profile_id, status');
    if (r.error) throw new Error(r.error.message);
    return r.data || [];
  };

  C.groupMemberList = function (gid) { return rpc('group_member_list', { p_group_id: gid }); };
  C.groupSetRole = function (gid, pid, role) { return rpc('group_set_role', { p_group_id: gid, p_profile_id: pid, p_role: role }); };
  C.groupTransfer = function (gid, pid) { return rpc('group_transfer_owner', { p_group_id: gid, p_profile_id: pid }); };
  C.groupRemove = function (gid, pid) { return rpc('group_remove_member', { p_group_id: gid, p_profile_id: pid }); };
  C.groupReadmit = function (gid, pid) { return rpc('group_readmit', { p_group_id: gid, p_profile_id: pid }); };
  C.groupLeave = function (gid) { return rpc('group_leave', { p_group_id: gid }); };
  // Mi fila en el grupo ({role, status} o null).
  C.myGroupRole = async function (gid) {
    var e = E();
    var r = await cli().from('group_members').select('role, status').eq('group_id', gid).eq('profile_id', e.session.user.id).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    return r.data || null;
  };

  C.myExtra = async function () {
    var e = E();
    var r = await cli().from('profiles').select('phone, birthdate, avatar_path').eq('id', e.session.user.id).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    return r.data || {};
  };
  C.setExtra = function (x) {
    return rpc('set_my_profile_extra', {
      p_phone: x.phone ? String(x.phone).replace(/[\s-]/g, '') : null,
      p_birthdate: x.birthdate || null,
      p_avatar_path: x.avatar_path || null,
    });
  };

  C.photoUrl = function (path) {
    if (!path) return null;
    try { return cli().storage.from('fotos').getPublicUrl(path).data.publicUrl; } catch (e) { return null; }
  };
  // kind 'perfil' (id = mi uid) o 'grupo' (id = uuid del grupo).
  // blob: imagen ya recortada (jpeg). Nombre nuevo cada vez para que la
  // URL pública no quede en caché.
  C.uploadPhoto = async function (kind, id, blob) {
    var path = kind + '/' + id + '/' + Date.now() + '.jpg';
    var up = await cli().storage.from('fotos').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (up.error) throw new Error(up.error.message);
    return path;
  };
  C.removePhoto = async function (path) {
    if (!path) return;
    try { await cli().storage.from('fotos').remove([path]); } catch (e) {}
  };
  C.setProfilePhoto = async function (blob) {
    var e = E(), uid = e.session.user.id;
    var cur = await C.myExtra();
    var path = await C.uploadPhoto('perfil', uid, blob);
    await C.setExtra({ phone: cur.phone, birthdate: cur.birthdate, avatar_path: path });
    if (cur.avatar_path && cur.avatar_path !== path) C.removePhoto(cur.avatar_path);
    return path;
  };
  C.setGroupPhoto = async function (groupUuid, blob) {
    var g = await cli().from('groups').select('avatar_path').eq('id', groupUuid).maybeSingle();
    var path = await C.uploadPhoto('grupo', groupUuid, blob);
    await rpc('set_group_photo', { p_group_id: groupUuid, p_avatar_path: path });
    if (g.data && g.data.avatar_path && g.data.avatar_path !== path) C.removePhoto(g.data.avatar_path);
    return path;
  };
  C.groupPhoto = async function (groupUuid) {
    var g = await cli().from('groups').select('avatar_path, created_by').eq('id', groupUuid).maybeSingle();
    return g.data || null;
  };

  // Imagen del <input type=file> recortada al centro en cuadrado y
  // convertida a jpeg (como el avatar local de 18 EDGE).
  C.squareJpeg = function (file, size) {
    size = size || 384;
    return new Promise(function (resolve, reject) {
      var rd = new FileReader();
      rd.onerror = function () { reject(new Error('No se pudo leer la imagen.')); };
      rd.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('Ese archivo no es una imagen.')); };
        img.onload = function () {
          var c = document.createElement('canvas'); c.width = size; c.height = size;
          var side = Math.min(img.width, img.height);
          c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
          c.toBlob(function (b) { b ? resolve(b) : reject(new Error('No se pudo convertir la imagen.')); }, 'image/jpeg', 0.85);
        };
        img.src = rd.result;
      };
      rd.readAsDataURL(file);
    });
  };

  root.CADDIE = C;
  if (typeof module !== 'undefined' && module.exports) module.exports = C;
})(typeof window !== 'undefined' ? window : globalThis);
