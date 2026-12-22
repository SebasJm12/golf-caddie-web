# Golf Caddie: guía para la app nativa (Flutter)

Para el equipo que hace la app de Play Store y App Store (febrero de 2027). La app nativa se conecta a **la misma Supabase** que la web (`zgcpojdrvmirvgurugst`) y los grupos pasan de una a otra sin migrar datos. Este documento describe la base, los permisos y dónde está la especificación del dinero.

Estado: 2026-12-19, después de las Fases 0 a 4 (`docs/AVANCE.md`). Todo lo de aquí se probó contra la base real con usuarios temporales.

## 1. Conexión

| Dato | Valor |
|---|---|
| URL | `https://zgcpojdrvmirvgurugst.supabase.co` |
| Llave pública | La *publishable / anon key* de `config.js` (`SUPABASE_ANON_KEY`). Va en la app; la seguridad la dan las políticas (RLS), no la llave. |
| Llave de servicio | **Nunca** en la app. Solo en Edge Functions o scripts de administración. |
| Cliente | `supabase_flutter` (Auth, PostgREST, Realtime y Storage) |

**Auth.** Correo y contraseña (mínimo 8). No se confirma el correo. Al registrarse, el trigger `handle_new_user` crea la fila en `profiles` con lo que venga en `user_metadata`:

| Clave de `data` en `signUp` | Regla |
|---|---|
| `username` | 3–30, letras, números, `_ . -`; se guarda en minúsculas. Si se repite, la base le agrega `_1`, `_2`… |
| `federation_name` | Nombre como aparece en la Federación (obligatorio para jugador) |
| `handicap_index` | Número ≤ 54 (acepta coma). Obligatorio para jugador; opcional para observador |
| `role` | `player` u `observer`. Cualquier otra cosa queda como `player` |
| `phone` | Opcional, 10 dígitos. Inválido → se guarda vacío |
| `birthdate` | Opcional, `AAAA-MM-DD`. La app debe pedir mayor de 18 (la base solo revisa 1900–hoy) |

Todo registro nace `status = 'pending'`. Solo puede jugar cuando el admin lo aprueba (`approved`). Mientras esté pendiente, las políticas no le dejan ver nada más que su propio perfil.

## 2. Roles

| Rol (`profiles.role`) | Qué puede |
|---|---|
| `admin` | Todo: ve todos los grupos, aprueba cuentas, marca DQ, corrige handicaps, cierra periodos, archiva cualquier jugada |
| `player` | Ve y juega **solo los grupos donde es miembro** (`group_members`). Crea grupos y jugadas |
| `observer` | Solo lectura de sus grupos: scores, tarjetas, Poya en vivo y totales cerrados. **Nunca ve apuestas entre jugadores** |

En la web, un jugador también puede entrar "como observador" a una jugada concreta. Eso es solo de la pantalla; para la base sigue siendo jugador.

**Roles en el grupo** (`group_members.role`, aparte del rol de la app):

| Rol | Qué puede en su grupo |
|---|---|
| `owner` (dueño, uno por grupo) | Hacer o quitar admins, pasarle el grupo a otro, sacar a admins y miembros, volver a meter, foto del grupo |
| `admin` | Sacar miembros, volver a meter, foto del grupo |
| `member` | Ver y jugar; salir del grupo |

`group_members.status`: `active`, `left` (salió; vuelve con el link) o `removed` (lo sacaron; solo vuelve con `group_readmit`). Solo los activos ven el grupo. Los roles no dan poderes de dinero. El admin de la app puede todo y no se le saca; un observador no administra.

Funciones de ayuda (todas `security definer`, se pueden usar en RPC o políticas): `is_admin()`, `is_approved()`, `is_observer()`, `is_group_member(grupo)`, `can_view_group(grupo)`, `is_round_member(ronda)`, `can_view_round(ronda)`, `round_status_of(ronda)`.

## 3. Tablas

| Tabla | Qué guarda | Quién lee | Quién escribe |
|---|---|---|---|
| `profiles` | Cuenta: usuario, nombre de Federación, índice, correo, rol, estado, vigencia, teléfono, nacimiento, foto | Cada quien la suya; el admin, todas | El dueño su índice y usuario; estado, rol, nombre y vigencia solo el admin (trigger). Teléfono, nacimiento y foto por `set_my_profile_extra` |
| `groups` | Grupo de golf (nombre, creador, foto) | Miembros y admin; el creador siempre | Crear: aprobado no observador. Editar: creador o admin |
| `group_members` | Quién es miembro de qué grupo, con `role` y `status` | Miembros del grupo; cada quien su fila | Aprobado: entra con `group_join` (link de WhatsApp). Un miembro también puede agregar a otro jugador aprobado (entra como `member`). `role` y `status` solo cambian con las funciones `group_*` (trigger `group_members_guard`). Borrar: solo admin |
| `players` | Ficha del jugador **dentro de un grupo** (nombre, HP, invitado). Un perfil tiene una ficha por grupo | Quien ve el grupo | Alta: miembro aprobado (ficha propia, de invitado o de otro jugador aprobado). Editar: miembro no observador. Borrar: solo admin |
| `courses` | Catálogo de campos: par y ventaja de 18; `holes` y `nines` para 27 hoyos | Aprobados | Solo admin |
| `rounds` | Una jugada: grupo, campo, fecha, `cfg` (config del día y candados), `status` `open`/`closed` | Miembros; el observador solo las cerradas (las abiertas por `observer_open_rounds`) | Miembros no observadores. `cfg.dq`, `cfg.chOverride` y `cfg.exit` tienen candado (ver §6) |
| `hole_scores` | Score por jugador y hoyo: `gross`, `units` (rayas), `hoyeses` (lugar de oyes), `putts`, `recorder_profile_id` | Quien ve la jugada | Insertar: miembro aprobado, jugada abierta, `recorder_profile_id = yo`. Cambiar: quien lo capturó o el admin |
| `round_bets` | `kind = 'poya'`: estado de la Poya de la jugada (una fila) | Miembros; el observador solo la Poya | Por `upsert_poya_state` |
| `round_state` | Estado de la jugada en clave-valor (ver §4) | Miembros que juegan (no observador) | Miembros no observadores, jugada abierta (o admin) |
| `group_state` | Estado permanente del grupo en clave-valor (ver §4) | Miembros (no observador) | Miembros no observadores; periodos solo admin |
| `round_results` | Total por jugador al archivar: `amount` y `poya_amount` | Miembros y observadores, solo rondas cerradas | Solo `close_round` |
| `round_archive` | Al archivar: desglose por jugador (`results`) y copia del día (`snapshot`) | Miembros que juegan | Solo `save_round_archive` |
| `friendships` | Amistades: `requester_id`, `addressee_id`, `pending`/`accepted` | Los dos involucrados | Solo por las funciones `friend_*` |
| `admin_actions` | Bitácora de lo que hace el admin | Admin | Admin |

Vistas: `v_my_profile`, `v_round_player_totals`, `v_final_round_totals` (pestaña Totales) y `v_group_money_leaders`.

## 4. Estado de la jugada y del grupo (clave-valor)

`round_state(round_id, key, value)` y `group_state(group_id, key, value)` guardan **un campo por fila**. Así dos celulares que cambian cosas distintas no se pisan.

**Reglas de mezcla** (`nube.js`, `merge3`; pruebas en `tests/nube.test.js`):
- Cada celular guarda la última versión que vio de la nube (la base).
- Una clave que cambió aquí y no en la nube se sube. Una que cambió en la nube y no aquí se adopta. Si cambió en los dos lados, gana la última escritura, pero **solo para esa clave**.
- `value = null` significa borrado (lápida). La app no debe borrar filas.
- Los jugadores van siempre con su **uuid de `players`** (nunca un id local).

Claves de `round_state`:

| Clave | Valor |
|---|---|
| `cfg.mode` | `'rayas'` o `'presiones'` |
| `cfg.pct80` | `true`: handicap al 80% |
| `cfg.pressInd`, `cfg.pressTeam` | Umbrales de presiones |
| `cfg.start` | `1` o `10` (hoyo de salida) |
| `cfg.holes` | `9`: ronda de 9 hoyos (sin la clave = 18). Se juega solo la vuelta que dice `cfg.start` (1 → hoyos 1–9, 10 → hoyos 10–18). Individuales y parejas pagan solo la 1a vuelta (`u1`), sin 2a, Medal ni doble o nada; la Poya es una sola bolsa (ver AVANCE, "Ronda de 9 hoyos") |
| `cfg.shotgun` | `{ "1": 1, "2": 5 }`: salida shotgun, hoyo de salida de cada foursome (sin la clave = salida normal; solo en 18 hoyos). `cfg.start` queda en 1: las vueltas siguen siendo 1–9 y 10–18 para todos. El orden de cada foursome (del 18 pasa al 1) cuenta para la racha de birdies, el Castigo y la navegación; no hay doble o nada (ver AVANCE, "Salida shotgun") |
| `cfg.pcc` | PCC del día (−1 a 3) |
| `cfg.tee` | Nombre de la mesa por defecto |
| `course` | `{cid, name, par[18], vent[18], tees:[{name, cr, slope?, adj?}], noVent?}`: el campo viaja completo |
| `dobles.<a>\|<b>` | `true`: doble o nada activo en ese duelo |
| `teams` | `[{id, players:[uuid, uuid]}]` parejas |
| `teamBet.<t1>\|<t2>` | Montos del duelo de parejas |
| `teamHoy.<t1>\|<t2>` | `{hoyo: uuid}` oyeses de parejas |
| `five.<id>` | Fivesome: `{teams, teamBets, teamHoyeses}` |
| `game.skins`, `game.stable`, `game.bb` | Config de Skins, Stableford y Best Ball (`on`, `amt`, `hcp`, `carry`, `pl` o `teams`) |
| `bonus.<uuid>.<hoyo>` | Rayas manuales: `{sandy, holeout, paraguas}` |
| `drinks.<uuid>.<hoyo>` | Lista de drinks |

Lo demás de la config del día vive en `rounds.cfg` (lo sube la web completo y con su propia mezcla): `playInd`, `playPar`, `duelsOn`, `teamOn`, `adjOn`, `bets` (montos `u1/u2/u3` y `vManual` por duelo), `adj`, `teeMap` (mesa por jugador), `poyaHoyeses`, `playingIds`, `grpMap` (foursome por jugador), `finished`, `recBy`, `presence`, `takeover`, `dq`, `chOverride`, `exit` y `_gen` (identidad de la jugada).

Claves de `group_state`:

| Clave | Valor |
|---|---|
| `adj.<a>\|<b>` | Ajuste de ventajas acumulado del par (permanente entre jugadas) |
| `adjlog.<id>` | Historial de cada ajuste |
| `fundAmt` | Aportación al fondo por jugada |
| `fundOff.<uuid>` | `true`: ese jugador no aporta |
| `fundmov.<id>` | Movimiento manual del fondo `{pid, date, amount, note}` |
| `period.<id>` | Periodo `{start, end, closed, closedOn}`; cerrar o reabrir solo el admin (trigger) |

**Identidad de los duelos.** La clave de un duelo es `a|b` con los dos ids **ordenados** (`pkey`). Al invertir el orden, el `vManual` cambia de signo (`supabase.js`, `_fmtOf`). La identidad estable del jugador entre aparatos es `stablePid` (`18EDGE-tecnico.md` §3.3).

## 5. Funciones (RPC)

| Función | Para qué | Quién |
|---|---|---|
| `get_player_directory()` | Directorio de jugadores aprobados: usuario, nombre, índice (sin correo) | Aprobados |
| `observer_open_rounds()` | Jugadas abiertas de mis grupos sin las apuestas en `cfg` | Observador |
| `upsert_poya_state(ronda, payload)` | Guarda el estado de la Poya | Miembro no observador, jugada abierta |
| `link_guest_scores(perfil)` | Liga fichas de invitado con el mismo nombre al perfil nuevo | El propio jugador o admin |
| `close_round(ronda, results)` | Archiva: valida y guarda `round_results`, suma `guest_rounds`, cierra la ronda | Creador de la jugada o admin |
| `save_round_archive(ronda, results, snapshot)` | Guarda el desglose y la copia del día **antes** de `close_round` | Creador o admin, jugada abierta |
| `my_round_history(limite)` | Mis partidas cerradas: golpes, par, putts, units y dinero | Cualquiera con sesión |
| `group_history(grupo, desde)` | Historial del grupo: rondas cerradas con totales, desglose y copia del día (ver 5b) | Miembros del grupo y admin; el observador sin desglose ni copia |
| `search_people(texto)` | Buscar por usuario o nombre (mín. 2 letras). Devuelve relación de amistad; nunca correo | Aprobados |
| `friend_request(perfil)` | Mandar solicitud (si el otro ya la mandó, queda aceptada) | Aprobados |
| `friend_respond(id, aceptar)` | Aceptar o rechazar (rechazar borra) | Quien la recibió |
| `friend_cancel(id)` | Cancelar mi solicitud o quitar a un amigo | Involucrados |
| `my_friends()` | Amigos y solicitudes enviadas y recibidas | Cualquiera con sesión |
| `set_my_profile_extra(tel, nacimiento, foto)` | Datos opcionales del perfil (también observador) | El dueño |
| `set_group_photo(grupo, ruta)` | Foto del grupo | Dueño o admin del grupo, o admin de la app |
| `group_member_list(grupo)` | Miembros con usuario, nombre, foto, rol y status. Los sacados y los que salieron solo se los muestra al dueño y a los admins | Miembros activos |
| `group_set_role(grupo, perfil, 'admin'\|'member')` | Hacer o quitar admin | Dueño |
| `group_transfer_owner(grupo, perfil)` | Pasarle el grupo (el dueño anterior queda de admin) | Dueño |
| `group_remove_member(grupo, perfil)` | Sacar (status `removed`). El admin solo saca miembros; al dueño no se le saca | Dueño o admin |
| `group_readmit(grupo, perfil)` | Volver a meter a un sacado | Dueño o admin |
| `group_leave(grupo)` | Salir. Si sale el dueño, pasa al admin más antiguo o al miembro más antiguo | Uno mismo |
| `group_join(grupo)` | Entrar con el link (si salió, vuelve; si lo sacaron, error) | Aprobados |
| `friend_profile(perfil)` | Perfil de un amigo: usuario, nombre, foto, índice, observador, desde cuándo son amigos y grupos en común (activos los dos). Sin correo, teléfono ni nacimiento | Amigos aceptados o admin |
| `friend_round_history(perfil, límite)` | Rondas cerradas del amigo: fecha, campo, hoyos, golpes, par y putts. Sin grupo, units ni dinero | Amigos aceptados o admin |
| `course_combo(nines, a, b)` | Combinación de 27 hoyos con ventaja renumerada 1–18 | Cualquiera |

**Funciones internas.** La app no las llama; las usan las políticas y los triggers. Se listan para que nadie las reescriba en Dart.

| Función | Dónde se usa |
|---|---|
| `is_approved_player(perfil)` | Políticas de `group_members` y `players`: el perfil está aprobado y es jugador o admin (no observador) |
| `friend_relation(otro)` | Dentro de `search_people`: relación de amistad y su id |
| `can_write_foto(ruta)` | Políticas del bucket `fotos` (`perfil/<uid>/…`, `grupo/<gid>/…`) |
| `guard_putts()` | Trigger `hole_scores_putts_guard`: putts ≤ golpes y bajan si baja el score |
| `guard_round_privileged_cfg()` | Trigger `rounds_privileged_cfg`: candados de DQ, Emergencia/Castigo y `chOverride` |
| `touch_state_row()` | Triggers de `round_state` y `group_state`: pone `updated_at` y `updated_by` |
| `touch_updated_at()` | Triggers de `hole_scores`, `profiles` y `rounds`: pone `updated_at` |

`rls_auto_enable` no es nuestra: la pone Supabase para activar RLS en tablas nuevas.

**`close_round` rechaza** si: no es el creador ni el admin; la ronda ya está cerrada; hay 5 o 6 jugadores y menos de 2 personas registraron scores; la suma de `amount` no da cero (±1); o algún `player_id` no es del grupo. `results` = `[{player_id, amount, poya_amount}]`.

## 5b. Historial del grupo (`group_history`)

`group_history(p_group_id uuid, p_since date default null)` devuelve las rondas **cerradas** del grupo, de la más vieja a la más nueva (`date`, `closed_at`). Con `p_since` solo las de esa fecha en adelante. Columnas:

| Columna | Qué trae |
|---|---|
| `round_id`, `date`, `course_name`, `closed_at` | De `rounds` (`closed_at` = `updated_at`) |
| `totals` | `[{player_id, amount, poya_amount}]` de `round_results`: el total oficial (el de Totales) |
| `players` | `[{id, name, profile_id, guest}]` de los jugadores de `totals` |
| `results` | Desglose de `round_archive` (abajo). `null` para el observador o si la ronda es anterior a la Fase 3 |
| `snapshot` | Copia del día de `round_archive` (abajo). `null` en los mismos casos |

Fuera del grupo (y no admin) no devuelve filas. El observador recibe fecha, campo y totales, nunca desglose ni copia (no ve apuestas).

**`results`** (lo manda `save_round_archive`): `[{player_id, local_id, amount, poya_amount, detail}]`, con `detail = {indiv, teams, five, poya, games, gains, losses, poyaPrize, poyaEntry, fund, played}`. `amount = indiv + teams + five + poya + games`. `played` existe desde el historial en la nube (2026-12-20); en rondas anteriores se deduce de los scores.

**`snapshot`**:
- `ids`: `{id local del celular que archivó → uuid de players}`. Todas las claves por jugador de abajo usan ese id local: hay que traducirlas con `ids` al id de cada aparato.
- `round`: la jugada completa tal como la tenía ese celular (`scores`, `units`, `hoyeses`, `bonusFlags`, `drinks`, `putts`, `playing`, `poyaOut`, `grpMap`, `teams`, `teamBets`, `teamHoyeses`, `fivesomes`, `games`, `poya`, `poyaHoyeses`, `bets`, `dobles`, `adj`, `adjOn`, `cfg` con `start`, `mode`, `pct80`, `dq`, `exit`, `teeMap`…). Las claves de pareja (`a|b`) y las de `cfg.dq`/`cfg.exit` usan `stablePid` (normalmente el `profile_id`): ya son iguales en todos los aparatos.
- `course`: `{name, par[18], vent[18]}`.
- `tees`: `{id local: {name, cr, slope, adj, par[18], si[18], courseName, pcc}}`, la mesa de cada jugador para el WHS.
- `players`: `[{id local, name, username, hp, hj, guest, grp}]`.
- `adjLog`: `[{a, b, winner, dBefore, dAfter}]`, el ajuste de ventajas que dejó la jugada (desde 2026-12-20).

La web arma su historial con esto en `historial.js` (`entryFromRow`, `merge`); sus pruebas están en `tests/historial.test.js`.

## 6. Reglas que hace cumplir el servidor

- **Grupos:** solo se ve lo de los grupos donde soy miembro **activo**; el admin ve todo. Se entra por el link de WhatsApp (`group_join`) o creando el grupo (quien lo crea queda de dueño).
- **Observador:** no ve `round_state`, `group_state`, apuestas de duelo ni la `cfg` completa de jugadas abiertas.
- **Candados en `rounds.cfg`** (trigger `rounds_privileged_cfg`): un no-admin no cambia `dq` ni `chOverride`; `exit` (Emergencia o Castigo) solo el admin o quien abrió la jugada. El servidor **no rechaza** el cambio: conserva el valor anterior, para no romper la sincronización.
- **Scores:**
  - cada persona registra scores de como máximo 4 jugadores por ronda (`enforce_recorder_limit`);
  - solo quien capturó un score (o el admin) lo cambia o lo borra;
  - nada se escribe en una jugada cerrada.
- **Putts:** entre 0 y `gross`. Si se corrige el score a menos golpes, los putts bajan solos.
- **Periodos del fondo:** cerrar o reabrir solo el admin (trigger `guard_group_period`).
- **Perfil:** estado, rol, nombre de Federación, correo y vigencia solo los cambia el admin (`prevent_profile_privilege_change`).

## 7. Realtime

Tablas en la publicación `supabase_realtime`: `rounds`, `hole_scores`, `round_bets`, `round_state` y `group_state`. La web escucha por jugada (`round_id=eq.<id>`) y por grupo (`group_id=eq.<id>`). Al llegar un evento vuelve a leer y mezcla. Además refresca cada 15 s por si se pierde un evento. Realtime respeta las políticas: cada quien recibe solo lo que puede leer.

## 8. Fotos (Storage)

Bucket `fotos`, **lectura pública** por URL, máximo 2 MB, solo `image/jpeg`, `image/png` e `image/webp`.

| Ruta | Quién sube |
|---|---|
| `perfil/<mi uid>/<archivo>` | Yo |
| `grupo/<uuid del grupo>/<archivo>` | Creador del grupo o admin |

Después de subir, guarda la ruta con `set_my_profile_extra` o `set_group_photo`. Usa un nombre nuevo por foto (la web usa la hora) para que la URL no quede en caché.

## 9. Flujo de una jugada

1. Entrar al grupo (miembro) y tener ficha en `players` (la web la crea sola).
2. Crear `rounds` (`status='open'`, `cfg` sin los candados, `course_id` del catálogo si existe y `course_name`).
3. Elegir quién juega y su foursome (`cfg.playingIds`, `cfg.grpMap`) y la config del día (`rounds.cfg` y `round_state`).
4. Capturar scores (`hole_scores`, un upsert por `round_id, player_id, hole`). La web recalcula `units` (rayas) de los 18 hoyos del jugador en cada captura, porque una racha de birdies cambia hoyos siguientes.
5. Poya: `upsert_poya_state`.
6. Archivar:
   - recalcular todo con los datos de la nube;
   - llamar `save_round_archive` con el desglose y la copia (forma en 5b);
   - llamar `close_round` con los totales.

## 10. El dinero: dónde está la especificación

**El cálculo vive en el cliente** (`index.html`) y el servidor solo valida el cuadre. La app nativa debe portarlo a Dart **idéntico**. No hay carpeta `engine/`: en la Fase 0 se decidió probar `index.html` tal cual con jsdom. La especificación es:

1. `Proyectos/18edge/18EDGE-calculos.md`: fórmulas y ejemplos con números.
2. `tests/*.test.js`: 83 casos que hoy pasan contra la web. Cada caso da entradas y resultado esperado; portarlos como pruebas de Dart es la forma de saber que el port es correcto.

| Tema | Funciones en `index.html` | Pruebas |
|---|---|---|
| WHS: course y playing handicap, índice, diferencial, soft cap, golpes por hoyo | `whsCourseHcp`, `whsPlayingHcp`, `whsStrokes`, `whsAdjust`, `whsReplay`, `effHp` | `tests/handicap-whs.test.js` (10) |
| Rayas: racha de birdies, águila, albatros, hoyo en uno, manuales | `autoBonus`, `recalcUnits` | `tests/rayas.test.js` (4) |
| Individuales: rayas y presiones (100% y 80%), ventaja manual, automática y ajuste, doble o nada, DQ | `pressRun`, `duelCalc`, `calc` | `tests/individuales.test.js` (17) |
| Parejas y fivesomes | `teamDuelCalc`, `calcTeamsIn`, `calcTeams` | `tests/parejas.test.js` (8) |
| Poya: bolsas, vueltas, Medal, oyeses, topes y MP | `calcPoya` | `tests/poya.test.js` (8) |
| Skins, Stableford y Best Ball | `skinsCalc`, `stableCalc`, `bbCalc`, `gamesMoney` | `tests/juegos.test.js` (9) |
| Total al archivar y desglose | `archiveTotals`, `archiveSnapshot` | `tests/fase3.test.js` (4) |
| Sincronización por clave, campo por id | `nube.js` | `tests/nube.test.js` (10) |
| 27 hoyos, simbología, leaderboard, putts | `caddie.js` | `tests/fase4.test.js` (13) |

Cómo correrlas: `npm install` y `npm test` (ver `README.md`).

**Invariantes que el port debe respetar:**
- la suma de todos los totales de una jugada da cero;
- el orden de los hoyos para vueltas y presiones es el de **juego** (saliendo por el 10, la 1a vuelta son los hoyos 10–18);
- los putts no mueven dinero;
- el redondeo de WHS es "mitad hacia arriba" (`rHalfUp`).

## 10b. Diseño (de la web, Fase 5)

- Tema claro siempre. Colores: verde oscuro `#0A2824` (barras y botón principal), verde `#158606` (positivos, birdie), lima `#CBFE48` (activo y acentos sobre verde oscuro), fondo `#EFF0ED`, tarjetas `#FFFFFF`, texto `#202020`, gris `#6C6D6A`, rojo `#C0392B` (negativos, bogey).
- Navegación: fuera de la jugada, Inicio · Estadísticas · Campos (botón central) · Amigos · Ajustes; dentro, Scores · Tarjetas · Poya · Apuestas · Más. Mapa completo en `docs/MAPA-PANTALLAS.md`.
- Íconos de la app en `icons/` (512, 192, apple-touch y favicon).

## 11. Pendientes y riesgos

- **El servidor no recalcula el dinero.** Confía en el celular que archiva, aunque ese celular recarga de la nube antes de calcular. Si la app nativa y la web llegaran a calcular distinto, se notaría solo en el cuadre. Recomendado a futuro: portar el motor a una Edge Function y que `close_round` recalcule.
- **Los campos de 27 hoyos de la web** viven en el celular y viajan como campo de 18 en `round_state.course`. El catálogo (`courses.nines` y `course_combo`) ya está listo para que la app nativa los lea; la web no escribe en el catálogo (solo admin).
- **`notify-admin`** (aviso por correo de registros nuevos) no está desplegada; falta la llave de Resend.
- **Llave de Google Cloud** en el código de Golf Caddy (`next_group.dart`): hay que revocarla y no usarla. Las fotos ya van por Supabase Storage.
- **No traer de Golf Caddy:** backend Node/Postgres, VMs por partida ni WebSocket. Todo eso lo resuelven Supabase (RLS, RPC y Realtime).
