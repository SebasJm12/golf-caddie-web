// 18 EDGE — Integración con Supabase (app/supabase.js)
//
// Se carga ANTES del script principal de la app (index.html) y expone
// window.EDGE18. El juego original (Poya, Drinks, Skins, Stableford,
// Best Ball, Fivesomes, WHS, Tarjetas, Resumen) sigue intacto; esta capa
// solo añade: login real con Supabase Auth, registro con aprobación,
// panel de admin, sincronización de scores a Supabase y Realtime.
//
// REGLAS QUE APLICA ESTA CAPA (además de RLS/triggers en el servidor):
//  * Grupo máx. 6 jugadores (el juego ya lo limita en Hoy; el trigger
//    enforce_group_max_players lo hace cumplir en el servidor).
//  * Un jugador pone como máximo 4 scores por ronda (trigger
//    enforce_recorder_limit; aquí se avisa antes de subir).
//  * Con 5-6 jugadores deben ser al menos 2 registrando (se valida al
//    archivar, en close_round; aquí se muestra el aviso).
//  * Solo aparecen para jugar los jugadores con login autorizado y activo;
//    los invitados solo aparecen si un jugador con cuenta los incluye.
//  * Observador (rol 'observer'): entra aprobado a ver en vivo (snapshot
//    desde Supabase + Realtime), solo lectura. EN VIVO solo ve DOS cosas:
//    la Poya como se va desenvolviendo y las tarjetas (gross y neto por
//    hoyo, sin rayas ni dinero). NUNCA ve las apuestas de los demás
//    (duelos, parejas, Skins, Stableford, Best Ball, Fivesomes, doble o
//    nada, Drinks). AL FINAL de cada ronda, TODOS (incluido el observador)
//    ven los totales: por grupo y acumulados del año, sin detalle por
//    apuesta (migración 0007; ver getFinalTotals y la pestaña Totales).
//    No sincroniza, no archiva, no aparece para jugar y "Mi record" le
//    muestra una tarjeta informativa. El RLS del servidor es la
//    protección real.
//  * Jugador (rol 'player'): al entrar DESCARGA de Supabase los grupos,
//    jugadores y la jugada abierta (loadPlayerSnapshot) y los MEZCLA con
//    lo local (no reemplaza: los grupos/jugadores solo-locales de Paco
//    no se pierden). En vivo, los cambios de la ronda recargan el
//    snapshot (subscribeToRound + _playerReload). Al sincronizar, la
//    membresía del jugador se crea sola (ensurePlayer/ensureMembership):
//    sin membresía no puede ver el grupo ni la jugada (RLS).
//  * Poya en vivo para el observador (migración 0006, decisión de Paco):
//    SOLO el estado de la Poya se sincroniza a Supabase (round_bets
//    kind='poya', vía la RPC upsert_poya_state) para que el observador
//    vea en vivo cómo va. Las demás apuestas (duelos, parejas, Skins,
//    Stableford, Best Ball, Fivesomes, doble o nada) NO se suben a
//    Supabase ni se le muestran: viven solo en el celular de cada jugador
//    y el RLS le impide leer cualquier fila de round_bets que no sea
//    kind='poya' de una ronda abierta.
//  * localStorage (golfbets.v3) queda SOLO como caché offline. La fuente
//    de verdad de scores y totales es Supabase (hole_scores, round_bets,
//    round_results y las vistas v_round_player_totals / v_my_profile).
//  * NO hay día programado por grupo.
//
// MAPEO local <-> Supabase: los ids locales (uid() de 6 caracteres) se
// guardan en localStorage 'edge18.sbmap.v1' junto a su uuid de Supabase.

(function () {
  'use strict';
  var cfg = window.EDGE18_CONFIG || {};
  var MAP_KEY = 'edge18.sbmap.v1';

  function loadMap() { try { return JSON.parse(localStorage.getItem(MAP_KEY)) || {}; } catch (e) { return {}; } }
  function saveMap(m) { if (E && E._cambiando) return; try { localStorage.setItem(MAP_KEY, JSON.stringify(m)); } catch (e) {} }
  var sbmap = loadMap();
  // Fecha de "hoy" LOCAL del aparato (como todayLocal() de index.html, pero
  // esta capa se carga antes y se prueba sola: no puede depender de él).
  // Sin zona horaria fija: la del sistema operativo del teléfono.
  function sbTodayLocal(){var d=new Date();function p(n){return (n<10?'0':'')+n}return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())}
  // Firma de un score (para saber qué cambió desde lo último subido/bajado).
  function sbSig(gross, units, hoy) { return Number(gross) + '|' + (units || 0) + '|' + (hoy == null ? '' : hoy); }
  function mapId(kind, localId) {
    // Ids 'sb:<uuid>': ya vienen de la nube (snapshot del jugador o del
    // observador); el uuid ES el id de Supabase, no hay nada que mapear.
    // Así ensureGroup/ensurePlayer/ensureRound no duplican al sincronizar
    // lo descargado.
    if (typeof localId === 'string' && localId.indexOf('sb:') === 0 &&
        (kind === 'players' || kind === 'groups' || kind === 'rounds')) {
      return localId.slice(3);
    }
    return (sbmap[kind] && sbmap[kind][localId]) || null;
  }
  function setMap(kind, localId, uuid) {
    sbmap[kind] = sbmap[kind] || {};
    sbmap[kind][localId] = uuid;
    saveMap(sbmap);
  }
  function clearMap(kind, localId) {
    // Borrar un mapeo local->nube que apunta a una fila borrada (reseteo
    // total): el siguiente ensure* recrea la fila en vez de insistir con
    // el uuid viejo.
    if (sbmap[kind]) { delete sbmap[kind][localId]; saveMap(sbmap); }
  }

  // ---- Mapeo de jugadores POR GRUPO (falla bloqueante 2026-12-11) -------
  // Una persona tiene UNA fila players por grupo. El mapeo histórico
  // sbmap.players[localId] = uuid era global: al entrar a un grupo nuevo
  // se reutilizaba la fila de Legos y hole_scores era rechazado por RLS
  // (players.group_id != rounds.group_id), presentado como “lo capturó
  // otra persona”. Formato nuevo, compatible con el viejo:
  //   sbmap.players[localId] = { [groupUuid]: playerUuid, __legacy?: uuid }
  // __legacy conserva temporalmente un uuid viejo cuyo grupo aún no se
  // ha podido verificar; nunca se usa para subir a un grupo concreto.
  function playerMapRaw(localId) {
    return (sbmap.players && sbmap.players[localId]) || null;
  }
  function playerMapId(localId, groupUuid) {
    var raw = playerMapRaw(localId);
    if (raw && typeof raw === 'object') {
      if (groupUuid && raw[groupUuid]) return raw[groupUuid];
      if (!groupUuid) {
        var vals = Object.keys(raw).filter(function (k) { return k !== '__legacy'; })
          .map(function (k) { return raw[k]; }).filter(function (v) { return !!v; });
        return vals.length === 1 ? vals[0] : null;
      }
      return null;
    }
    if (typeof raw === 'string' && raw) return groupUuid ? null : raw;
    if (typeof localId === 'string' && localId.indexOf('sb:') === 0) return localId.slice(3);
    return null;
  }
  function setPlayerMap(localId, groupUuid, uuid) {
    if (!localId || !groupUuid || !uuid) return;
    sbmap.players = sbmap.players || {};
    var raw = sbmap.players[localId];
    var next = {};
    if (raw && typeof raw === 'object') {
      Object.keys(raw).forEach(function (k) { next[k] = raw[k]; });
    } else if (typeof raw === 'string' && raw && raw !== uuid) {
      next.__legacy = raw;
    }
    next[groupUuid] = uuid;
    if (next.__legacy === uuid) delete next.__legacy;
    sbmap.players[localId] = next;
    saveMap(sbmap);
  }
  function clearPlayerMap(localId, groupUuid) {
    if (!sbmap.players || !sbmap.players[localId]) return;
    var raw = sbmap.players[localId];
    if (raw && typeof raw === 'object' && groupUuid) {
      delete raw[groupUuid];
      if (!Object.keys(raw).length) delete sbmap.players[localId];
    } else {
      delete sbmap.players[localId];
    }
    saveMap(sbmap);
  }
  function playerMapEntries() {
    var out = [];
    Object.keys(sbmap.players || {}).forEach(function (lid) {
      var raw = sbmap.players[lid];
      if (raw && typeof raw === 'object') {
        Object.keys(raw).forEach(function (gid) {
          if (raw[gid]) out.push({ localId: lid, groupId: gid === '__legacy' ? null : gid, uuid: raw[gid] });
        });
      } else if (typeof raw === 'string' && raw) {
        out.push({ localId: lid, groupId: null, uuid: raw });
      }
    });
    return out;
  }
  function rememberPlayerRow(localPlayer, row, makeCurrent) {
    if (!localPlayer || !row || !row.id || !row.group_id) return row && row.id;
    setPlayerMap(localPlayer.id, row.group_id, row.id);
    localPlayer._sbUuidByGroup = localPlayer._sbUuidByGroup || {};
    localPlayer._sbUuidByGroup[row.group_id] = row.id;
    if (row.profile_id && (!localPlayer.profile_id || localPlayer.profile_id === row.profile_id)) {
      localPlayer.profile_id = row.profile_id;
      localPlayer._sbProfileId = row.profile_id;
    }
    if (makeCurrent !== false) {
      localPlayer._sbUuid = row.id;
      localPlayer._sbGroup = row.group_id;
    } else if (!localPlayer._sbUuid) {
      localPlayer._sbUuid = row.id;
      localPlayer._sbGroup = row.group_id;
    }
    return row.id;
  }
  function playerUuidsKnown(localPlayer) {
    var out = [];
    var add = function (uuid) { if (uuid && out.indexOf(uuid) === -1) out.push(uuid); };
    if (!localPlayer) return out;
    playerMapEntries().forEach(function (e) { if (e.localId === localPlayer.id) add(e.uuid); });
    Object.keys(localPlayer._sbUuidByGroup || {}).forEach(function (gid) { add(localPlayer._sbUuidByGroup[gid]); });
    add(localPlayer._sbUuid);
    if (typeof localPlayer.id === 'string' && localPlayer.id.indexOf('sb:') === 0) add(localPlayer.id.slice(3));
    return out;
  }

  // ---- Cola persistente de scores pendientes (2026-12-11) -----------------
  // Causa reproducida de la pérdida en capturas seguidas: en un grupo
  // representado como 'sb:<uuid>' (p. ej. al entrar por el link), el
  // snapshot REEMPLAZABA g.current con lo descargado. Si el sync aún no
  // subía capturas locales (debounce que se reiniciaba + sync lento),
  // un snapshot/Realtime/respaldo entre capturas borraba esos hoyos en
  // silencio y el siguiente sync ya no tenía nada que subir. La cola
  // vive en su propia clave de localStorage, separada de S: cada captura
  // se anota por grupo/ronda/jugador/hoyo con gross/units/oyeses y solo
  // se borra cuando la nube confirma ese valor exacto (upsert/borrado
  // exitoso o snapshot con la misma firma). El snapshot la reaplica
  // encima de lo descargado; un rechazo RLS la conserva visible.
  var PENDING_KEY = 'edge18.pendingScores.v1';
  function loadPendingScores() {
    try {
      var x = JSON.parse(localStorage.getItem(PENDING_KEY));
      return (x && typeof x === 'object' && !Array.isArray(x)) ? x : {};
    } catch (e) { return {}; }
  }
  var pendingScores = loadPendingScores();
  var pendingStorageOk = true;
  function savePendingScores() {
    if (E && E._cambiando) return true;
    try {
      localStorage.setItem(PENDING_KEY, JSON.stringify(pendingScores));
      pendingStorageOk = true;
      return true;
    } catch (e) {
      pendingStorageOk = false;
      return false;
    }
  }
  function pendingEntries() {
    return Object.keys(pendingScores).map(function (k) {
      var entry = pendingScores[k];
      // La clave del objeto manda: si entry.key quedó distinta en un
      // estado legacy, las purgas borraban otra clave y el pendiente
      // sobrevivía para siempre (punto 12).
      if (entry && entry.key !== k) entry.key = k;
      return entry;
    }).filter(function (x) { return x && x.hole >= 1 && x.hole <= 18; });
  }
  function pendingPlayerMatch(entry, localPlayer) {
    if (!entry || !localPlayer) return false;
    if (entry.profileId && (localPlayer.profile_id === entry.profileId || localPlayer._sbProfileId === entry.profileId)) return true;
    if (entry.playerUuid && playerUuidsKnown(localPlayer).indexOf(entry.playerUuid) !== -1) return true;
    if (entry.localPid && localPlayer.id === entry.localPid) return true;
    return false;
  }
  function findPendingEntry(criteria) {
    var found = null;
    pendingEntries().forEach(function (entry) {
      if (found || entry.hole !== criteria.hole) return;
      var roundMatch;
      if (entry.roundId && criteria.roundId) roundMatch = entry.roundId === criteria.roundId;
      else if (entry.genId || criteria.genId) roundMatch = !!(entry.genId && criteria.genId && entry.genId === criteria.genId);
      else if (criteria.roundId && !entry.roundId) roundMatch = false;
      else roundMatch = ((entry.groupId && criteria.groupId && entry.groupId === criteria.groupId) ||
           (entry.localGroupId && criteria.localGroupId && entry.localGroupId === criteria.localGroupId) ||
           (entry.date && criteria.date && entry.date === criteria.date &&
            (!entry.groupId || !criteria.groupId || entry.groupId === criteria.groupId)));
      if (!roundMatch) return;
      var playerMatch =
        (entry.profileId && criteria.profileId && entry.profileId === criteria.profileId) ||
        (entry.playerUuid && criteria.playerUuid && entry.playerUuid === criteria.playerUuid) ||
        (entry.localPid && criteria.localPid && entry.localPid === criteria.localPid) ||
        (!entry.profileId && !criteria.profileId && entry.name && criteria.name &&
         String(entry.name).toLowerCase() === String(criteria.name).toLowerCase());
      if (playerMatch) found = entry;
    });
    return found;
  }

  // Olvidar el enlace local->nube de una ronda (2026-11-17, jugada
  // nueva en limpio): al archivar, cancelar o "Borrar todo", la ronda
  // actual deja de apuntar a su fila de Supabase (sbmap, clave
  // fecha|grupo) para que la siguiente jugada sincronizada cree una
  // fila NUEVA y no herede el roster anterior. Ademas la fila vieja
  // queda marcada como ignorada (sbmap.ignoredRounds): el snapshot no
  // la vuelve a traer como actual aunque siga abierta en la nube (las
  // rondas viejas abiertas se acumulan; un futuro cambio las cerrara
  // al archivar con closeRoundOnServer). Sin esto, archivar o borrar
  // resucitaba el roster viejo en el siguiente snapshot.
  function clearRoundMap(localRound) {
    if (!localRound) return;
    try {
      var groupUuid = null;
      if (typeof S !== 'undefined' && S.activeGroup) groupUuid = mapId('groups', S.activeGroup);
      var keys = [];
      if (localRound._sbKey) keys.push(localRound._sbKey);
      if (localRound.date && groupUuid) keys.push(localRound.date + '|' + groupUuid);
      keys.forEach(function (k) { clearMap('rounds', k); });
      // clearMap borra del sbmap EN MEMORIA y guarda: la marca de
      // ignorada de abajo se hace sobre ese mismo objeto, asi que el
      // guardado no resucita la entrada borrada.
      if (localRound._sbRoundId) {
        sbmap.ignoredRounds = sbmap.ignoredRounds || {};
        sbmap.ignoredRounds[localRound._sbRoundId] = true;
        saveMap(sbmap);
      }
    } catch (e) {}
  }
  // ¿Sigue existiendo en la nube la fila de este uuid? El mapeo local
  // sobrevive a un borrado en Supabase, así que hay que verificarlo: si
  // no existe, el llamador borra el mapeo y recrea la fila. Solo se
  // devuelve false cuando la consulta responde sin fila; un error de red
  // o de RLS se PROPAGA (no se inventa un "no existe" que duplicaría
  // grupos en el siguiente intento).
  async function cloudExists(table, uuid) {
    var res = await E.client.from(table).select('id').eq('id', uuid).limit(1).maybeSingle();
    if (res.error) throw res.error;
    return !!(res.data && res.data.id);
  }

  function roundIgnored(uuid) {
    return !!(uuid && ((sbmap.ignoredRounds && sbmap.ignoredRounds[uuid]) ||
      (sbmap.deletedRounds && sbmap.deletedRounds[uuid])));
  }
  function markRoundIgnored(uuid) {
    if (!uuid) return;
    sbmap.ignoredRounds = sbmap.ignoredRounds || {};
    if (!sbmap.ignoredRounds[uuid]) { sbmap.ignoredRounds[uuid] = true; saveMap(sbmap); }
  }
  // Lápida persistente de una ronda BORRADA (punto 12, tercer intento
  // 2026-12-11): ignoredRounds se podaba en el snapshot cuando la ronda
  // ya no estaba abierta, así que el aparato olvidaba el borrado y un
  // pendiente viejo se re-enlazaba a la ronda sucesora del mismo
  // grupo/fecha. La lápida guarda grupo/fecha/momento y NO se poda.
  function markRoundDeleted(uuid, groupUuid, date, groupName) {
    if (!uuid && !groupUuid) return;
    sbmap.deletedRounds = sbmap.deletedRounds || {};
    var key = uuid || ('group:' + groupUuid + '|' + (date || ''));
    if (!sbmap.deletedRounds[key]) {
      sbmap.deletedRounds[key] = {
        groupId: groupUuid || null, date: date || null,
        groupName: groupName || null, at: Date.now(),
      };
      // Tope de crecimiento: conservar las 200 lápidas más recientes.
      var keys = Object.keys(sbmap.deletedRounds);
      if (keys.length > 200) {
        keys.sort(function (a, b) {
          return ((sbmap.deletedRounds[a] || {}).at || 0) - ((sbmap.deletedRounds[b] || {}).at || 0);
        });
        keys.slice(0, keys.length - 200).forEach(function (k) { delete sbmap.deletedRounds[k]; });
      }
      saveMap(sbmap);
    }
    if (uuid) markRoundIgnored(uuid);
  }
  function roundDeleted(uuid) {
    return !!(uuid && sbmap.deletedRounds && sbmap.deletedRounds[uuid]);
  }
  function deletedTombstoneFor(groupUuid, date, groupName) {
    var norm = function (x) {
      return String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    };
    var found = null;
    Object.keys(sbmap.deletedRounds || {}).forEach(function (k) {
      var t = sbmap.deletedRounds[k];
      if (!t || typeof t !== 'object') return;
      if (date && t.date && t.date !== date) return;
      if ((groupUuid && t.groupId === groupUuid) ||
          (groupName && t.groupName && norm(t.groupName) === norm(groupName))) {
        if (!found || (t.at || 0) > (found.at || 0)) found = t;
      }
    });
    return found;
  }
  // La clave del pendiente conserva la ronda ORIGINAL de captura
  // (roundId|perfil|hoyo) aunque un sync posterior haya reescrito
  // entry.roundId a la ronda sucesora. Si la clave trae grupo|fecha
  // (captura antes de enlazar), no hay ronda original en la clave.
  function pendingKeyRoundId(entry) {
    if (!entry || !entry.key) return null;
    var parts = String(entry.key).split('|');
    if (parts.length >= 4 && /^\d{4}-\d{2}-\d{2}$/.test(parts[1])) return null;
    return parts[0] || null;
  }
  function pendingErrorClosed(entry) {
    return !!(entry && entry.error &&
      /capturó otra persona|jugada ya está cerrada|ya se archivó/.test(entry.error));
  }
  // Pendiente huérfano de una ronda borrada/cerrada, en cualquier
  // representación: clave de otra ronda, error de cierre sin ronda, o
  // grupo/fecha con lápida anterior a su última actualización. Un
  // pendiente legítimo de la ronda vigente (clave = su ronda, sin
  // error de cierre, capturado después de creada) no es huérfano.
  function pendingIsOrphan(entry) {
    if (!entry) return false;
    var keyRound = pendingKeyRoundId(entry);
    if (keyRound && roundIgnored(keyRound)) return true;
    if (entry.roundId && roundDeleted(entry.roundId)) return true;
    if (keyRound && entry.roundId && keyRound !== entry.roundId) return true;
    if (!entry.roundId && pendingErrorClosed(entry)) return true;
    var tomb = deletedTombstoneFor(entry.groupId || null, entry.date || null, entry.groupName || null);
    if (tomb && pendingErrorClosed(entry) &&
        (!entry.updatedAt || entry.updatedAt <= (tomb.at || 0) + 120000)) return true;
    return false;
  }
  function purgeOrphanPendings() {
    var n = 0;
    pendingEntries().forEach(function (entry) {
      if (pendingIsOrphan(entry)) { delete pendingScores[entry.key]; n++; }
    });
    if (n) { savePendingScores(); try { E._updatePendingPill(); } catch (e) {} }
    return n;
  }
  // Borrar jugada para todos (punto 12, 2026-12-11, Paco): los pendientes
  // de la ronda borrada se descartan CON la ronda; nunca reintentan
  // contra la jugada nueva del mismo día. Incluye pendientes viejos sin
  // roundId del mismo grupo y fecha (capturados antes de sincronizar).
  function purgePendingForRound(roundId, groupUuid, localGroupId, date, groupName) {
    var n = 0;
    var norm = function (x) {
      return String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    };
    pendingEntries().forEach(function (entry) {
      var hit = false;
      var keyRound = pendingKeyRoundId(entry);
      if (roundId && (entry.roundId === roundId || keyRound === roundId)) hit = true;
      // Re-enlazado a la sucesora: la clave sigue siendo la ronda
      // borrada o el error es de cierre y el grupo/fecha coinciden.
      else if (pendingErrorClosed(entry) && (!date || !entry.date || entry.date === date) &&
        ((groupUuid && (entry.groupId === groupUuid || entry.localGroupId === 'sb:' + groupUuid)) ||
         (localGroupId && entry.localGroupId === localGroupId) ||
         (groupName && entry.groupName && norm(entry.groupName) === norm(groupName))) &&
        (!keyRound || keyRound !== entry.roundId)) hit = true;
      else if (!entry.roundId && (!date || !entry.date || entry.date === date) &&
        ((groupUuid && (entry.groupId === groupUuid || entry.localGroupId === 'sb:' + groupUuid)) ||
         (localGroupId && (entry.localGroupId === localGroupId ||
           (groupUuid && localGroupId === 'sb:' + groupUuid && entry.localGroupId === localGroupId))) ||
         (groupName && entry.groupName && norm(entry.groupName) === norm(groupName)))) hit = true;
      if (hit) { delete pendingScores[entry.key]; n++; }
    });
    if (n) savePendingScores();
    return n;
  }
  // La ronda que este aparato traía como actual fue BORRADA en la nube
  // (otro aparato tocó "Borrar jugada"): se arranca en cero, todo
  // apagado, sin jugadores ni pendientes de la anterior. Nunca se
  // recrea la fila con la config/scores viejos.
  function resetDeletedRound(gk, oldRound, courseKeys) {
    var g = (typeof S !== 'undefined' && S.groups) ? S.groups[gk] : null;
    if (!g || !oldRound) return false;
    var groupUuid = null;
    try { groupUuid = mapId('groups', gk); } catch (e) {}
    markRoundDeleted(oldRound._sbRoundId || null, groupUuid, oldRound.date || null, g.name || null);
    purgePendingForRound(oldRound._sbRoundId || null, groupUuid, gk, oldRound.date || null, g.name || null);
    purgeOrphanPendings();
    // La misma jugada puede vivir en dos representaciones del grupo
    // (local y 'sb:<uuid>'): resetear solo una dejaba la otra con
    // scores/_sbFail viejos, y _adoptFailedLocalScores re-adoptaba el
    // pendiente borrado en el mismo snapshot (iPhone 2026-12-11 20:29).
    try {
      var normName = function (x) {
        return String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      };
      Object.keys(S.groups || {}).forEach(function (k2) {
        if (k2 === gk) return;
        var g2 = S.groups[k2];
        if (!g2 || !g2.current) return;
        var uuid2 = null;
        try { uuid2 = mapId('groups', k2); } catch (e) {}
        var sameGroup = (groupUuid && uuid2 === groupUuid) ||
          (g.name && g2.name && normName(g.name) === normName(g2.name) &&
           (!g2.current._sbRoundId || g2.current._sbRoundId === oldRound._sbRoundId ||
            roundDeleted(g2.current._sbRoundId)));
        if (!sameGroup) return;
        markRoundDeleted(g2.current._sbRoundId || null, uuid2 || groupUuid,
          g2.current.date || oldRound.date || null, g2.name || g.name || null);
        purgePendingForRound(g2.current._sbRoundId || null, uuid2 || groupUuid, k2,
          g2.current.date || oldRound.date || null, g2.name || g.name || null);
        var fresh2 = null;
        try { if (typeof freshRound === 'function') fresh2 = freshRound(g2.current.activeCourse); } catch (e) {}
        if (!fresh2 && typeof E !== 'undefined' && typeof E._emptyCloudCurrent === 'function') {
          fresh2 = E._emptyCloudCurrent(courseKeys || Object.keys(S.courses || {}));
          fresh2.activeCourse = g2.current.activeCourse || fresh2.activeCourse;
        }
        if (fresh2) g2.current = fresh2;
      });
    } catch (e) {}
    try {
      if (typeof E !== 'undefined' && typeof E._clearEntryModesForGroup === 'function') {
        E._clearEntryModesForGroup(gk);
      }
    } catch (e) {}
    try { if (typeof clearAmtDrafts === 'function' && S.activeGroup === gk) clearAmtDrafts(); } catch (e) {}
    var fresh = null;
    try { if (typeof freshRound === 'function') fresh = freshRound(oldRound.activeCourse); } catch (e) {}
    if (!fresh && typeof E !== 'undefined' && typeof E._emptyCloudCurrent === 'function') {
      fresh = E._emptyCloudCurrent(courseKeys || Object.keys((typeof S !== 'undefined' && S.courses) || {}));
      fresh.activeCourse = oldRound.activeCourse || fresh.activeCourse;
    }
    if (!fresh) return false;
    g.current = fresh;
    try { if (typeof E !== 'undefined') E._setSyncErrors([]); } catch (e) {}
    return true;
  }
  // Al cambiar de fila de ronda, las firmas/listas "ya vistas" de la fila
  // anterior no sirven: si se conservaran, los scores no se re-subirían a
  // la ronda nueva/reenlazada y _writePlayingIds podría quitar elegidos
  // de una jugada viva usando la lista vieja. Se conservan los recorders
  // conocidos para no apropiarse de scores capturados por otra persona.
  function resetRoundSyncBaselines(localRound) {
    if (!localRound) return;
    localRound._sbPlayingIds = null;
    localRound._sbGrpMap = null;
    localRound._sbGrpMapLocal = {};
    localRound._sbSent = {};
    localRound._sbFail = {};
    // Sin línea base de casillas/Poya, el merge 'up' haría ganar lo local
    // y podría pisar una jugada viva de otro aparato. Al poner la línea
    // base en lo local actual, manda la nube si ya trae valores; si la
    // ronda es nueva/sin payload, lo local se sube igual.
    try {
      localRound._sbFmt = E._fmtOf(Object.assign({}, localRound.cfg || {}, {
        teeMap: localRound.teeMap || {}, bets: localRound.bets || {},
        adj: localRound.adj || {}, adjOn: localRound.adjOn || {},
        poyaHoyeses: localRound.poyaHoyeses || {},
      }));
    } catch (e) { localRound._sbFmt = null; }
    try { localRound._sbPoyaCfg = E._poyaCfgOf(localRound.poya || null); }
    catch (e) { localRound._sbPoyaCfg = null; }
  }
  function unlinkRound(localRound, uuid, markIgnored) {
    if (!localRound) return;
    if (localRound._sbKey) clearMap('rounds', localRound._sbKey);
    Object.keys(sbmap.rounds || {}).forEach(function (k) {
      if (sbmap.rounds[k] === uuid) clearMap('rounds', k);
    });
    if (markIgnored) markRoundIgnored(uuid);
    if (localRound._sbRoundId === uuid) localRound._sbRoundId = null;
    localRound._sbKey = null;
    localRound._sbCreatedBy = null;
    resetRoundSyncBaselines(localRound);
  }
  function linkRound(localRound, row, groupUuid) {
    if (!localRound || !row || !row.id) return null;
    if (localRound._sbRoundId && localRound._sbRoundId !== row.id) resetRoundSyncBaselines(localRound);
    localRound._sbRoundId = row.id;
    localRound._sbKey = (row.date || localRound.date) + '|' + groupUuid;
    localRound._sbCreatedBy = row.created_by || localRound._sbCreatedBy || null;
    setMap('rounds', localRound._sbKey, row.id);
    return row.id;
  }
  async function fetchRoundRow(uuid) {
    var res = await E.client.from('rounds')
      .select('id, group_id, date, status, created_by, created_at')
      .eq('id', uuid).limit(1).maybeSingle();
    if (res.error) throw res.error;
    return res.data || null;
  }
  function roundRowUsable(row, groupUuid, localRound) {
    if (!row || !row.id || roundIgnored(row.id)) return false;
    if (row.group_id && String(row.group_id) !== String(groupUuid)) return false;
    // La fecha local puede haber rodado a hoy al reabrir la app o venir
    // de un link de ayer: eso solo no invalida un enlace vivo del grupo.
    if (row.status && row.status !== 'open') return false;
    return true;
  }
  // ---- UNA ronda activa inequívoca por grupo/fecha (puntos 12/13) ------
  // La tabla rounds no tiene unique (group_id,date) para abiertas, así
  // que dos aparatos podían crear sucesoras distintas y cada snapshot
  // elegía "la más reciente" sin mirar scores: una ronda vieja con
  // scores y otra nueva vacía se mezclaban por roster/pendientes. Cada
  // ronda nueva lleva cfg._gen {id,at,reset?,cleanup?}. Borrar jugada y
  // la limpieza de Prueba crean una sucesora reset vacía: esa generación
  // manda sobre cualquier ronda anterior del mismo grupo/fecha, aunque
  // la anterior siga abierta y con scores. Sin reset, manda la ronda
  // con más scores (la jugada real), luego roster, fecha de creación e
  // id: el mismo resultado en todos los aparatos con los mismos datos.
  function roundGenOf(rowOrCfg) {
    var cfg = rowOrCfg && rowOrCfg.cfg ? rowOrCfg.cfg : rowOrCfg;
    var gen = cfg && cfg._gen;
    return (gen && typeof gen === 'object') ? gen : null;
  }
  function newRoundGen(kind) {
    var gen = {
      id: 'gen-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10),
      at: Date.now(),
    };
    if (kind === 'reset') gen.reset = true;
    if (kind === 'cleanup') { gen.reset = true; gen.cleanup = 'p12-2026-12-11-v2'; }
    return gen;
  }
  function roundGenAt(row) {
    var gen = roundGenOf(row);
    return gen ? (+gen.at || 0) : 0;
  }
  function roundIsReset(row) {
    var gen = roundGenOf(row);
    return !!(gen && (gen.reset || gen.cleanup));
  }
  function roundScoreCounts(scores) {
    var counts = {};
    (scores || []).forEach(function (s) {
      if (s && s.round_id && s.gross != null) counts[s.round_id] = (counts[s.round_id] || 0) + 1;
    });
    return counts;
  }
  function canonicalRound(rows, scores) {
    var list = (rows || []).filter(function (r) { return r && r.id; }).slice();
    if (!list.length) return null;
    var counts = roundScoreCounts(scores);
    list.sort(function (a, b) {
      var ar = roundIsReset(a), br = roundIsReset(b);
      if (ar !== br) return ar ? -1 : 1;
      if (ar && br) {
        var ag = roundGenOf(a), bg = roundGenOf(b);
        var bothCleanup = !!(ag && bg && ag.cleanup && bg.cleanup);
        if (bothCleanup && (counts[a.id] || 0) !== (counts[b.id] || 0)) {
          return (counts[b.id] || 0) - (counts[a.id] || 0);
        }
        if (roundGenAt(a) !== roundGenAt(b)) return roundGenAt(b) - roundGenAt(a);
      } else {
        if ((counts[a.id] || 0) !== (counts[b.id] || 0)) return (counts[b.id] || 0) - (counts[a.id] || 0);
        var ap = (a.cfg && Array.isArray(a.cfg.playingIds)) ? a.cfg.playingIds.length : 0;
        var bp = (b.cfg && Array.isArray(b.cfg.playingIds)) ? b.cfg.playingIds.length : 0;
        if (ap !== bp) return bp - ap;
      }
      var ac = String(a.created_at || ''), bc = String(b.created_at || '');
      if (ac !== bc) return ac < bc ? 1 : -1;
      return String(a.id) < String(b.id) ? 1 : -1;
    });
    return list[0];
  }
  function canonicalRoundsByGroupDate(rows, scores) {
    var byKey = {};
    (rows || []).forEach(function (r) {
      if (!r || !r.id) return;
      var key = r.group_id + '|' + r.date;
      (byKey[key] = byKey[key] || []).push(r);
    });
    var out = {};
    Object.keys(byKey).forEach(function (key) { out[key] = canonicalRound(byKey[key], scores); });
    return out;
  }
  function localRoundHasScores(localRound) {
    return !!(localRound && Object.keys(localRound.scores || {}).some(function (k) {
      var arr = localRound.scores[k];
      return Array.isArray(arr) && arr.some(function (x) { return x != null && x !== '' && x !== 0; });
    }));
  }
  function localRoundHasData(localRound) {
    return !!((localRound && localRound.playing && localRound.playing.length) || localRoundHasScores(localRound));
  }
  async function fetchOpenRounds(groupUuid, date) {
    var q = E.client.from('rounds')
      .select('id, group_id, date, status, created_by, created_at, cfg')
      .eq('group_id', groupUuid).eq('status', 'open');
    if (date) q = q.eq('date', date);
    var res = await q;
    if (res.error) throw res.error;
    return res.data || [];
  }
  async function fetchRoundScores(roundIds) {
    if (!roundIds || !roundIds.length) return [];
    var res = await E.client.from('hole_scores')
      .select('round_id, player_id, hole, gross, units, hoyeses, recorder_profile_id')
      .in('round_id', roundIds);
    if (res.error) throw res.error;
    return res.data || [];
  }
  async function findOpenRound(groupUuid, localRound) {
    var rows = await fetchOpenRounds(groupUuid, localRound.date);
    rows = rows.filter(function (row) { return roundRowUsable(row, groupUuid, localRound); });
    var scores = rows.length > 1 ? await fetchRoundScores(rows.map(function (r) { return r.id; })) : [];
    return canonicalRound(rows, scores);
  }

  var client = null;
  // Seguridad (2026-12-31): lo que otros jugadores escriben en la nube se pinta
  // en pantalla. Ningún texto que baje puede traer < > ni comillas dobles: se
  // cambian por signos parecidos, así nunca se vuelve código de la página.
  var SIGNOS = { '<': '\u2039', '>': '\u203A', '"': '\u201D' };
  function sinCodigo(v) {
    if (typeof v === 'string') return v.replace(/[<>"]/g, function (c) { return SIGNOS[c]; });
    if (Array.isArray(v)) return v.map(sinCodigo);
    if (v && typeof v === 'object') {
      var o = {};
      Object.keys(v).forEach(function (k) { if (k !== '__proto__') o[sinCodigo(k)] = sinCodigo(v[k]); });
      return o;
    }
    return v;
  }
  // Los nombres locales llevan los mismos signos que lo que baja de la nube: si
  // no, "Memo" local y el de la nube parecían dos personas y se duplicaba.
  function limpiaLocal(s) {
    if (!s) return;
    var campo = function (o, k) { if (o && typeof o[k] === 'string' && /[<>"]/.test(o[k])) o[k] = sinCodigo(o[k]); };
    (Array.isArray(s.players) ? s.players : []).forEach(function (p) { campo(p, 'name'); campo(p, 'nombre'); campo(p, 'username'); });
    Object.keys(s.groups || {}).forEach(function (k) { campo(s.groups[k], 'name'); });
    Object.keys(s.courses || {}).forEach(function (k) {
      var c = s.courses[k]; campo(c, 'name');
      ((c && Array.isArray(c.tees)) ? c.tees : []).forEach(function (t) { campo(t, 'name'); });
    });
  }
  function fetchLimpio(url, opts) {
    return fetch(url, opts).then(function (res) {
      var u = String((url && url.url) || url);
      if (u.indexOf('/rest/v1/') === -1 || res.status === 204 || res.status === 304 || !/json/.test(res.headers.get('content-type') || '')) return res;
      return res.text().then(function (t) {
        if (/[<>]|\\"|\\u00(3[ce]|22)/i.test(t)) { try { t = JSON.stringify(sinCodigo(JSON.parse(t))); } catch (e) {} }
        return new Response(t, { status: res.status, statusText: res.statusText, headers: res.headers });
      });
    });
  }

  if (cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && cfg.SUPABASE_URL.indexOf('TU_') !== 0) {
    // Fase 3: la sesión vive en localStorage (antes sessionStorage, que la
    // cerraba cada vez que se cerraba la app).
    var _ss = null;
    try { if (typeof window !== 'undefined' && window.localStorage) _ss = window.localStorage; } catch (e) {}
    client = _ss
      ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { auth: { storage: _ss }, global: { fetch: fetchLimpio } })
      : window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { global: { fetch: fetchLimpio } });
  }

  var E = {
    client: client,
    configured: !!client,
    session: null,
    profile: null,          // fila de public.profiles del usuario actual
    isAdmin: false,
    isObserver: false,      // solo lectura: rol 'observer' del perfil O modo observador de la sesión (al entrar al grupo, por jugada)
    _profileObserver: false, // rol 'observer' del perfil (observador fijo; el de la sesión es entryMode)
    entryMode: null,        // 'player' | 'observer' | null: elección al entrar al grupo, por jugada (Paco 2026-11-20)
    entryModeByRound: {},   // roundKey -> 'player' | 'observer' (persistente, solo en este aparato)
    obsChannel: null,       // canal Realtime del observador (todas las rondas)
    _obsLoading: false,
    _obsTimer: null,
    _plLoading: false,      // carga del snapshot del jugador en curso
    _plPending: false,      // llegó otra recarga mientras cargaba: no se pierde, se repite al terminar
    _plPromise: null,
    _obsPending: false,
    _obsPromise: null,
    _playerTimer: null,     // debounce de recarga del snapshot del jugador
    _reloadRetry: 0,        // reintentos de recarga tras error (con tope)
    _pendingLiveReload: false, // actualización en vivo diferida por modal abierto
    _pendingLiveRender: false,
    _deferredTimer: null,
    _channelRoundId: null,  // ronda a la que apunta el canal Realtime actual
    _channelState: null,    // 'joining' | 'subscribed' | 'error'
    _subscribeSeq: 0,
    _subscribingFor: null,
    _subscribePromise: null,
    _resubscribeTimer: null,
    _resubscribeDelay: 3000,
    _sinCodigo: sinCodigo,
    _limpiaLocal: limpiaLocal,
    _fetchLimpio: fetchLimpio,
    _refSeq: 0,             // cada revisión de la sesión anula a las anteriores
    _refP: null,
    _sinRed: false,         // dentro con el último perfil conocido, sin poder revisarlo
    _cambiando: false,      // cambio de cuenta en este aparato: nadie guarda nada
    _playerSnapshotOn: false, // true cuando el jugador ya descargó de la nube
    _deepLinkDone: false, // link de la jugada (?g=&r=) ya intentado en esta carga
    allowedProfileIds: null, // profile_ids aprobados del directorio (para isPlayerAllowed)
    channel: null,
    _syncTimer: null,
    _pendingRetryArmed: true, // al reabrir/actualizar, los pendientes rechazados se reintentan una vez
    _pendingRetryNow: false,  // reintento manual (tocar el aviso): ignora el congelamiento _sbFail
    _refreshStarted: false, // refresco automático cada 60 s (2026-11-18)
  };
  window.EDGE18 = E;

  E.clearRoundMap = clearRoundMap; // jugada nueva en limpio (2026-11-17)
  E._purgePendingForRound = purgePendingForRound;
  E._purgeOrphanPendings = purgeOrphanPendings;
  E._pendingIsOrphan = pendingIsOrphan;
  E._markRoundDeleted = markRoundDeleted;
  E._resetDeletedRound = resetDeletedRound;
  E._roundIgnored = roundIgnored;
  E._playerMapId = function (lid, groupUuid) { return playerMapId(lid, groupUuid); }; // lo usa nube.js
  E._groupUuidOf = function (gk) { try { return mapId('groups', gk); } catch (e) { return null; } };
  E._roundGenOf = roundGenOf;
  E._newRoundGen = newRoundGen;
  E._canonicalRound = canonicalRound;
  E._canonicalRoundsByGroupDate = canonicalRoundsByGroupDate;

  // ---- Modo de entrada: Jugador / Observador por jugada (Paco 2026-11-20)
  // Al entrar al grupo con jugada, cada quien elige si juega o solo
  // observa, cada vez que haya jugada. La elección es por ronda (roundKey)
  // y vive solo en este aparato (no viaja a la nube: cada quien elige en
  // su propio celular). El observador de la sesión usa el snapshot del
  // jugador (no el del observador de perfil) para ver en vivo.
  E._entryModeKey = 'edge18.entryMode.v1';
  E._applyObserver = function () {
    E.isObserver = !!(E._profileObserver || E.entryMode === 'observer');
  };
  E._loadEntryModes = function () {
    try {
      var raw = (typeof localStorage !== 'undefined') ? localStorage.getItem(E._entryModeKey) : null;
      E.entryModeByRound = raw ? (JSON.parse(raw) || {}) : {};
      // Punto 13: las claves grupo|fecha heredaban el modo a la jugada
      // sucesora del mismo día (juliang quedó "jugador" sin estar en
      // playing). Solo manda grupo|roundId; la fecha se ignora y se poda.
      var pruned = false;
      Object.keys(E.entryModeByRound || {}).forEach(function (k) {
        if (/\|\d{4}-\d{2}-\d{2}$/.test(k)) { delete E.entryModeByRound[k]; pruned = true; }
      });
      if (pruned) E._saveEntryModes();
    } catch (e) { E.entryModeByRound = {}; }
  };
  E._saveEntryModes = function () {
    if (E._cambiando) return;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(E._entryModeKey, JSON.stringify(E.entryModeByRound || {})); } catch (e) {}
  };
  E.getEntryMode = function (roundKey) {
    if (!roundKey) return null;
    return (E.entryModeByRound && E.entryModeByRound[roundKey]) || null;
  };
  E.setEntryMode = function (roundKey, mode) {
    if (mode !== 'player' && mode !== 'observer') return;
    E.entryMode = mode;
    if (roundKey) {
      if (!E.entryModeByRound) E.entryModeByRound = {};
      E.entryModeByRound[roundKey] = mode;
      E._saveEntryModes();
    }
    E._applyObserver();
    // La presencia se deja DESPUÉS de estar en playing (punto 13): antes
    // un "jugador" que aún no entraba a la ronda ya aparecía presente.
    if (typeof render === 'function') render();
  };
  E.clearEntryMode = function (roundKey) {
    if (roundKey && E.entryModeByRound) { delete E.entryModeByRound[roundKey]; E._saveEntryModes(); }
    if (E.entryMode) { E.entryMode = null; E._applyObserver(); }
  };
  E._clearEntryModesForGroup = function (gk) {
    try {
      if (!E.entryModeByRound || typeof S === 'undefined') return;
      var groupUuid = null;
      try { groupUuid = mapId('groups', gk); } catch (e) {}
      var prefixes = {};
      if (gk) prefixes[gk + '|'] = true;
      if (groupUuid) prefixes['sb:' + groupUuid + '|'] = true;
      Object.keys(S.groups || {}).forEach(function (k2) {
        var uuid2 = null;
        try { uuid2 = mapId('groups', k2); } catch (e) {}
        if (k2 === gk || (groupUuid && uuid2 === groupUuid)) prefixes[k2 + '|'] = true;
      });
      Object.keys(E.entryModeByRound).forEach(function (k) {
        if (Object.keys(prefixes).some(function (p) { return k.indexOf(p) === 0; })) {
          delete E.entryModeByRound[k];
        }
      });
      E._saveEntryModes();
      if (S.activeGroup === gk) E.clearEntryMode(null);
    } catch (e) {}
  };
  E._loadEntryModes();

  // ---- Validaciones del formulario de alta --------------------------------
  E.parseHandicap = function (raw) {
    if (raw == null) return null;
    var s = String(raw).trim().replace(',', '.');
    if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
    var n = Number(s);
    if (isNaN(n) || n > 54) return null;
    return n;
  };
  // "Fabricio Jiménez" -> "Fabricio_Jimenez": sin acentos y con _ en los espacios.
  E.cleanUsername = function (u) {
    return String(u || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, '_');
  };
  E.validUsername = function (u) { return /^[a-zA-Z0-9_.-]{3,30}$/.test(String(u || '').trim()); };
  E.validEmail = function (e) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || '').trim()); };
  // Normalizar un nombre para comparar identidades (sin acentos,
  // mayúsculas ni espacios de más). La usa el directorio de jugadores y
  // la fusión del snapshot para no duplicar a la misma persona.
  E._normName = function (s) {
    return sinCodigo(String(s || '')).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/\s+/g, ' ').trim();
  };

  // ---- Auth -----------------------------------------------------------------
  E.signUp = async function (data) {
    // data: { federation_name, handicap_index, email, username, password,
    //         role: 'player' | 'observer' }
    // Jugador: handicap obligatorio. Observador: handicap OPCIONAL (puede
    // venir vacío -> NULL) y el nombre puede ser solo su nombre (no hace
    // falta que sea el de la Federación, porque no juega).
    if (!E.client) throw new Error('Supabase no está configurado. Revisa app/config.js.');
    var role = data.role === 'observer' ? 'observer' : 'player';
    // Sin la palabra "nombre": con ella la pantalla regresa al paso 1.
    var username = E.cleanUsername(data.username);
    if (!E.validUsername(username)) throw new Error('Tu usuario debe tener de 3 a 30 letras o números, sin símbolos raros.');
    if (!E.validEmail(data.email)) throw new Error('Escribe un correo válido.');
    var hpRaw = (data.handicap_index == null) ? '' : String(data.handicap_index).trim();
    var hp = hpRaw === '' ? null : E.parseHandicap(hpRaw);
    if (hpRaw !== '' && hp === null) throw new Error('El handicap índice debe ser un número (puedes usar coma o punto) y no mayor a 54.');
    if (role === 'player' && hp === null) throw new Error('El handicap índice es obligatorio para jugar.');
    if (!data.federation_name || !data.federation_name.trim()) throw new Error(role === 'observer' ? 'Escribe tu nombre.' : 'Escribe tu nombre como aparece en la Federación de Golf.');
    if (data.federation_name.trim().split(/\s+/).length < 2) throw new Error('Escribe tu nombre completo, con apellido.');
    if (!data.password || data.password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
    // Fase 4 (Golf Caddy): teléfono y nacimiento opcionales.
    var phone = String(data.phone || '').replace(/[\s-]/g, '');
    if (phone && !/^[0-9]{10}$/.test(phone)) throw new Error('El teléfono debe tener 10 dígitos (o déjalo vacío).');
    var birth = String(data.birthdate || '').trim();
    if (birth && window.CADDIE && !window.CADDIE.validBirthdate(birth)) throw new Error('Revisa tu fecha de nacimiento: debes ser mayor de 18 años.');

    var res = await E.client.auth.signUp({
      email: data.email.trim().toLowerCase(),
      password: data.password,
      options: { emailRedirectTo: E._appUrl(), data: {
        username: username.toLowerCase(),
        federation_name: data.federation_name.trim(),
        handicap_index: hp,
        role: role,
        phone: phone || null,
        birthdate: birth || null,
      } },
    });
    if (res.error) throw res.error;
    // Con confirmación de correo, Supabase no da error si el correo ya tiene
    // cuenta: devuelve un usuario sin identidades. El perfil y el aviso al
    // administrador nacen en la base cuando la persona confirma.
    var u = res.data && res.data.user;
    if (u && !res.data.session && Array.isArray(u.identities) && !u.identities.length) throw new Error('User already registered');
    return res.data;
  };

  E._appUrl = function () {
    return (typeof window !== 'undefined' && window.location && window.location.origin ? window.location.origin : '') + '/';
  };
  E.resendConfirmation = async function (email) {
    if (!E.client) throw new Error('Supabase no está configurado. Revisa app/config.js.');
    var res = await E.client.auth.resend({ type: 'signup', email: String(email || '').trim().toLowerCase(), options: { emailRedirectTo: E._appUrl() } });
    if (res.error) throw res.error;
    return true;
  };

  E.signIn = async function (email, password) {
    if (!E.client) throw new Error('Supabase no está configurado. Revisa app/config.js.');
    var res = await E.client.auth.signInWithPassword({ email: email.trim().toLowerCase(), password: password });
    if (res.error) throw res.error;
    E._motivo = null;
    await E.refreshSession();
    if (!E.profile && !E._motivo) {
      var por = E._sinRed ? 'No hay conexión con el servidor. Revisa tu señal e intenta de nuevo.' : 'Tu cuenta no está dada de alta. Habla con el Administrador.';
      window._lgMsg = { txt: por, color: 'var(--neg)', hasta: Date.now() + 15000 }; // el login se repinta: que no se borre
      throw new Error(por);
    }
    return res.data;
  };

  // ---- Restablecer contraseña ("Olvidé mi contraseña") ----------------------
  // Flujo estándar de Supabase Auth, sin migración ni función propia.
  // requestPasswordReset manda el correo con el enlace; al abrirlo,
  // Supabase redirige a esta misma app con una sesión de recuperación
  // (evento PASSWORD_RECOVERY) y la app muestra el formulario de
  // contraseña nueva (vRecovery). El redirectTo es el origen actual de
  // la app (en pruebas https://edge18golf.netlify.app/; al migrar a
  // 18edge.jagroup.mx sale solo, pero ese dominio debe agregarse a las
  // Redirect URLs de Supabase). El enlace vence en 1 hora (valor por
  // defecto de Supabase). Por seguridad, resetPasswordForEmail NO revela
  // si el correo existe: Supabase no devuelve error para correos no
  // registrados, así que el mensaje en pantalla es siempre el mismo.
  // Mínimo 8 caracteres, igual que en el registro (E.signUp exige 8).
  E.recoveryMode = false;
  E.requestPasswordReset = async function (email) {
    if (!E.client) throw new Error('Supabase no está configurado. Revisa app/config.js.');
    var em = String(email || '').trim().toLowerCase();
    if (!E.validEmail(em)) throw new Error('Escribe un correo válido.');
    var redirectTo = (typeof window !== 'undefined' && window.location && window.location.origin ? window.location.origin : '') + '/';
    var res = await E.client.auth.resetPasswordForEmail(em, { redirectTo: redirectTo });
    if (res.error) throw res.error;
    return true;
  };
  E.updatePassword = async function (pw, pw2) {
    if (pw !== pw2) throw new Error('Las contraseñas no coinciden.');
    if (!pw || pw.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
    if (!E.client) throw new Error('Supabase no está configurado. Revisa app/config.js.');
    var res = await E.client.auth.updateUser({ password: pw });
    if (res.error) throw res.error;
    // recoveryMode lo quita signOut: así no se asoma la app entre los dos pasos.
    return true;
  };

  E.signOut = async function () {
    if (E.channel && E.client) { try { await E.client.removeChannel(E.channel); } catch (e) {} E.channel = null; E._channelRoundId = null; E._channelState = null; E._subscribeSeq++; }
    if (E.obsChannel && E.client) { try { await E.client.removeChannel(E.obsChannel); } catch (e) {} E.obsChannel = null; }
    E._anularRevisiones();
    if (E.client) {
      // Sin señal la librería regresa el error SIN borrar la sesión guardada:
      // al recargar, la cuenta volvía a entrar sola. Se borra aquí a la fuerza.
      var so = await conTope(function () { return E.client.auth.signOut(); }, 6000);
      if (so && so.error) {
        try { if (typeof E.client.auth._removeSession === 'function') await E.client.auth._removeSession(); } catch (e) {}
        try { if (E.client.auth.storageKey) window.localStorage.removeItem(E.client.auth.storageKey); } catch (e) {}
      }
    }
    E._anularRevisiones();
    E._sinRed = false;
    E._guardaPerfil(null);
    E._marcaRec(false);
    E.session = null; E.profile = null; E.isAdmin = false; E.isObserver = false;
    E._profileObserver = false; E.entryMode = null;
    E.recoveryMode = false;
    E._playerSnapshotOn = false;
    try { if (typeof S !== 'undefined') { S.unlocked = false; S.activeGroup = null; } } catch (e) {}
    if (typeof render === 'function') render();
  };

  // ---- Sesión / perfil -------------------------------------------------------
  // Espera con tope: con mala señal una petición puede quedarse colgada.
  function conTope(f, ms) {
    var t;
    return Promise.race([
      Promise.resolve().then(f).catch(function (e) { return { data: null, error: e || new Error('error') }; }),
      new Promise(function (ok) { t = setTimeout(function () { ok({ data: null, error: { message: 'timeout', sinRed: true } }); }, ms); }),
    ]).then(function (r) { clearTimeout(t); return r; });
  }
  E._anularRevisiones = function () { E._refSeq++; E._refP = Promise.resolve(null); };
  // Último perfil aprobado de este aparato: abre la app sin señal.
  E._perfilKey = 'edge18.perfil.v1';
  E._marcaRec = function (si) { try { if (si) window.sessionStorage.setItem('edge18.rec', '1'); else window.sessionStorage.removeItem('edge18.rec'); } catch (e) {} };
  E._guardaPerfil = function (p) {
    try { if (p) window.localStorage.setItem(E._perfilKey, JSON.stringify(p)); else window.localStorage.removeItem(E._perfilKey); } catch (e) {}
  };
  E._perfilGuardado = function (uid) {
    try { var p = JSON.parse(window.localStorage.getItem(E._perfilKey)); return p && p.id === uid ? p : null; } catch (e) { return null; }
  };
  E._sesionGuardada = function () {
    try { var s = JSON.parse(window.localStorage.getItem(E.client.auth.storageKey)); return s && s.user && s.user.id ? s : null; } catch (e) { return null; }
  };
  E._vigente = function (p) { return !!(p && p.status === 'approved' && (!p.expires_at || new Date(p.expires_at) > new Date())); };
  E._ponPerfil = function (p) {
    E.profile = p || null;
    E.isAdmin = !!(p && p.role === 'admin' && p.status === 'approved');
    E._profileObserver = !!(p && p.role === 'observer' && p.status === 'approved');
    E._applyObserver();
  };
  // No se pudo preguntar al servidor: NO es lo mismo que "sin permiso". Quien ya
  // estaba dentro sigue dentro (sacarlo a media ronda le impedía apuntar).
  E._seguirSinRed = function (ses) {
    E._sinRed = true;
    E.session = ses;
    var p = E.recoveryMode ? null : (E.profile && E.profile.id === ses.user.id) ? E.profile : E._perfilGuardado(ses.user.id);
    E._ponPerfil(p);
    if (!p) window._lgMsg = { txt: 'No hay conexión con el servidor. Revisa tu señal e intenta de nuevo.', color: 'var(--neg)', hasta: Date.now() + 15000 };
    try { if (typeof S !== 'undefined') S.unlocked = E._vigente(p); } catch (e) {}
    return E.profile;
  };
  // Los datos locales son de una cuenta. Si entra otra en el mismo aparato, los
  // de la anterior se guardan aparte (vuelven cuando ella regrese, con sus scores
  // sin subir) y la app arranca limpia. Regresa true si hubo cambio.
  E._recargar = function () {
    window.location.reload();
    setTimeout(E._recargar, 12000); // si se atoró o se canceló, otra vez
  };
  var DUENO = 'edge18.dueno.v1';
  // De quién son los datos que ESTA pestaña tiene en memoria.
  E._datosDe = null;
  try { E._datosDe = window.localStorage.getItem(DUENO); } catch (e) {}
  E._abrirOtra = function () {
    E._cambiando = true;
    try { if (typeof S !== 'undefined') S.unlocked = false; } catch (e) {}
    try { document.getElementById('v').innerHTML = '<p class="mu" role="status" style="text-align:center;margin:40vh 0 0">Abriendo tu cuenta…</p>'; } catch (e) {}
    E._recargar();
  };
  // Otra pestaña cambió de cuenta: esta tiene datos de la anterior y, si
  // guardara, pisaría los de la nueva.
  try {
    window.addEventListener('storage', function (ev) {
      if (ev.key !== DUENO || !ev.newValue || !E._datosDe || ev.newValue === E._datosDe || E._cambiando) return;
      E._abrirOtra();
    });
  } catch (e) {}
  E._cuidarDueno = function (uid) {
    var ls;
    try {
      ls = window.localStorage;
      var antes = ls.getItem(DUENO);
      if (antes === uid) {
        if (E._datosDe && E._datosDe !== uid) { E._abrirOtra(); return true; }
        E._datosDe = uid;
        return false;
      }
      ls.setItem(DUENO, uid);
      if (!antes || ls.getItem(DUENO) !== uid) { E._datosDe = uid; return false; }
    } catch (e) { return false; }
    E._cambiando = true;
    [PENDING_KEY, typeof K !== 'undefined' ? K : null, MAP_KEY, E._entryModeKey].forEach(function (k) {
      if (!k) return;
      try {
        var suyo = ls.getItem('edge18.de.' + uid + '.' + k), v = ls.getItem(k);
        ls.removeItem(k);
        if (v != null) ls.setItem('edge18.de.' + antes + '.' + k, v);
        if (suyo != null) { ls.removeItem('edge18.de.' + uid + '.' + k); ls.setItem(k, suyo); }
      } catch (e) {}
    });
    E._abrirOtra();
    return true;
  };

  E.refreshSession = function () {
    var seq = ++E._refSeq;
    return (E._refP = E._revisarSesion(seq));
  };
  E._revisarSesion = async function (seq) {
    if (!E.client) return null;
    if (E._cambiando) return E.profile;
    var vieja = function () { return seq !== E._refSeq; };
    var guardada = E._sesionGuardada();
    if (guardada && typeof navigator !== 'undefined' && navigator.onLine === false) return E._seguirSinRed(guardada);
    var res = await conTope(function () { return E.client.auth.getSession(); }, 10000);
    if (vieja()) return E._refP;
    E.session = (res.data && res.data.session) || null;
    if (!E.session && res.error && (res.error.sinRed || res.error.name === 'AuthRetryableFetchError')) {
      guardada = E._sesionGuardada();
      if (guardada) return E._seguirSinRed(guardada);
    }
    if (!E.session) { E._sinRed = false; E._guardaPerfil(null); E.profile = null; E.isAdmin = false; try { if (typeof S !== 'undefined') S.unlocked = false; } catch (e) {} return null; }
    var ses = E.session;
    var pr = await conTope(function () { return E.client.from('profiles').select('*').eq('id', ses.user.id).single(); }, 10000);
    if (vieja()) return E._refP;
    if (!pr.data && pr.error && pr.error.code !== 'PGRST116') return E._seguirSinRed(ses);
    E._sinRed = false;
    E._ponPerfil(pr.data);
    // Suspensión / rechazo: cerrar la sesión aunque tenga la app instalada.
    var fuera = !E.profile ? '' : E.profile.status === 'suspended' ? 'Tu acceso está suspendido. Habla con el Administrador para que te lo reactive.'
      : E.profile.status === 'rejected' ? 'Tu solicitud no fue aceptada. Habla con el Administrador.'
      : (E.profile.status === 'approved' && !E._vigente(E.profile)) ? 'Tu acceso venció. Habla con el Administrador para renovarlo.' : '';
    if (fuera) {
      E._motivo = fuera;
      window._lgMsg = { txt: fuera, color: 'var(--neg)', hasta: Date.now() + 60000 };
      await E.signOut();
      return null;
    }
    // Puerta de acceso: solo aprobado (o admin) entra. El observador
    // aprobado también entra, pero en modo solo lectura (ver abajo).
    var canPlay = E._vigente(E.profile);
    // Con un enlace de contraseña solo se cambia la contraseña: no se entra ni se
    // toca lo guardado (el aparato puede ser de otra persona, con scores sin subir).
    if (E.recoveryMode) { E._ponPerfil(null); try { if (typeof S !== 'undefined') S.unlocked = false; } catch (e) {} return null; }
    if (canPlay && E._cuidarDueno(E.profile.id)) return E.profile;
    E._guardaPerfil(canPlay ? E.profile : null);
    try {
      if (typeof S !== 'undefined') S.unlocked = canPlay;
    } catch (e) {}
    if (canPlay) {
      if (E._profileObserver) {
        // Observador de perfil: NO vincula scores de invitado ni carga jugadores
        // para jugar; carga el snapshot en vivo (solo lectura) y se
        // suscribe a los cambios de scores/rondas. El observador de la
        // sesión (entryMode) NO usa esto: ve la jugada con el snapshot
        // del jugador, que ya trae la ronda en curso.
        await E.loadObserverSnapshot().catch(function () {});
        E.subscribeObserver();
        if (!E._deepLinkDone && typeof honorDeepLink === 'function') {
          // honorDeepLink es asíncrono (la auto-unión espera a Supabase):
          // esperar su promesa antes de suscribirse a la ronda, para que
          // el grupo ya esté activo al suscribirse. Si rechaza, _deepLinkDone
          // queda en falso y se reintenta en el siguiente refreshSession
          // (los parámetros siguen en la URL hasta que se resuelve).
          try {
            var _dlp = honorDeepLink();
            if (_dlp && typeof _dlp.then === 'function') E._deepLinkDone = await _dlp;
            else E._deepLinkDone = !!_dlp;
          } catch (e) {}
        }
      } else {
        // Si jugó como invitado con el mismo nombre, vincular su historial.
        try { await E.client.rpc('link_guest_scores', { p_profile_id: E.session.user.id }); } catch (e) {}
        await E.loadAllowedPlayers();
        if (vieja()) return E._refP;
        // Jugador aprobado: DESCARGAR de la nube lo que Paco y los demás
        // ya subieron (grupos, jugadores y la jugada abierta), mezclado
        // con lo local (loadPlayerSnapshot). Sin esto, un celular nuevo
        // veía la app vacía aunque la jugada ya existiera en Supabase.
        try { await E.loadPlayerSnapshot(); } catch (e) {}
        // Directorio de jugadores registrados (migración 0009, decisión
        // de Paco 2026-11-17): todo aprobado aparece en el Alta de todos
        // y se queda hasta que Paco lo elimine. Sin bloquear el login.
        try { await E.loadPlayerDirectory(); } catch (e) {}
        if (vieja()) return E._refP;
        // Link de la jugada (?g=&r=): honrarlo una sola vez por carga,
        // DESPUÉS del snapshot (el grupo ya existe) y ANTES de suscribirse
        // (para seguir la ronda del enlace). Sin sesión o pendiente no se
        // llega aquí; el enlace sigue en la URL para el siguiente intento.
        if (!E._deepLinkDone && typeof honorDeepLink === 'function') {
          // honorDeepLink es asíncrono (la auto-unión espera a Supabase):
          // esperar su promesa antes de suscribirse a la ronda, para que
          // el grupo ya esté activo al suscribirse. Si rechaza, _deepLinkDone
          // queda en falso y se reintenta en el siguiente refreshSession
          // (los parámetros siguen en la URL hasta que se resuelve).
          try {
            var _dlp = honorDeepLink();
            if (_dlp && typeof _dlp.then === 'function') E._deepLinkDone = await _dlp;
            else E._deepLinkDone = !!_dlp;
          } catch (e) {}
        }
        // En vivo: suscribirse a la ronda abierta (si la hay) para ver
        // los scores de los demás sin recargar (subscribeToRound recarga
        // el snapshot con debounce).
        try {
          var ag = (typeof S !== 'undefined') ? S.groups[S.activeGroup] : null;
          var rid = ag && ag.current && ag.current._sbRoundId;
          if (rid) await E.ensureRoundSubscription(rid);
        } catch (e) {}
      }
    }
    return E.profile;
  };

  // Jugadores con login autorizado y activo (para que solo ellos aparezcan
  // para jugar). Fuente: el DIRECTORIO (migración 0009, RPC
  // get_player_directory): perfiles aprobados con rol player/admin. La
  // tabla `players` es solo el roster por grupo (caché) y NO sirve para
  // esto: tras una limpieza queda vacía y negaría a todos (2026-11-17
  // 23:16: Paco no aparecía en 👥 Hoy aunque estaba registrado y
  // aprobado). El rol importa: un observador (aunque esté aprobado)
  // NUNCA aparece para jugar; el admin SÍ juega (el query viejo pedía
  // role='player' y dejaba fuera a Paco).
  E.loadAllowedPlayers = async function () {
    try {
      var res = await E.client.rpc('get_player_directory');
      if (res.error) throw res.error;
      var rows = Array.isArray(res.data) ? res.data : [];
      var set = {};
      rows.forEach(function (r) { if (r.profile_id) set[r.profile_id] = true; });
      E.allowedProfileIds = set;
    } catch (e) { E.allowedProfileIds = null; }
  };

  // ¿Puede aparecer este jugador local para jugar hoy?
  //  * invitado (guest): sí, si un jugador con cuenta lo incluye;
  //  * registrado (tiene profile_id): sí solo si sigue en el directorio
  //    (aprobado, rol player/admin). Sin directorio cargado (sin conexión
  //    o fallo del RPC) no se bloquea a nadie: el prune de
  //    loadPlayerDirectory ya saca de la lista a quien Paco eliminó o
  //    suspendió cuando hay conexión;
  //  * sin mapear a Supabase aún: sí (se sincroniza al guardar).
  E.isPlayerAllowed = function (localPlayer) {
    if (!localPlayer) return false;
    if (localPlayer.guest) return true;
    var pid = localPlayer.profile_id || localPlayer._sbProfileId || null;
    if (pid) {
      if (!E.allowedProfileIds) return true;
      return !!E.allowedProfileIds[pid];
    }
    return true;
  };

  // ---- "Mi record": total personal del año (todos los grupos) ---------------
  E.getMyProfile = async function (year) {
    // "Mi record" es una vista de JUGADOR (totales de sus rondas). El
    // observador no tiene totales como jugador: vProfile le muestra una
    // tarjeta informativa en su lugar (ver abajo).
    if (E.isObserver) return null;
    if (!E.client || !E.profile) return null;
    var y = year || new Date().getFullYear();
    var res = await E.client.from('v_my_profile')
      .select('*').eq('profile_id', E.profile.id).eq('year', y).maybeSingle();
    if (res.error || !res.data) {
      return { profile_id: E.profile.id, year: y, rounds_played: 0, groups_played: 0, total_amount: 0, total_poya: 0, by_group: [] };
    }
    return res.data;
  };

  // ---- Panel de admin (solo Paco) --------------------------------------------
  E.listProfiles = async function (status, search, role) {
    var q = E.client.from('profiles').select('*').order('created_at', { ascending: false });
    if (status) q = q.eq('status', status);
    if (role) q = q.eq('role', role);
    if (search) q = q.or('federation_name.ilike.%' + search + '%,username.ilike.%' + search + '%,email.ilike.%' + search + '%');
    var res = await q.limit(200);
    if (res.error) throw res.error;
    return res.data || [];
  };
  // Cambiar el rol de un usuario (jugador <-> observador). Solo Paco.
  // No se puede cambiar el rol de un admin desde aquí (protege a Paco) ni
  // asignar 'admin' desde el panel: el admin se hace con SQL (README paso 3).
  // El cambio queda en admin_actions con action='role_change'. No borra
  // filas de players: el historial del jugador se conserva aunque pase a
  // observador (y si vuelve a jugador, sigue ahí).
  E.setProfileRole = async function (profileId, newRole) {
    if (!E.isAdmin) throw new Error('Solo el administrador puede hacer esto.');
    if (newRole !== 'player' && newRole !== 'observer') throw new Error('Rol no válido. Solo jugador u observador.');
    var cur = await E.client.from('profiles').select('id, role').eq('id', profileId).single();
    if (cur.error || !cur.data) throw new Error('Usuario no encontrado.');
    if (cur.data.role === 'admin') throw new Error('No se puede cambiar el rol del administrador desde el panel.');
    if (cur.data.role === newRole) return;
    var res = await E.client.from('profiles').update({ role: newRole }).eq('id', profileId);
    if (res.error) throw res.error;
    await E.client.from('admin_actions').insert({
      admin_id: E.profile.id, target_profile_id: profileId, action: 'role_change',
      note: 'Rol cambiado de ' + cur.data.role + ' a ' + newRole + ' por el administrador.',
    });
    await E.loadAllowedPlayers();
  };
  E.listAdminActions = async function () {
    var res = await E.client.from('admin_actions')
      .select('*, target:target_profile_id (federation_name, username)')
      .order('created_at', { ascending: false }).limit(100);
    return (res.data || []);
  };
  // Cambiar el índice WHS de un jugador (solo Paco, desde su panel).
  // El índice NO es un campo de privilegio (el trigger solo guarda
  // status/role/expires_at/approved_*/email), así que la RLS
  // profiles_update_own (admin) lo permite. Al guardar se recarga el
  // directorio para que la jugada del día tome el índice corregido.
  E.setProfileIndex = async function (profileId, newIndex) {
    if (!E.isAdmin) throw new Error('Solo el administrador puede hacer esto.');
    var hp = Math.round(Number(newIndex) * 10) / 10;
    if (isNaN(hp) || hp > 54) throw new Error('Índice no válido. Debe ser un número de 54 o menos.');
    var cur = await E.client.from('profiles').select('id, handicap_index').eq('id', profileId).single();
    if (cur.error || !cur.data) throw new Error('Usuario no encontrado.');
    if (Number(cur.data.handicap_index) === hp) return;
    var res = await E.client.from('profiles').update({ handicap_index: hp }).eq('id', profileId);
    if (res.error) throw res.error;
    await E.client.from('admin_actions').insert({
      admin_id: E.profile.id, target_profile_id: profileId, action: 'index_change',
      note: 'Índice cambiado de ' + cur.data.handicap_index + ' a ' + hp + ' por el administrador.',
    });
    await E.loadAllowedPlayers();
    try { await E.loadPlayerDirectory(); } catch (e) {}
  };

  // Contexto para corregir el handicap de campo de un jugador (Paco
  // 2026-11-20): su mesa y campo en la jugada en curso; si no está en
  // una jugada, Blancas y El Bosque (o el primer campo) como referencia.
  E._chContextFor = function (profileId) {
    try {
      var lp = null;
      if (typeof S !== 'undefined' && S.players) {
        S.players.forEach(function (x) { if (!lp && (x.profile_id === profileId || x._sbProfileId === profileId)) lp = x; });
      }
      var R = null, course = null, tee = null;
      try { if (typeof curRound === 'function') R = curRound(); } catch (e) {}
      if (R) {
        try { if (typeof S !== 'undefined' && S.courses && R.activeCourse) course = S.courses[R.activeCourse]; } catch (e) {}
        if (lp) { try { if (typeof whsTeeOf === 'function') tee = whsTeeOf(R, lp.id); } catch (e) {} }
      }
      if (!course) {
        try {
          if (typeof S !== 'undefined' && S.courses) {
            Object.keys(S.courses).forEach(function (k) { if (!course && /bosque/i.test(S.courses[k].name || '')) course = S.courses[k]; });
            if (!course) course = S.courses[Object.keys(S.courses)[0]];
          }
        } catch (e) {}
      }
      if (!course) return null;
      var parTot = 0;
      try { parTot = (course.par || []).reduce(function (a, b) { return a + Number(b || 0); }, 0); } catch (e) {}
      if (!tee) {
        try {
          var tees = course.tees || [];
          tees.forEach(function (t) { if (!tee && /blanca/i.test(t.name || '')) tee = t; });
          if (!tee && tees.length) tee = tees[0];
        } catch (e) {}
      }
      if (!tee || tee.slope == null || tee.cr == null) return null;
      return { localPlayer: lp, tee: tee, course: course, parTot: parTot };
    } catch (e) { return null; }
  };

  // Corregir el handicap de campo de un jugador (Paco 2026-11-20). El
  // admin NO edita el índice: pone el handicap de campo correcto y el
  // sistema calcula el índice con la fórmula inversa. Se guarda el
  // índice en el perfil (para las próximas jugadas) y el handicap
  // corregido en la jugada en curso (chOverride) para que todos los
  // celulares lo vean en tiempo real. Solo el administrador.
  E.setPlayerCourseHcp = async function (profileId, newCH) {
    if (!E.isAdmin) throw new Error('Solo el administrador puede hacer esto.');
    var ch = Number(newCH);
    if (isNaN(ch) || ch < 0 || ch > 54) throw new Error('Handicap de campo inválido (0–54).');
    var ctx = E._chContextFor(profileId);
    if (!ctx) throw new Error('No se pudo determinar la mesa y el campo de este jugador.');
    var hi = null;
    try { if (typeof whsIndexFromCourseHcp === 'function') hi = whsIndexFromCourseHcp(ch, ctx.tee.slope, ctx.tee.cr, ctx.parTot); } catch (e) {}
    if (hi == null || isNaN(hi) || hi > 54) throw new Error('No se pudo calcular el índice con esa mesa y campo.');
    hi = Math.round(hi * 10) / 10;
    var cur = await E.client.from('profiles').select('handicap_index').eq('id', profileId).single();
    if (cur.error) throw cur.error;
    var oldHi = cur.data ? cur.data.handicap_index : null;
    var res = await E.client.from('profiles').update({ handicap_index: hi }).eq('id', profileId);
    if (res.error) throw res.error;
    await E.client.from('admin_actions').insert({
      admin_id: E.profile.id, target_profile_id: profileId, action: 'ch_change',
      note: 'Handicap de campo corregido a ' + ch + ' (' + ctx.tee.name + ' · ' + ctx.course.name + '); índice recalculado de ' + oldHi + ' a ' + hi + ' por el administrador.',
    });
    try {
      if (ctx.localPlayer) ctx.localPlayer.hp = hi;
      if (typeof S !== 'undefined' && S.groups) {
        var R = null;
        try { if (typeof curRound === 'function') R = curRound(); } catch (e) {}
        if (R) {
          R.cfg = R.cfg || {};
          R.cfg.chOverride = R.cfg.chOverride || {};
          var key = null;
          try { if (typeof stablePid === 'function' && ctx.localPlayer) key = stablePid(ctx.localPlayer); } catch (e) {}
          if (!key && ctx.localPlayer) key = ctx.localPlayer.profile_id || ctx.localPlayer._sbUuid || ctx.localPlayer.id;
          if (!key) key = profileId;
          R.cfg.chOverride[key] = ch;
          if (typeof save === 'function') save();
        }
      }
    } catch (e) {}
    await E.loadAllowedPlayers();
    try { await E.loadPlayerDirectory(); } catch (e) {}
  };

  E.setProfileStatus = async function (profileId, decision) {
    // decision: 'approve' | 'reject' | 'suspend' | 'reactivate'
    if (!E.isAdmin) throw new Error('Solo el administrador puede hacer esto.');
    var status = { approve: 'approved', reject: 'rejected', suspend: 'suspended', reactivate: 'approved' }[decision];
    var upd = { status: status, approved_by: E.profile.id, approved_at: new Date().toISOString() };
    var res = await E.client.from('profiles').update(upd).eq('id', profileId);
    if (res.error) throw res.error;
    await E.client.from('admin_actions').insert({ admin_id: E.profile.id, target_profile_id: profileId, action: decision });
    // El correo "ya puedes entrar" lo manda la base al pasar de pendiente a
    // aprobado (trigger profiles_aviso_aprobado).
    // Si Paco suspende a alguien, ese jugador deja de aparecer para jugar.
    await E.loadAllowedPlayers();
  };
  // Eliminar a un jugador registrado (solo Paco, admin). Llama a la Edge
  // Function admin-delete-player con el token de sesión del admin
  // (Authorization: Bearer); la función verifica el JWT y que quien llama
  // sea admin aprobado, y borra sus filas de players, sus scores, la
  // auditoría sobre él y su usuario de Auth. Nunca permite eliminar al
  // propio admin ni a otro admin (la función también lo rechaza).
  // Al terminar, quita al jugador de la lista local, recarga el
  // directorio y los jugadores permitidos. La eliminación NO queda en
  // admin_actions: esa tabla referencia al perfil eliminado, así que no
  // se puede registrar una acción sobre alguien que ya no existe; la
  // confirmación es que el jugador desaparece del panel y del Alta.
  E.deletePlayer = async function (profileId) {
    if (!E.isAdmin) throw new Error('Solo el administrador puede hacer esto.');
    if (!E.profile || !E.session || !E.session.access_token) throw new Error('Sin sesión. Vuelve a entrar.');
    if (profileId === E.profile.id) throw new Error('No puedes eliminarte a ti mismo.');
    var res = await fetch(cfg.SUPABASE_URL + '/functions/v1/admin-delete-player', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.SUPABASE_ANON_KEY,
        Authorization: 'Bearer ' + E.session.access_token,
      },
      body: JSON.stringify({ profile_id: profileId }),
    });
    if (!res.ok) {
      var t = '';
      try { t = await res.text(); } catch (e) {}
      throw new Error(t || ('No se pudo eliminar (HTTP ' + res.status + ').'));
    }
    // Quitarlo de la lista local (cualquier representación: dir:, sb: o
    // local enlazado) y de las jugadas en curso.
    if (typeof S !== 'undefined') {
      var removed = [];
      S.players = (S.players || []).filter(function (p) {
        var mine = p.profile_id === profileId || p._sbProfileId === profileId || p.id === 'dir:' + profileId;
        if (mine) removed.push(p.id);
        return !mine;
      });
      if (removed.length) {
        Object.keys(S.groups || {}).forEach(function (gk) {
          var g = S.groups[gk];
          if (!g || !g.current) return;
          var cur = g.current;
          if (Array.isArray(cur.playing)) cur.playing = cur.playing.filter(function (id) { return removed.indexOf(id) === -1; });
          if (cur.grpMap) removed.forEach(function (id) { delete cur.grpMap[id]; });
        });
      }
    }
    try { await E.loadPlayerDirectory(); } catch (e) {}
    await E.loadAllowedPlayers();
  };

  // ---- Sincronización de scores a Supabase -----------------------------------
  // Se llama (con debounce) desde save() en index.html. Sube los scores de
  // la ronda en curso del grupo activo. No borra nada local: localStorage
  // queda como caché offline.
  E.queueSync = function () {
    // El observador NUNCA sincroniza nada: su modo es solo lectura.
    // La protección real es el RLS del servidor; esto evita además
    // intentos de escritura desde el cliente.
    if (E.isObserver) return;
    if (!E.client || !E.session || !E.profile || E.profile.status !== 'approved') return;
    // Debounce SIN reiniciar (2026-12-11): antes cada captura reiniciaba
    // los 1.5 s y, capturando seguido, el sync se posponía hasta una
    // pausa; en esa ventana un snapshot podía pisar lo local. Ahora el
    // primer guardado arma el temporizador y los siguientes no lo
    // mueven; lo capturado durante un sync lento entra por _syncAgain.
    if (E._syncTimer) return;
    E._syncTimer = setTimeout(function () {
      E._syncTimer = null;
      E.syncCurrentRound().catch(function () {});
    }, 800);
  };

  // ---- Cola persistente de scores pendientes: API -------------------------
  E._pendingScores = function () { return pendingEntries(); };
  E._pendingCount = function () { return pendingEntries().length; };

  // Anotar una captura (la llama el modal de score tras recalcular units
  // y oyeses, antes de save()). Se revisan los 18 hoyos del jugador
  // porque corregir un score recalcula la racha de birdies de los
  // siguientes: todo hoyo cuya firma difiera de lo último confirmado
  // queda pendiente; si vuelve al valor confirmado, el pendiente se
  // limpia. Idempotente por grupo/ronda/jugador/hoyo.
  E.noteScoreCapture = function (localPid, holeIdx) {
    if (E.isObserver) return false;
    try {
      if (typeof S === 'undefined' || !S.activeGroup || !S.groups[S.activeGroup]) return false;
      var g = S.groups[S.activeGroup];
      var r = g.current;
      if (!r) return false;
      var lp = (S.players || []).find(function (x) { return x.id === localPid; });
      if (!lp) return false;
      var groupId = mapId('groups', S.activeGroup);
      var profileId = lp.profile_id || lp._sbProfileId || null;
      var playerUuid = groupId ? playerMapId(lp.id, groupId) : null;
      if (!playerUuid && lp._sbUuidByGroup && groupId) playerUuid = lp._sbUuidByGroup[groupId] || null;
      var changed = false;
      for (var h = 0; h < 18; h++) {
        var gross = (r.scores && r.scores[localPid]) ? r.scores[localPid][h] : null;
        var has = !(gross == null || gross === '' || gross === 0);
        var units = (r.units && r.units[localPid] && r.units[localPid][h]) || 0;
        var hoy = (r.hoyeses && r.hoyeses[localPid]) ? r.hoyeses[localPid][h] : null;
        if (hoy === undefined) hoy = null;
        var sig = has ? sbSig(gross, units, hoy) : null;
        var baseSig = (r._sbSent && r._sbSent[localPid] && r._sbSent[localPid][h + 1]) || null;
        var criteria = {
          hole: h + 1, roundId: r._sbRoundId || null, groupId: groupId,
          localGroupId: S.activeGroup, date: r.date || null,
          profileId: profileId, playerUuid: playerUuid, localPid: localPid,
          name: lp.nombre || lp.name || null,
          genId: (r.cfg && r.cfg._gen && r.cfg._gen.id) || null,
        };
        var existing = findPendingEntry(criteria);
        // Solo el hoyo capturado crea pendiente nuevo. Los demás hoyos
        // solo se actualizan si ya estaban confirmados (_sbSent) o ya
        // eran pendientes (recalculo de units/racha). Un gross local
        // viejo sin base ni pendiente NO se legitimiza al capturar otro
        // hoyo: esa era la vía que subía scores de la jugada anterior a
        // la sucesora (puntos 12/13).
        if (h !== holeIdx && !baseSig && !existing) continue;
        if (sig === baseSig) {
          if (existing && existing.sig === sig) { delete pendingScores[existing.key]; changed = true; }
          continue;
        }
        if (!has && !baseSig && !existing) continue;
        var entry = existing || {};
        entry.key = entry.key || [criteria.roundId || ((groupId || S.activeGroup) + '|' + (r.date || '')),
          profileId || playerUuid || localPid, h + 1].join('|');
        entry.localGroupId = S.activeGroup;
        entry.groupId = groupId || entry.groupId || null;
        entry.groupName = g.name || entry.groupName || null;
        entry.roundId = r._sbRoundId || null;
        entry.genId = criteria.genId || null;
        entry.date = r.date || entry.date || null;
        entry.localPid = localPid;
        entry.profileId = profileId || entry.profileId || null;
        entry.playerUuid = playerUuid || entry.playerUuid || null;
        entry.name = lp.nombre || lp.name || entry.name || null;
        entry.displayName = lp.username || lp.nombre || lp.name || entry.displayName || null;
        entry.guest = !!lp.guest;
        entry.hole = h + 1;
        entry.gross = has ? Number(gross) : null;
        entry.units = has ? units : 0;
        entry.hoyeses = has ? hoy : null;
        entry.sig = sig;
        entry.baseSig = baseSig;
        entry.recorderId = (E.profile && E.profile.id) || entry.recorderId || null;
        entry.grp = (r.grpMap && r.grpMap[localPid]) || entry.grp || null;
        var bf = (r.bonusFlags && r.bonusFlags[localPid]) ? r.bonusFlags[localPid][h] : null;
        entry.bonusFlags = bf ? JSON.parse(JSON.stringify(bf)) : null;
        var dk = (r.drinks && r.drinks[localPid]) ? r.drinks[localPid][h] : null;
        entry.drinks = dk ? dk.slice() : null;
        entry.updatedAt = Date.now();
        if (!existing || existing.sig !== sig) entry.error = null;
        pendingScores[entry.key] = entry;
        changed = true;
      }
      if (changed) savePendingScores();
      E._updatePendingPill();
      return pendingStorageOk;
    } catch (e) { return false; }
  };

  // Adoptar scores rechazados por la versión anterior (_sbFail en S):
  // al actualizar la app, un score que RLS rechazó debe seguir pendiente
  // y visible, no borrarse al reabrir. Solo se adopta lo que este
  // aparato intentó subir y el servidor rechazó con ese valor exacto.
  E._adoptFailedLocalScores = function () {
    if (E.isObserver || typeof S === 'undefined') return 0;
    var adopted = 0;
    try {
      Object.keys(S.groups || {}).forEach(function (gk) {
        var g = S.groups[gk];
        var r = g && g.current;
        if (!r || !r._sbFail) return;
        if (r._sbRoundId && roundIgnored(r._sbRoundId)) return;
        // _sbFail sin enlace o de una representación duplicada tras un
        // borrado del mismo grupo/fecha: es de la jugada borrada, no se
        // re-adopta sobre la nueva (punto 12).
        var tombAdopt = deletedTombstoneFor(mapId('groups', gk), r.date || null, g.name || null);
        if (tombAdopt && (!r._sbRoundId || roundDeleted(r._sbRoundId))) return;
        if (tombAdopt && r._sbRoundId && sbmap.migrations && sbmap.migrations.p12Prueba20261211 &&
            E._normName(g.name) === 'prueba de estabilizacion' && r.date === '2026-12-11') return;
        // _sbFail no trae generación: si la ronda actual es sucesora
        // reset/cleanup, el fallo era de la anterior y no se rejuvenece.
        if (roundIsReset(r)) { r._sbFail = {}; return; }
        // Representación duplicada no activa con otra ronda que la
        // representación principal: no alimenta pendientes.
        var groupUuidAdopt = mapId('groups', gk);
        var otherRound = Object.keys(S.groups || {}).some(function (k2) {
          if (k2 === gk) return false;
          var g2 = S.groups[k2];
          return g2 && g2.current && g2.current._sbRoundId && r._sbRoundId &&
            g2.current._sbRoundId !== r._sbRoundId &&
            ((groupUuidAdopt && mapId('groups', k2) === groupUuidAdopt) ||
             E._normName(g2.name) === E._normName(g.name));
        });
        if (otherRound && S.activeGroup !== gk) return;
        Object.keys(r._sbFail).forEach(function (fk) {
          var cut = fk.lastIndexOf(':');
          if (cut < 0) return;
          var localPid = fk.slice(0, cut);
          var hole = Number(fk.slice(cut + 1));
          if (!hole || hole < 1 || hole > 18) return;
          var lp = (S.players || []).find(function (x) { return x.id === localPid; });
          if (!lp) return;
          var gross = (r.scores && r.scores[localPid]) ? r.scores[localPid][hole - 1] : null;
          var has = !(gross == null || gross === '' || gross === 0);
          var units = (r.units && r.units[localPid] && r.units[localPid][hole - 1]) || 0;
          var hoy = (r.hoyeses && r.hoyeses[localPid]) ? r.hoyeses[localPid][hole - 1] : null;
          if (hoy === undefined) hoy = null;
          var sig = has ? sbSig(gross, units, hoy) : null;
          if (String(sig) !== String(r._sbFail[fk])) return;
          var groupId = mapId('groups', gk);
          var criteria = {
            hole: hole, roundId: r._sbRoundId || null, groupId: groupId,
            localGroupId: gk, date: r.date || null,
            profileId: lp.profile_id || lp._sbProfileId || null,
            playerUuid: groupId ? playerMapId(lp.id, groupId) : null,
            localPid: localPid, name: lp.nombre || lp.name || null,
            genId: (r.cfg && r.cfg._gen && r.cfg._gen.id) || null,
          };
          if (findPendingEntry(criteria)) return;
          var entry = {
            key: [criteria.roundId || ((groupId || gk) + '|' + (r.date || '')),
              criteria.profileId || criteria.playerUuid || localPid, hole].join('|'),
            localGroupId: gk, groupId: groupId, groupName: g.name || null,
            roundId: r._sbRoundId || null, genId: criteria.genId || null, date: r.date || null,
            localPid: localPid, profileId: criteria.profileId,
            playerUuid: criteria.playerUuid, name: criteria.name,
            displayName: lp.username || criteria.name,
            guest: !!lp.guest, hole: hole,
            gross: has ? Number(gross) : null, units: has ? units : 0,
            hoyeses: has ? hoy : null, sig: sig,
            baseSig: (r._sbSent && r._sbSent[localPid] && r._sbSent[localPid][hole]) || null,
            recorderId: (E.profile && E.profile.id) || null,
            grp: (r.grpMap && r.grpMap[localPid]) || null,
            bonusFlags: null, drinks: null, updatedAt: Date.now(),
            error: 'No se había podido subir; toca para reintentar',
          };
          pendingScores[entry.key] = entry;
          adopted++;
        });
      });
    } catch (e) {}
    if (adopted) savePendingScores();
    return adopted;
  };

  // Reaplicar pendientes encima del estado local (tras snapshot, al
  // reabrir, antes de sincronizar). Se aplica a TODAS las
  // representaciones del grupo/jugador que existan en este aparato
  // (grupo local y 'sb:', jugador dir:/sb:/local), para que el score se
  // vea en Tarjetas sin importar cuál representación quedó elegida.
  E._applyPendingScores = function () {
    if (E.isObserver || typeof S === 'undefined') return 0;
    var applied = 0;
    try {
      // Pendientes de una ronda borrada/ignorada: se descartan, no se
      // reaplican sobre la jugada nueva (punto 12).
      var purged = purgeOrphanPendings();
      pendingEntries().forEach(function (entry) {
        if (entry.roundId && roundIgnored(entry.roundId)) { delete pendingScores[entry.key]; purged++; }
      });
      if (purged) savePendingScores();
      pendingEntries().forEach(function (entry) {
        Object.keys(S.groups || {}).forEach(function (gk) {
          var g = S.groups[gk];
          var cur = g && g.current;
          if (!cur) return;
          var groupUuid = mapId('groups', gk);
          var groupMatch = entry.groupId
            ? groupUuid === entry.groupId
            : (gk === entry.localGroupId ||
               (entry.groupName && E._normName(g.name) === E._normName(entry.groupName)));
          if (!groupMatch) return;
          var curGen = cur.cfg && cur.cfg._gen;
          var roundMatch = entry.roundId
            ? cur._sbRoundId === entry.roundId
            : (entry.genId
                ? !!(curGen && curGen.id === entry.genId)
                : (!cur._sbRoundId && !(curGen && (curGen.reset || curGen.cleanup)) && cur.date === entry.date));
          if (!roundMatch) return;
          var players = (S.players || []).filter(function (p) { return pendingPlayerMatch(entry, p); });
          if (!players.length && entry.name && !entry.profileId && !entry.playerUuid) {
            players = (S.players || []).filter(function (p) {
              return E._normName(p.nombre || p.name) === E._normName(entry.name);
            });
          }
          players.forEach(function (p) {
            cur.scores = cur.scores || {}; cur.units = cur.units || {}; cur.hoyeses = cur.hoyeses || {};
            cur.scores[p.id] = cur.scores[p.id] || Array(18).fill(null);
            cur.units[p.id] = cur.units[p.id] || Array(18).fill(0);
            cur.hoyeses[p.id] = cur.hoyeses[p.id] || Array(18).fill(null);
            cur.scores[p.id][entry.hole - 1] = entry.gross == null ? 0 : entry.gross;
            cur.units[p.id][entry.hole - 1] = entry.units || 0;
            cur.hoyeses[p.id][entry.hole - 1] = entry.hoyeses == null ? null : entry.hoyeses;
            if (entry.bonusFlags) {
              cur.bonusFlags = cur.bonusFlags || {};
              cur.bonusFlags[p.id] = cur.bonusFlags[p.id] || Array(18).fill(null);
              cur.bonusFlags[p.id][entry.hole - 1] = JSON.parse(JSON.stringify(entry.bonusFlags));
            }
            if (entry.drinks && entry.drinks.length) {
              cur.drinks = cur.drinks || {};
              cur.drinks[p.id] = cur.drinks[p.id] || {};
              cur.drinks[p.id][entry.hole - 1] = entry.drinks.slice();
            }
            cur.playing = cur.playing || [];
            if (cur.playing.indexOf(p.id) === -1) cur.playing.push(p.id);
            if (entry.grp) {
              cur.grpMap = cur.grpMap || {};
              if (!cur.grpMap[p.id]) cur.grpMap[p.id] = entry.grp;
            }
            applied++;
          });
        });
      });
    } catch (e) {}
    try { E._resolveOyesDuplicates(); } catch (e) {}
    E._updatePendingPill();
    return applied;
  };

  // Confirmación desde el snapshot: si la nube ya trae el valor exacto
  // pendiente (lo subió este aparato, otra pestaña u otro dispositivo
  // del mismo responsable), el pendiente se limpia. Un borrado solo se
  // confirma si la fila que existía (baseSig) ya no está.
  E._confirmPendingFromSnapshot = function (data) {
    if (!data) return 0;
    var cleared = 0;
    var changed = false;
    pendingEntries().forEach(function (entry) {
      if (pendingIsOrphan(entry) || (entry.roundId && roundIgnored(entry.roundId))) {
        delete pendingScores[entry.key]; cleared++; changed = true; return;
      }
      var round = null;
      (data.rounds || []).forEach(function (r) {
        if (round) return;
        if (entry.roundId && r.id === entry.roundId) round = r;
        else if (!entry.roundId && entry.genId && r.cfg && r.cfg._gen && r.cfg._gen.id === entry.genId) round = r;
      });
      if (!round) return;
      // No re-etiquetar un pendiente anterior a la creación de esta
      // ronda si ya fue rechazado por cierre: era de la jugada borrada
      // y la sucesora lo estaba protegiendo (punto 12).
      var keyRoundC = pendingKeyRoundId(entry);
      if ((keyRoundC && keyRoundC !== round.id) ||
          (pendingErrorClosed(entry) && entry.updatedAt && round.created_at &&
           entry.updatedAt < Date.parse(round.created_at))) {
        delete pendingScores[entry.key]; cleared++; changed = true; return;
      }
      var playerRows = (data.players || []).filter(function (p) {
        if (p.group_id !== round.group_id) return false;
        if (entry.profileId && p.profile_id === entry.profileId) return true;
        if (entry.playerUuid && p.id === entry.playerUuid) return true;
        if (!entry.profileId && !entry.playerUuid && entry.name &&
            E._normName(p.name) === E._normName(entry.name)) return true;
        return false;
      });
      var rows = (data.scores || []).filter(function (s) {
        return s.round_id === round.id && s.hole === entry.hole &&
          playerRows.some(function (p) { return p.id === s.player_id; });
      });
      if (entry.gross == null) {
        if (!rows.length && entry.baseSig) {
          delete pendingScores[entry.key]; cleared++; changed = true; return;
        }
      } else if (rows.some(function (s) { return sbSig(s.gross, s.units, s.hoyeses) === entry.sig; })) {
        delete pendingScores[entry.key]; cleared++; changed = true; return;
      }
      if (entry.roundId !== round.id || entry.groupId !== round.group_id ||
          (playerRows[0] && entry.playerUuid !== playerRows[0].id)) {
        entry.roundId = round.id;
        entry.groupId = round.group_id;
        if (playerRows[0]) entry.playerUuid = playerRows[0].id;
        changed = true;
      }
    });
    if (changed) savePendingScores();
    return cleared;
  };

  // Oyeses únicos (punto 6, 2026-12-11): si dos capturas simultáneas
  // llegaron con el mismo lugar en el mismo foursome/hoyo, se resuelve
  // igual en todos los aparatos sin perder el score: gana el lugar ya
  // confirmado en la nube sobre el pendiente; si ambos están igual, gana
  // la identidad estable menor (profile_id/uuid/id local). El perdedor
  // queda en el menor lugar libre (o sin lugar si no hay, solo en datos
  // viejos) y su corrección se encola si este aparato lo lleva o es
  // admin; si no, se muestra resuelto y el aparato responsable lo sube.
  // Se avisa una vez por duplicado, no en cada snapshot.
  var oyesNoticeShown = {};
  E._resolveOyesDuplicates = function () {
    var changed = 0;
    try {
      if (typeof S === 'undefined' || !S.activeGroup || !S.groups[S.activeGroup]) return 0;
      var r = S.groups[S.activeGroup].current;
      if (!r || !r.hoyeses) return 0;
      var playing = r.playing || [];
      var grpKey = function (pid) { return String((r.grpMap || {})[pid] || 0); };
      var playerOf = function (pid) { return (S.players || []).find(function (x) { return x.id === pid; }) || {}; };
      var entryOf = function (pid, hole) {
        var lp = playerOf(pid);
        return pendingEntries().find(function (e) {
          if (e.hole !== hole + 1 || !pendingPlayerMatch(e, lp)) return false;
          if (e.roundId && r._sbRoundId) return e.roundId === r._sbRoundId;
          return !e.localGroupId || e.localGroupId === S.activeGroup;
        }) || null;
      };
      for (var hole = 0; hole < 18; hole++) {
        var byGrp = {};
        playing.forEach(function (pid) {
          var v = +(((r.hoyeses || {})[pid] || [])[hole]) || 0;
          if (v > 0) { var gk = grpKey(pid); (byGrp[gk] = byGrp[gk] || []).push({ pid: pid, v: v }); }
        });
        Object.keys(byGrp).forEach(function (gk) {
          var members = playing.filter(function (pid) { return grpKey(pid) === gk; });
          var taken = {};
          byGrp[gk].forEach(function (x) { taken[x.v] = true; });
          var byPlace = {};
          byGrp[gk].forEach(function (x) { (byPlace[x.v] = byPlace[x.v] || []).push(x.pid); });
          Object.keys(byPlace).forEach(function (place) {
            var pids = byPlace[place];
            if (pids.length < 2) return;
            var rank = function (pid) {
              var lp = playerOf(pid);
              var e = entryOf(pid, hole);
              var unconfirmed = (e && +e.hoyeses === +place) ? '1' : '0';
              return unconfirmed + '|' + (lp.profile_id || lp._sbProfileId || lp._sbUuid || pid);
            };
            pids.sort(function (a, b) { return rank(a) < rank(b) ? -1 : (rank(a) > rank(b) ? 1 : 0); });
            pids.slice(1).forEach(function (pid) {
              var alt = 0;
              for (var i = 1; i <= members.length; i++) if (!taken[i]) { alt = i; break; }
              r.hoyeses[pid] = r.hoyeses[pid] || Array(18).fill(null);
              r.hoyeses[pid][hole] = alt || null;
              if (alt) taken[alt] = true;
              changed++;
              var lp = playerOf(pid);
              if (!E.isObserver) {
                var entry = entryOf(pid, hole);
                if (entry) {
                  entry.hoyeses = alt || null;
                  entry.sig = entry.gross == null ? null : sbSig(entry.gross, entry.units, entry.hoyeses);
                  entry.error = null;
                  entry.updatedAt = Date.now();
                  savePendingScores();
                } else if (E.isAdmin || (typeof E.canScorePlayer === 'function' && E.canScorePlayer(lp))) {
                  try { E.noteScoreCapture(pid, hole); } catch (e) {}
                }
              }
              var nk = [r._sbRoundId || r.date || '', gk, hole + 1, pid, place, alt].join('|');
              if (!oyesNoticeShown[nk]) {
                oyesNoticeShown[nk] = true;
                var nm = lp.username || lp.nombre || lp.name || pid;
                try {
                  if (typeof flash === 'function') flash('Oyeses hoyo ' + (hole + 1) + ': el lugar ' + place + ' ya estaba tomado; ' + nm + (alt ? ' quedó en el ' + alt + '.' : ' quedó sin lugar.'));
                } catch (e) {}
              }
            });
          });
        });
      }
    } catch (e) {}
    return changed;
  };

  E._clearPendingIfSig = function (entry, sig) {
    if (!entry || entry.sig !== sig) return false;
    if (!pendingScores[entry.key]) return false;
    delete pendingScores[entry.key];
    savePendingScores();
    E._updatePendingPill();
    return true;
  };

  E._updatePendingPill = function () {
    try { E._setSyncErrors(E.syncErrors || []); } catch (e) {}
  };

  E.ensureGroup = async function (localGroup) {
    var gid = mapId('groups', localGroup.id);
    if (gid) {
      // El mapeo puede apuntar a un grupo borrado (reseteo total en
      // Supabase): verificar que siga existiendo antes de confiar en él.
      // Los ids 'sb:' vienen del snapshot y ya existen en la nube. Para
      // el admin el chequeo es exacto (is_group_member siempre true);
      // para un jugador exige ser miembro, que es el flujo normal.
      if (typeof localGroup.id === 'string' && localGroup.id.indexOf('sb:') !== 0) {
        if (!(await cloudExists('groups', gid))) { clearMap('groups', localGroup.id); gid = null; }
      }
      if (gid) return gid;
    }
    // El grupo local no tiene mapeo (se perdió en un reseteo, o es un
    // grupo viejo de antes de la nube): buscarlo por NOMBRE antes de
    // crear otro. Sin esto, cada sync de un grupo sin mapeo creaba un
    // "Legos" duplicado en la nube (groups.name no tiene unique) y la
    // Mac lo veía dos veces (2026-11-18). La búsqueda es best-effort:
    // por RLS solo devuelve grupos de los que se es miembro; si no se
    // ve, se sigue al insert de abajo como antes.
    try {
      var byName = await E.client.from('groups').select('id').eq('name', localGroup.name).limit(1).maybeSingle();
      if (byName.data && byName.data.id) {
        setMap('groups', localGroup.id, byName.data.id);
        await E.ensureMembership(byName.data.id, E.profile.id);
        return byName.data.id;
      }
    } catch (e) { /* si la búsqueda falla, se sigue al insert */ }
    var res = await E.client.from('groups').insert({ name: localGroup.name, created_by: E.profile.id }).select('id').single();
    if (res.error) throw res.error;
    setMap('groups', localGroup.id, res.data.id);
    await E.client.from('group_members').insert({ group_id: res.data.id, profile_id: E.profile.id });
    return res.data.id;
  };

  // Resolver el profile_id de un jugador por su nombre de Federación.
  // (a) El propio usuario ya se resolvió en ensurePlayer; aquí se busca
  // (b) en profiles un perfil aprobado con el mismo federation_name
  // (insensible a mayúsculas, espacios y acentos). Esto solo devuelve
  // filas desde el celular de Paco: el RLS de profiles
  // (profiles_select_own_or_admin) solo deja ver el propio perfil a los
  // demás, así que en otros celulares la búsqueda no encuentra nada y el
  // jugador queda con profile_id null sin romper nada.
  E.resolveProfileIdByName = async function (name) {
    var norm = function (s) {
      return sinCodigo(String(s || '')).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/\s+/g, ' ').trim();
    };
    var target = norm(name);
    if (!target) return null;
    if (E.profile && norm(E.profile.federation_name) === target) return E.profile.id;
    try {
      var res = await E.client.from('profiles').select('id, federation_name')
        .eq('status', 'approved').limit(200);
      var rows = res.data || [];
      for (var i = 0; i < rows.length; i++) {
        if (norm(rows[i].federation_name) === target) return rows[i].id;
      }
    } catch (e) {}
    return null;
  };

  // Hacer miembro del grupo al jugador (si tiene cuenta). La membresía es
  // lo que le permite VER el grupo, sus jugadores y sus rondas (el RLS
  // exige is_group_member). Solo el admin puede dar de alta a otros
  // (members_insert_self_or_admin); un jugador solo puede insertar su
  // propia membresía. Un fallo aquí NUNCA bloquea la subida de scores.
  E.ensureMembership = async function (groupUuid, profileId) {
    if (!groupUuid || !profileId) return;
    try {
      await E.client.from('group_members').upsert(
        { group_id: groupUuid, profile_id: profileId },
        { onConflict: 'group_id,profile_id' });
    } catch (e) {}
  };

  E.ensurePlayer = async function (groupUuid, localPlayer) {
    if (!groupUuid || !localPlayer) return null;
    var name = localPlayer.nombre || localPlayer.name || '';
    var normName = function (v) {
      return sinCodigo(String(v || '')).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/\s+/g, ' ').trim();
    };
    var fetchRow = async function (uuid) {
      if (!uuid) return null;
      var res = await E.client.from('players')
        .select('id, group_id, name, hp, guest, profile_id').eq('id', uuid).limit(1).maybeSingle();
      if (res.error) throw res.error;
      return res.data || null;
    };
    var acceptRow = async function (row) {
      if (!row || row.group_id !== groupUuid) return null;
      rememberPlayerRow(localPlayer, row, true);
      await E.ensureMembership(groupUuid, row.profile_id || localPlayer.profile_id || localPlayer._sbProfileId);
      return row.id;
    };

    // 1) Candidatos ya conocidos. Solo se reutiliza una fila verificada
    //    EN ESTE grupo. Una fila de otro grupo se recuerda bajo su grupo
    //    real (para volver a Legos sin perderla) y se sigue resolviendo.
    var candidates = [];
    var addCandidate = function (uuid) { if (uuid && candidates.indexOf(uuid) === -1) candidates.push(uuid); };
    addCandidate(playerMapId(localPlayer.id, groupUuid));
    if (localPlayer._sbUuidByGroup) addCandidate(localPlayer._sbUuidByGroup[groupUuid]);
    playerUuidsKnown(localPlayer).forEach(addCandidate);
    for (var ci = 0; ci < candidates.length; ci++) {
      var candidate = candidates[ci];
      var knownRow = await fetchRow(candidate);
      if (!knownRow) {
        // Borrada o no visible por RLS: no se confía en el uuid. Si era el
        // mapeo de este grupo, se limpia solo esa entrada.
        if (playerMapId(localPlayer.id, groupUuid) === candidate) clearPlayerMap(localPlayer.id, groupUuid);
        if (localPlayer._sbUuidByGroup && localPlayer._sbUuidByGroup[groupUuid] === candidate) {
          delete localPlayer._sbUuidByGroup[groupUuid];
        }
        continue;
      }
      var localProfile = localPlayer.profile_id || localPlayer._sbProfileId || null;
      var sameProfile = !!(localProfile && knownRow.profile_id && localProfile === knownRow.profile_id);
      var wrongIdentity = (localProfile && knownRow.profile_id && localProfile !== knownRow.profile_id) ||
        (!sameProfile && normName(knownRow.name) !== normName(name));
      if (wrongIdentity) continue; // _sbUuid heredado de otra persona: ignorar
      if (knownRow.group_id !== groupUuid) {
        rememberPlayerRow(localPlayer, knownRow, false);
        continue;
      }
      return acceptRow(knownRow);
    }

    // Identidad registrada: profile_id manda sobre el nombre. El propio
    // usuario se reconoce también por nombre de Federación.
    var profileId = localPlayer.profile_id || localPlayer._sbProfileId || null;
    if (!profileId && E.profile && normName(name) === normName(E.profile.federation_name)) {
      profileId = E.profile.id;
    }
    if (!profileId && !localPlayer.guest) {
      try { profileId = await E.resolveProfileIdByName(name); } catch (e) {}
    }
    if (profileId) {
      localPlayer.profile_id = profileId;
      localPlayer._sbProfileId = profileId;
    }

    // 2) Fila correcta ya existente en el grupo: por profile_id y, para
    //    invitados/locales sin profile, por nombre normalizado dentro del
    //    grupo. Nunca se busca ni se reutiliza una fila de otro grupo.
    var findInGroup = async function () {
      var res = await E.client.from('players')
        .select('id, group_id, name, hp, guest, profile_id').eq('group_id', groupUuid);
      if (res.error) throw res.error;
      var rows = res.data || [];
      var found = null;
      if (profileId) {
        rows.forEach(function (row) { if (!found && row.profile_id === profileId) found = row; });
        if (found) return found;
      }
      var target = normName(name);
      var nameRows = rows.filter(function (row) { return normName(row.name) === target; });
      if (profileId) {
        // No apropiarse de la fila de otra cuenta con el mismo nombre.
        nameRows = nameRows.filter(function (row) { return !row.profile_id; });
      } else {
        // Invitado/local: preferir fila sin cuenta; si ya fue promovido,
        // la fila con profile del mismo nombre sigue siendo esa persona.
        var guestRows = nameRows.filter(function (row) { return !row.profile_id; });
        if (guestRows.length) nameRows = guestRows;
      }
      return nameRows[0] || null;
    };
    var existing = await findInGroup();
    if (existing) return acceptRow(existing);

    // 3) Crear la fila de ESTE grupo y su membresía.
    var row = {
      group_id: groupUuid,
      name: name,
      hp: Number(localPlayer.hp) || 0,
      guest: !!localPlayer.guest,
      profile_id: profileId,
    };
    var res = await E.client.from('players').insert(row)
      .select('id, group_id, name, hp, guest, profile_id').single();
    if (res.error) {
      // Carrera/unique (group_id, profile_id): otro aparato la creó entre
      // la búsqueda y el insert; se reutiliza la fila correcta del grupo.
      var raced = null;
      try { raced = await findInGroup(); } catch (e) {}
      if (raced) return acceptRow(raced);
      throw res.error;
    }
    var created = Object.assign({}, row, res.data || {}, { group_id: groupUuid });
    return acceptRow(created);
  };

  E.ensureRound = async function (groupUuid, localRound, courseName, opts) {
    localRound.date = localRound.date || sbTodayLocal();
    localRound.cfg = localRound.cfg || {};
    var key = localRound.date + '|' + groupUuid;
    var candidates = [];
    [localRound._sbRoundId, mapId('rounds', localRound._sbKey || key), mapId('rounds', key)]
      .forEach(function (id) { if (id && candidates.indexOf(id) === -1) candidates.push(id); });
    var localGen = roundGenOf(localRound.cfg);
    var localHasScores = localRoundHasScores(localRound);
    var localHasData = localRoundHasData(localRound);
    var deletedError = function (roundId, canonicalId) {
      var err = new Error('La jugada fue borrada. Empieza una nueva, en cero.');
      err.code = 'round-deleted';
      err.roundId = roundId || null;
      err.canonicalRoundId = canonicalId || null;
      return err;
    };
    var createRound = async function (genKind) {
      if (!(await cloudExists('groups', groupUuid))) {
        throw new Error('No se pudo leer el grupo en la nube para guardar la jugada; revisa tu membresía del grupo.');
      }
      var courseId = null;
      if (courseName) {
        var c = await E.client.from('courses').select('id').eq('name', courseName).limit(1).maybeSingle();
        if (c.data) courseId = c.data.id;
      }
      // Nunca insertar cfg heredada verbatim: playingIds/grpMap/
      // presencia/terminados de una jugada anterior contaminaban la
      // ronda nueva aunque playing local estuviera vacío (punto 12).
      // _writePlayingIds escribe el roster real enseguida. La generación
      // sí viaja: es la identidad inequívoca de esta jugada.
      var gen = localGen && localGen.id ? localGen : newRoundGen(genKind);
      if (genKind === 'reset' && !gen.reset) gen = Object.assign({}, gen, { reset: true });
      localRound.cfg._gen = gen;
      var insertCfg = {};
      Object.keys(localRound.cfg || {}).forEach(function (k) {
        if (['playingIds', 'grpMap', 'presence', 'takeover', 'finished', 'dq', 'exit'].indexOf(k) !== -1) return;
        insertCfg[k] = localRound.cfg[k];
      });
      insertCfg._gen = gen;
      var res = await E.client.from('rounds').insert({
        group_id: groupUuid, course_id: courseId, course_name: courseName || null,
        date: localRound.date,
        cfg: insertCfg, status: 'open', created_by: E.profile.id,
      }).select('id').single();
      if (res.error) {
        if (/row-level security|42501/i.test(String(res.error.message || '') + String(res.error.code || ''))) {
          throw new Error('No se pudo crear la jugada en la nube; revisa tu membresía del grupo.');
        }
        throw res.error;
      }
      return linkRound(localRound, { id: res.data.id, date: localRound.date, created_by: E.profile.id }, groupUuid);
    };

    // UNA consulta a las abiertas del grupo/fecha y selección canónica
    // determinística (puntos 12/13). Ya no se adopta "la más reciente"
    // ni se crea otra porque este aparato no trajera enlace: eso era
    // lo que dejaba varias rondas abiertas mezclándose.
    var openRows = await fetchOpenRounds(groupUuid, localRound.date);
    var openScores = openRows.length > 1
      ? await fetchRoundScores(openRows.map(function (r) { return r.id; })) : [];
    var canonical = canonicalRound(openRows, openScores);
    if (!canonical && candidates.length) {
      // Ronda enlazada de otro día (Legos 2026-12-10 abierta al día
      // siguiente, link de ayer): sigue siendo la jugada activa hasta
      // archivarla/borrarla; no se crea otra solo porque la fecha local
      // rodó a hoy.
      var allOpen = await fetchOpenRounds(groupUuid, null);
      var linkedRow = allOpen.find(function (r) { return candidates.indexOf(r.id) !== -1; }) || null;
      if (linkedRow) { canonical = linkedRow; openRows = [linkedRow]; }
    }

    if (canonical) {
      var canonicalGen = roundGenOf(canonical);
      var sameId = localRound._sbRoundId && localRound._sbRoundId === canonical.id;
      var sameGen = !!(localGen && canonicalGen && localGen.id === canonicalGen.id);
      if (sameId && roundIgnored(canonical.id)) {
        // Archivada/descartada en este aparato pero aún abierta en la
        // nube: la jugada local nueva (generación reset o distinta)
        // crea su sucesora; una copia stale de la misma generación no
        // resucita la ignorada.
        if (localGen && (localGen.reset || !canonicalGen || localGen.id !== canonicalGen.id)) {
          return createRound('reset');
        }
        throw deletedError(canonical.id, null);
      }
      if (sameId || sameGen) {
        if (localGen && canonicalGen && localGen.id !== canonicalGen.id) {
          // Mismo id pero generación local distinta: estado mezclado.
          throw deletedError(localRound._sbRoundId, canonical.id);
        }
        localRound.cfg._gen = canonicalGen || localGen || localRound.cfg._gen;
        return linkRound(localRound, canonical, groupUuid);
      }
      // Este aparato ya descartó/archivó la canónica y trae una jugada
      // local nueva deliberada: crea la sucesora reset que manda para
      // todos. La vieja queda supersedida y el snapshot la limpia.
      if (roundIgnored(canonical.id) && !localRound._sbRoundId) {
        return createRound('reset');
      }
      // Generación reset local más nueva que la canónica (Borrar jugada
      // cuya sucesora no se pudo crear): supersede y crea la suya.
      if (localGen && localGen.reset && (+localGen.at || 0) > Math.max(roundGenAt(canonical), Date.parse(canonical.created_at || '') || 0)) {
        for (var di = 0; di < openRows.length; di++) {
          try { await E.client.from('rounds').delete().eq('id', openRows[di].id).select('id'); } catch (e) {}
          markRoundDeleted(openRows[di].id, groupUuid, localRound.date, null);
        }
        return createRound('reset');
      }
      var linkedElsewhere = !!(localRound._sbRoundId && localRound._sbRoundId !== canonical.id);
      var differentGen = !!(localGen && canonicalGen && localGen.id !== canonicalGen.id);
      // Datos de OTRA jugada nunca se suben a la canónica: el llamador
      // resetea en cero y el snapshot adopta la canónica limpia.
      if (localHasData && (differentGen || roundIsReset(canonical) ||
          (linkedElsewhere && roundDeleted(localRound._sbRoundId)))) {
        throw deletedError(localRound._sbRoundId || candidates[0] || null, canonical.id);
      }
      // Enlace obsoleto contra canónica normal sin lápida: recuperación
      // legítima (la fila enlazada desapareció y hay jugada viva del
      // mismo grupo/fecha); se reenlaza sin duplicar ni mezclar con una
      // sucesora reset, que sí habría mandado arriba.
      // Local vacío, solo yo elegido, u offline sin enlace/generación
      // contra una canónica normal: se adopta la única jugada.
      localRound.cfg._gen = canonicalGen || localGen || localRound.cfg._gen;
      return linkRound(localRound, canonical, groupUuid);
    }

    // Sin ronda abierta: si traíamos enlace a una fila borrada/cerrada
    // con scores, no se recrea con lo viejo. Roster sin scores sí puede
    // abrir jugada nueva (reseteo total de la nube, caso Compartir).
    if (candidates.length && localHasScores) {
      var candidateRow = null;
      try { candidateRow = await fetchRoundRow(candidates[0]); } catch (e) {}
      var groupReadable = false;
      try { groupReadable = await cloudExists('groups', groupUuid); } catch (e) {}
      if (groupReadable && (!candidateRow || candidateRow.status !== 'open' || roundIgnored(candidates[0]))) {
        markRoundDeleted(candidates[0], groupUuid, localRound.date || null, null);
        throw deletedError(candidates[0], null);
      }
    }
    candidates.forEach(function (candidate) { unlinkRound(localRound, candidate, roundIgnored(candidate)); });
    return createRound(localGen && localGen.reset ? 'reset' : null);
  };

  // ---- Candado y estado de la sincronización ----------------------------------
  // Una sola sincronización a la vez: si llega otro guardado mientras corre una,
  // se repite al terminar (evita duplicar grupos/rondas/jugadores y pisarse).
  E._syncRunning = false; E._syncAgain = false; E.syncErrors = [];
  E._runSync = async function (fn) {
    while (E._syncRunning) await new Promise(function (r) { setTimeout(r, 150); });
    E._syncRunning = true;
    try { return await fn(); }
    finally {
      E._syncRunning = false;
      if (E._syncAgain) { E._syncAgain = false; E.queueSync(); }
    }
  };
  // Indicador visible: error rojo si algo NO se pudo subir; si solo hay
  // pendientes en cola, aviso azul con el conteo. Un score capturado
  // nunca queda invisible: o está confirmado en la nube o se ve aquí.
  // Tocarlo reintenta.
  E._setSyncErrors = function (errs) {
    E.syncErrors = errs || [];
    try {
      var pending = pendingEntries();
      var pendingError = pending.filter(function (x) { return x.error; })[0] || null;
      var el = document.getElementById('syncPill');
      if (!E.syncErrors.length && !pending.length && pendingStorageOk) {
        if (el) el.remove();
        return;
      }
      if (!el) {
        el = document.createElement('div'); el.id = 'syncPill';
        document.body.appendChild(el);
      }
      el.onclick = function () { E.retrySync(); };
      var isError = !!(E.syncErrors.length || pendingError || !pendingStorageOk);
      el.style.cssText = 'position:fixed;left:10px;bottom:calc(84px + env(safe-area-inset-bottom,0px));max-width:92%;background:' +
        (isError ? '#b3261e' : '#0A2824') +
        ';color:#fff;padding:8px 12px;border-radius:12px;z-index:9998;font-size:13px;box-shadow:0 4px 14px rgba(0,0,0,.3);cursor:pointer';
      if (E._retrying) {
        el.textContent = '⏳ Reintentando subir el score pendiente…';
      } else if (!pendingStorageOk) {
        el.textContent = '⚠️ No se pudo guardar el score pendiente en este aparato — toca para reintentar';
      } else if (E.syncErrors.length) {
        el.textContent = '⚠️ No se guardó en la nube: ' + E.syncErrors[0] +
          (E.syncErrors.length > 1 ? ' (+' + (E.syncErrors.length - 1) + ' más)' : '') +
          (pending.length ? ' · ' + pending.length + ' score(s) pendiente(s), no se pierden' : '') +
          ' — toca para reintentar';
      } else if (pendingError) {
        el.textContent = '⚠️ ' + pending.length + ' score(s) pendiente(s) de subir: ' +
          (pendingError.displayName || pendingError.name || 'jugador') + ' hoyo ' + pendingError.hole + ': ' + pendingError.error +
          ' — toca para reintentar';
      } else {
        el.textContent = '⏳ ' + pending.length + ' score(s) pendiente(s) de subir — toca para reintentar';
      }
    } catch (e) {}
  };
  E.retrySync = async function () {
    if (E._retrying) return;
    // Primero: si el pendiente es huérfano de una jugada borrada, se
    // descarta y el aviso desaparece; tocarlo nunca queda sin efecto.
    var purged = purgeOrphanPendings();
    if (purged && !pendingEntries().length) {
      E._pendingRetryNow = false;
      E._setSyncErrors([]);
      try { if (typeof flash === 'function') flash('🗑️ Ese score era de la jugada borrada; se descartó el pendiente viejo.'); } catch (e) {}
      try { if (typeof render === 'function') render(); } catch (e) {}
      return;
    }
    if (E.isObserver) {
      try { if (typeof flash === 'function') flash('👁️ Estás como observador: cambia a Jugador para reintentar la subida.'); } catch (e) {}
      return;
    }
    E._pendingRetryNow = true;
    E._retrying = true;
    E._setSyncErrors(E.syncErrors || []);
    try {
      // Pendiente varado de otra ronda: reconciliar contra la nube
      // antes de sincronizar, para descartarlo si su ronda fue
      // borrada/supersedida en vez de repintar el mismo aviso.
      var activeRoundId = null;
      try { activeRoundId = S.groups[S.activeGroup].current._sbRoundId; } catch (e) {}
      var stranded = pendingEntries().some(function (entry) {
        return pendingErrorClosed(entry) && entry.roundId && entry.roundId !== activeRoundId;
      });
      if (stranded && typeof E._loadPlayerSnapshotOnce === 'function') {
        try { await E._loadPlayerSnapshotOnce(); } catch (e) {}
        if (!pendingEntries().length) {
          E._pendingRetryNow = false;
          E._setSyncErrors([]);
          try { if (typeof flash === 'function') flash('🗑️ Ese score era de la jugada anterior; se descartó el pendiente viejo.'); } catch (e) {}
          try { if (typeof render === 'function') render(); } catch (e) {}
          return;
        }
      }
      if (typeof E.touchPresence === 'function') E.touchPresence(false);
      E._adoptFailedLocalScores();
      purgeOrphanPendings();
      E._applyPendingScores();
      var g = S.groups[S.activeGroup];
      if (g && g.current) {
        g.current._sbFail = {};
        var hasScores = Object.keys(g.current.scores || {}).some(function (k) {
          return (g.current.scores[k] || []).some(function (x) { return x != null && x !== '' && x !== 0; });
        });
        if ((!g.current.playing || !g.current.playing.length) && !hasScores && !pendingEntries().length) {
          E._pendingRetryNow = false;
          E._setSyncErrors([]);
          return;
        }
      }
      if (E._syncTimer) { clearTimeout(E._syncTimer); E._syncTimer = null; }
      await E.syncCurrentRound();
      var still = pendingEntries().filter(function (x) { return x.error; })[0];
      try {
        if (typeof flash === 'function') {
          flash(still ? ('⚠️ Sigue sin subir: ' + still.error)
                      : '✅ Score pendiente subido a la nube.');
        }
      } catch (e) {}
      try { if (typeof render === 'function') render(); } catch (e) {}
    } catch (e) {
      try { if (typeof flash === 'function') flash('⚠️ No se pudo reintentar: ' + ((e && e.message) || 'sin conexión')); } catch (e2) {}
    } finally {
      E._retrying = false;
      E._setSyncErrors(E.syncErrors || []);
    }
  };

  E.syncCurrentRound = async function () {
    // Envoltorio seguro para las sincronizaciones en segundo plano
    // (queueSync): el error se registra y se reintenta en el próximo
    // guardado, sin romper la app. Quien necesita el motivo real
    // (ensureRoundSynced, al compartir la jugada) llama a
    // _syncCurrentRoundInner, que sí propaga el error.
    if (E._syncRunning) { E._syncAgain = true; return; }
    try { await E._runSync(function () { return E._syncCurrentRoundInner(); }); }
    catch (e) {
      if (e && e.code === 'round-deleted') { E._setSyncErrors([]); return; }
      console.warn('18 EDGE sync (se reintentará en el próximo guardado):', e && e.message ? e.message : e);
      E._setSyncErrors([(e && e.message) ? e.message : 'sin conexión']);
    }
  };
  E._syncCurrentRoundInner = async function (opts) {
    if (E.isObserver) return; // solo lectura: el observador no sube scores
    {
      if (typeof S === 'undefined' || !S.activeGroup || !S.groups[S.activeGroup]) return;
      var g = S.groups[S.activeGroup];
      var r = g.current;
      if (!r) return;
      // Huérfanos de una jugada borrada fuera antes de adoptar/reaplicar:
      // un pendiente viejo no debe crear una ronda sucesora ni repoblar
      // playing (punto 12).
      purgeOrphanPendings();
      // Pendientes primero: adoptar rechazados de la versión anterior y
      // reaplicar la cola encima del estado local, para que el diff de
      // abajo vea cada captura aunque un snapshot haya reemplazado la
      // ronda o cambiado la representación del jugador/grupo.
      E._adoptFailedLocalScores();
      purgeOrphanPendings();
      E._applyPendingScores();
      // Ronda vacia (sin jugadores elegidos): el sync de fondo NO la
      // sube (no crear rondas en la nube solo por abrir un grupo). Solo
      // el camino explicito de Compartir (ensureRoundSynced, con
      // allowEmpty) sincroniza una jugada vacia para poder generar el
      // link: el organizador abre la jugada, la comparte vacia y los
      // jugadores se suman y se marcan su foursome (2026-11-17).
      var allowEmpty = !!(opts && opts.allowEmpty);
      if ((!r.playing || !r.playing.length) && !allowEmpty) {
        var hasScores = Object.keys(r.scores || {}).some(function (k) {
          return (r.scores[k] || []).some(function (x) { return x != null && x !== '' && x !== 0; });
        });
        var relevantPending = pendingEntries().filter(function (entry) {
          return (!entry.date || entry.date === r.date) &&
            (entry.localGroupId === S.activeGroup ||
             (entry.groupName && E._normName(entry.groupName) === E._normName(g.name)) ||
             (r._sbRoundId && entry.roundId === r._sbRoundId));
        });
        if (!hasScores && !relevantPending.length) E._setSyncErrors([]);
        if (!relevantPending.length) return;
        // Con pendientes de ESTA jugada sí se sincroniza aunque playing
        // venga vacío: la cola reaplicada ya repuso jugador y score.
      }
      var groupUuid = await E.ensureGroup(g);
      var courseName = null;
      try { var cc = (typeof curCourse === 'function') ? curCourse() : null; courseName = cc ? cc.name : null; } catch (e) {}
      var roundUuid;
      try {
        roundUuid = await E.ensureRound(groupUuid, r, courseName);
      } catch (e) {
        if (e && e.code === 'round-deleted') {
          resetDeletedRound(S.activeGroup, r, Object.keys(S.courses || {}));
          try { if (typeof save === 'function') save(); } catch (e2) {}
          try { if (typeof flash === 'function') flash('🗑️ La jugada fue borrada. Empieza una nueva, en cero y con todo apagado.'); } catch (e2) {}
          try { if (typeof render === 'function') render(); } catch (e2) {}
        }
        throw e;
      }
      if (g.current !== r) {
        var staleErr = new Error('La jugada cambió mientras sincronizaba; se descarta la sincronización vieja.');
        staleErr.code = 'round-deleted';
        throw staleErr;
      }
      // Completar la identidad de pendientes capturados antes de que el
      // grupo/ronda tuvieran uuid en este aparato.
      (function () {
        var changed = false;
        pendingEntries().forEach(function (entry) {
          var sameGroup = entry.groupId ? entry.groupId === groupUuid
            : (entry.localGroupId === S.activeGroup ||
               (entry.groupName && E._normName(entry.groupName) === E._normName(g.name)));
          if (!sameGroup) return;
          if (entry.roundId && entry.roundId !== roundUuid) return;
          // Nunca re-etiquetar a esta ronda un pendiente capturado en
          // otra (clave distinta) o ya rechazado por cierre sin ronda:
          // era de la jugada borrada (punto 12).
          var keyRoundS = pendingKeyRoundId(entry);
          if (keyRoundS && keyRoundS !== roundUuid) {
            delete pendingScores[entry.key]; changed = true; return;
          }
          if (!entry.roundId && pendingErrorClosed(entry)) {
            delete pendingScores[entry.key]; changed = true; return;
          }
          if (!entry.roundId && entry.date && r.date && entry.date !== r.date) return;
          // Identidad exacta (puntos 12/13): un pendiente sin ronda solo
          // se etiqueta si su generación es la de esta jugada. Sin
          // generación y con sucesora reset, era de la jugada anterior.
          var localGenS = r.cfg && r.cfg._gen;
          if (!entry.roundId && entry.genId && !(localGenS && entry.genId === localGenS.id)) {
            delete pendingScores[entry.key]; changed = true; return;
          }
          if (!entry.roundId && !entry.genId && localGenS && (localGenS.reset || localGenS.cleanup)) {
            delete pendingScores[entry.key]; changed = true; return;
          }
          if (entry.groupId !== groupUuid || entry.roundId !== roundUuid) {
            entry.groupId = groupUuid;
            entry.roundId = roundUuid;
            changed = true;
          }
        });
        if (changed) savePendingScores();
      })();
      E._applyPendingScores();

      // Auto-membresía al compartir (requisito de Paco 2026-11-17): asegurar
      // TODOS los convocados (r.playing) con su fila players y su membresía,
      // aunque todavía no tengan scores. Antes solo se aseguraba a quien ya
      // tenía un score, así que con 0 scores nadie quedaba en el grupo y el
      // RLS (is_group_member) le escondía el grupo y la jugada a quien
      // tocara el link. La regla de máximo 4 registradores no cambia: solo
      // cuenta quienes registran scores (abajo).
      // Un jugador que no se puede asegurar (p. ej. el RLS aún no deja a
      // un no-admin crear la fila de un ausente registrado —migración 0010
      // pendiente—) NO debe tumbar toda la sincronización: se avisa y se
      // sigue con los demás; ese jugador simplemente no queda en el roster
      // de la nube hasta que su fila exista.
      for (var pi = 0; pi < (r.playing || []).length; pi++) {
        var _lp = (S.players || []).find(function (x) { return x.id === r.playing[pi]; });
        if (_lp) {
          try { await E.ensurePlayer(groupUuid, _lp); }
          catch (e) { console.warn('18 EDGE: no se pudo asegurar al jugador ' + (_lp.name || _lp.nombre || _lp.id) + ':', e && e.message ? e.message : e); }
        }
      }

      // Lista compartida de la jugada (2026-11-17): el roster del día vive
      // en rounds.cfg.playingIds (uuids de Supabase): los elegidos en Hoy
      // por el organizador + los que se suman por el link. Sin esto, quien
      // tocaba el link caía en la jugada con playing vacío y tenía que
      // volver a elegir jugadores a mano en su celular.
      try {
        await E._writePlayingIds(r, roundUuid, groupUuid);
      } catch (e) {
        if (!e || e.code !== 'EDGE18_ROUND_GONE') throw e;
        // La ronda se borró/cerró o dejó de leerse entre ensureRound y
        // la escritura de elegidos. Recuperación una sola vez: olvidar
        // el enlace obsoleto (queda ignorado, no resucita) y reenlazar
        // la jugada viva del grupo/fecha o crearla. Los elegidos,
        // foursomes, casillas y scores locales se conservan; las líneas
        // base se reinician para no quitar elegidos de la jugada viva
        // ni dejar scores sin re-subir a la nueva fila.
        unlinkRound(r, roundUuid, true);
        roundUuid = await E.ensureRound(groupUuid, r, courseName, { recover: true });
        await E._writePlayingIds(r, roundUuid, groupUuid);
      }

      // La ronda ya existe en la nube (creada/adoptada en este sync):
      // el canal Realtime debe seguirla desde ya (2026-12-10).
      try { await E.ensureRoundSubscription(roundUuid); } catch (e) {}
      // Solo se sube lo que ESTE celular cambió desde lo último subido o bajado
      // (r._sbSent: firma por jugador/hoyo). Así un celular desactualizado no
      // vuelve a subir lo viejo, y borrar un score también se propaga.
      // Los errores del servidor (permiso, máximo 4 registradores, ronda cerrada)
      // ya no se tragan: se juntan y se muestran en el indicador ⚠️.
      r._sbSent = r._sbSent || {};
      r._sbFail = r._sbFail || {};
      var errs = [];
      var nameOf = function (pid) { var p = (S.players || []).find(function (x) { return x.id === pid; }); return p ? (p.username || p.nombre || p.name || pid) : pid; };
      // Pendientes de ESTA ronda: se fuerzan al diff aunque playing,
      // recBy o _sbFail los saltaran. Al reabrir/actualizar o al tocar
      // reintentar, un rechazo anterior no congela el primer intento.
      var eligiblePending = pendingEntries().filter(function (entry) {
        return entry.groupId === groupUuid && entry.roundId === roundUuid;
      });
      var pendingFor = function (localPid, hole) {
        var lp = (S.players || []).find(function (x) { return x.id === localPid; });
        var found = null;
        // Buscar también en la cola viva: noteScoreCapture puede crear
        // el pendiente dentro de este mismo diff, después de calcular
        // eligiblePending; si no se encuentra, no se limpia al subir y
        // luego pisaría una corrección posterior con el valor viejo.
        pendingEntries().forEach(function (entry) {
          if (!found && entry.hole === hole && entry.groupId === groupUuid &&
              entry.roundId === roundUuid && lp && pendingPlayerMatch(entry, lp)) found = entry;
        });
        return found;
      };
      var retryPendingNow = !!(E._pendingRetryNow || E._pendingRetryArmed);
      if (retryPendingNow) {
        eligiblePending.forEach(function (entry) {
          if (entry.localPid) delete r._sbFail[entry.localPid + ':' + entry.hole];
          (S.players || []).forEach(function (p) {
            if (pendingPlayerMatch(entry, p)) delete r._sbFail[p.id + ':' + entry.hole];
          });
        });
      }
      var ups = [], dels = [];
      (r.playing || []).forEach(function (localPid) {
        // Solo se suben los scores de los jugadores que ESTE celular
        // registra (yo mismo y los que yo marqué en "Elegir jugadores").
        // Sin este filtro, el celular intentaba subir también los scores
        // de los demás jugadores (que bajó de la nube) cuando su firma
        // local no coincidía con lo último subido, y el servidor lo
        // rechazaba con "lo capturó otra persona" (solo el responsable
        // o el administrador puede actualizar un score). Eso es lo que
        // le salía a Sergio en el iPad: "Francisco hoyo 3" aunque él va
        // solo y va en el hoyo 10. El filtro aplica TAMBIÉN al
        // administrador: antes el admin se saltaba el filtro y su celular
        // subía los scores de otros jugadores, quedándose como
        // responsable (recorder_profile_id) de esos scores en la nube y
        // bloqueando que el jugador corrigiera su propio score (2026-11-22,
        // Paco: su iPhone subió el 5 de Sergio y Sergio ya no podía
        // corregir su hoyo 9 a 4). El admin solo sube lo que registra,
        // igual que los demás.
        var _lp = null;
        try { _lp = (S.players || []).find(function (x) { return x.id === localPid; }); } catch (e) {}
        if (_lp && !E.canScorePlayer(_lp)) return;
        var arr = (r.scores && r.scores[localPid]) || [];
        for (var idx = 0; idx < 18; idx++) {
          var gross = arr[idx];
          var has = !(gross == null || gross === '' || gross === 0);
          var units = (r.units && r.units[localPid] && r.units[localPid][idx]) || 0;
          var hoy = (r.hoyeses && r.hoyeses[localPid] && r.hoyeses[localPid][idx]);
          if (hoy === undefined) hoy = null;
          var sig = has ? sbSig(gross, units, hoy) : null;
          var sent = (r._sbSent[localPid] && r._sbSent[localPid][idx + 1]) || null;
          if (sig === sent) continue;
          // Responsable conocido distinto (2026-12-09): corregir un score
          // anterior recalcula units de hoyos siguientes; si alguno lo
          // capturó otra persona, el RLS solo deja actualizarlo a esa
          // persona o al administrador. No se intenta subir (evita el
          // error y que _sbFail congele el valor): queda local hasta que
          // el responsable o el administrador sincronice.
          var knownRec = r._sbRecorders && r._sbRecorders[localPid] && r._sbRecorders[localPid][idx + 1];
          var pend = pendingFor(localPid, idx + 1);
          if (knownRec && E.profile && knownRec !== E.profile.id && !E.isAdmin && !pend) continue;
          if (r._sbFail[localPid + ':' + (idx + 1)] === String(sig) && !(pend && retryPendingNow)) {
            // Ya rechazado con este valor: no insistir en automático,
            // pero el pendiente queda visible y reintentable a mano.
            if (pend && pend.error) errs.push(nameOf(localPid) + ' hoyo ' + (idx + 1) + ': ' + pend.error);
            continue;
          }
          // Toda diferencia local que este aparato va a subir queda
          // anotada como pendiente antes de intentarlo: si el sync se
          // corta o el servidor rechaza, sobrevive cierre/snapshot.
          if (!pend && !sent && r.cfg && r.cfg._gen && (r.cfg._gen.reset || r.cfg._gen.cleanup)) {
            // En una sucesora reset, una diferencia sin pendiente ni
            // base confirmada puede ser un score stale de la jugada
            // anterior: no se inventa pendiente ni se sube. Las
            // capturas reales entran por noteScoreCapture en el modal.
            continue;
          }
          if (!pend) {
            E.noteScoreCapture(localPid, idx);
            pend = pendingFor(localPid, idx + 1);
            if (pend) {
              pend.groupId = groupUuid; pend.roundId = roundUuid;
              eligiblePending.push(pend);
              savePendingScores();
            }
          }
          if (has) ups.push({ localPid: localPid, hole: idx + 1, gross: Number(gross), units: units, hoyeses: hoy, sig: sig, pendingKey: pend ? pend.key : null });
          else dels.push({ localPid: localPid, hole: idx + 1, sig: null, pendingKey: pend ? pend.key : null });
        }
      });
      // Pendientes que el diff no incluyó (jugador fuera de playing,
      // recBy cambiado, representación distinta, borrado sin baseSig):
      // entran igual, con su identidad persistente.
      eligiblePending.forEach(function (entry) {
        var inUps = ups.some(function (x) { return x.pendingKey === entry.key; });
        var inDels = dels.some(function (x) { return x.pendingKey === entry.key; });
        if (inUps || inDels) return;
        var lp = (S.players || []).find(function (p) { return pendingPlayerMatch(entry, p); });
        var localPid = lp ? lp.id : (entry.localPid || ('sb:' + entry.playerUuid));
        if (r._sbFail[localPid + ':' + entry.hole] === String(entry.sig) && !retryPendingNow) {
          if (entry.error) errs.push((entry.displayName || entry.name || nameOf(localPid)) + ' hoyo ' + entry.hole + ': ' + entry.error);
          return;
        }
        if (entry.gross == null) {
          dels.push({ localPid: localPid, hole: entry.hole, sig: null, pendingKey: entry.key });
        } else {
          ups.push({ localPid: localPid, hole: entry.hole, gross: entry.gross,
            units: entry.units || 0, hoyeses: entry.hoyeses == null ? null : entry.hoyeses,
            sig: entry.sig, pendingKey: entry.key });
        }
      });
      var uuidCache = {};
      var uuidFor = async function (localPid, pendingKey) {
        if (uuidCache[localPid] !== undefined) return uuidCache[localPid];
        var lp = (S.players || []).find(function (x) { return x.id === localPid; });
        var u = null;
        try {
          if (lp) u = await E.ensurePlayer(groupUuid, lp);
          else if (pendingKey && pendingScores[pendingKey] && pendingScores[pendingKey].playerUuid) {
            u = pendingScores[pendingKey].playerUuid;
          }
        } catch (e) {
          var msg = 'no se pudo registrar a ' + nameOf(localPid) + ' en la nube (' + ((e && e.message) || 'error') + ')';
          errs.push(msg);
          if (pendingKey && pendingScores[pendingKey]) {
            pendingScores[pendingKey].error = msg;
            savePendingScores();
          }
        }
        uuidCache[localPid] = u; return u;
      };
      var markSent = function (localPid, hole, sig, pendingKey) {
        r._sbSent[localPid] = r._sbSent[localPid] || {};
        if (sig == null) delete r._sbSent[localPid][hole]; else r._sbSent[localPid][hole] = sig;
        if (r._sbFail) delete r._sbFail[localPid + ':' + hole];
        // Solo se limpia el pendiente si la nube confirmó ESE valor:
        // una corrección capturada durante el sync tiene otra firma y
        // sigue pendiente.
        if (pendingKey && pendingScores[pendingKey]) {
          E._clearPendingIfSig(pendingScores[pendingKey], sig);
        }
      };
      var fail = function (it, msg) {
        r._sbFail[it.localPid + ':' + it.hole] = String(it.sig == null ? null : it.sig);
        errs.push(nameOf(it.localPid) + ' hoyo ' + it.hole + ': ' + msg);
        if (it.pendingKey && pendingScores[it.pendingKey] &&
            pendingScores[it.pendingKey].sig === (it.sig == null ? null : it.sig)) {
          pendingScores[it.pendingKey].error = msg;
          pendingScores[it.pendingKey].updatedAt = Date.now();
          savePendingScores();
        }
      };
      var friendly = function (e) {
        var m = (e && e.message) || 'error';
        if (/row-level security|42501/i.test(m + ((e && e.code) || ''))) return 'lo capturó otra persona o la jugada ya está cerrada';
        return m;
      };
      // Subidas: primero en lote; si el servidor rechaza alguna fila, una por una para aislar cuál.
      // Representaciones duplicadas del mismo jugador pueden generar dos
      // items para el mismo player_id/hoyo: se deduplica la fila (un
      // upsert en lote con la misma clave de conflicto dos veces falla
      // en Postgres) y al confirmar se marcan todas las representaciones.
      var rowsUp = [];
      var rowsUpByKey = {};
      for (var ui = 0; ui < ups.length; ui++) {
        var pu = await uuidFor(ups[ui].localPid, ups[ui].pendingKey);
        if (!pu) continue;
        if (ups[ui].pendingKey && pendingScores[ups[ui].pendingKey] &&
            pendingScores[ups[ui].pendingKey].playerUuid !== pu) {
          pendingScores[ups[ui].pendingKey].playerUuid = pu;
          savePendingScores();
        }
        var knownRecUp = r._sbRecorders && r._sbRecorders[ups[ui].localPid] && r._sbRecorders[ups[ui].localPid][ups[ui].hole];
        var rowKey = pu + '|' + ups[ui].hole;
        var rowUp = { round_id: roundUuid, player_id: pu, hole: ups[ui].hole, gross: ups[ui].gross, units: ups[ui].units, hoyeses: ups[ui].hoyeses, recorder_profile_id: knownRecUp || E.profile.id };
        if (rowsUpByKey[rowKey]) {
          rowsUpByKey[rowKey].items.push(ups[ui]);
          if (ups[ui].pendingKey) rowsUpByKey[rowKey].row = rowUp; // el pendiente manda
        } else {
          var holder = { items: [ups[ui]], row: rowUp };
          rowsUpByKey[rowKey] = holder;
          rowsUp.push(holder);
        }
      }
      var markRowUp = function (x) {
        x.items.forEach(function (it) {
          markSent(it.localPid, it.hole, it.sig, it.pendingKey);
          r._sbRecorders = r._sbRecorders || {};
          r._sbRecorders[it.localPid] = r._sbRecorders[it.localPid] || {};
          r._sbRecorders[it.localPid][it.hole] = x.row.recorder_profile_id;
        });
      };
      if (rowsUp.length) {
        var bulk = await E.client.from('hole_scores').upsert(rowsUp.map(function (x) { return x.row; }), { onConflict: 'round_id,player_id,hole' });
        if (!bulk.error) { rowsUp.forEach(markRowUp); }
        else {
          for (var k = 0; k < rowsUp.length; k++) {
            var one = await E.client.from('hole_scores').upsert(rowsUp[k].row, { onConflict: 'round_id,player_id,hole' });
            if (one.error) rowsUp[k].items.forEach(function (it) { fail(it, friendly(one.error)); });
            else markRowUp(rowsUp[k]);
          }
        }
      }
      // Borrados (solo quien capturó el score puede borrarlo; el servidor lo hace cumplir).
      var delsSeen = {};
      for (var di = 0; di < dels.length; di++) {
        var d = dels[di];
        var pd = await uuidFor(d.localPid, d.pendingKey);
        if (!pd) continue;
        var delKey = pd + '|' + d.hole;
        if (delsSeen[delKey]) { markSent(d.localPid, d.hole, null, d.pendingKey); continue; }
        delsSeen[delKey] = true;
        var dr = await E.client.from('hole_scores').delete().eq('round_id', roundUuid).eq('player_id', pd).eq('hole', d.hole).select('hole');
        if (dr.error) fail(d, friendly(dr.error));
        else if (!dr.data || !dr.data.length) {
          // 0 filas borradas: ya no existía (ok) o lo capturó otra persona (no se puede borrar).
          var chk = await E.client.from('hole_scores').select('hole').eq('round_id', roundUuid).eq('player_id', pd).eq('hole', d.hole).limit(1);
          if (chk.data && chk.data.length) fail(d, 'lo capturó otra persona; solo ella (o el administrador) puede borrarlo');
          else markSent(d.localPid, d.hole, null, d.pendingKey);
        } else markSent(d.localPid, d.hole, null, d.pendingKey);
      }
      // Poya en vivo (0006): solo el estado de la Poya se sincroniza para
      // que el observador la vea en vivo. Las demás apuestas (duelos,
      // parejas, Skins, Stableford, Best Ball, Fivesomes, doble o nada)
      // NO se suben a Supabase: viven solo en cada celular. Sus
      // ENCENDIDOS (las casillas de "Qué se juega hoy") sí viajan en
      // rounds.cfg (2026-11-18); lo que no viaja son los montos y el
      // detalle por duelo.
      await E.syncPoyaState(roundUuid, groupUuid);
      E._pendingRetryNow = false;
      E._pendingRetryArmed = false;
      E._setSyncErrors(errs);
    }
  };

  // Escribir la lista compartida de la jugada (rounds.cfg.playingIds).
  // Roster del día = elegidos en Hoy + sumados por el link. Unión con
  // read-modify-write: se lee el cfg actual de la nube y se escribe la
  // unión con el playing local, para que dos jugadores que se sumen casi
  // al mismo tiempo (o desde dos celulares) no se borren entre sí. Lo que
  // este celular quitó desde la última lista vista (localRound
  // ._sbPlayingIds) sí se quita: así el organizador puede sacar a alguien
  // de la jugada y se propaga a los demás. Sin migración:
  // rounds_update_member (0002) permite update a cualquier miembro
  // aprobado del grupo. Solo se escribe cuando la lista cambia; no toca
  // las demás claves de cfg (se parte del cfg de la nube).
  // Limitación conocida: dos escrituras exactamente simultáneas pueden
  // pisarse (gana la última); la siguiente sincronización del perdedor
  // vuelve a sumar a su jugador, porque su playing local aún lo trae.
  // Lista compartida de la jugada (2026-11-17): el roster del día vive en
  // rounds.cfg.playingIds (uuids de Supabase) y la asignación de foursomes
  // en rounds.cfg.grpMap ({uuidJugador: nºFoursome}). Escribirlos es una
  // ---- "Qué se juega hoy": las casillas SÍ viajan (2026-11-18) --------
  // Encontrado en vivo por Paco: prendió Individuales en su iPhone y en
  // la Mac seguía apagado. Causa: rounds.cfg solo subía playingIds y
  // grpMap ("SIN tocar las demás claves (apuestas, etc.)"), y el merge
  // solo adoptaba el cfg de la nube si el local estaba vacío (nunca lo
  // está: trae los valores por defecto). Las casillas (Individuales,
  // Parejas y los duelos aislados "Juega") son CONFIGURACIÓN de la
  // jugada, como la lista de elegidos: si no viajan, cada celular juega
  // con sus propias casillas y los totales no coinciden. Los MONTOS y el
  // detalle de las apuestas siguen sin subirse (privacidad del
  // observador); solo viajan los encendidos/apagados.
  // Regla (igual que grpMap, asimétrica a propósito):
  // * Al SUBIR ('up'): lo local gana, salvo que no haya cambiado desde lo
  //   último visto en la nube (lastSeen) — entonces manda la nube. Así un
  //   celular desactualizado no pisa el cambio de otro al guardar un score.
  // * Al BAJAR ('down'): lo local gana SOLO si cambió desde lo último
  //   visto; si no, manda la nube. Así el cambio se propaga a todos.
  // Los duelos/parejas aislados solo guardan las casillas prendidas
  // (ausente = apagado, como en la app).
  E._fmtKeys = ['playInd', 'playPar'];
  E._fmtObjKeys = ['duelsOn', 'teamOn', 'adjOn', 'finished', 'dq'];
  // (2026-11-18) Quién lleva el score de quién: recBy es un mapa
  // jugadorLocal -> perfil del que lo marcó en "Elegir jugadores".
  // Viaja en el cfg como las casillas, con la misma regla local-vs-nube.
  // Los valores son perfiles (strings), no booleanos: se comparan con ===.
  // (2026-11-18) Montos de apuesta y ajustes: bets es un mapa clave de
  // duelo -> {u1, u2, u3, vManual} (los montos de 1a/2a vuelta y Medal y
  // la ventaja manual); adj es un mapa clave de duelo -> número (el
  // ajuste). Viajan en el cfg como las casillas, con la misma regla.
  // Las claves de duelo son ESTABLES entre aparatos (profile_id o uuid,
  // no el id local: pkey/adjKey en la app), así que no hay que traducirlas.
  // (2026-11-22) Mesa de salida: teeMap es un mapa jugadorLocal -> id de
  // la mesa (string). Viaja en el cfg como recBy, con la misma regla y
  // la misma traducción de claves local -> uuid de la nube. Sin esto, la
  // mesa que un jugador eligió en su celular no se reconoce en los demás
  // y cada aparato calcula el handicap con una mesa distinta (Sergio en
  // Azules con 3 en el iPad y en Blancas con 2 en el iPhone: el duelo de
  // la segunda vuelta salía $40 en uno y $60 en el otro).
  // (2026-11-23) Oyeses de la Poya: poyaHoyeses es un mapa índice de
  // hoyo -> id del ganador de cada par 3. Las CLAVES son estables (no se
  // traducen) y los VALORES son ids de jugador (sí se traducen local ->
  // uuid de la nube, como recBy/teeMap). Sin esto, los oyeses marcados
  // en un celular no se veían en los demás y la Poya repartía distinto
  // en cada aparato (Paco en vivo: iPhone $1900 en premios, Mac $1200).
  E._fmtValKeys = ['recBy', 'bets', 'adj', 'chOverride', 'teeMap', 'poyaHoyeses', 'presence', 'takeover', 'exit'];
  // Igualdad profunda (para los montos de apuesta, que son objetos).
  // JSON.stringify no sirve: el jsonb de Postgres no conserva el orden
  // de las claves, así que dos objetos iguales pueden serializar distinto.
  E._deepEq = function (a, b) {
    if (a === b) return true;
    if (a == null || b == null) return a === b;
    if (typeof a !== 'object' || typeof b !== 'object') return a === b;
    var ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) {
      if (ka[i] !== kb[i]) return false;
      if (!E._deepEq(a[ka[i]], b[kb[i]])) return false;
    }
    return true;
  };
  E._fmtOf = function (cfg) {
    var c = cfg || {};
    var o = { playInd: c.playInd === true, playPar: c.playPar === true, duelsOn: {}, teamOn: {}, adjOn: {}, finished: {}, dq: {}, recBy: {}, bets: {}, adj: {}, chOverride: {}, teeMap: {}, poyaHoyeses: {}, presence: {}, takeover: {}, exit: {} };
    E._fmtObjKeys.forEach(function (k) {
      var src = (c[k] && typeof c[k] === 'object') ? c[k] : {};
      Object.keys(src).forEach(function (x) {
        if (src[x] !== true) return;
        var key = x;
        if (k === 'duelsOn') { var pp = String(x).split('|'); if (pp.length === 2 && pp[0] > pp[1]) key = pp[1] + '|' + pp[0]; }
        o[k][key] = true;
      });
    });
    E._fmtValKeys.forEach(function (k) {
      var src = (c[k] && typeof c[k] === 'object') ? c[k] : {};
      Object.keys(src).forEach(function (x) {
        var v = src[x];
        if (k === 'bets') {
          if (v && typeof v === 'object') {
            // Clave canónica del duelo (2026-12-11): sin esto, "Aplicar a
            // todos" creaba julian|sebastian en un aparato y el otro
            // buscaba sebastian|julian y veía el monto viejo.
            var pp = String(x).split('|'), ck = x, vm = (v.vManual == null ? '' : String(v.vManual));
            if (pp.length === 2 && pp[0] > pp[1]) { ck = pp[1] + '|' + pp[0]; if (vm !== '' && !isNaN(+vm)) vm = String(-(+vm)); }
            if (!(ck in o.bets) || ck === x) o.bets[ck] = { u1: +v.u1 || 0, u2: +v.u2 || 0, u3: +v.u3 || 0, vManual: vm };
          }
        } else if (k === 'adj') {
          if (typeof v === 'number' && v) {
            var pp2 = String(x).split('|'), ck2 = x, vv = v;
            if (pp2.length === 2 && pp2[0] > pp2[1]) { ck2 = pp2[1] + '|' + pp2[0]; vv = -v; }
            if (!(ck2 in o.adj) || ck2 === x) o.adj[ck2] = vv;
          }
        } else if (k === 'chOverride') {
          if (typeof v === 'number' && !isNaN(v)) o.chOverride[x] = v;
        } else if (k === 'presence') {
          if (typeof v === 'number' && v > 0) o.presence[x] = v;
        } else if (typeof v === 'string' && v) {
          o[k][x] = v;
        }
      });
    });
    return o;
  };
  E._fmtEq = function (a, b) {
    var x = a || {}, y = b || {};
    if ((x.playInd === true) !== (y.playInd === true)) return false;
    if ((x.playPar === true) !== (y.playPar === true)) return false;
    var ok = true;
    E._fmtObjKeys.forEach(function (k) {
      var xo = (x[k] && typeof x[k] === 'object') ? x[k] : {};
      var yo = (y[k] && typeof y[k] === 'object') ? y[k] : {};
      var keys = {};
      Object.keys(xo).forEach(function (t) { keys[t] = true; });
      Object.keys(yo).forEach(function (t) { keys[t] = true; });
      Object.keys(keys).forEach(function (t) { if ((xo[t] === true) !== (yo[t] === true)) ok = false; });
    });
    E._fmtValKeys.forEach(function (k) {
      var xo = (x[k] && typeof x[k] === 'object') ? x[k] : {};
      var yo = (y[k] && typeof y[k] === 'object') ? y[k] : {};
      var keys = {};
      Object.keys(xo).forEach(function (t) { keys[t] = true; });
      Object.keys(yo).forEach(function (t) { keys[t] = true; });
      Object.keys(keys).forEach(function (t) { if (!E._deepEq(xo[t], yo[t])) ok = false; });
    });
    return ok;
  };
  // Lo último visto (_sbFmt, en claves de la nube) en ids de ESTE celular,
  // para compararlo en la bajada con lo local y con el cfg de la nube ya
  // traducido. Se traducen las mismas llaves que en la subida: las claves
  // de recBy y teeMap y los valores de poyaHoyeses (jugadores). Un uuid
  // sin jugador local se queda igual.
  E._fmtSeenLocal = function (fmt, resolvePid) {
    if (!fmt || typeof resolvePid !== 'function') return fmt;
    var loc = function (u) { return (u && resolvePid(u)) || u; };
    var keys = function (m) {
      var out = {};
      Object.keys(m || {}).forEach(function (u) { out[loc(u)] = m[u]; });
      return out;
    };
    var o = Object.assign({}, fmt);
    if (fmt.recBy) o.recBy = keys(fmt.recBy);
    if (fmt.teeMap) o.teeMap = keys(fmt.teeMap);
    if (fmt.poyaHoyeses) {
      o.poyaHoyeses = {};
      Object.keys(fmt.poyaHoyeses).forEach(function (h) { var v = fmt.poyaHoyeses[h]; o.poyaHoyeses[h] = v ? loc(v) : v; });
    }
    return o;
  };
  E._mergeFmt = function (localCfg, cloudCfg, lastSeen, dir) {
    // Canonicalizar claves de duelo ANTES de fusionar (2026-12-11, punto 3):
    // una clave legacy invertida y la canónica son EL MISMO duelo. Sin esto,
    // un aparato desactualizado con solo la invertida interpretaba la
    // canónica recién aplicada como borrada y la quitaba de la nube
    // (Paquirri-juliang quedó 20/20/20 tras aplicar 50/100/50 a todos).
    var canonCfg = function (c) {
      if (!c) return c;
      var f = E._fmtOf(c), o = Object.assign({}, c);
      o.bets = f.bets; o.duelsOn = f.duelsOn; o.adj = f.adj;
      return o;
    };
    var lc = canonCfg(localCfg) || {}, cc = canonCfg(cloudCfg) || {};
    lastSeen = canonCfg(lastSeen);
    var out = { playInd: false, playPar: false, duelsOn: {}, teamOn: {}, adjOn: {}, finished: {}, dq: {}, recBy: {}, bets: {}, adj: {}, chOverride: {}, teeMap: {}, poyaHoyeses: {}, presence: {}, takeover: {}, exit: {} };
    E._fmtKeys.forEach(function (k) {
      var lv = lc[k] === true, cv = cc[k] === true;
      var seen = !!(lastSeen && typeof lastSeen[k] !== 'undefined');
      var changed = seen && (lv !== (lastSeen[k] === true));
      out[k] = (dir === 'up') ? ((seen && !changed) ? cv : lv) : (changed ? lv : cv);
    });
    E._fmtObjKeys.forEach(function (k) {
      var lo = (lc[k] && typeof lc[k] === 'object') ? lc[k] : {};
      var co = (cc[k] && typeof cc[k] === 'object') ? cc[k] : {};
      var so = (lastSeen && lastSeen[k] && typeof lastSeen[k] === 'object') ? lastSeen[k] : {};
      var keys = {};
      [lo, co, so].forEach(function (o) { Object.keys(o).forEach(function (t) { keys[t] = true; }); });
      var mo = {};
      Object.keys(keys).forEach(function (t) {
        var lv = lo[t] === true, cv = co[t] === true;
        var seen = Object.prototype.hasOwnProperty.call(so, t);
        var changed = seen && (lv !== (so[t] === true));
        // Regla unificada (2026-11-18, corrección del borrado por un
        // celular desactualizado): si este celular cambió la casilla
        // desde lo último visto, manda lo local (incluido apagarla);
        // si no la cambió, manda la nube; si NUNCA la vio, manda lo que
        // tenga valor (lo local si lo creó, si no la nube). La regla
        // anterior, al subir, tomaba lo local cuando nunca se había visto
        // la casilla, y un celular desactualizado BORRABA de la nube un
        // duelo o un responsable que otro prendió después de su snapshot.
        var mv = changed ? lv : (seen ? cv : (lv || cv));
        if (mv) mo[t] = true;
      });
      out[k] = mo;
    });
    E._fmtValKeys.forEach(function (k) {
      var lo = (lc[k] && typeof lc[k] === 'object') ? lc[k] : {};
      var co = (cc[k] && typeof cc[k] === 'object') ? cc[k] : {};
      var so = (lastSeen && lastSeen[k] && typeof lastSeen[k] === 'object') ? lastSeen[k] : {};
      var keys = {};
      [lo, co, so].forEach(function (o) { Object.keys(o).forEach(function (t) { keys[t] = true; }); });
      var mo = {};
      Object.keys(keys).forEach(function (t) {
        var lv = lo[t], cv = co[t];
        var seen = Object.prototype.hasOwnProperty.call(so, t);
        var changed = seen && !E._deepEq(lv, so[t]);
        var mv;
        if (k === 'presence') {
          mv = Math.max(+lv || 0, +cv || 0);
          if (mv > 0) mo[t] = mv;
        } else if (k === 'takeover') {
          var lt = +String(lv || '').split('|')[1] || 0, ct = +String(cv || '').split('|')[1] || 0;
          mv = lt >= ct ? lv : cv;
          if (mv) mo[t] = mv;
        } else if (k === 'chOverride') {
          mv = changed ? lv : (seen ? cv : (typeof lv === 'number' ? lv : cv));
          if (typeof mv === 'number' && !isNaN(mv)) mo[t] = mv;
        } else if (k === 'teeMap' && dir === 'down') {
          // Al bajar, la nube manda para la mesa (salvo que este celular
          // la acaba de cambiar): una mesa local vieja no debe bloquear
          // la mesa correcta que otro celular ya subió (2026-11-22: el
          // iPad tenía a Mario en Blancas y no adoptaba el Azules del
          // iPhone, porque la regla general "nunca visto -> manda lo
          // local" conservaba la Blancas vieja).
          mv = changed ? lv : (cv || lv);
          if (mv) mo[t] = mv;
        } else {
          mv = changed ? lv : (seen ? cv : (lv || cv));
          if (mv) mo[t] = mv;
        }
      });
      out[k] = mo;
    });
    return out;
  };
  // Config de la Poya (las claves que viajan en el payload de round_bets).
  E._poyaCfgKeys = ['enabled', 'entry', 'frontPct', 'backPct', 'medalPct', 'hoyPct', 'mpOn', 'mpAmt', 'cap', 'frontCap', 'backCap', 'medalCap'];
  // Preestablecidos de una jugada nueva (igual que freshRound en
  // index.html). Clave AUSENTE = todavía no hay config elegida/sincronizada
  // y se usa el preestablecido; clave PRESENTE con 0/false = elección
  // explícita y manda. Sin esta distinción, un aparato nuevo sin payload
  // en la nube adoptaba todo en cero (2026-12-09: celular $500/20-20-20-10,
  // ordenador todo en cero).
  E._poyaDefaults = { enabled: false, entry: 500, frontPct: 20, backPct: 20, medalPct: 20, hoyPct: 10, mpOn: false, mpAmt: 100, cap: 0, frontCap: -3, backCap: -3, medalCap: null };
  E._poyaHas = function (src, key) {
    return !!(src && typeof src === 'object' && key in src && src[key] !== undefined);
  };
  E._poyaNumOf = function (src, key) {
    if (!E._poyaHas(src, key)) return E._poyaDefaults[key];
    var n = Number(src[key]);
    return isFinite(n) ? n : E._poyaDefaults[key];
  };
  E._poyaBoolOf = function (src, key) {
    return E._poyaHas(src, key) ? !!src[key] : E._poyaDefaults[key];
  };
  // Tope de neto de Poya (2026-12-09): clave ausente = default viejo
  // (-3/-3/Medal sin tope); null/'' presente = sin tope elegido. La
  // distinción importa en el merge: borrar un tope (null) debe viajar y
  // no resucitar el default en otro celular.
  E._poyaCapOf = function (src, key, fallback) {
    if (!E._poyaHas(src, key)) return fallback;
    var v = src[key];
    if (v === null || v === '') return null;
    var n = Number(v);
    return isFinite(n) ? Math.round(n) : fallback;
  };
  E._poyaCfgOf = function (src) {
    return {
      enabled: E._poyaBoolOf(src, 'enabled'), entry: E._poyaNumOf(src, 'entry'),
      frontPct: E._poyaNumOf(src, 'frontPct'), backPct: E._poyaNumOf(src, 'backPct'),
      medalPct: E._poyaNumOf(src, 'medalPct'), hoyPct: E._poyaNumOf(src, 'hoyPct'),
      mpOn: E._poyaBoolOf(src, 'mpOn'), mpAmt: E._poyaNumOf(src, 'mpAmt'),
      // (2026-11-23) El tope 'cap' faltaba aquí: el merge lo devolvía
      // siempre undefined y syncPoyaState borraba el tope local (23 ->
      // undefined) en el mismo sync que lo subía; la Mac nunca lo veía.
      cap: E._poyaNumOf(src, 'cap'),
      frontCap: E._poyaCapOf(src, 'frontCap', -3),
      backCap: E._poyaCapOf(src, 'backCap', -3),
      medalCap: E._poyaCapOf(src, 'medalCap', null),
    };
  };
  // localStorage contaminado por el bug de ceros: entrada y los cuatro
  // porcentajes presentes en 0. Solo se recupera cuando la nube NO trae
  // config (sin payload): si esos ceros se sincronizaron como elección
  // explícita, el payload los trae presentes y mandan.
  E._poyaZeroContaminated = function (src) {
    return ['entry', 'frontPct', 'backPct', 'medalPct', 'hoyPct'].every(function (k) {
      return E._poyaHas(src, k) && Number(src[k]) === 0;
    });
  };
  E._poyaRecoverZeros = function (round) {
    if (!round || !E._poyaZeroContaminated(round.poya)) return false;
    var cfg = E._poyaCfgOf(round.poya);
    ['enabled', 'entry', 'frontPct', 'backPct', 'medalPct', 'hoyPct', 'mpAmt'].forEach(function (k) {
      cfg[k] = E._poyaDefaults[k];
    });
    round.poya = cfg;
    round._sbPoyaCfg = null; // la nube no traía config que "ver"
    return true;
  };
  E._mergePoyaCfg = function (localCfg, cloudCfg, lastSeen, dir) {
    var lc = E._poyaCfgOf(localCfg), cc = E._poyaCfgOf(cloudCfg);
    var ls = (lastSeen && typeof lastSeen === 'object') ? E._poyaCfgOf(lastSeen) : null;
    var contaminated = E._poyaZeroContaminated(localCfg);
    var out = {};
    E._poyaCfgKeys.forEach(function (k) {
      if (!E._poyaHas(cloudCfg, k)) {
        // La nube no trae esta clave: no hay elección sincronizada que
        // adoptar. Manda lo local (preestablecido si tampoco lo trae),
        // salvo el patrón contaminado de ceros sin config en la nube.
        out[k] = (contaminated && ['enabled', 'entry', 'frontPct', 'backPct', 'medalPct', 'hoyPct', 'mpAmt'].indexOf(k) !== -1)
          ? E._poyaDefaults[k] : lc[k];
        return;
      }
      var seen = E._poyaHas(lastSeen, k);
      var changed = seen && (lc[k] !== ls[k]);
      out[k] = (dir === 'up') ? ((seen && !changed) ? cc[k] : lc[k]) : (changed ? lc[k] : cc[k]);
    });
    return out;
  };

  // UNIÓN read-modify-write con el cfg actual de la nube: se lee el cfg, se
  // unen los elegidos locales y se escribe la unión SIN tocar las demás
  // claves (apuestas, etc.). Solo se escribe cuando algo cambia.
  // Regla de foursomes (2026-11-17 22:01): solo se escriben las
  // asignaciones elegidas a mano en este celular (_grpManual); de esas,
  // lo local gana SOLO si cambió desde la última vez que vio la nube
  // (localRound._sbGrpMap, en uuids); si no cambió nada, manda la nube
  // (así el cambio del organizador se propaga y dos celulares no se
  // pisan). Quien el organizador quitó de playing (removed) también sale
  // de grpMap; si ya tenía scores sigue en playing como scorer (el merge
  // conserva su foursome local) y en un celular limpio cae en el foursome
  // por posición. Carrera residual: dos celulares que cambian EL MISMO
  // jugador de foursome exactamente al mismo tiempo (última gana); la
  // siguiente sincronización la sana, porque el perdedor sigue llevando
  // su elección a mano (_grpManual) y su local difiere de lo último
  // visto, así que la vuelve a escribir.
  // (2026-12-21) Escritura condicional: rounds.cfg se guarda completo, así
  // que si dos celulares escribían a la vez ganaba el último y se perdía lo
  // del otro (p. ej. dos jugadores que tocan "Terminar" juntos: uno quedaba
  // sin terminar). Ahora solo se escribe si updated_at sigue igual que al
  // leer; si otro escribió en medio, se vuelve a leer y a mezclar (la
  // fusión de 3 vías junta lo de los dos). Máximo 4 intentos.
  E._writePlayingIds = async function (localRound, roundUuid, groupUuid) {
    for (var i = 0; ; i++) {
      try { return await E._writePlayingIdsOnce(localRound, roundUuid, groupUuid); }
      catch (e) { if (e && e.code === 'EDGE18_CFG_CONFLICT') { if (i < 3) continue; return; } throw e; }
    }
  };
  E._writePlayingIdsOnce = async function (localRound, roundUuid, groupUuid) {
    if (!E.client || !localRound || !roundUuid) return;
    var localIds = [];
    (localRound.playing || []).forEach(function (lid) {
      var uuid = playerMapId(lid, groupUuid);
      if (uuid && localIds.indexOf(uuid) === -1) localIds.push(uuid);
    });
    // grpMap local (por id local) -> uuids de Supabase. Solo viajan las
    // asignaciones ELEGIDAS A MANO en este celular (localRound._grpManual,
    // que ponen el picker "Quién juega hoy" y "Repetir última jugada"):
    // los foursomes por posición que pone el snapshot al sembrar NO son
    // una elección y no deben pisar lo que otro celular ya eligió (si un
    // celular con estado viejo re-escribiera sus valores por posición,
    // borraría el cambio del organizador).
    var localGrp = {}, localUnset = {};
    (localRound.playing || []).forEach(function (lid) {
      var uuid = playerMapId(lid, groupUuid);
      var fl = localRound.grpMap ? localRound.grpMap[lid] : null;
      var manual = localRound._grpManual ? localRound._grpManual[lid] : false;
      if (uuid && fl != null && manual) {
        if (+fl) localGrp[uuid] = +fl;
        else localUnset[uuid] = true; // desasignado a mano: sale del grpMap de la nube
      }
    });
    var res = await E.client.from('rounds').select('cfg, updated_at').eq('id', roundUuid).maybeSingle();
    if (res.error) throw res.error;
    if (!res.data) {
      var goneErr = new Error('No se pudo leer la jugada en la nube para guardar los elegidos.');
      goneErr.code = 'EDGE18_ROUND_GONE';
      throw goneErr;
    }
    var cloudCfg = res.data.cfg || {};
    var cloudCfgBeforeRepair = JSON.stringify(cloudCfg);
    var cloudIds = Array.isArray(cloudCfg.playingIds) ? cloudCfg.playingIds.slice() : [];
    var cloudGrp = (cloudCfg.grpMap && typeof cloudCfg.grpMap === 'object') ? cloudCfg.grpMap : {};
    var oldIds = Array.isArray(localRound._sbPlayingIds) ? localRound._sbPlayingIds : null;
    // Reparar cfg contaminado por el mapeo global anterior: playingIds,
    // grpMap, recBy, teeMap y oyeses pueden traer player_id de OTRO grupo
    // (p. ej. Legos) dentro de esta ronda. Se traducen al player_id de
    // este grupo del mismo jugador local; si no hay fila de este grupo,
    // se descartan de playing/grpMap en vez de seguir propagándolos.
    var foreignToTarget = {};
    (typeof S !== 'undefined' ? (S.players || []) : []).forEach(function (lp) {
      var target = playerMapId(lp.id, groupUuid);
      if (!target) return;
      playerUuidsKnown(lp).forEach(function (uuid) {
        if (uuid !== target) foreignToTarget[uuid] = target;
      });
    });
    var translateUuid = function (uuid) { return foreignToTarget[uuid] || uuid; };
    var translateIdList = function (ids) {
      var out = [];
      (ids || []).forEach(function (uuid) {
        var t = translateUuid(uuid);
        if (t && out.indexOf(t) === -1) out.push(t);
      });
      return out;
    };
    var translateKeyMap = function (obj) {
      if (!obj || typeof obj !== 'object') return obj;
      var out = {};
      Object.keys(obj).forEach(function (uuid) { out[translateUuid(uuid)] = obj[uuid]; });
      return out;
    };
    cloudIds = translateIdList(cloudIds);
    cloudGrp = translateKeyMap(cloudGrp);
    if (oldIds) oldIds = translateIdList(oldIds);
    cloudCfg = Object.assign({}, cloudCfg, {
      playingIds: cloudIds,
      grpMap: cloudGrp,
      recBy: translateKeyMap(cloudCfg.recBy),
      teeMap: translateKeyMap(cloudCfg.teeMap),
      poyaHoyeses: (function () {
        if (!cloudCfg.poyaHoyeses || typeof cloudCfg.poyaHoyeses !== 'object') return cloudCfg.poyaHoyeses;
        var out = {};
        Object.keys(cloudCfg.poyaHoyeses).forEach(function (h) {
          var v = cloudCfg.poyaHoyeses[h];
          out[h] = v ? translateUuid(v) : v;
        });
        return out;
      })(),
    });
    var removed = oldIds ? oldIds.filter(function (id) { return localIds.indexOf(id) === -1; }) : [];
    var newIds = cloudIds.slice();
    localIds.forEach(function (id) { if (newIds.indexOf(id) === -1) newIds.push(id); });
    newIds = newIds.filter(function (id) { return removed.indexOf(id) === -1; });
    // Unión de foursomes: la nube aporta lo que ya tiene; lo local solo
    // pisa cuando cambió desde lo último visto (_sbGrpMap).
    var lastGrp = (localRound._sbGrpMap && typeof localRound._sbGrpMap === 'object') ? localRound._sbGrpMap : {};
    var newGrp = {};
    Object.keys(cloudGrp).forEach(function (k) { newGrp[k] = cloudGrp[k]; });
    Object.keys(localGrp).forEach(function (uuid) {
      if (lastGrp[uuid] == null || localGrp[uuid] !== lastGrp[uuid]) newGrp[uuid] = localGrp[uuid];
    });
    Object.keys(localUnset).forEach(function (uuid) { delete newGrp[uuid]; });
    removed.forEach(function (uuid) { delete newGrp[uuid]; });
    // (2026-11-18) "Qué se juega hoy": las casillas viajan en el cfg
    // (Individuales, Parejas y los duelos aislados "Juega"). Sin esto,
    // prender Individuales en un celular no se veía en los demás.
    // Los montos de apuesta (bets) y los ajustes (adj/adjOn) viven en el
    // nivel superior de la jugada (curRound().bets...), no en cfg, así que
    // se meten en la vista del cfg para la fusión y se escriben de vuelta
    // en los dos lados (cfg y nivel superior).
    // recBy: traducir claves local -> uuid de la nube para la fusión (el id
    // local no viaja entre aparatos, como playingIds/grpMap). Sin esto, un
    // responsable marcado en un celular no se reconoce en los demás y el
    // jugador aparece como "sin dueño" en Scores (falla 2026-11-21: Sergio
    // veía a Roberto y Mario, que Paco lleva en su celular).
    var recByCloud = {};
    Object.keys((localRound.cfg && localRound.cfg.recBy) || {}).forEach(function (lid) {
      var uuid = playerMapId(lid, groupUuid);
      recByCloud[uuid || lid] = localRound.cfg.recBy[lid];
    });
    // teeMap: la mesa vive en el nivel superior de la jugada
    // (localRound.teeMap), no en cfg, así que se mete en la vista del cfg
    // para la fusión, como bets/adj. Las claves se traducen igual que
    // recBy (id local -> uuid de la nube). Los VALORES viajan por NOMBRE
    // (2026-11-22): el id de cada mesa es aleatorio por aparato
    // (dbApplyTees usa uid()), así que el id de Azules en un iPhone no
    // existe en el iPad y se ignoraba. Si el valor local es un id viejo,
    // se convierte a su nombre al subir.
    var _teeNameOf = (function () {
      var _c = null;
      try {
        if (typeof S !== 'undefined' && S.courses && localRound.activeCourse) _c = S.courses[localRound.activeCourse];
        if (!_c && typeof S !== 'undefined' && S.courses) {
          Object.keys(S.courses).forEach(function (k) { if (!_c && /bosque/i.test(S.courses[k].name || '')) _c = S.courses[k]; });
          if (!_c) _c = S.courses[Object.keys(S.courses)[0]];
        }
      } catch (e) {}
      var _ts = (_c && _c.tees) || [];
      return function (v) {
        if (!v) return v;
        var _nk = E._normName(v);
        var _hit = null;
        _ts.forEach(function (t) { if (!_hit && E._normName(t.name) === _nk) _hit = t; });
        if (_hit) return _hit.name;
        _ts.forEach(function (t) { if (!_hit && String(t.id) === String(v)) _hit = t; });
        return _hit ? _hit.name : v;
      };
    })();
    var teeMapCloud = {};
    Object.keys(localRound.teeMap || {}).forEach(function (lid) {
      var uuid = playerMapId(lid, groupUuid);
      teeMapCloud[uuid || lid] = _teeNameOf(localRound.teeMap[lid]);
    });
    // Completar la mesa desde el teeName del jugador (2026-11-22): la mesa
    // que se ve en Hoy puede venir del teeName (p. ej. Mario en Azules en
    // el iPhone) sin estar en teeMap, y entonces nunca subía a la nube y
    // el otro celular se quedaba en Blancas. Si un jugador de la jugada
    // no tiene entrada en teeMap pero su teeName coincide con una mesa del
    // campo, se sube esa mesa para que viaje como las demás.
    try {
      var _course = null;
      if (typeof S !== 'undefined' && S.courses && localRound.activeCourse) _course = S.courses[localRound.activeCourse];
      if (!_course && typeof S !== 'undefined' && S.courses) {
        Object.keys(S.courses).forEach(function (k) { if (!_course && /bosque/i.test(S.courses[k].name || '')) _course = S.courses[k]; });
        if (!_course) _course = S.courses[Object.keys(S.courses)[0]];
      }
      var _tees = (_course && _course.tees) || [];
      (localRound.playing || []).forEach(function (lid) {
        if (teeMapCloud[playerMapId(lid, groupUuid) || lid]) return;
        if ((localRound.teeMap || {})[lid]) return;
        var _lp = (S.players || []).find(function (p) { return p.id === lid; });
        var _tn = _lp && _lp.teeName;
        if (!_tn) return;
        var _nk = E._normName(_tn);
        var _hit = null;
        _tees.forEach(function (t) { if (!_hit && E._normName(t.name) === _nk) _hit = t; });
        if (_hit) {
          var _uuid = playerMapId(lid, groupUuid);
          teeMapCloud[_uuid || lid] = _hit.name;
        }
      });
    } catch (e) {}
    // Oyeses de la Poya (2026-11-23): los ganadores de cada par 3 viven en
    // el nivel superior de la jugada (localRound.poyaHoyeses), no en cfg,
    // así que se meten en la vista del cfg para la fusión, como teeMap.
    // Las CLAVES son índices de hoyo (estables, no se traducen); los
    // VALORES son ids de jugador y se traducen local -> uuid de la nube.
    var poyaHoyesesCloud = {};
    Object.keys(localRound.poyaHoyeses || {}).forEach(function (h) {
      var v = localRound.poyaHoyeses[h];
      if (!v) return;
      var uuid = playerMapId(v, groupUuid);
      poyaHoyesesCloud[h] = uuid || v;
    });
    var fmtLocal = Object.assign({}, localRound.cfg, { recBy: recByCloud, teeMap: teeMapCloud, bets: localRound.bets || {}, adj: localRound.adj || {}, adjOn: localRound.adjOn || {}, poyaHoyeses: poyaHoyesesCloud });
    var fmtMerged = E._mergeFmt(fmtLocal, cloudCfg, localRound._sbFmt, 'up');
    var fmtChanged = !E._fmtEq(fmtMerged, E._fmtOf(cloudCfg));
    if (JSON.stringify(newIds) !== JSON.stringify(cloudIds) || JSON.stringify(newGrp) !== JSON.stringify(cloudGrp) || fmtChanged ||
        JSON.stringify(cloudCfg) !== cloudCfgBeforeRepair) {
      var newCfg = {};
      Object.keys(cloudCfg).forEach(function (k) { newCfg[k] = cloudCfg[k]; });
      newCfg.playingIds = newIds;
      newCfg.grpMap = newGrp;
      newCfg.playInd = fmtMerged.playInd;
      newCfg.playPar = fmtMerged.playPar;
      newCfg.duelsOn = fmtMerged.duelsOn;
      newCfg.teamOn = fmtMerged.teamOn;
      newCfg.recBy = fmtMerged.recBy;
      newCfg.teeMap = fmtMerged.teeMap;
      newCfg.bets = fmtMerged.bets;
      newCfg.adj = fmtMerged.adj;
      newCfg.adjOn = fmtMerged.adjOn;
      newCfg.finished = fmtMerged.finished;
      newCfg.dq = fmtMerged.dq;
      newCfg.exit = fmtMerged.exit;
      newCfg.presence = fmtMerged.presence;
      newCfg.takeover = fmtMerged.takeover;
      newCfg.chOverride = fmtMerged.chOverride;
      newCfg.poyaHoyeses = fmtMerged.poyaHoyeses;
      var upQ = E.client.from('rounds').update({ cfg: newCfg }).eq('id', roundUuid);
      if (res.data.updated_at) upQ = upQ.eq('updated_at', res.data.updated_at);
      var up = await upQ.select('id');
      if (up.error) throw up.error;
      if (res.data.updated_at && (!up.data || !up.data.length)) {
        // 0 filas: o alguien escribió en medio (updated_at cambió) o las
        // reglas no dejan escribir (igual que antes: no pasa nada).
        var chk = await E.client.from('rounds').select('updated_at').eq('id', roundUuid).maybeSingle();
        if (!chk.error && chk.data && chk.data.updated_at !== res.data.updated_at) {
          var cErr = new Error('La jugada cambió en otro celular; se vuelve a mezclar.');
          cErr.code = 'EDGE18_CFG_CONFLICT';
          throw cErr;
        }
      }
    }
    localRound.cfg = localRound.cfg || {};
    localRound.cfg.playingIds = newIds.slice();
    // La casilla local converge al valor compartido: si la nube ganó para
    // una casilla, este celular la adopta; si no, el próximo guardado la
    // volvería a pisar con el valor viejo.
    localRound.cfg.playInd = fmtMerged.playInd;
    localRound.cfg.playPar = fmtMerged.playPar;
    localRound.cfg.duelsOn = fmtMerged.duelsOn;
    localRound.cfg.teamOn = fmtMerged.teamOn;
    localRound.cfg.finished = fmtMerged.finished;
    localRound.cfg.dq = fmtMerged.dq;
    localRound.cfg.exit = fmtMerged.exit;
    localRound.cfg.presence = fmtMerged.presence;
    localRound.cfg.takeover = fmtMerged.takeover;
    localRound.cfg.chOverride = fmtMerged.chOverride;
    // El recBy fusionado viene en uuids de la nube: volver a claves locales
    // para este celular (canScorePlayer busca por id local).
    var uuidToLocal = {};
    playerMapEntries().forEach(function (e) { uuidToLocal[e.uuid] = e.localId; });
    (S.players || []).forEach(function (p) {
      playerUuidsKnown(p).forEach(function (uuid) { uuidToLocal[uuid] = p.id; });
    });
    var recByLocal = {};
    Object.keys(fmtMerged.recBy || {}).forEach(function (uuid) {
      var lid = uuidToLocal[uuid];
      recByLocal[lid || uuid] = fmtMerged.recBy[uuid];
    });
    localRound.cfg.recBy = recByLocal;
    // La mesa fusionada viene en uuids de la nube: volver a claves locales
    // para este celular (whsTeeIdFor busca por id local).
    var teeMapLocal = {};
    Object.keys(fmtMerged.teeMap || {}).forEach(function (uuid) {
      var lid = uuidToLocal[uuid];
      teeMapLocal[lid || uuid] = fmtMerged.teeMap[uuid];
    });
    localRound.cfg.teeMap = teeMapLocal;
    localRound.teeMap = teeMapLocal;
    // Los oyeses fusionados vienen en uuids de la nube: volver a ids
    // locales para este celular (calcPoya busca por id local).
    var poyaHoyesesLocal = {};
    Object.keys(fmtMerged.poyaHoyeses || {}).forEach(function (h) {
      var v = fmtMerged.poyaHoyeses[h];
      var lid = uuidToLocal[v];
      poyaHoyesesLocal[h] = lid || v;
    });
    localRound.cfg.poyaHoyeses = poyaHoyesesLocal;
    localRound.poyaHoyeses = poyaHoyesesLocal;
    localRound.cfg.bets = fmtMerged.bets;
    localRound.cfg.adj = fmtMerged.adj;
    localRound.cfg.adjOn = fmtMerged.adjOn;
    localRound.bets = fmtMerged.bets;
    localRound.adj = fmtMerged.adj;
    localRound.adjOn = fmtMerged.adjOn;
    // _sbFmt es "lo último visto" y NO debe ser el mismo objeto que los
    // montos en vivo (2026-11-18): si apunta al mismo mapa, al editar un
    // monto en la pantalla se muta también lo último visto y el cambio
    // ya no se detecta (la fusión cree que nada cambió y no sube).
    // _fmtOf normaliza a objetos nuevos, sin alias.
    // (2026-11-21) _sbFmt se guarda en claves de la NUBE (recBy en uuids):
    // la fusión compara local (traducido a uuids) contra nube y último
    // visto, y si _sbFmt llevara ids locales el "visto" no coincide y un
    // responsable quitado no se borra de la nube. Lo mismo aplica a
    // teeMap (2026-11-22): va en uuids en _sbFmt. Y a poyaHoyeses
    // (2026-11-23): los valores van en uuids en _sbFmt.
    localRound._sbFmt = E._fmtOf(Object.assign({}, localRound.cfg, { recBy: fmtMerged.recBy, teeMap: fmtMerged.teeMap, poyaHoyeses: fmtMerged.poyaHoyeses }));
    localRound._sbPlayingIds = newIds.slice();
    localRound._sbGrpMap = newGrp;
  };

  // ---- Quién puede poner el score de quién (2026-11-18, Paco) ---------
  // Cada jugador pone su propio score y el de los jugadores que ÉL marcó
  // en "Elegir jugadores" (máximo 4 en total, contándose a sí mismo).
  // El que marca queda guardado en cfg.recBy (jugador -> perfil del que
  // lo marcó) y viaja en la nube como las casillas. Los demás jugadores
  // se VEN en Tarjetas y en el Avance, pero no se pueden apuntar desde
  // este celular. Sin sesión (vista previa) no hay límite.
  E.myPlayerId = function () {
    var pid = E.profile && E.profile.id;
    if (!pid) return null;
    var list = (typeof S !== 'undefined' && S.players) || [];
    var me = null;
    // Un registrado que llegó de la nube trae _sbProfileId aunque todavía
    // no tenga profile_id (el merge de la nube no lo pone): hay que
    // revisar los dos, si no el jugador nunca se liga a su registro y
    // ni el auto-ingreso ni el "llevarme a mí mismo" funcionan (2026-11-23).
    list.forEach(function (p) { if (p && (p.profile_id === pid || p._sbProfileId === pid)) me = p; });
    return me ? me.id : null;
  };
  // Presencia (2026-12-11, punto 2): cada aparato en modo jugador deja
  // heartbeat en cfg.presence[profileId]=timestamp (viaja en el cfg, sin
  // SQL). Si otro jugador está presente (señal <10 min), no se ofrece
  // para llevarle el score: ya lo lleva él en su aparato. Excepción: si
  // su señal lleva >10 min sin actualizarse, se puede marcar como antes;
  // y en el picker hay "Tomar su score" (relevo manual con confirmación,
  // cfg.takeover) por si su teléfono se apaga. Si su aparato vuelve y
  // deja heartbeat más nuevo que el relevo, vuelve a llevarlo él.
  E._presenceFreshMs = 10 * 60 * 1000;
  E._activeRound = function () {
    try { return (typeof S !== 'undefined' && S.activeGroup && S.groups[S.activeGroup]) ? S.groups[S.activeGroup].current : null; } catch (e) { return null; }
  };
  E.presenceOf = function (p) {
    var R = E._activeRound();
    var prof = p && (p.profile_id || p._sbProfileId);
    if (!R || !prof) return 0;
    return +(((R.cfg || {}).presence || {})[prof]) || 0;
  };
  E.isPresentOther = function (p) {
    var pid = E.profile && E.profile.id;
    var prof = p && (p.profile_id || p._sbProfileId);
    if (!pid || !prof || prof === pid) return false;
    var ts = E.presenceOf(p);
    if (!ts || (Date.now() - ts) > E._presenceFreshMs) return false;
    var R = E._activeRound();
    // Presencia fantasma (punto 13): heartbeat sin estar en playing no
    // cuenta; un observador o alguien que aún no entra no lleva score.
    if (!R || !Array.isArray(R.playing) || R.playing.indexOf(p.id) === -1) return false;
    var tk = String((((R && R.cfg) || {}).takeover || {})[prof] || '');
    var parts = tk.split('|');
    if (parts[0] === pid && (+parts[1] || 0) >= ts) return false; // relevo mío vigente
    return true;
  };
  E.takeoverPlayer = function (p) {
    var pid = E.profile && E.profile.id;
    var prof = p && (p.profile_id || p._sbProfileId);
    var R = E._activeRound();
    if (!pid || !prof || !R) return false;
    R.cfg = R.cfg || {};
    R.cfg.takeover = R.cfg.takeover || {};
    R.cfg.takeover[prof] = pid + '|' + Date.now();
    R.cfg.recBy = R.cfg.recBy || {};
    R.cfg.recBy[p.id] = pid;
    return true;
  };
  E.touchPresence = function (queue) {
    try {
      var pid = E.profile && E.profile.id;
      if (!pid || E._profileObserver || E.entryMode === 'observer') return false;
      var R = E._activeRound();
      if (!R) return false;
      var me = E.myPlayerId();
      var inRound = !!(me && Array.isArray(R.playing) && R.playing.indexOf(me) >= 0);
      if (!inRound) return false;
      R.cfg = R.cfg || {};
      R.cfg.presence = R.cfg.presence || {};
      var now = Date.now();
      if (now - (+R.cfg.presence[pid] || 0) < 60000) return false;
      R.cfg.presence[pid] = now;
      if (queue && typeof E.queueSync === 'function') E.queueSync();
      return true;
    } catch (e) { return false; }
  };
  E.canScorePlayer = function (p) {
    if (!p) return false;
    // Sin sesión identificada (vista previa, pruebas, o el perfil aún no
    // cargó): sin restricción, para no dejar la pestaña vacía.
    var pid = E.profile && E.profile.id;
    if (!pid) return true;
    if (p.profile_id === pid || p._sbProfileId === pid) return true; // yo mismo
    if (E.isPresentOther(p)) return false; // está en su propio aparato: lo lleva él
    var R = null;
    try { R = (typeof S !== 'undefined' && S.activeGroup && S.groups[S.activeGroup]) ? S.groups[S.activeGroup].current : null; } catch (e) { R = null; }
    var rb = (R && R.cfg && R.cfg.recBy) || {};
    // El responsable puede estar guardado bajo el id local, el uuid de la
    // nube (_sbUuid) o el profile_id: la clave viaja entre aparatos y el
    // id local no es estable, así que se revisan las tres (2026-11-21).
    var keys = [p.id, p.profile_id, p._sbProfileId].concat(playerUuidsKnown(p)).filter(function (x) { return x; });
    for (var i = 0; i < keys.length; i++) { if (rb[keys[i]] === pid) return true; }
    // Jugador sin identidad registrada ni responsable (un local viejo o un
    // invitado de una jugada marcada antes de esta función): no es "de
    // nadie", así que cualquiera lo puede apuntar. Un invitado con
    // responsable (recBy bajo cualquiera de sus claves) solo lo apunta su
    // responsable. Un registrado que llegó de la nube tiene _sbProfileId
    // aunque todavía no tenga profile_id: NO es "sin dueño" (2026-11-18).
    if (!p.profile_id && !p._sbProfileId) {
      var hasRec = false;
      for (var j = 0; j < keys.length; j++) { if (rb[keys[j]]) { hasRec = true; break; } }
      if (!hasRec) return true;
    }
    return false;
  };
  // Actualiza cfg.recBy al guardar el picker "Elegir jugadores": los
  // recién marcados quedan a mi cargo; los quitados dejan de estarlo; si
  // yo estoy en la jugada y nadie me lleva aún, me llevo a mí mismo.
  // Además, los que ya estaban en la jugada al abrir el picker (están en
  // initSel) pero NO tienen responsable quedan a cargo de quien los marca:
  // sin esto, desmarcar y volver a marcar en la misma sesión no hacía
  // nada (initSel los seguía teniendo) y el jugador quedaba sin quién le
  // llevara el score en 📝 Scores (2026-11-23, Sergio en la Mac). No se
  // roba a nadie (solo si no tiene recBy) y se respeta el tope de 4
  // scores por persona (tú y 3 más).
  E.applyPickerRecBy = function (selIds, initSelIds) {
    var pid = E.profile && E.profile.id;
    if (!pid) return;
    var R = null;
    try { R = (typeof S !== 'undefined' && S.activeGroup && S.groups[S.activeGroup]) ? S.groups[S.activeGroup].current : null; } catch (e) { R = null; }
    if (!R) return;
    R.cfg = R.cfg || {};
    var rb = R.cfg.recBy = Object.assign({}, R.cfg.recBy || {});
    var sel = {}, init = {};
    (selIds || []).forEach(function (x) { sel[x] = true; });
    (initSelIds || []).forEach(function (x) { init[x] = true; });
    var presentIds = {};
    ((typeof S !== 'undefined' && S.players) || []).forEach(function (pl) { if (pl && E.isPresentOther(pl)) presentIds[pl.id] = true; });
    Object.keys(sel).forEach(function (id) { if (!init[id] && !presentIds[id]) rb[id] = pid; });
    Object.keys(init).forEach(function (id) { if (!sel[id]) delete rb[id]; });
    var me = E.myPlayerId();
    if (me && sel[me] && !rb[me]) rb[me] = pid;
    var mine = 0;
    Object.keys(rb).forEach(function (k) { if (rb[k] === pid) mine++; });
    var MAXREC = 4;
    (selIds || []).forEach(function (id) {
      if (mine >= MAXREC) return;
      if (sel[id] && !rb[id] && !presentIds[id]) { rb[id] = pid; mine++; }
    });
  };
  // ¿Marcar estos jugadores me dejaría llevando más de 4 scores?
  // (El tope es por jugada: yo y hasta 3 más.)
  E.recorderWouldExceed = function (selIds, initSelIds) {
    var pid = E.profile && E.profile.id;
    if (!pid) return false;
    var R = null;
    try { R = (typeof S !== 'undefined' && S.activeGroup && S.groups[S.activeGroup]) ? S.groups[S.activeGroup].current : null; } catch (e) { R = null; }
    if (!R) return false;
    var rb = (R.cfg && R.cfg.recBy) || {};
    var sel = {}, init = {};
    (selIds || []).forEach(function (x) { sel[x] = true; });
    (initSelIds || []).forEach(function (x) { init[x] = true; });
    var me = E.myPlayerId();
    var n = 0;
    Object.keys(sel).forEach(function (id) {
      if (rb[id] === pid) n++;
      else if (!init[id]) n++;
      else if (id === me && !rb[id]) n++;
    });
    return n > 4;
  };

  // ---- Poya en vivo para el observador (migración 0006) ----------------------
  // Solo la Poya se sincroniza a Supabase (round_bets kind='poya', vía la
  // RPC upsert_poya_state): participantes, bolsa, reparto por vuelta /
  // Medal / oyeses / MP y neto por jugador. Las demás apuestas NO se suben:
  // no hay nada que el observador (ni los demás jugadores) pueda leer de
  // ellas en el servidor. La Poya en vivo es INDICATIVA (la calcula cada
  // celular con calcPoya); la archivada (round_results.poya_amount, vía
  // close_round) es la que vale. Se llama al final de syncCurrentRound,
  // así que se actualiza cada vez que se guarda (scores o config de Poya).
  E.syncPoyaState = async function (roundUuid, groupUuid) {
    if (E.isObserver) return; // solo lectura: el observador no sube nada
    try {
      if (typeof S === 'undefined' || typeof calcPoya !== 'function') return;
      if (!S.activeGroup || !S.groups[S.activeGroup]) return;
      var round = S.groups[S.activeGroup].current || {};
      round.poya = round.poya || {};
      var cfg = round.poya;
      // (2026-11-18) La config de la Poya también es compartida: si otro
      // celular la cambió (p. ej. apagó la Poya), este celular no debe
      // volver a subir su valor viejo al guardar un score. Regla igual
      // que las casillas: lo local gana solo si cambió desde lo último
      // visto (_sbPoyaCfg); si no, manda la nube. La config fusionada se
      // escribe en la jugada local ANTES de calcular, para que los
      // totales en vivo se calculen con la config compartida.
      var cloudPoyaCfg = null;
      try {
        var curP = await E.client.from('round_bets').select('payload').eq('round_id', roundUuid).eq('kind', 'poya').maybeSingle();
        if (curP && curP.data && curP.data.payload) cloudPoyaCfg = curP.data.payload;
      } catch (e) {}
      var poyaMerged = E._mergePoyaCfg(cfg, cloudPoyaCfg, round._sbPoyaCfg, 'up');
      E._poyaCfgKeys.forEach(function (k) { cfg[k] = poyaMerged[k]; });
      var r = calcPoya();
      var players = (r.players || []).map(function (p) {
        var lp = (S.players || []).find(function (x) { return x.id === p.id; });
        return {
          player_id: lp ? playerMapId(lp.id, groupUuid) : null,
          _localId: p.id,
          username: (lp && lp.username) || p.username || null,
          name: (lp && lp.username) || p.username || p.name || p.nombre || '',
          guest: !!p.guest,
          cost: Math.round(Number(r.costMap[p.id] || 0)),
          prize: Math.round(Number(r.prizeMap[p.id] || 0)),
          net: Math.round(Number(r.moneyMap[p.id] || 0)),
        };
      });
      // Participantes sin mapear aún (invitados y jugadores nuevos): sin
      // uuid el observador no puede cruzar la fila con su jugador, así que
      // se resuelve el mapeo aquí antes de subir.
      for (var i = 0; i < players.length; i++) {
        if (!players[i].player_id) {
          try {
            var lp2 = (S.players || []).find(function (x) { return x.id === players[i]._localId; });
            if (lp2) players[i].player_id = await E.ensurePlayer(groupUuid, lp2);
          } catch (e) {}
        }
      }
      players.forEach(function (p) { delete p._localId; });
      var shortOf = function (p) { var lp = p && (S.players || []).find(function (x) { return x.id === p.id; }); return (lp && lp.username) || (p && (p.username || p.name || p.nombre)) || ''; };
      var names = function (list) { return (list || []).map(shortOf); };
      var payload = {
        enabled: !!cfg.enabled,
        entry: +cfg.entry || 0,
        frontPct: +cfg.frontPct || 0, backPct: +cfg.backPct || 0,
        medalPct: +cfg.medalPct || 0, hoyPct: +cfg.hoyPct || 0,
        mpOn: !!cfg.mpOn, mpAmt: +cfg.mpAmt || 0,
        // (2026-11-23) El tope faltaba en el payload: nunca llegaba a la
        // nube y la Mac siempre veía 0 aunque el iPhone lo tuviera en 23.
        cap: +cfg.cap || 0,
        // Topes de neto por jugada (null = sin tope; viajan explícitos).
        frontCap: poyaMerged.frontCap, backCap: poyaMerged.backCap, medalCap: poyaMerged.medalCap,
        pot: Math.round(Number(r.pot || 0)),
        distributed: Math.round(Number(r.distributed || 0)),
        pools: {
          front: Math.round(Number((r.pools || {}).front || 0)),
          back: Math.round(Number((r.pools || {}).back || 0)),
          medal: Math.round(Number((r.pools || {}).medal || 0)),
          hoy: Math.round(Number((r.pools || {}).hoy || 0)),
        },
        players: players,
        winners: {
          front: { value: r.frontW.value, names: names(r.frontW.winners) },
          back: { value: r.backW.value, names: names(r.backW.winners) },
          medal: { value: r.medalW.value, names: names(r.medalW.winners) },
          hoyeses: (r.hoyWinners || []).map(function (h) { return { hole: h.hole + 1, winner: h.winner ? shortOf(h.winner) : null }; }),
          mpWorst: names(r.mpWorst),
        },
        updated_at: new Date().toISOString(),
      };
      var res = await E.client.rpc('upsert_poya_state', { p_round_id: roundUuid, p_payload: payload });
      if (res.error) throw res.error;
      round._sbPoyaCfg = poyaMerged;
    } catch (e) {
      console.warn('18 EDGE poya sync (se reintentará en el próximo guardado):', e && e.message ? e.message : e);
    }
  };

  // ---- Miembro completo y visibilidad de resultados (Paco 2026-11-23) --------
  // Regla: para ver resultados, totales y acumulados (🏁 Totales y 📈 Mi
  // record), un jugador solo ve los grupos donde es MIEMBRO COMPLETO.
  // Miembro completo de un grupo = su fila de players en ese grupo tiene
  // guest=false (miembro por alta como Definitivo, por 5 jugadas vía
  // link_guest_scores, o promovido por Paco quitándole lo de invitado en
  // 👤 Alta), O ha jugado >=5 rondas archivadas en ese grupo. El
  // administrador principal (Paco) ve TODO por lo pronto; en un futuro,
  // cuando cambie el esquema de uso, solo verá donde juegue.
  // computeFullMemberGroups es pura (sin red) para poder probarla:
  // playersRows: [{group_id, guest}] de players (profile_id = yo);
  // profileRows: [{by_group: [{group_id, rounds}]}] de v_my_profile
  // (profile_id = yo, TODOS los años; by_group.rounds es por año, así que
  // se suman las rondas por grupo a través de los años).
  E.computeFullMemberGroups = function (playersRows, profileRows) {
    var out = {};
    (playersRows || []).forEach(function (r) {
      if (r && r.group_id && !r.guest) out[r.group_id] = true;
    });
    var roundsByGroup = {};
    (profileRows || []).forEach(function (row) {
      (row && row.by_group || []).forEach(function (g) {
        if (g && g.group_id) roundsByGroup[g.group_id] = (roundsByGroup[g.group_id] || 0) + (+g.rounds || 0);
      });
    });
    Object.keys(roundsByGroup).forEach(function (gid) {
      if (roundsByGroup[gid] >= 5) out[gid] = true;
    });
    return out;
  };
  // Grupos donde el jugador actual es miembro completo. Devuelve null si
  // es admin (ve todo), {} si no hay sesión. Se consulta players (su
  // propio estatus de invitado por grupo) y v_my_profile (sus rondas por
  // grupo, todos los años). El RLS de players exige is_group_member, pero
  // eso basta: si no es miembro del grupo, las vistas de totales tampoco
  // le muestran nada de ese grupo, así que no hay nada que filtrar ahí.
  E.getFullMemberGroupIds = async function () {
    if (!E.client || !E.profile) return {};
    if (E.isAdmin) return null;
    var playersRows = [], profileRows = [];
    try {
      var pr = await E.client.from('players').select('group_id, guest').eq('profile_id', E.profile.id);
      playersRows = pr.data || [];
    } catch (e) {}
    try {
      var vr = await E.client.from('v_my_profile').select('by_group').eq('profile_id', E.profile.id);
      profileRows = vr.data || [];
    } catch (e) {}
    return E.computeFullMemberGroups(playersRows, profileRows);
  };
  // Actualizar el flag de invitado de un jugador en la nube (para que la
  // promoción que hace Paco en 👤 Alta —quitarle lo de invitado— le llegue
  // al jugador en su propio celular y la regla de visibilidad lo reconozca
  // como miembro completo). ensurePlayer solo INSERTA la fila; sin este
  // update, el cambio local de guest nunca llegaba a la nube. Se llama
  // solo desde el checkbox de invitado de 👤 Alta (acción explícita del
  // admin/subadmin); un fallo no bloquea la UI (se reintenta al guardar).
  E.setPlayerGuestFlag = async function (playerUuid, guest) {
    if (!E.client || !playerUuid) return;
    try {
      await E.client.from('players').update({ guest: !!guest }).eq('id', playerUuid);
    } catch (e) {}
  };
  // La promoción/invitado es por fila de grupo: resolver primero la fila
  // del grupo activo, nunca actualizar el _sbUuid que haya quedado de
  // otro grupo en el jugador local.
  E.setPlayerGuestFlagInActiveGroup = async function (localPlayer, guest) {
    if (!E.client || !localPlayer || typeof S === 'undefined' || !S.activeGroup) return;
    try {
      var groupUuid = mapId('groups', S.activeGroup);
      if (!groupUuid) return;
      var playerUuid = await E.ensurePlayer(groupUuid, localPlayer);
      if (playerUuid) await E.setPlayerGuestFlag(playerUuid, guest);
    } catch (e) {}
  };

  // ---- Totales finales (migración 0007): al final de cada ronda, TODOS
  // ven los totales, sin importar si ese día fueron observadores: los
  // totales de cada grupo y los acumulados del año, SIN el detalle por
  // apuesta. Las vistas solo exponen totales (neto por jugador y Poya)
  // de rondas CERRADAS; el desglose por duelo/pareja/juego no se
  // sincroniza a Supabase, así que no hay nada que filtrar. La pestaña
  // 🏁 Totales del observador usa esto (ver vFinalTotales en index.html).
  E.getFinalTotals = async function (year) {
    if (!E.client || !E.profile) return { leaders: [], profiles: [], rounds: [] };
    var y = year || new Date().getFullYear();
    var leaders = await E.client.from('v_group_money_leaders').select('*').eq('year', y).order('group_id').order('total_amount', { ascending: false });
    var profiles = await E.client.from('v_my_profile').select('*').eq('year', y).order('total_amount', { ascending: false });
    var rounds = await E.client.from('v_final_round_totals').select('*').eq('year', y).order('round_date', { ascending: false }).limit(200);
    return {
      leaders: leaders.data || [],
      profiles: profiles.data || [],
      rounds: rounds.data || [],
    };
  };

  // ---- Totales del servidor (todos ven el mismo total) ------------------------
  E.getServerRoundTotals = async function (roundUuid) {
    var res = await E.client.from('v_round_player_totals').select('*').eq('round_id', roundUuid);
    return res.data || [];
  };

  // ---- Archivar ronda en el servidor ------------------------------------------
  // totals: [{ player_id (uuid de Supabase), amount, poya_amount }]
  E.closeRoundOnServer = async function (roundUuid, totals) {
    if (E.isObserver) throw new Error('El modo observador es solo de lectura: no puedes archivar rondas.');
    var res = await E.client.rpc('close_round', { p_round_id: roundUuid, p_results: totals });
    if (res.error) throw res.error;
    return res.data;
  };

  // Archivar la jugada actual en el servidor (el administrador o quien abrió la jugada, cuando ya terminó). Primero sube lo
  // pendiente; si algo no se pudo subir NO archiva (así no se pierde nada). Manda los
  // totales calculados en ESTE celular (los de Paco: las apuestas viven aquí).
  // localTotals: { idLocal: { amount, poya } }.
  // ¿Quién abrió la jugada en curso? (Paco 2026-11-20: quien abrió la
  // jugada también puede archivarla cuando ya terminó.) El creador viene
  // de rounds.created_by (snapshot) o de _sbCreatedBy local (al crearla).
  E._isRoundCreator = function () {
    try {
      if (!E.profile || !E.profile.id) return false;
      var R = null;
      try { if (typeof curRound === 'function') R = curRound(); } catch (e) {}
      if (!R) return false;
      return R._sbCreatedBy === E.profile.id;
    } catch (e) { return false; }
  };

  E.archiveRoundCloud = async function (localTotals, snapshot) {
    if (!E.client || !E.session) return { skipped: true };
    if (!E.isAdmin && !E._isRoundCreator()) throw new Error('Solo el administrador o quien abrió la jugada puede archivar.');
    await E._runSync(function () { return E._syncCurrentRoundInner(); });
    var g = S.groups[S.activeGroup], r = g && g.current;
    if (!r || !r._sbRoundId) return { skipped: true }; // nunca se subió (sin jugadores): solo local
    if (E.syncErrors.length) throw new Error('Hay scores que no se pudieron subir: ' + E.syncErrors[0]);
    var groupUuid = mapId('groups', S.activeGroup);
    var results = [], miss = [], detail = [];
    var totalIds = Object.keys(localTotals);
    for (var ti = 0; ti < totalIds.length; ti++) {
      var lid = totalIds[ti];
      var u = groupUuid ? playerMapId(lid, groupUuid) : null;
      if (!u && groupUuid) {
        var lp = (S.players || []).find(function (x) { return x.id === lid; });
        if (lp) {
          try { u = await E.ensurePlayer(groupUuid, lp); } catch (e) { u = null; }
        }
      }
      if (!u) { miss.push(lid); continue; }
      var t = localTotals[lid];
      results.push({ player_id: u, amount: Math.round((Number(t.amount) || 0) * 100) / 100, poya_amount: Math.round((Number(t.poya) || 0) * 100) / 100 });
      if (t.detail) detail.push({ player_id: u, local_id: lid, amount: t.amount, poya_amount: t.poya, detail: t.detail });
    }
    if (miss.length) throw new Error('Hay jugadores que aún no están en la nube. Espera un momento y vuelve a intentar.');
    // Fase 3: desglose por jugador y copia del día (round_archive), antes
    // de cerrar: si no se guarda, no se archiva.
    if (detail.length || snapshot) {
      var ids = {};
      detail.forEach(function (d) { ids[d.local_id] = d.player_id; });
      var snap = snapshot ? Object.assign({ ids: ids }, snapshot) : { ids: ids };
      var sv = await E.client.rpc('save_round_archive', { p_round_id: r._sbRoundId, p_results: detail, p_snapshot: snap });
      if (sv.error) throw sv.error;
    }
    await E.closeRoundOnServer(r._sbRoundId, results);
    return { closed: true, round: r._sbRoundId };
  };

  // ---- Borrar jugada en la nube (botón "Borrar jugada", 2026-11-17) --------
  // Borra la fila de rounds de la jugada en curso (solo ABIERTAS: la
  // política rounds_delete_member, migración 0011, no deja borrar
  // rondas cerradas; el borrado en cascada de 0001 elimina también sus
  // hole_scores, round_bets y round_results). Devuelve { deleted: true }
  // o { deleted: false } cuando la jugada nunca se sincronizó (sin
  // _sbRoundId) o no hay cliente. Si la migración 0011 aún no se aplicó,
  // el delete se rechaza con 42501 y esta función LANZA el error: quien
  // llama (el botón) lo atrapa y sigue con el borrado local; la fila
  // vieja queda supersedida/ignorada en ese celular (clearRoundMap), no
  // resucita ahí, pero en los demás celulares se seguirá viendo hasta
  // que se aplique la migración o se comparta una jugada nueva.
  E.deleteRoundInCloud = async function (localRound) {
    if (E.isObserver) throw new Error('El modo observador es solo de lectura: no puedes borrar jugadas.');
    if (!E.client) return { deleted: false };
    var groupUuid = null, groupName = null;
    try {
      if (typeof S !== 'undefined' && S.activeGroup) {
        groupUuid = mapId('groups', S.activeGroup);
        groupName = S.groups[S.activeGroup] && S.groups[S.activeGroup].name;
      }
    } catch (e) {}
    var date = (localRound && localRound.date) || sbTodayLocal();
    if (!groupUuid) {
      var onlyId = localRound && localRound._sbRoundId;
      if (!onlyId) return { deleted: false };
      var onlyRes = await E.client.from('rounds').delete().eq('id', onlyId).select('id');
      if (onlyRes.error) throw onlyRes.error;
      if (Array.isArray(onlyRes.data) && onlyRes.data.length === 0) {
        throw new Error('La jugada no se borró en la nube (0 filas): puede seguir abierta para los demás.');
      }
      markRoundDeleted(onlyId, null, date, groupName);
      purgePendingForRound(onlyId, null, (typeof S !== 'undefined' && S.activeGroup) || null, date, groupName);
      return { deleted: true, roundId: onlyId, deletedIds: [onlyId] };
    }
    // Borrar jugada = borrar TODAS las abiertas del grupo/fecha y dejar
    // una sucesora reset vacía (puntos 12/13). Antes solo se borraba la
    // fila enlazada: otra ronda vieja abierta quedaba como "la actual"
    // en los demás aparatos y sus scores se mezclaban con la nueva. La
    // sucesora es la señal en la nube para aparatos cerrados: al abrir,
    // su generación reset manda y arrancan en cero.
    var allOpenRows = await fetchOpenRounds(groupUuid, null);
    var linkedRow = localRound && localRound._sbRoundId
      ? allOpenRows.find(function (r) { return r.id === localRound._sbRoundId; }) : null;
    var targetDate = linkedRow ? linkedRow.date : date;
    var openRows = allOpenRows.filter(function (r) {
      return r.date === targetDate || (linkedRow && r.id === linkedRow.id);
    });
    var deletedIds = [], partialError = null;
    for (var i = 0; i < openRows.length; i++) {
      var row = openRows[i];
      try {
        var res = await E.client.from('rounds').delete().eq('id', row.id).select('id');
        if (res.error) throw res.error;
        if (Array.isArray(res.data) && res.data.length === 0) {
          throw new Error('La jugada no se borró en la nube (0 filas): puede seguir abierta para los demás.');
        }
        deletedIds.push(row.id);
      } catch (e) { partialError = e; }
      markRoundDeleted(row.id, groupUuid, row.date || targetDate, groupName);
    }
    if (localRound && localRound._sbRoundId && deletedIds.indexOf(localRound._sbRoundId) === -1) {
      markRoundDeleted(localRound._sbRoundId, groupUuid, targetDate, groupName);
    }
    markRoundDeleted(null, groupUuid, targetDate, groupName);
    if (date !== targetDate) markRoundDeleted(null, groupUuid, date, groupName);
    // Pendientes del grupo/fecha: todos eran de la jugada borrada.
    pendingEntries().forEach(function (entry) {
      var sameGroup = (entry.groupId && entry.groupId === groupUuid) ||
        (entry.localGroupId === 'sb:' + groupUuid) ||
        (typeof S !== 'undefined' && entry.localGroupId === S.activeGroup) ||
        (groupName && entry.groupName && E._normName(entry.groupName) === E._normName(groupName));
      if (sameGroup && (!entry.date || entry.date === date || entry.date === targetDate)) delete pendingScores[entry.key];
    });
    savePendingScores();
    var courseName = null;
    try {
      var course = (typeof S !== 'undefined' && localRound && S.courses && S.courses[localRound.activeCourse]) || null;
      courseName = course ? course.name : null;
    } catch (e) {}
    var gen = newRoundGen('reset');
    var successorCfg = {
      start: 1, pct80: false, mode: 'rayas', pressInd: 2, pressTeam: 3,
      playInd: false, playPar: false, duelsOn: {}, teamOn: {},
      recBy: {}, teeMap: {}, bets: {}, adj: {}, adjOn: {}, poyaHoyeses: {},
      playingIds: [], grpMap: {}, _gen: gen,
    };
    var ins = await E.client.from('rounds').insert({
      group_id: groupUuid, course_id: null, course_name: courseName,
      date: date, cfg: successorCfg, status: 'open',
      created_by: E.profile && E.profile.id,
    }).select('id').single();
    if (ins.error) throw ins.error;
    var successor = { id: ins.data.id, date: date, gen: gen, cfg: successorCfg };
    Object.keys(sbmap.rounds || {}).forEach(function (k) {
      if (deletedIds.indexOf(sbmap.rounds[k]) !== -1) clearMap('rounds', k);
    });
    setMap('rounds', date + '|' + groupUuid, successor.id);
    return {
      deleted: true, roundId: successor.id, successor: successor,
      deletedIds: deletedIds, partialError: partialError,
    };
  };

  // ---- Realtime: todos ven el mismo score/total al momento --------------------
  // Corrección 2026-12-10 (prueba con ~20 jugadores): con muchos
  // capturando a la vez, cada evento disparaba snapshot + render; si el
  // modal de score estaba abierto, el render lo reconstruía y borraba
  // score/rayas/drinks aún sin guardar. Ahora la actualización entrante
  // se DIFIERE mientras haya un overlay/modal abierto y se aplica al
  // cerrarse (revisión cada 400 ms), sin perder la captura.
  E._overlayOpen = function () {
    try {
      // Las ventanas de solo lectura (data-live, p. ej. el resumen al
      // terminar) no pausan el refresco: no hay nada que se pueda pisar.
      return !!(typeof document !== 'undefined' && document.querySelector && document.querySelector('.overlay:not([data-live])'));
    } catch (e) { return false; }
  };
  E._scheduleDeferredLive = function () {
    if (E._deferredTimer) return;
    try {
      E._deferredTimer = setTimeout(function () {
        E._deferredTimer = null;
        E._flushDeferredLive();
      }, 400);
    } catch (e) {}
  };
  // Aplica lo diferido si ya no hay modal. Devuelve true si aplicó algo.
  E._flushDeferredLive = function () {
    if (E._overlayOpen()) { E._scheduleDeferredLive(); return false; }
    if (E._pendingLiveReload) {
      E._pendingLiveReload = false; E._pendingLiveRender = false;
      if (E._profileObserver) E._obsReload(); else E._playerReload();
      return true;
    }
    if (E._pendingLiveRender) {
      E._pendingLiveRender = false;
      if (typeof render === 'function') render();
      return true;
    }
    return false;
  };
  // Render de actualización en vivo: nunca reconstruye un modal abierto.
  E._renderLive = function () {
    if (E._overlayOpen()) { E._pendingLiveRender = true; E._scheduleDeferredLive(); return; }
    if (typeof render === 'function') render();
  };
  E._activeRoundId = function () {
    try {
      if (typeof S === 'undefined' || !S.activeGroup || !S.groups[S.activeGroup]) return null;
      var cur = S.groups[S.activeGroup].current;
      return (cur && cur._sbRoundId) || null;
    } catch (e) { return null; }
  };
  E._dropRoundChannel = async function () {
    E._subscribeSeq++;
    E._subscribingFor = null; E._subscribePromise = null;
    if (E._resubscribeTimer) { clearTimeout(E._resubscribeTimer); E._resubscribeTimer = null; }
    var ch = E.channel;
    E.channel = null; E._channelRoundId = null; E._channelState = null;
    if (ch && E.client) { try { await E.client.removeChannel(ch); } catch (e) {} }
    return null;
  };
  // Suscripción central: asegura que el canal escucha LA RONDA ACTIVA.
  // Sin duplicados para la misma ronda, cambia de ronda cuando la activa
  // cambia (elegir grupo, Borrar jugada/archivar y crear/adoptar otra,
  // snapshot que re-apunta) y se recupera si el canal cae (re-suscribe
  // con espera creciente y recarga para no perder lo de mientras).
  E.ensureRoundSubscription = function (roundUuid) {
    if (!E.client || E._profileObserver) return Promise.resolve(null);
    var rid = roundUuid || E._activeRoundId();
    if (!rid) return E._dropRoundChannel();
    if (E.channel && E._channelRoundId === rid && E._channelState !== 'error') {
      E._startAutoRefresh();
      return Promise.resolve(E.channel);
    }
    if (E._subscribingFor === rid && E._subscribePromise) return E._subscribePromise;
    var seq = ++E._subscribeSeq;
    E._subscribingFor = rid;
    var promise = (async function () {
      if (E.channel) {
        var old = E.channel;
        E.channel = null; E._channelRoundId = null; E._channelState = null;
        try { await E.client.removeChannel(old); } catch (e) {}
        if (seq !== E._subscribeSeq) return null; // otra suscripción ganó
      }
      // Cambio en la ronda: si el jugador ya descargó su snapshot,
      // recargar los datos de la nube (lo que capturaron los demás) y
      // repintar; si no, solo repintar con lo local. Con modal abierto
      // se difiere (ver _playerReload/_renderLive).
      var onChange = function () {
        if (E._channelRoundId !== rid) return; // evento de un canal viejo
        if (E._playerSnapshotOn && !E._profileObserver) { E._playerReload(); return; }
        E._renderLive();
      };
      var ch = E.client.channel('round-' + rid)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'hole_scores', filter: 'round_id=eq.' + rid },
          onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'rounds', filter: 'id=eq.' + rid },
          onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'round_bets', filter: 'round_id=eq.' + rid },
          onChange);
      E.channel = ch;
      E._channelRoundId = rid;
      E._channelState = 'joining';
      ch.subscribe(function (status) {
        if (E.channel !== ch || E._channelRoundId !== rid) return;
        if (status === 'SUBSCRIBED') {
          var wasError = E._channelState === 'error';
          E._channelState = 'subscribed';
          E._resubscribeDelay = 3000;
          // Al (re)conectar puede haberse perdido algo: recargar una vez.
          if (wasError && E._playerSnapshotOn) E._playerReload();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          E._channelState = 'error';
          if (E._resubscribeTimer) return;
          var delay = E._resubscribeDelay || 3000;
          E._resubscribeDelay = Math.min(delay * 2, 30000);
          try {
            E._resubscribeTimer = setTimeout(function () {
              E._resubscribeTimer = null;
              if (E._channelRoundId !== rid) return;
              E.ensureRoundSubscription(rid);
              if (E._playerSnapshotOn) E._playerReload();
            }, delay);
          } catch (e) {}
        }
      });
      E._startAutoRefresh();
      return ch;
    })();
    E._subscribePromise = promise;
    var clearSub = function () {
      if (E._subscribePromise === promise) { E._subscribePromise = null; E._subscribingFor = null; }
    };
    promise.then(clearSub, clearSub);
    return promise;
  };
  E.subscribeToRound = function (roundUuid) {
    return E.ensureRoundSubscription(roundUuid);
  };

  // Recarga del snapshot del jugador con debounce corto (350 ms) SIN
  // reiniciar el temporizador en cada evento: con 20 jugadores el
  // reinicio continuo posponía la recarga indefinidamente; así se
  // agrupa lo que llega junto y se recarga a más tardar a los 350 ms.
  // Con modal abierto se difiere entera (ni descarga ni render) para no
  // tocar la captura en curso. Si la descarga falla, reintenta con
  // espera creciente y tope (el refresco de respaldo también rescata).
  E._playerReload = function () {
    if (E._overlayOpen()) {
      E._pendingLiveReload = true;
      E._scheduleDeferredLive();
      return;
    }
    if (E._playerTimer) return;
    try {
      E._playerTimer = setTimeout(function () {
        E._playerTimer = null;
        if (E._overlayOpen()) { E._pendingLiveReload = true; E._scheduleDeferredLive(); return; }
        E.loadPlayerSnapshot().then(function () {
          E._reloadRetry = 0;
          E._renderLive();
        }).catch(function () {
          if (E._reloadRetry >= 3) { E._reloadRetry = 0; return; }
          E._reloadRetry++;
          var delay = [2000, 5000, 10000][E._reloadRetry - 1] || 10000;
          try {
            E._playerTimer = setTimeout(function () {
              E._playerTimer = null;
              E._playerReload();
            }, delay);
          } catch (e) {}
        });
      }, 350);
    } catch (e) {}
  };

  // Refresco automático de respaldo: red de seguridad del tiempo real.
  // Si el canal se cae (red, app en segundo plano en iOS) la vista se
  // queda vieja. Cada 12 s, con la app visible, en una pestaña en vivo
  // (Hoy/Scores/Poya/Tarjetas/Resumen/apuestas/juegos) y sin modal
  // abierto, se recarga el snapshot (la fusión conserva lo local) y se
  // re-asegura la suscripción a la ronda activa. También al volver la
  // visibilidad/el foco/la conexión.
  E._liveTabs = ['h', 's', 'y', 't', 'r', 'a', 'g', 'j'];
  E._autoRefreshTick = function () {
    try {
      if (!E.session || E._profileObserver || !E._playerSnapshotOn) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      E.touchPresence(true);
      if (typeof tab !== 'undefined' && E._liveTabs.indexOf(tab) === -1) return;
      if (E._overlayOpen()) return;
      E.ensureRoundSubscription();
      E._playerReload();
    } catch (e) {}
  };
  E._startAutoRefresh = function () {
    if (E._refreshStarted) return;
    E._refreshStarted = true;
    try { setInterval(function () { E._autoRefreshTick(); }, 12000); } catch (e) {}
    try {
      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState !== 'hidden') E._autoRefreshTick();
        });
      }
      if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('focus', function () { E._autoRefreshTick(); });
        window.addEventListener('online', function () { E._autoRefreshTick(); });
      }
    } catch (e) {}
  };

  // ---- Snapshot desde Supabase (observador y jugador) -------------------------
  // Ronda del link (?g=&r=): si el usuario entró por el link de la jugada,
  // ESA ronda manda al elegir la ronda abierta del grupo, por encima de la
  // más reciente (2026-11-18: el link activaba el grupo pero no cambiaba la
  // jugada actual, así que dos aparatos seguían en jugadas distintas y el
  // tiempo real —que solo escucha la jugada propia— nunca los juntaba).
  E._linkRoundId = function () {
    try {
      var s = (typeof location !== 'undefined' && location.search) || '';
      if (!s || s.indexOf('g=') === -1) return null;
      var m = s.match(/(?:^|[?&])r=([^&]+)/);
      return m ? decodeURIComponent(m[1]) : null;
    } catch (e) { return null; }
  };
  // Las mismas 5 consultas para los dos: grupos, jugadores, rondas
  // abiertas, scores de esas rondas y la Poya en vivo (solo kind='poya').
  // El RLS solo devuelve lo que el usuario puede ver (miembro del grupo).
  E._fetchSnapshotData = async function () {
    // Consultas independientes en paralelo (menos latencia con muchos
    // jugadores) y errores PROPAGADOS: antes un error se ignoraba y se
    // fusionaban datos parciales/vacíos como si fueran la verdad. Si
    // algo falla, no se fusiona nada y quien recarga reintenta.
    // El observador (rol fijo) lee las jugadas abiertas por
    // observer_open_rounds(): el RLS ya no le deja leerlas directo y la
    // función le quita las apuestas del cfg (Fase 2).
    var openRounds = E._profileObserver
      ? E.client.rpc('observer_open_rounds')
      : E.client.from('rounds').select('id, group_id, course_id, course_name, date, cfg, status, created_at, created_by').eq('status', 'open').order('date');
    var first = await Promise.all([
      E.client.from('groups').select('id, name').order('name'),
      E.client.from('players').select('id, group_id, name, hp, guest, profile_id'),
      openRounds,
    ]);
    first.forEach(function (res) { if (res && res.error) throw res.error; });
    var groups = first[0].data || [];
    var players = first[1].data || [];
    var rounds = first[2].data || [];
    // Se traen TODAS las abiertas, también las descartadas en este
    // celular: la selección canónica por grupo/fecha las excluye como
    // actuales, pero la limpieza de duplicadas necesita verlas para
    // borrar las supersedidas por una sucesora reset (puntos 12/13).
    var roundIds = rounds.map(function (r) { return r.id; });
    var scores = [];
    var poyaByRound = {};
    if (roundIds.length) {
      var second = await Promise.all([
        E.client.from('hole_scores').select('round_id, player_id, hole, gross, units, hoyeses, recorder_profile_id').in('round_id', roundIds),
        // Poya en vivo (0006): SOLO la fila kind='poya'. No se consulta
        // ninguna otra apuesta: el RLS rechazaría cualquier otro kind.
        E.client.from('round_bets').select('round_id, payload').eq('kind', 'poya').in('round_id', roundIds),
      ]);
      second.forEach(function (res) { if (res && res.error) throw res.error; });
      scores = second[0].data || [];
      (second[1].data || []).forEach(function (b) { poyaByRound[b.round_id] = b.payload || null; });
    }
    return { groups: groups, players: players, rounds: rounds, scores: scores, poyaByRound: poyaByRound };
  };

  // Canónica por grupo/fecha y canónica visible por grupo. El link solo
  // manda si apunta a la canónica: un link viejo a una ronda supersedida
  // no debe resucitarla ni mezclar sus scores.
  E._canonicalOpen = function (data) {
    var rows = ((data && data.rounds) || []).filter(function (r) { return !roundIgnored(r.id); });
    var byGroupDate = canonicalRoundsByGroupDate(rows, (data && data.scores) || []);
    var byGroup = {};
    Object.keys(byGroupDate).forEach(function (key) {
      var row = byGroupDate[key];
      if (!row) return;
      var cur = byGroup[row.group_id];
      if (!cur) { byGroup[row.group_id] = row; return; }
      var rowReset = roundIsReset(row), curReset = roundIsReset(cur);
      if (rowReset !== curReset) { if (rowReset) byGroup[row.group_id] = row; return; }
      var rowAt = Math.max(roundGenAt(row), Date.parse(row.created_at || '') || 0);
      var curAt = Math.max(roundGenAt(cur), Date.parse(cur.created_at || '') || 0);
      if (rowAt > curAt || (rowAt === curAt && String(row.date) > String(cur.date))) {
        byGroup[row.group_id] = row;
      }
    });
    return { byGroupDate: byGroupDate, byGroup: byGroup };
  };
  // Limpieza segura de duplicadas mismo grupo/fecha: se borra la
  // supersedida por una sucesora reset (aunque tenga scores: era la
  // jugada borrada) y la duplicada sin scores. Una duplicada con scores
  // contra una canónica normal NO se borra: queda ignorada en este
  // aparato y todos calculan la misma canónica sin mezclar.
  E._cleanupDuplicateRounds = async function (data) {
    if (!data || E._profileObserver || !E.client) return 0;
    var canon = E._canonicalOpen(data);
    var counts = roundScoreCounts(data.scores || []);
    var byKey = {};
    (data.rounds || []).forEach(function (r) {
      var key = r.group_id + '|' + r.date;
      (byKey[key] = byKey[key] || []).push(r);
    });
    var deleted = {};
    E._dupCleanupTried = E._dupCleanupTried || {};
    for (var key in byKey) {
      var rows = byKey[key];
      if (rows.length < 2) continue;
      var canonical = canon.byGroupDate[key];
      if (!canonical) continue;
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (row.id === canonical.id) continue;
        var safe = roundIsReset(canonical) || !(counts[row.id] || 0);
        if (!safe) { markRoundIgnored(row.id); continue; }
        if (E._dupCleanupTried[row.id]) continue;
        E._dupCleanupTried[row.id] = true;
        try {
          var res = await E.client.from('rounds').delete().eq('id', row.id).select('id');
          if (!res.error && res.data && res.data.length) {
            deleted[row.id] = true;
            markRoundDeleted(row.id, row.group_id, row.date, null);
          }
        } catch (e) {}
      }
    }
    var n = Object.keys(deleted).length;
    if (n) {
      data.rounds = (data.rounds || []).filter(function (r) { return !deleted[r.id]; });
      data.scores = (data.scores || []).filter(function (s) { return !deleted[s.round_id]; });
      Object.keys(data.poyaByRound || {}).forEach(function (rid) {
        if (deleted[rid]) delete data.poyaByRound[rid];
      });
    }
    return n;
  };

  // Construir la ronda en curso (g.current) desde una ronda abierta de la
  // nube. Es la misma construcción para el observador y para el jugador;
  // solo cambia cómo se resuelve el id local de cada jugador que captura
  // (resolvePid: uuid de Supabase -> id en S.players).
  // * playing = roster del día (rounds.cfg.playingIds: elegidos en Hoy +
  //   sumados por el link, 2026-11-17) en unión con los jugadores que ya
  //   tienen al menos un score. Sin playingIds (rondas de antes de este
  //   cambio), playing sigue siendo solo los scorers, como antes.
  // * flights (grpMap): viajan en rounds.cfg.grpMap (2026-11-17); lo
  //   sembrado manda y el resto cae por posicion, de 6 en 6, como antes.
  // * Las apuestas y la configuración de la jugada (cfg/bets) NO se
  //   sincronizan a Supabase en este paquete (tampoco entre jugadores),
  //   EXCEPTO la Poya (migración 0006, decisión de Paco): su estado en
  //   vivo se sube a round_bets kind='poya'. Las demás apuestas (duelos,
  //   parejas, Skins, Stableford, Best Ball, Fivesomes, doble o nada,
  //   Drinks) no se suben y el RLS impide leer cualquier fila de
  //   round_bets que no sea la Poya de una ronda abierta. Lo que se ve con
  //   total fidelidad en vivo son los scores, las tarjetas (gross y neto
  //   por hoyo, sin rayas ni dinero) y la Poya. Los totales en dinero de
  //   la jugada se confirman al archivar (round_results, servidor) y TODOS
  //   los ven en la pestaña 🏁 Totales (migración 0007, getFinalTotals):
  //   totales por grupo y acumulados del año, sin detalle por apuesta.
  E._buildCloudCurrent = function (r, rScores, poyaLive, courseKeys, resolvePid) {
    var scorerIds = [];
    var scoreMap = {}, unitsMap = {}, hoyesesMap = {}, recordersMap = {};
    rScores.forEach(function (x) {
      var lid = resolvePid(x.player_id);
      if (scorerIds.indexOf(lid) === -1) scorerIds.push(lid);
      scoreMap[lid] = scoreMap[lid] || Array(18).fill(null);
      unitsMap[lid] = unitsMap[lid] || Array(18).fill(0);
      hoyesesMap[lid] = hoyesesMap[lid] || Array(18).fill(null);
      var grossNum = Number(x.gross);
      scoreMap[lid][x.hole - 1] = (isFinite(grossNum) && grossNum > 0) ? Math.round(grossNum) : null;
      unitsMap[lid][x.hole - 1] = Number(x.units) || 0;
      hoyesesMap[lid][x.hole - 1] = (x.hoyeses == null ? null : x.hoyeses);
      if (x.recorder_profile_id) { recordersMap[lid] = recordersMap[lid] || {}; recordersMap[lid][x.hole] = x.recorder_profile_id; }
    });
    // Sembrar el roster del día (2026-11-17): los uuids de
    // r.cfg.playingIds que resuelven a un jugador conocido entran a
    // playing, en unión con los scorers. Un uuid huérfano (jugador
    // borrado) no crea un fantasma: se ignora.
    var seededIds = [];
    var knownIds = {};
    (S.players || []).forEach(function (p) { knownIds[p.id] = true; });
    if (r.cfg && Array.isArray(r.cfg.playingIds)) {
      r.cfg.playingIds.forEach(function (uuid) {
        var lid = resolvePid(uuid);
        if (lid && knownIds[lid] && seededIds.indexOf(lid) === -1) seededIds.push(lid);
      });
    }
    var playingIds = seededIds.slice();
    scorerIds.forEach(function (lid) { if (playingIds.indexOf(lid) === -1) playingIds.push(lid); });
    // Foursomes sembrados (2026-11-17 22:01): la asignación que el
    // organizador eligió viaja en r.cfg.grpMap ({uuid: nºFoursome}).
    // Solo entran los uuids que resuelven a un jugador conocido; el resto
    // (scorers sin asignación, rondas viejas sin grpMap) cae en el
    // foursome por posición, como antes.
    var seededGrp = {};
    var rawGrp = (r.cfg && r.cfg.grpMap && typeof r.cfg.grpMap === 'object') ? r.cfg.grpMap : null;
    if (rawGrp) {
      Object.keys(rawGrp).forEach(function (uuid) {
        var lid = resolvePid(uuid);
        if (lid && knownIds[lid]) seededGrp[lid] = +rawGrp[uuid] || 1;
      });
    }
    var grpMap = {};
    playingIds.forEach(function (lid, i) {
      if (seededGrp[lid] != null) grpMap[lid] = seededGrp[lid];
      else if (!rawGrp) grpMap[lid] = Math.floor(i / 6) + 1; // ronda vieja sin grpMap: por posición, como antes
      else grpMap[lid] = 0; // ronda nueva sin asignación todavía: sin foursome
    });
    var activeCourse = courseKeys[0] || '';
    // Fase 3: primero por id del catálogo de la nube (cloudId lo pone
    // nube.js); luego por nombre. El campo completo de la jugada llega
    // además por round_state ('course') y corrige esto si hiciera falta.
    var byCloudId = r.course_id ? courseKeys.filter(function (k) { return S.courses[k].cloudId === r.course_id; })[0] : null;
    if (byCloudId) activeCourse = byCloudId;
    else if (r.course_name) {
      var found = courseKeys.filter(function (k) { return (S.courses[k].name || '') === r.course_name; })[0];
      if (found) activeCourse = found;
    }
    // Poya en vivo (0006): el estado lo suben los jugadores a round_bets
    // kind='poya'. La config (entrada, %) viene del payload; si aún no hay
    // fila, la Poya no se ha sincronizado todavía.
    var pCfg = poyaLive || {};
    // recBy: la nube lo guarda en uuids (ver _writePlayingIds); al bajarlo
    // se traduce a ids locales con resolvePid, como playingIds/grpMap. Sin
    // esto, el responsable no se reconoce en este celular y el jugador
    // aparece como "sin dueño" en Scores.
    var cfgLocal = Object.assign({}, r.cfg || {});
    if (cfgLocal.recBy && typeof cfgLocal.recBy === 'object') {
      var rbLocal = {};
      Object.keys(cfgLocal.recBy).forEach(function (uuid) {
        var lid = resolvePid(uuid);
        rbLocal[lid || uuid] = cfgLocal.recBy[uuid];
      });
      cfgLocal.recBy = rbLocal;
    }
    // teeMap: la nube lo guarda en uuids (ver _writePlayingIds); al bajarlo
    // se traduce a ids locales con resolvePid, como recBy. Sin esto, la
    // mesa que un jugador eligió en su celular no se reconoce en los demás
    // y cada aparato calcula el handicap con una mesa distinta (2026-11-22).
    if (cfgLocal.teeMap && typeof cfgLocal.teeMap === 'object') {
      var tmLocal = {};
      Object.keys(cfgLocal.teeMap).forEach(function (uuid) {
        var lid = resolvePid(uuid);
        tmLocal[lid || uuid] = cfgLocal.teeMap[uuid];
      });
      cfgLocal.teeMap = tmLocal;
    }
    // poyaHoyeses: la nube lo guarda en uuids (ver _syncCurrentRoundInner);
    // al bajarlo se traduce a ids locales con resolvePid, como recBy/teeMap.
    // Las CLAVES son índices de hoyo (estables, no se traducen), solo los
    // VALORES son ids de jugador.
    if (cfgLocal.poyaHoyeses && typeof cfgLocal.poyaHoyeses === 'object') {
      var phLocal = {};
      Object.keys(cfgLocal.poyaHoyeses).forEach(function (h) {
        var v = cfgLocal.poyaHoyeses[h];
        if (!v) return;
        var lid = resolvePid(v);
        phLocal[h] = lid || v;
      });
      cfgLocal.poyaHoyeses = phLocal;
    }
    return {
      playing: playingIds, scores: scoreMap, units: unitsMap, hoyeses: hoyesesMap,
      grpMap: grpMap, cfg: cfgLocal,
      // Sin payload (poyaLive null) o con claves ausentes: preestablecidos,
      // no ceros. Los 0/false presentes en el payload sí mandan.
      poya: E._poyaCfgOf(poyaLive),
      poyaLive: poyaLive,
      // Campos de la plantilla de jugada nueva que la nube no trae pero el
      // código sí lee (2026-11-18): sin poyaHoyeses, calcPoya() tronaba en
      // un celular cuya jugada se adoptó entera de la nube (jugada local
      // vacía) y la Poya nunca se subía desde ese celular. Ahora los oyeses
      // vienen del cfg de la nube (traducidos arriba); si la ronda es vieja
      // y no los trae, quedan vacíos.
      poyaHoyeses: (cfgLocal.poyaHoyeses && typeof cfgLocal.poyaHoyeses === 'object') ? cfgLocal.poyaHoyeses : {}, bonusFlags: {}, drinks: {}, poyaOut: [],
      // Montos de apuesta y ajustes: viven en el cfg de la nube (2026-11-18)
      // y se ponen también en el nivel superior, que es donde la app los lee.
      adj: (r.cfg && r.cfg.adj) || {}, adjOn: (r.cfg && r.cfg.adjOn) || {}, bets: (r.cfg && r.cfg.bets) || {}, teamBets: {}, teamHoyeses: {},
      // Mesa de salida: vive en el cfg de la nube (2026-11-22) y se pone
      // también en el nivel superior, que es donde whsTeeIdFor la lee.
      teeMap: (cfgLocal.teeMap && typeof cfgLocal.teeMap === 'object') ? cfgLocal.teeMap : {},
      teams: [], fivesomes: {}, dobles: {}, date: r.date,
      activeCourse: activeCourse, _sbRoundId: r.id, _sbCreatedBy: r.created_by || null, _sbKey: r.date + '|' + r.group_id,
      // Lista compartida vista de la nube (null si la ronda no la trae):
      // el merge la usa para saber qué quita el organizador y qué es
      // agregado local aún no subido.
      _sbPlayingIds: (r.cfg && Array.isArray(r.cfg.playingIds)) ? seededIds.slice() : null,
      // Mapa de foursomes visto de la nube: _sbGrpMap en uuids (lo que
      // _writePlayingIds compara al escribir) y _sbGrpMapLocal solo con
      // las asignaciones REALES sembradas (sin el relleno por posición),
      // que es lo que el merge usa para decidir local-vs-nube.
      _sbGrpMap: rawGrp ? Object.assign({}, rawGrp) : null,
      _sbGrpMapLocal: seededGrp,
      // Lo último visto en la nube para las casillas y la Poya: el merge
      // y el sync lo usan para decidir local-vs-nube (2026-11-18).
      _sbFmt: E._fmtOf(r.cfg),
      _sbPoyaCfg: poyaLive ? E._poyaCfgOf(pCfg) : null,
      // Nada elegido a mano en este celular todavía (lo sembrado es de la
      // nube o por posición): el picker lo marca al guardar.
      _grpManual: {},
      _sbSent: (function () {
        var m = {};
        rScores.forEach(function (x) { var lid = resolvePid(x.player_id); m[lid] = m[lid] || {}; m[lid][x.hole] = sbSig(x.gross, x.units, x.hoyeses); });
        return m;
      })(),
      _sbFail: {},
      _sbRecorders: recordersMap,
    };
  };

  // Ronda en curso vacía para un grupo de la nube sin ronda abierta.
  E._emptyCloudCurrent = function (courseKeys) {
    return {
      playing: [], scores: {}, units: {}, hoyeses: {}, grpMap: {}, _grpManual: {}, cfg: {},
      poya: E._poyaCfgOf(null), poyaLive: null, poyaHoyeses: {}, teams: [], fivesomes: {}, dobles: {}, teamBets: {}, teamHoyeses: {}, bonusFlags: {}, drinks: {}, // Fase 3: sin teamBets/teamHoyeses, Parejas tronaba en una jugada armada vacía desde la nube
      date: sbTodayLocal(),
      activeCourse: courseKeys[0] || '', _sbRoundId: null,
    };
  };

  // ---- Observador: snapshot en vivo (solo lectura) ---------------------------
  // El teléfono del observador NO tiene los grupos/rondas en su
  // localStorage: su vista se construye desde Supabase (grupos, jugadores,
  // rondas abiertas y hole_scores) y se guarda SOLO en memoria (save() está
  // bloqueado para el observador, así que nunca contamina su respaldo local).
  // A diferencia del jugador, el observador REEMPLAZA S.groups/S.players:
  // no tiene nada local que conservar.
  E._loadObserverSnapshotOnce = async function () {
    if (!E.client || !E.profile) return;
    if (typeof S === 'undefined') return;
    {
      var data = await E._fetchSnapshotData();
      var courseKeys = Object.keys(S.courses || {});
      var sb = function (uuid) { return 'sb:' + uuid; };
      var newGroups = {};
      data.groups.forEach(function (g) {
        newGroups['sb:' + g.id] = { id: 'sb:' + g.id, name: g.name, history: [], current: null };
      });
      var localPlayers = [];
      data.players.forEach(function (p) {
        var obsByGroup = {}; obsByGroup[p.group_id] = p.id;
        localPlayers.push({ id: 'sb:' + p.id, nombre: p.name, name: p.name, hp: Number(p.hp) || 0, guest: !!p.guest, _sbUuid: p.id, _sbGroup: p.group_id, _sbUuidByGroup: obsByGroup, _sbProfileId: p.profile_id || null });
      });
      // UNA canónica por grupo/fecha (puntos 12/13), igual que jugador.
      var openByGroup = E._canonicalOpen(data).byGroup;
      Object.keys(openByGroup).forEach(function (gid) {
        var r = openByGroup[gid];
        var g = newGroups['sb:' + gid];
        if (!g) return;
        var rScores = data.scores.filter(function (x) { return x.round_id === r.id; });
        g.current = E._buildCloudCurrent(r, rScores, data.poyaByRound[r.id] || null, courseKeys, sb);
      });
      Object.keys(newGroups).forEach(function (k) {
        if (!newGroups[k].current) newGroups[k].current = E._emptyCloudCurrent(courseKeys);
      });
      S.groups = newGroups;
      S.players = localPlayers;
      // Sin grupo preasignado (decisión de Paco 2026-11-17): el observador
      // elige el grupo cada vez desde la emergente. Si el grupo activo de
      // esta sesión ya no existe en el snapshot, se deja sin grupo.
      if (S.activeGroup && !S.groups[S.activeGroup]) S.activeGroup = null;
    }
  };
  // Cola: una recarga pedida mientras otra corre NO se descarta
  // (2026-12-10); se marca pendiente y se repite al terminar.
  E.loadObserverSnapshot = function () {
    if (!E.client || !E.profile || typeof S === 'undefined') return Promise.resolve();
    if (E._obsLoading) { E._obsPending = true; return E._obsPromise || Promise.resolve(); }
    E._obsLoading = true;
    E._obsPromise = (async function () {
      try {
        do { E._obsPending = false; await E._loadObserverSnapshotOnce(); } while (E._obsPending);
      } finally { E._obsLoading = false; E._obsPromise = null; }
    })();
    return E._obsPromise;
  };

  // ---- Jugador: snapshot en vivo con MERGE (no reemplaza lo local) ----------
  // El problema que arregla (2026-11-17): Paco veía a todos porque su
  // celular tiene la lista vieja en localStorage, y Arturo veía a nadie
  // porque su celular estaba vacío y la app de jugador nunca descargaba
  // nada de Supabase. Ahora el jugador descarga grupos, jugadores y la
  // jugada abierta igual que el observador, pero MEZCLANDO con lo local:
  // los grupos/jugadores solo-locales de Paco no se pierden al guardar.
  // * Los grupos de la nube entran como 'sb:<uuid>'; si ese uuid ya está
  //   mapeado a un grupo local (sbmap), la ronda abierta se FUSIONA en
  //   ese grupo en vez de duplicarlo (_mergeCloudRoundInto).
  // * Los jugadores de la nube entran como 'sb:<uuid>'; si el uuid ya
  //   está mapeado a un jugador local, no se duplica y la ronda usa el
  //   id local.
  // * La fusión de scores no borra lo local: si un hoyo ya tiene valor
  //   en este celular, se conserva (puede ser una captura aún sin subir);
  //   la nube aporta los hoyos vacíos y los jugadores que faltan.
  // * Idempotente: correrla dos veces no duplica grupos ni jugadores.
  // * Sin grupos en la nube, deja S como estaba.
  // Limpieza v2 del estado contaminado Prueba 2026-12-11 (puntos
  // 12/13): la v1 borró la sucesora visible en un aparato, pero otra
  // ronda vieja abierta y/o el estado local de los aparatos cerrados
  // volvieron a mezclar scores viejos con los hoyos 1-3 nuevos. Alcance
  // exacto: solo "Prueba de estabilización" + 2026-12-11. Si no hay
  // canónica con marca cleanup v2, se borran TODAS las abiertas de ese
  // grupo/fecha y se crea UNA sucesora cleanup vacía/todo apagado. Los
  // demás aparatos, al abrir, ven la marca, purgan lo viejo local y
  // adoptan esa misma ronda. Legos 2026-12-10 no se toca.
  E._migrateP12Contaminated = async function (data, courseKeys) {
    try {
      var norm = function (x) { return E._normName(x); };
      var groupRow = (data.groups || []).find(function (g) {
        return norm(g.name) === 'prueba de estabilizacion';
      }) || null;
      var localKeys = Object.keys(S.groups || {}).filter(function (gk) {
        return norm(S.groups[gk].name) === 'prueba de estabilizacion';
      });
      if (!groupRow && !localKeys.length) return false;
      var groupUuid = groupRow ? groupRow.id : null;
      if (!groupUuid && localKeys.length) {
        try { groupUuid = mapId('groups', localKeys[0]); } catch (e) {}
      }
      if (!groupUuid) return false;
      var openRows = (data.rounds || []).filter(function (r) {
        return r.group_id === groupUuid && r.date === '2026-12-11';
      });
      var canonical = canonicalRound(openRows, data.scores || []);
      var canonicalGen = canonical && roundGenOf(canonical);
      // Una sucesora reset legítima creada después de la limpieza
      // (Borrar jugada) también es estado limpio: no se borra al abrir
      // otro aparato que aún no corría la v2.
      var alreadyClean = !!(canonicalGen && (canonicalGen.cleanup === 'p12-2026-12-11-v2' || canonicalGen.reset));
      var purgeLocal = function (successor) {
        pendingEntries().forEach(function (entry) {
          var sameGroup = (String(entry.groupId || '').replace(/^sb:/, '') === groupUuid) ||
            norm(entry.groupName) === 'prueba de estabilizacion' ||
            localKeys.indexOf(entry.localGroupId) !== -1;
          if (!sameGroup || entry.date !== '2026-12-11') return;
          if (successor && entry.roundId === successor.id) return;
          if (successor && entry.genId && successor.cfg && successor.cfg._gen &&
              entry.genId === successor.cfg._gen.id) return;
          delete pendingScores[entry.key];
        });
        savePendingScores();
        var resetAny = false;
        localKeys.forEach(function (gk) {
          var g = S.groups[gk];
          var old = g.current || {};
          if (successor && old._sbRoundId === successor.id) return;
          resetAny = true;
          var fresh = null;
          try { if (typeof freshRound === 'function') fresh = freshRound(old.activeCourse); } catch (e) {}
          if (!fresh) {
            fresh = E._emptyCloudCurrent(courseKeys || Object.keys(S.courses || {}));
            fresh.activeCourse = old.activeCourse || fresh.activeCourse;
          }
          fresh.date = '2026-12-11';
          fresh._sbFail = {};
          if (successor) {
            fresh.cfg = Object.assign({}, fresh.cfg || {}, successor.cfg || {});
            fresh._sbRoundId = successor.id;
            fresh._sbKey = '2026-12-11|' + groupUuid;
            fresh._sbCreatedBy = successor.created_by || null;
          }
          g.current = fresh;
        });
        if (resetAny || !(sbmap.migrations && sbmap.migrations.p12Prueba20261211v2)) {
          localKeys.forEach(function (gk) {
            if (typeof E._clearEntryModesForGroup === 'function') E._clearEntryModesForGroup(gk);
          });
        }
        try { if (typeof clearAmtDrafts === 'function') clearAmtDrafts(); } catch (e) {}
      };
      if (alreadyClean) {
        await E._cleanupDuplicateRounds(data);
        purgeLocal(canonical);
        sbmap.migrations = sbmap.migrations || {};
        sbmap.migrations.p12Prueba20261211v2 = Date.now();
        saveMap(sbmap);
        return true;
      }
      // Sin marca v2: estado contaminado o ronda creada por la versión
      // anterior. Se limpia aunque este aparato ya hubiera corrido la v1.
      var deletedIds = {};
      for (var i = 0; i < openRows.length; i++) {
        var del = await E.client.from('rounds').delete().eq('id', openRows[i].id).select('id');
        if (del.error || !del.data || !del.data.length) return false;
        deletedIds[openRows[i].id] = true;
        markRoundDeleted(openRows[i].id, groupUuid, '2026-12-11', 'Prueba de estabilización');
      }
      markRoundDeleted(null, groupUuid, '2026-12-11', 'Prueba de estabilización');
      data.rounds = (data.rounds || []).filter(function (r) { return !deletedIds[r.id]; });
      data.scores = (data.scores || []).filter(function (s) { return !deletedIds[s.round_id]; });
      Object.keys(data.poyaByRound || {}).forEach(function (rid) {
        if (deletedIds[rid]) delete data.poyaByRound[rid];
      });
      var successor = null;
      if (sbTodayLocal() === '2026-12-11') {
        var gen = newRoundGen('cleanup');
        var cfg = {
          start: 1, pct80: false, mode: 'rayas', pressInd: 2, pressTeam: 3,
          playInd: false, playPar: false, duelsOn: {}, teamOn: {},
          recBy: {}, teeMap: {}, bets: {}, adj: {}, adjOn: {}, poyaHoyeses: {},
          playingIds: [], grpMap: {}, _gen: gen,
        };
        var ins = await E.client.from('rounds').insert({
          group_id: groupUuid, course_id: null, course_name: null,
          date: '2026-12-11', cfg: cfg, status: 'open',
          created_by: E.profile && E.profile.id,
        }).select('id').single();
        if (ins.error || !ins.data || !ins.data.id) return false;
        successor = {
          id: ins.data.id, group_id: groupUuid, course_id: null, course_name: null,
          date: '2026-12-11', cfg: cfg, status: 'open',
          created_at: new Date().toISOString(), created_by: E.profile && E.profile.id,
        };
        data.rounds.push(successor);
        setMap('rounds', '2026-12-11|' + groupUuid, successor.id);
      }
      purgeLocal(successor);
      sbmap.migrations = sbmap.migrations || {};
      sbmap.migrations.p12Prueba20261211v2 = Date.now();
      saveMap(sbmap);
      E._setSyncErrors([]);
      try { if (typeof save === 'function') save(); } catch (e) {}
      return true;
    } catch (e) { return false; }
  };
  E._loadPlayerSnapshotOnce = async function () {
    if (!E.client || !E.profile) return;
    if (typeof S === 'undefined') return;
    {
      var data = await E._fetchSnapshotData();
      var courseKeys = Object.keys(S.courses || {});
      await E._migrateP12Contaminated(data, courseKeys);
      await E._cleanupDuplicateRounds(data);
      // Pendientes de rondas no canónicas del mismo grupo/fecha: eran
      // de la jugada supersedida/borrada y nunca se reaplican a la
      // canónica (puntos 12/13).
      try {
        var _canon = E._canonicalOpen(data).byGroupDate;
        var _purgedNonCanon = 0;
        pendingEntries().forEach(function (entry) {
          if (!entry.groupId || !entry.date) return;
          var canonical = _canon[entry.groupId + '|' + entry.date];
          if (!canonical) return;
          var keyRound = pendingKeyRoundId(entry);
          var canonicalGen = canonical.cfg && canonical.cfg._gen;
          if ((entry.roundId && entry.roundId !== canonical.id) ||
              (keyRound && keyRound !== canonical.id) ||
              (entry.genId && canonicalGen && entry.genId !== canonicalGen.id) ||
              (!entry.roundId && !entry.genId && canonicalGen && (canonicalGen.reset || canonicalGen.cleanup))) {
            delete pendingScores[entry.key]; _purgedNonCanon++;
          }
        });
        if (_purgedNonCanon) { savePendingScores(); E._updatePendingPill(); }
      } catch (e) {}
      // Punto 12: si la ronda que este aparato traía como actual ya no
      // está entre las abiertas, se revisa ANTES de fusionar nada: si la
      // fila ya no existe, alguien tocó "Borrar jugada" y aquí se
      // arranca en cero (todo apagado, sin jugadores ni pendientes de la
      // anterior), sin fusionar lo viejo en la jugada nueva ni recrear
      // la fila al sincronizar. Si está cerrada, fue archivado: jugada
      // nueva y los pendientes quedan visibles con el motivo.
      try {
        var _openIds = {};
        (data.rounds || []).forEach(function (r) { _openIds[r.id] = true; });
        var _gone = [];
        Object.keys(S.groups || {}).forEach(function (gk) {
          var cur = S.groups[gk] && S.groups[gk].current;
          if (cur && cur._sbRoundId && !_openIds[cur._sbRoundId]) _gone.push({ gk: gk, id: cur._sbRoundId });
        });
        if (_gone.length) {
          var _st = await E.client.from('rounds').select('id, status').in('id', _gone.map(function (x) { return x.id; }));
          if (!_st.error) {
            var _byId = {};
            (_st.data || []).forEach(function (row) { _byId[row.id] = row; });
            _gone.forEach(function (x) {
              var g = S.groups[x.gk];
              if (!g || !g.current || g.current._sbRoundId !== x.id) return;
              var row = _byId[x.id];
              if (!row) {
                resetDeletedRound(x.gk, g.current, courseKeys);
                if (S.activeGroup === x.gk) { try { flash('🗑️ La jugada fue borrada. Empieza una nueva, en cero y con todo apagado.'); } catch (e) {} }
              } else if (row.status === 'closed') {
                pendingEntries().forEach(function (entry) {
                  if (entry.roundId === row.id) delete pendingScores[entry.key];
                });
                savePendingScores();
                var old = g.current;
                var fresh = E._emptyCloudCurrent(courseKeys);
                fresh.activeCourse = old.activeCourse || fresh.activeCourse;
                g.current = fresh;
                // Historial en la nube: bajar ya la ronda que se acaba de cerrar.
                try { if (window.EDGE18_HIST) window.EDGE18_HIST.onRoundClosed(x.gk); } catch (e) {}
                if (S.activeGroup === x.gk) { try { flash('✅ El administrador archivó la jugada. Empieza una nueva.'); } catch (e) {} }
              } else if (roundIgnored(x.id)) {
                // Abierta pero descartada en este aparato y aún como
                // actual: se respeta el descarte y se arranca en cero.
                resetDeletedRound(x.gk, g.current, courseKeys);
              }
            });
          }
        }
      } catch (e) {}
      // Pendientes huérfanos (iPhone 2026-12-11 20:27): si la ronda del
      // pendiente ya no existe (Borrar jugada en otro aparato mientras
      // este estaba cerrado) o quedó cerrada sin jugada activa
      // compatible, se descarta aquí; si no, el aviso rojo quedaba
      // eterno aunque la ronda local ya se hubiera reseteado. Un
      // pendiente de una ronda abierta vigente no se toca.
      try {
        var _openById = {}, _openByGroupDate = {};
        (data.rounds || []).forEach(function (r) {
          _openById[r.id] = r;
          _openByGroupDate[r.group_id + '|' + r.date] = r;
        });
        var _pendRoundIds = [];
        pendingEntries().forEach(function (entry) {
          [entry.roundId, pendingKeyRoundId(entry)].forEach(function (rid) {
            if (rid && !_openById[rid] && _pendRoundIds.indexOf(rid) === -1) _pendRoundIds.push(rid);
          });
        });
        var _pendStatus = {};
        if (_pendRoundIds.length) {
          var _pr = await E.client.from('rounds').select('id, status').in('id', _pendRoundIds);
          if (!_pr.error) (_pr.data || []).forEach(function (row) { _pendStatus[row.id] = row.status; });
          else _pendRoundIds = []; // sin confirmación no se borra nada
        }
        var _purgedOrphan = 0;
        pendingEntries().forEach(function (entry) {
          var drop = pendingIsOrphan(entry);
          var keyRound = pendingKeyRoundId(entry);
          [entry.roundId, keyRound].forEach(function (rid) {
            if (rid && _pendRoundIds.indexOf(rid) !== -1 &&
                (!_pendStatus[rid] || _pendStatus[rid] === 'closed')) {
              drop = true;
              if (!_pendStatus[rid]) {
                markRoundDeleted(rid, entry.groupId || null, entry.date || null, entry.groupName || null);
              }
            }
          });
          // Sin roundId con error de cierre: huérfano aunque exista una
          // sucesora abierta del mismo grupo/fecha (antes la sucesora
          // lo protegía y se re-etiquetaba a ella).
          if (!entry.roundId && pendingErrorClosed(entry)) drop = true;
          // Re-etiquetado a la sucesora: capturado antes de que la
          // ronda abierta existiera y ya rechazado por cierre.
          var openRow = entry.roundId ? _openById[entry.roundId] : null;
          if (openRow && pendingErrorClosed(entry) && entry.updatedAt && openRow.created_at &&
              entry.updatedAt < Date.parse(openRow.created_at) &&
              keyRound !== openRow.id) drop = true;
          // Varado en ronda supersedida: su ronda sigue abierta pero ya
          // hay otra más reciente del mismo grupo/fecha y el pendiente
          // fue rechazado por cierre antes de que la nueva existiera.
          // Nunca entra al sync de la ronda activa; se descarta.
          if (openRow && pendingErrorClosed(entry)) {
            var newer = (data.rounds || []).some(function (r) {
              return r.id !== openRow.id && r.group_id === openRow.group_id &&
                r.date === openRow.date && (r.created_at || '') > (openRow.created_at || '') &&
                (!entry.updatedAt || !r.created_at || entry.updatedAt < Date.parse(r.created_at));
            });
            if (newer) drop = true;
          }
          if (drop) { delete pendingScores[entry.key]; _purgedOrphan++; }
        });
        if (_purgedOrphan) { savePendingScores(); E._updatePendingPill(); }
      } catch (e) {}
      // Pendientes: adoptar rechazados viejos y limpiar solo los que la
      // nube ya confirma con el valor exacto. El resto se reaplica al
      // final, encima de lo fusionado.
      E._adoptFailedLocalScores();
      E._confirmPendingFromSnapshot(data);
      // uuid de Supabase -> id local ya mapeado (sbmap o jugadores 'sb:'
      // que ya venían de la nube en este celular).
      var groupLocalByUuid = {};
      Object.keys(sbmap.groups || {}).forEach(function (lid) { groupLocalByUuid[sbmap.groups[lid]] = lid; });
      // (2026-11-18) Grupos locales sin mapeo (se perdió en un reseteo):
      // emparejarlos con la nube por NOMBRE normalizado, como ya se hace
      // con los jugadores. Sin esto el snapshot creaba una entrada 'sb:'
      // aparte con el mismo nombre y el grupo salía duplicado en la Mac.
      Object.keys(S.groups || {}).forEach(function (lid) {
        var lg = S.groups[lid];
        if (!lg || String(lid).indexOf('sb:') === 0) return;
        // Ya mapeado a un grupo que SÍ existe en la nube: no se toca.
        // Pero el mapeo puede estar MUERTO (el grupo de la nube se borró
        // en un reseteo y se volvió a crear con otro uuid, 2026-11-17):
        // en ese caso se re-empareja por nombre y se sobrescribe el
        // mapeo viejo. Sin esto, el snapshot creaba la entrada 'sb:'
        // aparte y el grupo salía duplicado aunque el arreglo de nombres
        // ya estuviera (la Mac seguía viendo Legos dos veces, 2026-11-18).
        var mapped = sbmap.groups && sbmap.groups[lid];
        if (mapped) {
          var alive = (data.groups || []).some(function (g) { return g.id === mapped; });
          if (alive) return;
        }
        var nn = E._normName(lg.name);
        (data.groups || []).forEach(function (g) {
          if (groupLocalByUuid[g.id]) return;
          if (E._normName(g.name) === nn) {
            groupLocalByUuid[g.id] = lid;
            setMap('groups', lid, g.id);
          }
        });
      });
      var playerLocalByUuid = {};
      playerMapEntries().forEach(function (e) { playerLocalByUuid[e.uuid] = e.localId; });
      (S.players || []).forEach(function (p) {
        playerUuidsKnown(p).forEach(function (uuid) { playerLocalByUuid[uuid] = p.id; });
      });
      var activeGroupUuid = S.activeGroup ? mapId('groups', S.activeGroup) : null;
      var resolvePid = function (uuid) { return playerLocalByUuid[uuid] || ('sb:' + uuid); };

      // Jugadores de la nube (sin duplicar los que ya existen).
      var havePlayer = {};
      var addedCloudPlayer = false;
      (S.players || []).forEach(function (p) { havePlayer[p.id] = true; });
      data.players.forEach(function (p) {
        if (playerLocalByUuid[p.id]) {
          var mappedLocal = (S.players || []).find(function (lp) { return lp.id === playerLocalByUuid[p.id]; });
          if (mappedLocal) {
            rememberPlayerRow(mappedLocal, p, !!(activeGroupUuid && p.group_id === activeGroupUuid));
            if (p.profile_id) { mappedLocal.registered = true; mappedLocal.guest = false; }
            return; // ya existe como jugador local
          }
          // Mapeo a un id local que ya no existe en S.players: no debe
          // esconder al jugador de la nube; se resuelve como nuevo/existente.
          delete playerLocalByUuid[p.id];
        }
        // ¿Es un jugador que ya está en este celular por el DIRECTORIO
        // (dir: o local con el mismo profile_id / mismo nombre de
        // Federación)? Entonces NO duplicar: actualizar ese jugador en su
        // lugar (enlazarlo con la fila de la nube) y que la ronda use su id.
        var existing = null;
        (S.players || []).forEach(function (lp) {
          if (existing) return;
          if (p.profile_id && (lp.profile_id === p.profile_id || lp._sbProfileId === p.profile_id)) existing = lp;
        });
        if (!existing && p.name) {
          var nn = E._normName(p.name);
          (S.players || []).forEach(function (lp) {
            if (!existing && E._normName(lp.nombre || lp.name) === nn) existing = lp;
          });
        }
        if (existing) {
          // Guardar la fila bajo SU grupo. _sbUuid/_sbGroup solo pasan a
          // ser esta fila si es el grupo activo (o si aún no había una):
          // el snapshot trae todos los grupos y la última fila no debe
          // convertirse en la identidad global del jugador.
          rememberPlayerRow(existing, p, !!(activeGroupUuid && p.group_id === activeGroupUuid));
          if (p.profile_id) { existing.registered = true; existing.guest = false; }
          playerLocalByUuid[p.id] = existing.id;
          return;
        }
        var lid = 'sb:' + p.id;
        if (havePlayer[lid]) return;
        var byGroup = {}; byGroup[p.group_id] = p.id;
        S.players.push({ id: lid, nombre: p.name, name: p.name, hp: Number(p.hp) || 0, guest: !!p.guest, _sbUuid: p.id, _sbGroup: p.group_id, _sbUuidByGroup: byGroup, _sbProfileId: p.profile_id || null });
        playerLocalByUuid[p.id] = lid;
        havePlayer[lid] = true;
        addedCloudPlayer = true;
      });
      // Si llegó un jugador nuevo de la nube, refrescar el directorio para
      // traer su alias corto (username): la tabla players no lo tiene, solo
      // el directorio lo devuelve (2026-11-18). Sin esto, el nuevo jugador
      // se vería con el nombre completo hasta el próximo inicio.
      if (addedCloudPlayer) {
        try { await E.loadPlayerDirectory(); } catch (e) {}
      }
      // Refrescar el mapeo uuid -> id local DESPUÉS de fusionar jugadores
      // (2026-11-18): se construyó antes de la fusión, así que un jugador
      // del directorio al que la fusión acaba de ponerle su _sbUuid no
      // estaba en el mapa y sus scores caían bajo un id 'sb:' aparte en
      // vez de bajo su id local (no se veían en su fila).
      playerMapEntries().forEach(function (e) { playerLocalByUuid[e.uuid] = e.localId; });
      (S.players || []).forEach(function (p) {
        playerUuidsKnown(p).forEach(function (uuid) { playerLocalByUuid[uuid] = p.id; });
      });

      // UNA canónica por grupo/fecha (puntos 12/13): reset manda;
      // sin reset, más scores; nunca se mezclan duplicadas.
      var openByGroup = E._canonicalOpen(data).byGroup;

      // Grupos de la nube.
      var cleanNoOpenRound = function (gk, gRow) {
        var grp = S.groups[gk];
        var cur = grp && grp.current;
        if (!cur) return;
        var hasData = (cur.playing && cur.playing.length > 0) ||
          Object.keys(cur.scores || {}).some(function (k) {
            return (cur.scores[k] || []).some(function (x) { return x != null && x !== '' && x !== 0; });
          });
        if (!hasData) return;
        // Sin ronda abierta en la nube y copia local enlazada a una
        // ronda que ya no existe (id, _sbKey o lápida del grupo/fecha):
        // es la jugada borrada, se arranca en cero aunque traiga scores.
        // Sin ningún enlace puede ser una jugada offline sin sincronizar
        // y no se toca.
        if (cur._sbRoundId || cur._sbKey ||
            deletedTombstoneFor(gRow.id, cur.date || null, gRow.name)) {
          resetDeletedRound(gk, cur, courseKeys);
        }
      };
      data.groups.forEach(function (g) {
        var localId = groupLocalByUuid[g.id];
        var open = openByGroup[g.id] || null;
        var gid = 'sb:' + g.id;
        if (localId && S.groups[localId]) {
          // Este grupo ya existe en este celular: fusionar la ronda
          // abierta en él (sin duplicar el grupo).
          if (open) {
            var rScores = data.scores.filter(function (x) { return x.round_id === open.id; });
            E._mergeCloudRoundInto(S.groups[localId], open, rScores, data.poyaByRound[open.id] || null, courseKeys, resolvePid);
            // Si además existe la representación 'sb:' duplicada y es la
            // activa (o trae scores locales), fusionar también ahí: si
            // no, quedaba vieja y Tarjetas mostraba un subconjunto.
            var dup = S.groups[gid];
            var dupHasScores = !!(dup && dup.current && Object.keys(dup.current.scores || {}).some(function (k) {
              return (dup.current.scores[k] || []).some(function (x) { return x != null && x !== '' && x !== 0; });
            }));
            if (dup && gid !== localId && (S.activeGroup === gid || dupHasScores)) {
              E._mergeCloudRoundInto(dup, open, rScores, data.poyaByRound[open.id] || null, courseKeys, resolvePid);
            }
          } else if (S.groups[localId].current) {
            cleanNoOpenRound(localId, g);
            if (gid !== localId) cleanNoOpenRound(gid, g);
            // Sin ronda abierta no hay config de Poya en la nube: si este
            // aparato quedó contaminado con todo en cero, se recupera.
            if (S.groups[localId].current) E._poyaRecoverZeros(S.groups[localId].current);
          }
          return;
        }
        if (!S.groups[gid]) S.groups[gid] = { id: gid, name: g.name, history: [], current: null };
        if (open) {
          var rScores2 = data.scores.filter(function (x) { return x.round_id === open.id; });
          // FUSIONAR, nunca reemplazar (2026-12-11, causa de la pérdida
          // en capturas seguidas): reemplazar current borraba capturas
          // locales aún no subidas cuando llegaba un snapshot entre
          // capturas. _mergeCloudRoundInto conserva lo local y, si la
          // jugada local está vacía, adopta la de la nube entera.
          if (S.groups[gid].current) {
            E._mergeCloudRoundInto(S.groups[gid], open, rScores2, data.poyaByRound[open.id] || null, courseKeys, resolvePid);
          } else {
            S.groups[gid].current = E._buildCloudCurrent(open, rScores2, data.poyaByRound[open.id] || null, courseKeys, resolvePid);
          }
        } else if (!S.groups[gid].current) {
          S.groups[gid].current = E._emptyCloudCurrent(courseKeys);
        } else {
          cleanNoOpenRound(gid, g);
          if (S.groups[gid].current) E._poyaRecoverZeros(S.groups[gid].current);
        }
      });

      // Podar entradas 'sb:' VIEJAS ya representadas por un grupo local
      // (2026-11-18, segunda corrección del duplicado en la Mac): el
      // emparejo por nombre cura el MAPEO, pero la entrada 'sb:' creada
      // en una sesión anterior seguía en localStorage y el snapshot
      // nunca la borraba — por eso Legos seguía saliendo dos veces
      // aunque el mapeo ya estaba curado. Se borra la entrada 'sb:' solo
      // si su jugada no tiene scores (los scores son lo único que no
      // vuelve desde la nube: la lista de elegidos y la ronda ya se
      // fusionaron en el grupo local por el loop de arriba). Si tiene
      // scores, se deja (no se arriesga perder una captura sin subir);
      // en el siguiente snapshot, ya sincronizados, se poda. Si el grupo
      // activo era la entrada 'sb:', se re-apunta al grupo local.
      Object.keys(S.groups || {}).forEach(function (gk) {
        if (String(gk).indexOf('sb:') !== 0) return;
        var uuid = gk.slice(3);
        var lid = groupLocalByUuid[uuid];
        if (!lid || !S.groups[lid] || lid === gk) return;
        var sg = S.groups[gk];
        var hasScores = false;
        try {
          var sc = sg && sg.current && sg.current.scores;
          hasScores = Object.keys(sc || {}).some(function (k) {
            return (sc[k] || []).some(function (x) { return x != null && x !== '' && x !== 0; });
          });
        } catch (e) { hasScores = true; }
        if (hasScores) return;
        delete S.groups[gk];
        if (S.activeGroup === gk) S.activeGroup = lid;
        if (S.lastGroup === gk) S.lastGroup = lid;
      });

      // Podar grupos locales que YA NO ESTÁN en la nube (2026-11-18,
      // Paco: "Borra todos los grupos y solo deja Legos"). Tras borrar un
      // grupo en Supabase, el celular seguía mostrando su copia local (y
      // su duplicado 'sb:') porque el snapshot nunca borra grupos locales.
      // Se borra el grupo local SOLO si tiene enlace a la nube (mapeo o
      // id 'sb:') y ese uuid ya no está en la nube: un grupo local SIN
      // enlace (creado en el celular y aún no sincronizado) NO se toca,
      // como tampoco se tocan los jugadores locales. Además solo se poda
      // si su jugada no tiene scores (lo único que no vuelve) y si la
      // nube sí devolvió al menos un grupo (si la nube viene vacía por un
      // error de lectura, no se toca nada). Si el grupo activo era uno de
      // los podados y queda un solo grupo en la nube, se re-apunta a él;
      // si no, queda sin grupo (el jugador elige, como siempre).
      if (Array.isArray(data.groups) && data.groups.length > 0) {
        var cloudIds = {};
        data.groups.forEach(function (cg) { cloudIds[cg.id] = true; });
        var keepLocalId = null;
        if (data.groups.length === 1) keepLocalId = groupLocalByUuid[data.groups[0].id] || null;
        Object.keys(S.groups || {}).forEach(function (gk) {
          var lg = S.groups[gk];
          if (!lg) return;
          var uuid = null;
          try { uuid = mapId('groups', gk); } catch (e) { uuid = null; }
          if (!uuid) return; // sin enlace a la nube: grupo local, no se toca
          if (cloudIds[uuid]) return; // sigue en la nube: se queda
          var lgHasScores = false;
          try {
            var lsc = lg && lg.current && lg.current.scores;
            lgHasScores = Object.keys(lsc || {}).some(function (k) {
              return (lsc[k] || []).some(function (x) { return x != null && x !== '' && x !== 0; });
            });
          } catch (e) { lgHasScores = true; }
          if (lgHasScores) return;
          // Nunca podar el grupo que el jugador acaba de elegir en esta
          // sesión: el snapshot pudo arrancar antes de elegirlo y traer
          // una lista sin ese grupo; podarlo lo rebotaba a "Sin grupo
          // seleccionado" al cerrar el modal de mesa/foursome
          // (iPhone 2026-12-11 20:29). Se conserva la representación
          // local; el siguiente snapshot lo reconcilia.
          if (S.activeGroup === gk && typeof window !== 'undefined' && window._groupPickedAt && Date.now() - window._groupPickedAt < 120000) return;
          delete S.groups[gk];
          if (S.activeGroup === gk) S.activeGroup = keepLocalId;
          if (S.lastGroup === gk) S.lastGroup = keepLocalId;
        });
      }

      // Sin grupo preasignado (decisión de Paco 2026-11-17): el jugador elige
      // el grupo cada vez desde la emergente. Si el grupo activo de esta
      // sesión ya no existe, se deja sin grupo.
      if (S.activeGroup && !S.groups[S.activeGroup]) S.activeGroup = null;
      // Reconciliar jugadas locales huérfanas (2026-11-17 23:16): si la
      // jugada en curso NO tiene scores y su fila de la nube ya no existe
      // (reseteo/limpieza: las rounds se borraron en Supabase), su roster
      // local es basura vieja y no debe resucitar como marcado en el
      // picker. Se vacía playing y grpMap; la jugada queda como recién
      // abierta. Con scores NO se toca: la jugada se re-sincroniza y
      // recrea su fila (cloudExists). Solo aplica a rondas que YA
      // apuntaban a la nube (_sbRoundId/_sbKey): una jugada local jamás
      // sincronizada no se toca. El merge ya re-apuntó a la ronda
      // fusionada (_sbRoundId = r.id), así que una ronda viva nunca se
      // vacía aquí. Solo corre si el snapshot cargó de verdad (estamos
      // dentro del try con data).
      var openIds = {}, openKeys = {};
      try {
        (data.rounds || []).forEach(function (r) { openIds[r.id] = true; openKeys[r.date + '|' + r.group_id] = true; });
        Object.keys(S.groups || {}).forEach(function (gk) {
          var g = S.groups[gk];
          if (!g || !g.current) return;
          var cur = g.current;
          var hasScores = Object.keys(cur.scores || {}).some(function (k) {
            return (cur.scores[k] || []).some(function (x) { return x != null && x !== '' && x !== 0; });
          });
          if (hasScores) return;
          var rowGone = false;
          if (cur._sbRoundId) rowGone = !openIds[cur._sbRoundId];
          else if (cur._sbKey) rowGone = !openKeys[cur._sbKey];
          if (!rowGone) return;
          if (!cur.playing || !cur.playing.length) return;
          cur.playing = []; cur.grpMap = {}; cur._grpManual = {};
          cur._sbPlayingIds = []; cur._sbGrpMap = {}; cur._sbGrpMapLocal = {};
        });
      } catch (e) {}
      // Ronda archivada por el administrador (status='closed'): el snapshot solo trae
      // abiertas, así que un celular con esa ronda como actual la seguiría sincronizando
      // (el servidor la rechazaría). Se detecta y se arranca jugada nueva.
      try {
        var goneIds = [], goneGroups = {};
        Object.keys(S.groups || {}).forEach(function (gk) {
          var cur = S.groups[gk] && S.groups[gk].current;
          if (cur && cur._sbRoundId && !openIds[cur._sbRoundId]) { goneIds.push(cur._sbRoundId); goneGroups[cur._sbRoundId] = gk; }
        });
        if (goneIds.length) {
          var st = await E.client.from('rounds').select('id, status').in('id', goneIds);
          (st.data || []).forEach(function (row) {
            if (row.status !== 'closed') return;
            // Pendientes de una ronda archivada sin jugada activa
            // compatible: se descartan, no quedan como aviso rojo eterno.
            pendingEntries().forEach(function (entry) {
              if (entry.roundId === row.id) delete pendingScores[entry.key];
            });
            savePendingScores();
            var gk = goneGroups[row.id], g = S.groups[gk];
            var old = g.current;
            var fresh = E._emptyCloudCurrent(courseKeys);
            fresh.activeCourse = old.activeCourse || fresh.activeCourse;
            // Jugada nueva: ajustes reiniciados, no hereda 80% (2026-12-11).
            g.current = fresh;
            if (S.activeGroup === gk) { try { flash('✅ El administrador archivó la jugada. Empieza una nueva.'); } catch (e) {} }
          });
        }
      } catch (e) {}
      E._playerSnapshotOn = true;
      // Reaplicar pendientes encima de todo lo fusionado/podado y, si
      // alguno es del grupo activo, encolar su subida sin esperar a la
      // siguiente captura.
      E._adoptFailedLocalScores();
      E._applyPendingScores();
      try {
        var activeUuid = S.activeGroup ? mapId('groups', S.activeGroup) : null;
        var activeRound = S.activeGroup && S.groups[S.activeGroup] && S.groups[S.activeGroup].current
          ? S.groups[S.activeGroup].current._sbRoundId : null;
        if (activeUuid && pendingEntries().some(function (entry) {
          return entry.groupId === activeUuid && (!entry.roundId || !activeRound || entry.roundId === activeRound);
        })) E.queueSync();
      } catch (e) {}
      // La suscripción sigue a la ronda activa tras fusionar: si el
      // snapshot re-apuntó a otra ronda (nueva/archivada/borrada) el
      // canal cambia con ella; si ya no hay ronda, se suelta el viejo.
      var _arid = E._activeRoundId();
      if (_arid) { try { await E.ensureRoundSubscription(_arid); } catch (e) {} }
      // Punto 13: si el snapshot trajo/cambió la jugada estando ya dentro
      // del grupo, la puerta de entrada decide de inmediato (pregunta,
      // repara jugador sin roster o confirma Ya estás en la jugada).
      try {
        if (typeof ensureEntryDecision === 'function') ensureEntryDecision();
      } catch (e) {}
    }
  };
  // Cola: una recarga pedida mientras otra corre NO se descarta
  // (2026-12-10, con 20 jugadores los eventos llegaban durante la
  // descarga y se perdían); se marca pendiente y se repite al
  // terminar, agrupando todas las que llegaron en una sola pasada.
  E.loadPlayerSnapshot = function () {
    if (!E.client || !E.profile || typeof S === 'undefined') return Promise.resolve();
    if (E._plLoading) { E._plPending = true; return E._plPromise || Promise.resolve(); }
    E._plLoading = true;
    E._plPromise = (async function () {
      try {
        do { E._plPending = false; await E._loadPlayerSnapshotOnce(); } while (E._plPending);
      } finally { E._plLoading = false; E._plPromise = null; }
    })();
    return E._plPromise;
  };

  // ---- Directorio de jugadores registrados (migración 0009) ------------
  // Decisión de Paco (2026-11-17, cambio #2): todo jugador aprobado
  // aparece en la lista de jugadores (👤 Alta) de TODOS los jugadores y
  // se queda ahí hasta que Paco (admin) lo elimine. La RPC
  // get_player_directory() devuelve solo profile_id, username, nombre de
  // Federación y handicap índice de los aprobados (player/admin); el
  // observador NO aparece como jugador.
  // MERGE, no reemplazo: los registrados entran como 'dir:<profile_id>'
  // (o actualizan al jugador que ya existe con ese profile_id o con el
  // mismo nombre de Federación normalizado). Los jugadores locales
  // (invitados, dados de alta a mano) NO se tocan. Idempotente.
  // Además poda lo registrado que ya no está en el directorio (Paco lo
  // eliminó desde su panel): así desaparece del Alta de todos. Un
  // registrado podado también sale de las jugadas en curso en las que
  // estuviera (sus scores ya no existen en la nube: la función de borrado
  // los elimina con sus filas de players).
  E.loadPlayerDirectory = async function () {
    if (!E.client || !E.profile || typeof S === 'undefined') return;
    var res = await E.client.rpc('get_player_directory');
    if (res.error) throw res.error;
    var rows = res.data || [];
    // Un directorio vacío no es "nadie registrado": es que el llamante no
    // está aprobado o la llamada falló. Podar en ese caso borraría de este
    // celular a TODOS los registrados (incluidos los que acaban de llegar
    // de la nube). No se toca nada hasta tener una lista real.
    if (!rows.length) return;
    var inDir = {};
    rows.forEach(function (r) { inDir[r.profile_id] = true; });
    rows.forEach(function (r) {
      var pid = r.profile_id;
      var existing = null;
      (S.players || []).forEach(function (lp) {
        if (existing) return;
        if (lp.profile_id === pid || lp._sbProfileId === pid) existing = lp;
      });
      if (!existing) {
        var nn = E._normName(r.federation_name);
        (S.players || []).forEach(function (lp) {
          if (!existing && E._normName(lp.nombre || lp.name) === nn) existing = lp;
        });
      }
      if (existing) {
        // Actualizar en su lugar: es el mismo jugador, ahora registrado.
        // El HP local SÍ se actualiza desde el índice del perfil
        // (2026-11-18, Paco): el HP de un registrado es de solo lectura
        // en 👤 Alta ("su dato vive en su perfil"), así que si no se
        // actualiza aquí, un HP viejo (p. ej. 15) queda para siempre y
        // el handicap de juego sale mal (Blancas 15 en vez de 14). El
        // nombre local no se toca (lo que Paco usa en este celular).
        // El alias corto (username) SÍ se actualiza: es el nombre que se
        // muestra en la jugada (resultados, tarjetas, duelos) en vez del
        // nombre completo de la Federación (2026-11-18, Paco).
        existing.registered = true;
        existing.profile_id = pid;
        existing.guest = false;
        if (r.username) existing.username = r.username;
        if (r.handicap_index != null && !isNaN(Number(r.handicap_index))) existing.hp = Number(r.handicap_index);
        return;
      }
      S.players.push({
        id: 'dir:' + pid, nombre: r.federation_name, name: r.federation_name,
        username: r.username || undefined,
        hp: (r.handicap_index == null ? 0 : Number(r.handicap_index)),
        guest: false, registered: true, profile_id: pid,
      });
    });
    // Poda: quitar de S.players los registrados que ya no están en el
    // directorio (eliminados por Paco). Los locales nunca se podan.
    var removedIds = [];
    S.players = (S.players || []).filter(function (lp) {
      var pid = lp.profile_id || lp._sbProfileId || null;
      var isReg = !!lp.registered || (lp.id && String(lp.id).indexOf('dir:') === 0) || !!pid;
      if (isReg && pid && !inDir[pid]) { removedIds.push(lp.id); return false; }
      return true;
    });
    if (removedIds.length) {
      Object.keys(S.groups || {}).forEach(function (gk) {
        var g = S.groups[gk];
        if (!g || !g.current) return;
        var cur = g.current;
        if (Array.isArray(cur.playing)) cur.playing = cur.playing.filter(function (id) { return removedIds.indexOf(id) === -1; });
        if (cur.grpMap) removedIds.forEach(function (id) { delete cur.grpMap[id]; });
      });
    }
    // El directorio es también la fuente de "quién puede jugar": se
    // publica el mismo conjunto para isPlayerAllowed (ver
    // loadAllowedPlayers). Así, aunque loadAllowedPlayers no se haya
    // llamado aún, el permiso ya está al día tras cargar el directorio.
    E.allowedProfileIds = inDir;
  };

  // Fusionar la ronda abierta de la nube en el grupo local que ya
  // representa a ese grupo (mismo uuid en sbmap). Lo local nunca se
  // pierde: los scores de este celular se conservan y la nube aporta los
  // hoyos vacíos y los jugadores que faltan.
  E._mergeCloudRoundInto = function (g, r, rScores, poyaLive, courseKeys, resolvePid) {
    // Snapshot tardío de una ronda borrada/ignorada en este aparato: no
    // resucita sobre la jugada nueva (punto 12).
    if (roundIgnored(r.id)) {
      var gk0 = null;
      Object.keys((typeof S !== 'undefined' && S.groups) || {}).forEach(function (k) { if (S.groups[k] === g) gk0 = k; });
      if (gk0 && g.current && g.current._sbRoundId === r.id) resetDeletedRound(gk0, g.current, courseKeys);
      return;
    }
    var cloud = E._buildCloudCurrent(r, rScores, poyaLive, courseKeys, resolvePid);
    var cur = g.current;
    if (!cur) { g.current = cloud; return; }
    // Misma ronda SOLO por id. Antes _sbKey (fecha|grupo) contaba como
    // misma ronda: cualquier sucesora del mismo día heredaba el roster
    // y los scores locales de la jugada borrada (punto 12, iPhone
    // 20:42: sucesora limpia de 1 jugador volvía a 3 al fusionar).
    var sameRound = !!(cur._sbRoundId && cur._sbRoundId === r.id);
    var localHasData = (cur.playing && cur.playing.length > 0) ||
      Object.keys(cur.scores || {}).some(function (k) {
        return (cur.scores[k] || []).some(function (x) { return x != null && x !== '' && x !== 0; });
      });
    var cloudGen = roundGenOf(r);
    var localGen = roundGenOf(cur.cfg);
    var sameGen = !!(cloudGen && localGen && cloudGen.id === localGen.id);
    if (!sameRound && !sameGen && roundIsReset(r)) {
      // Sucesora reset/cleanup: manda entera aunque lo local no trajera
      // enlace, fuera de otro día o tuviera scores viejos (puntos 12/13).
      if (cur._sbRoundId) markRoundDeleted(cur._sbRoundId, r.group_id, cur.date || r.date, g.name || null);
      purgePendingForRound(cur._sbRoundId || null, r.group_id, null, cur.date || r.date, g.name || null);
      purgeOrphanPendings();
      g.current = cloud;
      return;
    }
    if (!sameRound) {
      // ¿La nube trae una ronda que este celular ya archivó? Entonces es
      // vieja (el archivado aún no la cierra en el servidor) y no se toca
      // la jugada local.
      var archived = (g.history || []).some(function (h) { return h.date === r.date; });
      if (archived) return;
      // ¿Otra jugada en curso con datos y de otro día? Tampoco se toca.
      if (localHasData && cur.date && cur.date !== r.date) return;
      // Local enlazada a OTRA ronda (id distinto, o solo _sbKey de una
      // ronda anterior): es la jugada vieja, no se une con la sucesora.
      // La nube manda entera; los pendientes legítimos de ESTA ronda se
      // reaplican después desde la cola.
      if (cur._sbRoundId || cur._sbKey) {
        if (cur._sbRoundId) markRoundDeleted(cur._sbRoundId, r.group_id, cur.date || r.date, g.name || null);
        purgeOrphanPendings();
        g.current = cloud;
        return;
      }
      // Local vacía: la nube manda (fecha, campo y scores de la nube).
      if (!localHasData) { g.current = cloud; return; }
      // Local con datos y sin ningún enlace (jugada empezada offline,
      // nunca sincronizada): se fusiona como antes.
    }
    // Jugada local VACÍA (sin elegidos ni scores) con la misma clave
    // fecha|grupo (2026-11-18, trampa del iPad): la nube manda entera.
    // Sin esto, removedLocally trataba como "quitado a mano" a jugadores
    // que nunca se marcaron en este celular (la lista vieja de la nube
    // seguía en _sbPlayingIds) y el aparato quedaba en 0 para siempre,
    // recarga tras recarga. Una jugada vacía no tiene nada que proteger
    // (no hay captura sin subir); el caso de archivado ya se guardó arriba.
    if (!localHasData) { g.current = cloud; return; }
    // Misma jugada (o local con datos del mismo día): fusionar.
    // Lo local gana en conflicto (puede ser una captura aún sin subir).
    // playing: la lista compartida de la nube (cfg.playingIds) manda para
    // los elegidos. Lo local solo aporta jugadores que este celular agregó
    // en Hoy y aún no subió, y nunca re-agrega a quien se quitó en local
    // (removedLocally). Así, si el organizador saca a alguien de la
    // jugada, los demás dejan de verlo en playing en la siguiente
    // recarga; y si alguien ya tiene scores, sigue en playing como scorer
    // (cloud.playing lo trae) aunque ya no esté en elegidos, sin que se
    // borren sus scores. Sin lista en la nube (rondas viejas), se
    // conserva la unión de antes.
    if (Array.isArray(cloud._sbPlayingIds)) {
      var oldCloudList = Array.isArray(cur._sbPlayingIds) ? cur._sbPlayingIds : [];
      var removedLocally = oldCloudList.filter(function (pid) { return (cur.playing || []).indexOf(pid) === -1; });
      var mergedPlaying = [];
      var addM = function (pid) { if (mergedPlaying.indexOf(pid) === -1) mergedPlaying.push(pid); };
      (cur.playing || []).forEach(function (pid) { if (oldCloudList.indexOf(pid) === -1) addM(pid); });
      cloud._sbPlayingIds.forEach(function (pid) { if (removedLocally.indexOf(pid) === -1) addM(pid); });
      (cloud.playing || []).forEach(function (pid) { if (removedLocally.indexOf(pid) === -1) addM(pid); });
      cur.playing = mergedPlaying;
      cur._sbPlayingIds = cloud._sbPlayingIds.slice();
    } else {
      var playing = (cur.playing || []).slice();
      cloud.playing.forEach(function (pid) { if (playing.indexOf(pid) === -1) playing.push(pid); });
      cur.playing = playing;
    }
    // Scores (2026-11-21, corrección entre celulares): la nube aporta los
    // hoyos vacíos y los jugadores que faltan, PERO una corrección de otro
    // celular también se actualiza aquí mientras la jugada no esté
    // terminada. Antes el merge solo llenaba hoyos vacíos, así que si
    // alguien corregía un score (5 -> 4) los demás celulares se quedaban
    // con el valor viejo. La firma (_sbSent) distingue los casos: si lo
    // local coincide con lo último subido, yo no lo cambié y la nube trae
    // una corrección de otro celular (manda la nube, salvo jugador
    // terminado); si lo local difiere de lo último subido, es una captura
    // mía aún sin subir y manda lo local.
    (function () {
      var pids = {};
      ['scores', 'units', 'hoyeses'].forEach(function (f) {
        Object.keys(cloud[f] || {}).forEach(function (pid) { pids[pid] = true; });
        Object.keys(cur[f] || {}).forEach(function (pid) { pids[pid] = true; });
      });
      var finished = (cur.cfg && cur.cfg.finished && typeof cur.cfg.finished === 'object') ? cur.cfg.finished : {};
      Object.keys(pids).forEach(function (pid) {
        for (var h = 0; h < 18; h++) {
          var cS = (cloud.scores && cloud.scores[pid]) ? cloud.scores[pid][h] : undefined;
          var cU = (cloud.units && cloud.units[pid] && cloud.units[pid][h]) || 0;
          var cH = (cloud.hoyeses && cloud.hoyeses[pid]) ? cloud.hoyeses[pid][h] : undefined;
          if (cH === undefined) cH = null;
          var lS = (cur.scores && cur.scores[pid]) ? cur.scores[pid][h] : undefined;
          var lU = (cur.units && cur.units[pid] && cur.units[pid][h]) || 0;
          var lH = (cur.hoyeses && cur.hoyeses[pid]) ? cur.hoyeses[pid][h] : undefined;
          if (lH === undefined) lH = null;
          var localEmpty = (lS == null || lS === '' || lS === 0);
          var cloudEmpty = (cS == null || cS === '' || cS === 0);
          if (localEmpty && cloudEmpty) continue;
          var putCloud = function () {
            cur.scores[pid] = cur.scores[pid] || [];
            cur.units[pid] = cur.units[pid] || [];
            cur.hoyeses[pid] = cur.hoyeses[pid] || [];
            cur.scores[pid][h] = cS;
            cur.units[pid][h] = cU;
            cur.hoyeses[pid][h] = cH;
          };
          if (localEmpty && !cloudEmpty) {
            // Hoyo vacío local: se llena de la nube, salvo borrado local
            // pendiente (la nube aún trae el valor viejo que ya se subió).
            var sentSigE = cur._sbSent && cur._sbSent[pid] && cur._sbSent[pid][h + 1];
            var cloudRowE = cloud._sbSent && cloud._sbSent[pid] && cloud._sbSent[pid][h + 1];
            if (sentSigE && cloudRowE && sentSigE === cloudRowE) continue;
            putCloud();
            continue;
          }
          if (cloudEmpty) {
            // Resta acotada (puntos 12/13): un score local ausente en la
            // nube solo se conserva si es pendiente exacto de ESTA ronda.
            // Sin pendiente es stale de otra jugada/representación y se
            // limpia; antes la unión lo conservaba y la primera captura
            // nueva lo subía como si fuera de la sucesora.
            var lp2 = (S.players || []).find(function (pp) { return pp.id === pid; }) || null;
            var hasPending = pendingEntries().some(function (entry) {
              if (entry.hole !== h + 1 || !lp2 || !pendingPlayerMatch(entry, lp2)) return false;
              if (entry.roundId === r.id) return true;
              var cg = roundGenOf(r), lg = roundGenOf(cur.cfg);
              if (entry.genId && ((cg && entry.genId === cg.id) || (lg && entry.genId === lg.id))) return true;
              // Captura offline aún sin enlazar a ninguna ronda: se
              // conserva para fusionarla/subirla a la canónica normal.
              return !entry.roundId && !entry.genId && !cur._sbRoundId && entry.date === r.date;
            });
            if (!hasPending) {
              if (cur.scores && cur.scores[pid]) cur.scores[pid][h] = null;
              if (cur.units && cur.units[pid]) cur.units[pid][h] = 0;
              if (cur.hoyeses && cur.hoyeses[pid]) cur.hoyeses[pid][h] = null;
              if (cur._sbSent && cur._sbSent[pid]) delete cur._sbSent[pid][h + 1];
            }
            continue;
          }
          // Ambos tienen valor: ¿es el mismo?
          var localSig = sbSig(lS, lU, lH);
          var cloudSig = cloud._sbSent && cloud._sbSent[pid] && cloud._sbSent[pid][h + 1];
          var same = cloudSig ? (localSig === cloudSig) : (cS === lS && cU === lU && cH === lH);
          if (same) continue;
          if (finished[pid]) continue; // jugador terminado: sus scores están candados
          var sentSig = cur._sbSent && cur._sbSent[pid] && cur._sbSent[pid][h + 1];
          if (sentSig && sentSig === localSig) {
            // Lo local es lo último subido (yo no lo cambié): la nube trae
            // una corrección de otro celular. Manda la nube.
            putCloud();
          } else if (!sentSig) {
            // Sin firma: o es captura mía sin subir, o es un valor bajado
            // con el código viejo (que no dejaba _sbSent). Si este celular
            // NO registra a este jugador, no pudo ser captura mía: es
            // bajado y la nube manda (2026-11-22, Paco: el 5 de Sergio se
            // bajó antes del arreglo y la corrección a 4 nunca llegaba;
            // el iPhone se quedaba en 43).
            var pl = null;
            (S.players || []).some(function (pp) {
              if (pp.id === pid || pp._sbUuid === pid || pp.profile_id === pid || pp._sbProfileId === pid) { pl = pp; return true; }
              return false;
            });
            if (pl && E.profile && E.profile.id) {
              var me = E.profile.id;
              var mine = (pl.profile_id === me || pl._sbProfileId === me);
              if (!mine) {
                var rb = (cur.cfg && cur.cfg.recBy) || {};
                var keys = [pl.id, pl.profile_id, pl._sbProfileId].concat(playerUuidsKnown(pl));
                mine = keys.some(function (k) { return k && rb[k] === me; });
                if (!mine && !pl.profile_id && !pl._sbProfileId) {
                  // Invitado sin perfil: solo es "posiblemente mío" si
                  // NADIE lo registra (sin recBy). Si el recBy apunta a
                  // otro, yo no lo registro y el valor local no pudo ser
                  // captura mía: manda la nube (2026-11-22, Paco: al iPad
                  // le faltaban las unidades de Roberto y Mario, que
                  // registra Paco, y no bajaban).
                  var hasRec = keys.some(function (k) { return k && rb[k]; });
                  if (!hasRec) mine = true;
                }
              }
              if (!mine) putCloud();
            }
          }
          // Si sentSig difiere de localSig, es captura mía sin subir: manda lo local.
        }
      });
    })();
    // Foursomes (2026-11-17 22:01): la asignación REAL de la nube
    // (cloud._sbGrpMapLocal, sin relleno por posición) manda, SALVO que
    // este celular la haya cambiado a mano desde la última vez que la vio
    // (cur._sbGrpMapLocal): entonces gana lo local (aún sin subir). Si
    // nadie tiene asignación para un jugador, queda en 0 (sin foursome)
    // en rondas nuevas (con cfg.playingIds/grpMap); en rondas viejas sin
    // esas claves cae en el foursome por posición, como antes. Se
    // reconstruye el mapa solo con los jugadores en playing (los que
    // salieron ya no figuran).
    var lastGrpLocal = (cur._sbGrpMapLocal && typeof cur._sbGrpMapLocal === 'object') ? cur._sbGrpMapLocal : {};
    var cloudGrpLocal = (cloud._sbGrpMapLocal && typeof cloud._sbGrpMapLocal === 'object') ? cloud._sbGrpMapLocal : {};
    var newGrpMap = {};
    var newGrpManual = {};
    (cur.playing || []).forEach(function (pid, i) {
      var localF = (cur.grpMap || {})[pid];
      var cloudF = cloudGrpLocal[pid];
      var lastF = lastGrpLocal[pid];
      if (localF != null && lastF != null && localF !== lastF) { newGrpMap[pid] = localF; newGrpManual[pid] = true; }
      else if (cloudF != null) { newGrpMap[pid] = cloudF; }
      else if (localF != null) { newGrpMap[pid] = localF; if (cur._grpManual && cur._grpManual[pid]) newGrpManual[pid] = true; }
      else { newGrpMap[pid] = (cloud._sbPlayingIds != null || cloud._sbGrpMap != null) ? 0 : Math.floor(i / 6) + 1; } // ronda nueva sin asignación: sin foursome; ronda vieja: por posición, como antes
    });
    // Lo que la nube y este celular ya tienen igual cuenta como subido (no se re-sube).
    cur._sbSent = cur._sbSent || {};
    Object.keys(cloud._sbSent || {}).forEach(function (pid) {
      Object.keys(cloud._sbSent[pid]).forEach(function (hole) {
        var arr = (cur.scores && cur.scores[pid]) || [];
        var gv = arr[hole - 1];
        if (gv == null || gv === '' || gv === 0) return; // vacío local: se decide arriba
        var u = (cur.units && cur.units[pid] && cur.units[pid][hole - 1]) || 0;
        var hy = (cur.hoyeses && cur.hoyeses[pid] && cur.hoyeses[pid][hole - 1]);
        if (hy === undefined) hy = null;
        if (sbSig(gv, u, hy) === cloud._sbSent[pid][hole]) { cur._sbSent[pid] = cur._sbSent[pid] || {}; cur._sbSent[pid][hole] = cloud._sbSent[pid][hole]; }
      });
    });
    cur._sbRecorders = cur._sbRecorders || {};
    Object.keys(cloud._sbRecorders || {}).forEach(function (pid) {
      cur._sbRecorders[pid] = cur._sbRecorders[pid] || {};
      Object.keys(cloud._sbRecorders[pid]).forEach(function (hole) { cur._sbRecorders[pid][hole] = cloud._sbRecorders[pid][hole]; });
    });
    cur.grpMap = newGrpMap;
    cur._grpManual = newGrpManual;
    cur._sbGrpMapLocal = Object.assign({}, cloudGrpLocal);
    cur._sbGrpMap = cloud._sbGrpMap ? Object.assign({}, cloud._sbGrpMap) : null;
    if (!cur.cfg || !Object.keys(cur.cfg).length) cur.cfg = cloud.cfg;
    // (2026-11-18) "Qué se juega hoy" y Poya: adoptar las casillas y la
    // config de la Poya de la nube, salvo lo que este celular cambió
    // desde lo último visto. Sin esto, prender Individuales o la Poya en
    // un celular no se veía en los demás.
    cur.cfg = cur.cfg || {};
    var fmtLocalDown = Object.assign({}, cur.cfg, { teeMap: cur.teeMap || {}, bets: cur.bets || {}, adj: cur.adj || {}, adjOn: cur.adjOn || {}, poyaHoyeses: cur.poyaHoyeses || {} });
    // (2026-12-22) Lo último visto (_sbFmt) se guarda en claves de la NUBE
    // (uuid), como lo deja la subida; aquí lo local y cloud.cfg van en ids
    // locales, así que se traduce solo para comparar. Antes se comparaba
    // tal cual: la llave local de un jugador no aparecía en lo visto, la
    // fusión creía que este celular nunca la vio y mandaba la nube. Así se
    // perdía un cambio de mesa hecho justo antes de una bajada.
    var fmtAdopted = E._mergeFmt(fmtLocalDown, cloud.cfg, E._fmtSeenLocal(cur._sbFmt, resolvePid), 'down');
    cur.cfg.playInd = fmtAdopted.playInd;
    cur.cfg.playPar = fmtAdopted.playPar;
    cur.cfg.duelsOn = fmtAdopted.duelsOn;
    cur.cfg.teamOn = fmtAdopted.teamOn;
    cur.cfg.finished = fmtAdopted.finished;
    cur.cfg.dq = fmtAdopted.dq;
    cur.cfg.exit = fmtAdopted.exit;
    cur.cfg.presence = fmtAdopted.presence;
    cur.cfg.takeover = fmtAdopted.takeover;
    cur.cfg.chOverride = fmtAdopted.chOverride;
    cur.cfg.recBy = fmtAdopted.recBy;
    cur.cfg.teeMap = fmtAdopted.teeMap;
    cur.cfg.bets = fmtAdopted.bets;
    cur.cfg.adj = fmtAdopted.adj;
    cur.cfg.adjOn = fmtAdopted.adjOn;
    cur.cfg.poyaHoyeses = fmtAdopted.poyaHoyeses;
    cur.poyaHoyeses = fmtAdopted.poyaHoyeses;
    cur.teeMap = fmtAdopted.teeMap;
    cur.bets = fmtAdopted.bets;
    cur.adj = fmtAdopted.adj;
    cur.adjOn = fmtAdopted.adjOn;
    // En claves de la nube (cloud.cfg ya viene en ids locales): si se
    // guardara en ids locales, la siguiente subida no reconoce lo visto y
    // no sube lo que este celular quitó (p. ej. la mesa de un jugador).
    cur._sbFmt = cloud._sbFmt || E._fmtOf(r.cfg);
    cur.poya = cur.poya || {};
    var poyaAdopted = E._mergePoyaCfg(cur.poya, cloud.poya, cur._sbPoyaCfg, 'down');
    E._poyaCfgKeys.forEach(function (k) { cur.poya[k] = poyaAdopted[k]; });
    cur._sbPoyaCfg = cloud.poyaLive ? E._poyaCfgOf(cloud.poya) : null;
    cur.poyaLive = cloud.poyaLive;
    cur._sbRoundId = r.id;
    cur._sbCreatedBy = cloud._sbCreatedBy || cur._sbCreatedBy || null;
    cur._sbKey = r.date + '|' + r.group_id;
    if (!cur.date) cur.date = r.date;
    if (!cur.activeCourse) cur.activeCourse = cloud.activeCourse;
  };

  // Suscripción en vivo del observador: cualquier score, ronda nueva o
  // cambio en la Poya recarga el snapshot y repinta. Cada observador con
  // la app abierta ocupa 1 conexión Realtime (límite gratis: 200).
  // Solo se escucha round_bets para la Poya: las demás apuestas no se
  // sincronizan, así que no hay nada que escuchar de ellas.
  E.subscribeObserver = function () {
    if (!E.client || E.obsChannel) return;
    E.obsChannel = E.client.channel('observer-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'hole_scores' },
        function () { E._obsReload(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rounds' },
        function () { E._obsReload(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'round_bets' },
        function () { E._obsReload(); })
      .subscribe(function (status) {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          var dead = E.obsChannel;
          E.obsChannel = null;
          if (dead && E.client) { try { E.client.removeChannel(dead); } catch (e) {} }
          try {
            setTimeout(function () { E.subscribeObserver(); E._obsReload(); }, 3000);
          } catch (e) {}
        }
      });
  };
  E._obsReload = function () {
    if (E._overlayOpen()) {
      E._pendingLiveReload = true;
      E._scheduleDeferredLive();
      return;
    }
    if (E._obsTimer) return;
    try {
      E._obsTimer = setTimeout(function () {
        E._obsTimer = null;
        if (E._overlayOpen()) { E._pendingLiveReload = true; E._scheduleDeferredLive(); return; }
        E.loadObserverSnapshot().then(function () { E._renderLive(); }).catch(function () {});
      }, 350);
    } catch (e) {}
  };


  // ---- Link de la jugada para WhatsApp (cambio #4, 2026-11-17) ------------
  // El primero que abre la jugada del día genera un link con los uuid de
  // Supabase del grupo y la ronda (?g=<uuid>&r=<uuid>). La tarjeta
  // "Compartir" de Hoy lo construye con getRoundLinkInfo; si la jugada aún
  // no está sincronizada, ensureRoundSynced la sube primero (tambien una
  // jugada VACIA, sin jugadores elegidos, 2026-11-17: el organizador la
  // comparte recien abierta y los jugadores se suman y se marcan su
  // foursome).
  // honorDeepLink (script principal) se llama tras el login y el snapshot.
  E.getRoundLinkInfo = function () {
    try {
      if (typeof S === 'undefined' || !S.activeGroup || !S.groups[S.activeGroup]) return { ready: false, reason: 'Elige primero el grupo de hoy.' };
      var g = S.groups[S.activeGroup];
      var groupUuid = (S.activeGroup.indexOf('sb:') === 0) ? S.activeGroup.slice(3) : mapId('groups', S.activeGroup);
      if (!groupUuid) return { ready: false, reason: 'El grupo aún no está en la nube. Intenta compartir de nuevo.' };
      var r = g.current || {};
      if (!r._sbRoundId) return { ready: false, reason: 'La jugada aún no está sincronizada. Intenta compartir de nuevo.' };
      return { ready: true, g: groupUuid, r: r._sbRoundId };
    } catch (e) { return { ready: false, reason: 'No se pudo generar el link.' }; }
  };
  E.ensureRoundSynced = async function () {
    // Propaga el error real de la sincronizacion (antes se tragaba en
    // syncCurrentRound): showShareRound muestra el motivo. Con
    // allowEmpty, Compartir sincroniza tambien una jugada VACIA (sin
    // jugadores elegidos) para generar el link (2026-11-17): el
    // organizador comparte la jugada recien abierta y los jugadores se
    // suman y se marcan su foursome. El sync de fondo sigue sin subir
    // jugadas vacias.
    await E._runSync(function () { return E._syncCurrentRoundInner({ allowEmpty: true }); });
    return E.getRoundLinkInfo();
  };
  E.resolveDeepLinkGroup = function (uuid) {
    // uuid de Supabase del grupo -> id local en este celular: 'sb:<uuid>'
    // si vino del snapshot, o el id local mapeado en sbmap.
    try {
      if (typeof S === 'undefined' || !uuid) return null;
      if (S.groups['sb:' + uuid]) return 'sb:' + uuid;
      var found = null;
      Object.keys(sbmap.groups || {}).forEach(function (lid) { if (sbmap.groups[lid] === uuid) found = lid; });
      if (found && S.groups[found]) return found;
      return null;
    } catch (e) { return null; }
  };

  // Auto-unión al tocar el link de la jugada (?g=&r=, requisito de Paco
  // 2026-11-17): el jugador se suma SOLO al grupo, sin que Paco ni nadie
  // lo agregue a mano. Sin membresía el RLS (is_group_member) no le deja
  // ver el grupo, sus jugadores ni la ronda.
  // NO necesita migración: la política members_insert_self_or_admin
  // (0002_rls.sql) permite insertar la propia membresía cuando
  // profile_id = auth.uid() e is_approved(). El upsert es idempotente
  // (unique(group_id, profile_id) en 0001).
  // Solo aprobados: pendiente/suspendido no puede unirse (el
  // refreshSession ni siquiera lo deja entrar: S.unlocked es false y la
  // sesión se cierra). Desde la Fase 1 (can_view_group) el observador
  // tampoco ve todos los grupos: se une por link como los demás y su
  // vista sigue siendo de solo lectura (las escrituras exigen
  // is_group_member, que excluye al observador).
  E.joinGroupByLink = async function (groupUuid) {
    if (!E.client || !E.profile || E.profile.status !== 'approved') {
      throw new Error('Solo los usuarios aprobados pueden unirse al grupo desde el link.');
    }
    if (!groupUuid) throw new Error('Falta el grupo del link.');
    // Roles en el grupo (2026-12-21): group_join. Si salió, vuelve; si lo
    // sacaron, la base lo rechaza con el aviso para el usuario.
    var res = await E.client.rpc('group_join', { p_group_id: groupUuid });
    if (res.error) throw new Error(res.error.message || 'No se pudo entrar al grupo.');
    return true;
  };

  // ---- Arranque ----------------------------------------------------------------
  if (E.client) {
    E.client.auth.onAuthStateChange(function (_event, session) {
      if (_event === 'PASSWORD_RECOVERY') { E.recoveryMode = true; E._marcaRec(true); }
      if (_event === 'SIGNED_OUT') { E.recoveryMode = false; E._marcaRec(false); }
      // Sin señal la librería avisa "sin sesión" aunque siga guardada: lo decide refreshSession.
      if (session || _event === 'SIGNED_OUT') E.session = session;
      E.refreshSession().then(function () { if (typeof render === 'function') render(); }).catch(function () {});
    });
    try {
      var _h = (typeof window !== 'undefined' && window.location) ? (window.location.hash || '') : '';
      if (/type=recovery/.test(_h) && /access_token=/.test(_h)) { E.recoveryMode = true; E._marcaRec(true); }
      else if (window.sessionStorage.getItem('edge18.rec') === '1' && E._sesionGuardada()) E.recoveryMode = true; // recargó a medias: aún falta su contraseña nueva
    } catch (e) {}
    E.refreshSession().then(function () { if (typeof render === 'function') render(); }).catch(function () {});
    // Revisar el estado cada 5 minutos: si Paco suspende a alguien mientras
    // tiene la app abierta, la sesión se cierra sola (ver refreshSession).
    var revisar = function () {
      var antes = (typeof S !== 'undefined' && S.unlocked) + '|' + (E.profile && E.profile.status) + '|' + E._playerSnapshotOn;
      E.refreshSession().then(function () {
        var ahora = (typeof S !== 'undefined' && S.unlocked) + '|' + (E.profile && E.profile.status) + '|' + E._playerSnapshotOn;
        if (E.profile && antes !== ahora && !E._overlayOpen() && typeof render === 'function') render();
      }).catch(function () {});
    };
    setInterval(revisar, 5 * 60 * 1000);
    // Entró sin señal: en cuanto vuelva, se revisa la cuenta y se baja lo nuevo.
    setInterval(function () { if (E._sinRed && document.visibilityState !== 'hidden') revisar(); }, 30000);
    window.addEventListener('online', function () { if (E._sinRed) revisar(); });
  } else {
    console.warn('18 EDGE: falta configurar Supabase en app/config.js (SUPABASE_URL y SUPABASE_ANON_KEY).');
  }

  // ---- Vistas nuevas (las usa index.html: tab "Mi record" y "Admin") ---------
  var _esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  window.vProfile = function () {
    var v = document.getElementById('v');
    if (!v) return;
    // Decisión de diseño: "Mi record" es una vista de JUGADOR (sus
    // ganancias/pérdidas del año). El observador no juega, así que no tiene
    // totales como jugador: se le muestra esta tarjeta informativa en vez
    // de un total en cero que confundiría. (Si jugó antes de pasar a
    // observador, su historial sigue en la base y lo ve el admin.)
    if (E.isObserver) {
      v.innerHTML = '<div class="card"><h2>👁️ Modo observador</h2>' +
        '<p>Estás viendo las jugadas en vivo, en modo solo lectura.</p>' +
        '<p class="mu">En vivo solo ves dos cosas: la Poya como se va desenvolviendo y las tarjetas (qué tira cada jugador en cada hoyo, en gross y neto). Las apuestas entre jugadores (duelos, parejas, Skins, Stableford, Best Ball, Fivesomes, doble o nada y Drinks) no se muestran a los observadores, ni en vivo ni al final.</p>' +
        '<p class="mu">Al final de cada ronda, todos ven los totales: los de cada grupo y los acumulados del año están en la pestaña <b>🏁 Totales</b>, sin el detalle por apuesta. No puedes capturar ni modificar nada.</p>' +
        '<p>Nombre: <b>' + _esc(E.profile ? E.profile.federation_name : '') + '</b></p>' +
        '<p class="mu">Usuario: ' + _esc(E.profile ? E.profile.username : '') + ' · ' + _esc(E.profile ? E.profile.email : '') + '</p>' +
        '<p class="mu">Si algún día quieres jugar, Paco puede cambiar tu rol a jugador desde su panel, sin que te registres de nuevo.</p></div>';
      return;
    }
    v.innerHTML = '<div class="card"><h2>📈 Mi record</h2><p class="mu">Cargando tu total del año…</p></div>';
    Promise.all([E.getMyProfile(), (typeof E.getFullMemberGroupIds === 'function' ? E.getFullMemberGroupIds() : Promise.resolve(null))]).then(function (res) {
      var d = res[0];
      var fullGroups = res[1];
      if (!d) { v.innerHTML = '<div class="card"><h2>📈 Mi record</h2><p class="mu">Inicia sesión para ver tu perfil.</p></div>'; return; }
      var fmt = function (n) { n = Number(n) || 0; return (n >= 0 ? '+' : '-') + '$' + Math.abs(Math.round(n)).toLocaleString('es-MX'); };
      var escA = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); };
      // Regla de visibilidad (Paco 2026-11-23): solo se ven los grupos
      // donde el jugador es miembro completo (fullGroups null = admin, ve
      // todo). "Todos mis grupos" suma solo los grupos visibles.
      var allGroups = d.by_group || [];
      var groups = (fullGroups === null) ? allGroups : allGroups.filter(function (g) { return g && fullGroups[g.group_id]; });
      var opts = '<option value="">Todos mis grupos — gran total</option>' + groups.map(function (g) {
        return '<option value="' + escA(g.group_id) + '">' + escA(g.group_name || '') + '</option>';
      }).join('');
      // Tarjeta de handicap y últimas tarjetas (Paco 2026-11-27): el
      // índice es global (cuentan las rondas de todos los grupos). Solo
      // lectura: no escribe nada, no toca la jugada ni la sincronización.
      var hcpHtml = (function () {
        var pid = E.profile && E.profile.id;
        var hp = E.profile ? E.profile.handicap_index : null;
        var f1 = function (x) { return (Math.round(Number(x) * 10) / 10).toFixed(1); };
        var head = '<div class="card"><h2>🏌️ Tu handicap y tus últimas tarjetas</h2>' +
          '<p class="big">Tu índice WHS: <b>' + (hp == null ? '—' : f1(hp)) + '</b></p>';
        var rp = null;
        try { if (pid && typeof whsReplay === 'function') rp = whsReplay(pid); } catch (e) { rp = null; }
        if (!rp) return head + '<p class="mu">No se pudo cargar el historial de tus rondas.</p></div>';
        if (rp.hi != null && rp.ok >= 3 && Number(hp) !== rp.hi) {
          head += '<p class="mu">Según tus rondas archivadas en 18 EDGE, tu índice calculado es <b>' + f1(rp.hi) + '</b>. El que cuenta para jugar es tu índice guardado (el de la Federación).</p>';
        }
        var why = { norating: 'sin Course Rating/Slope válidos', nine: '9–13 hoyos: requiere rating de 9 hoyos', few: 'menos de 9 hoyos: no aceptable' };
        var recs = (rp.recs || []).slice(-20).reverse();
        var rows = recs.map(function (r) {
          var sc = r.sc || [];
          var real = r.adjRes ? r.adjRes.real : sc.filter(function (v) { return +v > 0; }).reduce(function (a, b) { return a + Number(b); }, 0);
          var nh = sc.filter(function (v) { return +v > 0; }).length;
          var h2 = '<td>' + escA(r.date || '') + '</td><td>' + escA(r.gname || '') + (r.tee ? '<br><span class="mu">' + escA(r.tee.courseName || '') + ' · ' + escA(r.tee.name) + '</span>' : '') + '</td><td>' + real + (nh < 18 ? ' <span class="mu">(' + nh + ' h)</span>' : '') + '</td>';
          if (r.status !== 'ok') return '<tr>' + h2 + '<td colspan="3" class="mu">' + (why[r.status] || r.status) + '</td></tr>';
          var hh = r.adjRes.holes;
          var det = '<td><details><summary class="mu">hoyos</summary><div class="sc"><table><tr><th>H</th>' + hh.map(function (h) { return '<th>' + (h.k + 1) + '</th>'; }).join('') + '</tr><tr><td>Par</td>' + hh.map(function (h) { return '<td>' + h.par + '</td>'; }).join('') + '</tr><tr><td>Gross</td>' + hh.map(function (h) { return '<td>' + (h.real == null ? '–' : h.real) + '</td>'; }).join('') + '</tr></table></div></details></td>';
          return '<tr>' + h2 + '<td><b>' + f1(r.diff) + '</b></td><td>' + (r.used ? '✓' : '') + '</td>' + det + '</tr>';
        }).join('') || '<tr><td colspan="6" class="mu">Todavía no hay rondas archivadas.</td></tr>';
        return head +
          '<div style="overflow-x:auto"><table><tr><th>Fecha</th><th>Grupo / salida</th><th>Gross</th><th>Dif.</th><th>Cuenta</th><th></th></tr>' + rows + '</table></div>' +
          '<p class="mu">Las marcadas con ✓ son las que cuentan para tu índice (las mejores de tus últimas 20 rondas, según el WHS). Tu índice es global: cuentan las rondas de todos tus grupos.</p></div>';
      })();
      v.innerHTML = '<div class="card"><h2>📈 Mi record — ' + d.year + '</h2>' +
        '<p>Nombre (Federación): <b>' + _esc(E.profile ? E.profile.federation_name : '') + '</b></p>' +
        '<p>Usuario: <b>' + _esc(E.profile ? E.profile.username : '') + '</b> · Handicap índice: <b>' + (E.profile ? E.profile.handicap_index : '') + '</b></p>' +
        '<div class="row"><label class="mu" for="recGroup">Ver:</label><select id="recGroup" style="flex:1">' + opts + '</select></div>' +
        '<div id="recBody"></div></div>' +
        '<div class="card"><h2>Desglose por grupo</h2><div id="recTable"></div></div>' +
        hcpHtml;
      var renderRec = function (sel) {
        var g = null, total, rounds, ngroups, note, list;
        if (sel) {
          groups.forEach(function (x) { if (String(x.group_id) === String(sel)) g = x; });
          if (!g) sel = '';
        }
        if (sel) {
          total = Number(g.amount || 0); rounds = g.rounds || 0; ngroups = 1;
          note = 'Total solo en el grupo <b>' + escA(g.group_name || '') + '</b>. Los money leaders se mantienen por separado en cada grupo.';
          list = [g];
        } else {
          if (fullGroups === null) {
            total = Number(d.total_amount || 0); rounds = d.rounds_played || 0; ngroups = d.groups_played || 0;
            note = 'Este total suma todos tus grupos; los money leaders se mantienen por separado en cada grupo.';
          } else {
            // "Todos mis grupos" = solo los grupos de miembro completo
            // (regla de visibilidad): se suman los grupos visibles, no el
            // total de la vista (que incluye grupos donde aún no eres
            // miembro completo).
            total = 0; rounds = 0; ngroups = groups.length;
            groups.forEach(function (x) { total += Number(x.amount || 0); rounds += (+x.rounds || 0); });
            note = 'Este total suma tus grupos donde eres miembro completo; los money leaders se mantienen por separado en cada grupo.';
          }
          list = groups;
        }
        var cls = total > 0 ? 'pos' : total < 0 ? 'neg' : 'mu';
        var word = total > 0 ? 'vas arriba' : total < 0 ? 'vas abajo' : 'vas parejo';
        document.getElementById('recBody').innerHTML =
          '<p class="big ' + cls + '">' + fmt(total) + ' — ' + word + ' en ganancias</p>' +
          '<p class="mu">' + rounds + ' jugada(s) en ' + ngroups + ' grupo(s). ' + note + '</p>';
        document.getElementById('recTable').innerHTML = '<table><tr><th>Grupo</th><th>Jugadas</th><th>Total</th></tr>' + (list.map(function (gg) {
          return '<tr><td class="wr">' + escA(gg.group_name || '') + '</td><td>' + (gg.rounds || 0) + '</td><td class="' + (Number(gg.amount) > 0 ? 'pos' : Number(gg.amount) < 0 ? 'neg' : 'mu') + '">' + fmt(Number(gg.amount) || 0) + '</td></tr>';
        }).join('') || '<tr><td colspan="3" class="mu">' + ((fullGroups !== null && allGroups.length > 0) ? 'Todavía no eres miembro completo de ningún grupo: para ver resultados necesitas haber jugado 5 veces en un grupo, o que Paco te haga miembro quitándote lo de invitado.' : 'Aún no hay rondas archivadas este año.') + '</td></tr>') + '</table>';
      };
      document.getElementById('recGroup').onchange = function () { renderRec(this.value); };
      renderRec('');
    }).catch(function () {
      v.innerHTML = '<div class="card"><h2>📈 Mi record</h2><p class="mu">No se pudo cargar tu total. Revisa tu conexión e inténtalo de nuevo.</p></div>';
    });
  };

  window.vAdmin = function () {
    var v = document.getElementById('v');
    if (!v) return;
    if (!E.isAdmin) { v.innerHTML = '<div class="card"><h2>Panel de administrador</h2><p class="mu">Solo Paco puede ver este panel.</p></div>'; return; }
    var _mn = [];
    try { _mn = (typeof S !== 'undefined' && S && Array.isArray(S.memberNotices)) ? S.memberNotices : []; } catch (e) { _mn = []; }
    var _noticesHtml = '';
    if (_mn.length) {
      _noticesHtml = '<div class="card"><h2>🎉 Invitados que ya son miembros</h2><p class="mu">Ya cumplieron 5 jugadas y desde la siguiente ronda juegan la Poya completa. Avísales que se den de alta en la app con su correo para que puedan entrar a apuntar directo.</p>' +
        _mn.map(function (m, i) {
          return '<div class="row" style="align-items:center;gap:8px;border-bottom:1px solid var(--bd);padding:6px 0"><span><b>' + _esc(m.name) + '</b>' + (m.email ? ' · ' + _esc(m.email) : '') + (m.date ? ' <span class="mu">(' + _esc(m.date) + ')</span>' : '') + '</span><button data-notice-del="' + i + '" style="margin-left:auto">Avisado ✓</button></div>';
        }).join('') + '</div>';
    }
    v.innerHTML = _noticesHtml + '<div class="card"><h2>🛡️ Panel de administrador</h2>' +
      '<div class="row"><select id="admFilter"><option value="">Todos los estados</option><option value="pending">Pendientes</option><option value="approved">Aprobados</option><option value="suspended">Suspendidos</option><option value="rejected">Rechazados</option></select>' +
      '<select id="admRole"><option value="">Todos los roles</option><option value="admin">Administrador</option><option value="player">Jugadores</option><option value="observer">Observadores</option></select>' +
      '<input id="admSearch" placeholder="Buscar por nombre, usuario o correo" style="flex:1;min-width:180px">' +
      '<button class="pri" id="admGo">Buscar</button></div><div id="admList"><p class="mu">Cargando…</p></div></div>' +
      '<div class="card"><h2>Registro de acciones</h2><div id="admLog"><p class="mu">Cargando…</p></div></div>';
    var load = function () {
      var st = document.getElementById('admFilter').value || null;
      var rl = document.getElementById('admRole').value || null;
      var q = (document.getElementById('admSearch').value || '').trim();
      E.listProfiles(st, q || null, rl).then(function (list) {
        list.sort(function (a, b) { return (a.federation_name || '').localeCompare(b.federation_name || '', 'es'); });
        document.getElementById('admList').innerHTML = list.length ? list.map(function (p) {
          var roleLabel = p.role === 'admin' ? 'Administrador' : p.role === 'observer' ? 'Observador' : 'Jugador';
          var hpTxt = (p.handicap_index == null) ? 'sin HP' : ('HP ' + p.handicap_index);
          var btns = '';
          if (p.status === 'pending') btns += '<button data-act="approve" data-id="' + p.id + '">Aceptar</button> <button data-act="reject" data-id="' + p.id + '">Rechazar</button>';
          if (p.status === 'approved') btns += '<button data-act="suspend" data-id="' + p.id + '">Suspender</button>';
          if (p.status === 'suspended' || p.status === 'rejected') btns += '<button data-act="reactivate" data-id="' + p.id + '">Reactivar</button>';
          // Cambiar rol (solo Paco; nunca sobre el admin). Queda en
          // admin_actions como 'role_change'.
          if (p.role === 'player') btns += ' <button data-role="observer" data-id="' + p.id + '">Pasar a observador</button>';
          if (p.role === 'observer') btns += ' <button data-role="player" data-id="' + p.id + '">Pasar a jugador</button>';
          // Eliminar del directorio (solo Paco; nunca sobre un admin ni
          // sobre sí mismo). Borra sus filas de players, sus scores, la
          // auditoría sobre él y su usuario de Auth (Edge Function
          // admin-delete-player). Dos toques, como los demás botones
          // peligrosos de la app.
          if (p.role !== 'admin' && p.id !== E.profile.id) btns += ' <button data-del="' + p.id + '">Eliminar</button>';
          var chCtx = null, curCH = null;
          try { chCtx = E._chContextFor(p.id); if (chCtx && typeof whsCourseHcp === 'function') curCH = whsCourseHcp(Number(p.handicap_index) || 0, chCtx.tee.slope, chCtx.tee.cr, chCtx.parTot); } catch (e) {}
          var idxEd = (chCtx && curCH != null)
            ? '<div style="margin-top:4px"><label class="mu">Handicap de campo (' + _esc(chCtx.tee.name) + ' · ' + _esc(chCtx.course.name) + ', ahora ' + curCH + '): </label><input type="number" step="1" min="0" max="54" data-ch="' + p.id + '" value="' + curCH + '" style="width:60px"> <button data-ch-save="' + p.id + '">Actualizar</button> <span class="mu">El índice lo calcula el sistema.</span></div>'
            : '<div style="margin-top:4px"><span class="mu">Sin mesa con rating para corregir el handicap de campo.</span></div>';
          // DQ (Paco 2026-11-20): si el jugador está en la jugada en curso
          // y no terminó de apuntar, el administrador lo marca DQ aquí:
          // sus apuestas quedan canceladas. Solo para los de esta jugada.
          var inRound = null, dqOn = false;
          try {
            if (typeof PL === 'function') {
              var _pl = PL();
              for (var i = 0; i < _pl.length; i++) {
                if (_pl[i].profile_id === p.id || _pl[i]._sbProfileId === p.id) { inRound = _pl[i]; break; }
              }
            }
            if (inRound && typeof isDQ === 'function') dqOn = !!isDQ(inRound);
          } catch (e) {}
          var dqCtl = !inRound ? '' : (dqOn
            ? '<div style="margin-top:4px"><span class="pill">⛔ DQ en esta jugada</span> <button data-dq-off="' + _esc(inRound.id) + '">Quitar DQ</button> <span class="mu">Sus apuestas están canceladas.</span></div>'
            : '<div style="margin-top:4px"><button data-dq="' + _esc(inRound.id) + '">Marcar DQ</button> <span class="mu">Descalificado en esta jugada: sus apuestas se cancelan.</span></div>');
          return '<div class="row" style="justify-content:space-between;border-bottom:1px solid var(--bd);padding:8px 0"><div><b>' + _esc(p.federation_name) + '</b> <span class="mu">@' + _esc(p.username) + ' · ' + _esc(p.email) + ' · ' + _esc(hpTxt) + ' · ' + roleLabel + ' · ' + _esc(p.status) + '</span>' + idxEd + dqCtl + '</div><div>' + btns + '</div></div>';
        }).join('') : '<p class="mu">No hay jugadores con ese filtro.</p>';
        document.querySelectorAll('#admList [data-act]').forEach(function (b) {
          b.onclick = function () {
            if (!confirm('¿Confirmas esta acción?')) return;
            E.setProfileStatus(b.dataset.id, b.dataset.act).then(load).catch(function (e) { alert(typeof errMsg === 'function' ? errMsg(e) : e.message); });
          };
        });
        document.querySelectorAll('#admList [data-ch-save]').forEach(function (b) {
          b.onclick = function () {
            var inp = document.querySelector('#admList [data-ch="' + b.dataset.chSave + '"]');
            var val = inp ? inp.value : '';
            if (val === '' || isNaN(Number(val))) { alert('Pon un handicap de campo válido (número entre 0 y 54).'); return; }
            if (!confirm('¿Actualizar el handicap de campo de este jugador a ' + val + '? El índice se recalcula solo y todos los celulares lo ven en tiempo real.')) return;
            E.setPlayerCourseHcp(b.dataset.chSave, val).then(load).catch(function (e) { alert(typeof errMsg === 'function' ? errMsg(e) : e.message); });
          };
        });
        document.querySelectorAll('#admList [data-dq]').forEach(function (b) {
          b.onclick = function () {
            if (!confirm('¿Marcar a este jugador como DQ (descalificado) en la jugada de hoy? Sus apuestas quedan canceladas: no gana ni pierde nada en individuales, parejas, Poya ni juegos.')) return;
            try { if (typeof setDQ === 'function') setDQ(b.dataset.dq, true); } catch (e) { alert(typeof errMsg === 'function' ? errMsg(e) : e.message); return; }
            load();
          };
        });
        document.querySelectorAll('#admList [data-dq-off]').forEach(function (b) {
          b.onclick = function () {
            if (!confirm('¿Quitar la descalificación (DQ) a este jugador en la jugada de hoy? Sus apuestas vuelven a contar.')) return;
            try { if (typeof setDQ === 'function') setDQ(b.dataset.dqOff, false); } catch (e) { alert(typeof errMsg === 'function' ? errMsg(e) : e.message); return; }
            load();
          };
        });
        document.querySelectorAll('#admList [data-role]').forEach(function (b) {
          b.onclick = function () {
            var to = b.dataset.role === 'observer' ? 'observador (solo lectura)' : 'jugador';
            if (!confirm('¿Cambiar el rol de este usuario a ' + to + '?')) return;
            E.setProfileRole(b.dataset.id, b.dataset.role).then(load).catch(function (e) { alert(typeof errMsg === 'function' ? errMsg(e) : e.message); });
          };
        });
        document.querySelectorAll('#admList [data-del]').forEach(function (b) {
          b.onclick = function () {
            if (b.dataset.armed) {
              b.disabled = true; b.textContent = 'Eliminando…';
              E.deletePlayer(b.dataset.del).then(load).catch(function (e) { alert(typeof errMsg === 'function' ? errMsg(e) : e.message); load(); });
            } else {
              b.dataset.armed = '1'; b.textContent = '¿Eliminar? Toca otra vez';
              setTimeout(function () { if (b) { b.dataset.armed = ''; b.textContent = 'Eliminar'; } }, 3000);
            }
          };
        });
      }).catch(function (e) { document.getElementById('admList').innerHTML = '<p class="mu">' + _esc(e.message) + '</p>'; });
      E.listAdminActions().then(function (log) {
        document.getElementById('admLog').innerHTML = log.length ? log.map(function (a) {
          return '<p class="mu">' + new Date(a.created_at).toLocaleString('es-MX') + ' — ' + _esc(a.action) + ' a ' + _esc((a.target && a.target.federation_name) || a.target_profile_id) + '</p>';
        }).join('') : '<p class="mu">Sin acciones registradas.</p>';
      }).catch(function () {});
    };
    document.querySelectorAll('[data-notice-del]').forEach(function (b) {
      b.onclick = function () {
        try {
          var idx = Number(b.dataset.noticeDel);
          if (typeof S !== 'undefined' && S && Array.isArray(S.memberNotices)) {
            S.memberNotices.splice(idx, 1);
            if (typeof save === 'function') save();
          }
        } catch (e) {}
        window.vAdmin();
      };
    });
    document.getElementById('admGo').onclick = load;
    load();
  };
})();

