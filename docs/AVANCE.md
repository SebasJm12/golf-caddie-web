# Avance

Bitácora por fase del flujo de `docs/FLUJO.md`.

## Decisiones a revisar

- (Fase 0) Las pruebas cargan `index.html` completo en jsdom en lugar de extraer funciones a `engine/`: así no se toca ni una línea de la lógica. Cuando la Fase 2/3 mueva cálculos, las pruebas siguen igual.
- (Fase 0) `.vercelignore` deja fuera de Vercel `tests/`, `docs/`, `supabase/` y `package.json` (la app no necesita dependencias para servirse).
- (Fase 1) El **observador** ya no ve todos los grupos: solo los suyos, y se une por el link de WhatsApp como los demás (en 18 EDGE veía todo). Sigue sin ver apuestas: solo scores, Poya en vivo y totales cerrados.
- (Fase 1) La **corrección de handicap del día** (`cfg.chOverride`) también quedó solo para el admin en el servidor, igual que el DQ.
- (Fase 1) El servidor no rechaza un cambio de DQ/Emergencia/chOverride sin permiso: **conserva el valor anterior** (el sync sube `cfg` completo y un rechazo rompería la sincronización de ese celular).
- (Fase 1) "Cerrar/Reabrir periodo" se limitó al admin **en la pantalla**; el periodo todavía vive en el celular (pasa a la nube en la Fase 2).
- (Fase 2) Lo nuevo viaja por un canal aparte (`nube.js` + tablas `round_state` / `group_state`, una fila por campo) en vez de meterlo en la mezcla de `rounds.cfg` que ya existía: esa mezcla tiene muchos parches de casos reales y no quise arriesgarla. Lo que ya viajaba (scores, montos de duelos, casillas, mesas, Poya) sigue igual.
- (Fase 2) Granularidad: cada juego (Skins, Stableford, Best Ball) y cada fivesome es **un** campo. Si dos celulares cambian el mismo juego a la vez, gana el último en todo ese juego. Parejas: la lista de parejas es un campo; montos y oyeses van por duelo.
- (Fase 2) El cerrar/reabrir periodo ahora también lo protege el servidor (trigger): si no es admin, se conserva el estado anterior.
- (Fase 2) Corregido de paso: al archivar, el signo del ajuste de ventajas usaba el id local en vez de `stablePid`; si el orden no coincidía, el ganador recibía **más** golpes en lugar de menos. Hay prueba nueva.
- (Fase 2) El observador ya no lee el `cfg` de las jugadas abiertas (traía montos y ventajas); las recibe por `observer_open_rounds()` sin apuestas. Las jugadas **cerradas** sí las lee directo (las vistas de Totales las necesitan), y su `cfg` todavía trae los montos: se resuelve cuando la Fase 3 guarde la copia del día por separado.
- (Fase 2) El historial (`history` del grupo) sigue en el celular que archiva: va en la Fase 3 junto con los totales.
- (Fase 3) "Que el servidor recalcule" no se hizo: el total lo sigue calculando el celular que archiva, pero **antes de calcular** recarga de la nube (scores, cfg y `nube.js`), así que sale de los datos compartidos. Recalcular en el servidor exigiría portar todo el motor a SQL/Edge Function; queda propuesto para después.
- (Fase 3) El desglose y la copia del día van a una tabla nueva `round_archive` (solo miembros que juegan y admin), no a `round_results`, que el observador sí lee para Totales.
- (Fase 3) Poya "1a vuelta" = los primeros 9 **jugados** (saliendo por el 10, hoyos 10–18), igual que en las apuestas. Cambia el resultado solo con salida por el 10 (riesgo F); con salida por el 1 todo sigue igual.
- (Fase 3) Campo: la jugada manda. Si un celular tiene un campo con el mismo nombre pero otro par, ventajas o mesas, **adopta los de la jugada** (los sobrescribe en su lista). Si no lo tiene, lo crea. Si alguien corrige el campo a media jugada, la corrección viaja a todos.
- (Fase 3) Si una bolsa de la Poya queda sin ganador (p. ej. un oyes sin marcar), el cuadre no da cero y el servidor no deja archivar (igual que en 18 EDGE). No lo cambié.
- (Fase 3) Corregido de paso: una jugada armada vacía desde la nube no traía `teamBets`/`teamHoyeses` y Parejas tronaba (también pasaba en 18 EDGE).
- (Fase 4) Putts: van en `hole_scores.putts` con el mismo permiso que el score: solo quien lo capturó (o el admin) los cambia. Si otro lo intenta, su celular vuelve al valor de la nube. Si se corrige el score a menos golpes que los putts, los putts bajan solos (así nunca falla la corrección del score).
- (Fase 4) Fotos: bucket `fotos` de **lectura pública** (rutas con uuid, 2 MB, solo jpeg/png/webp); escribir solo en tu carpeta o, la del grupo, el creador o el admin. La alternativa privada con URLs firmadas es más lenta de pintar; se puede cambiar después.
- (Fase 4) Teléfono: 10 dígitos y **no único** (Golf Caddy rechazaba repetidos; aquí un repetido tumbaría el alta). Mayor de 18 se revisa en la app; la base solo pide una fecha entre 1900 y hoy.
- (Fase 4) Amigos: se busca entre perfiles aprobados de cualquier rol (también observadores). Si los dos se mandan solicitud, queda aceptada. Rechazar o cancelar borra la solicitud (se puede volver a mandar).
- (Fase 4) Campos de 27: la definición vive en el celular (`S.courses27`); al tocar "Jugar" la combinación se vuelve un campo de 18 que viaja a los demás con la jugada. La tabla `courses` ya tiene `holes`, `nines` y `course_combo()` para la app nativa, pero la web no escribe el catálogo (solo admin, como en 18 EDGE). Ventaja renumerada por orden de la original; en empate, primero el hoyo que se juega antes.
- (Fase 4) Leaderboard neto: golpes de ventaja con el handicap de juego completo (el mismo de Tarjetas); un handicap plus no recibe golpes (como en los juegos).
- (Fase 4) Observado, no corregido: en el segundo celular la asignación de foursome no llegó y hubo que asignarla a mano antes de capturar. Es flujo de 18 EDGE; revisar en la Fase 5.
- (Fase 5) Logo e íconos: no copié imágenes de Golf Caddy. Dibujé un logo nuevo en SVG (pelota blanca sobre tee lima, fondo verde oscuro) con su paleta. Si Golf Caddy tiene un logo oficial, se cambia en `icons/` y en el SVG de `index.html`.
- (Fase 5) La foto local del encabezado de 18 EDGE (`S.photo`) y el botón de salir del encabezado quedaron ocultos: la foto es la de la nube (🤝 Amigos) y salir está en Ajustes.
- (Fase 5) La barra de abajo cambia según dónde estés: fuera de la jugada, Inicio · Estadísticas · Campos · Amigos · Ajustes; dentro, Scores · Tarjetas · Poya · Apuestas · Más (Hoy, Juegos, Resumen, Campo). "← Salir" regresa a Inicio sin dejar el grupo.
- (Fase 5) En la Poya, los montos, porcentajes y topes quedaron en un panel plegable ("⚙️ Montos, porcentajes y topes") y la bolsa total arriba en grande. Mismos campos y mismos botones.
- (Partida de prueba) Se quitaron los grupos de Paco (Legos, LIV Golf, One Dígit) que 18 EDGE creaba en cada celular. A los celulares que ya los tenían guardados se les borran solo si siguen vacíos (sin historial, sin scores y sin jugada en la nube).
- (Partida de prueba) El contador de "rondas archivadas" ahora también cuenta las cerradas en la nube (como máximo cada 30 s), porque el historial completo sigue en el celular que archiva. Pasar el historial completo a la nube (Poya histórica, días de Estadísticas, invitados) queda pendiente: es un cambio grande.
- (Partida de prueba) Oyeses: si a un jugador solo le queda un lugar libre, ya viene marcado y tocarlo lo desmarca; "Guardar" pide elegir lugar. No se cambió (es como 18 EDGE).
- (Fase 5) Las tarjetas se deslizan de lado cuando una tabla no cabe (antes la tabla de Apuestas por duelo ensanchaba toda la página a 375 px).
- (Historial en la nube) **WHS:** `whsApplyAfterArchive` solo corre en el celular que archiva (y solo si ese celular tiene `S.autoIndex`), igual que antes. Bajar una ronda de la nube **nunca** aplica el índice. De todos modos es idempotente: fija `hp` al resultado de `whsReplay` y no hace nada si ya es igual, así que no puede contar dos veces. El índice vive en `players.hp` / `p.hp` y `hiLog` de cada celular. Lo que cambia es que ahora `whsReplay` ve todas las rondas del grupo, no solo las que archivó ese celular.
- (Historial en la nube) **Invitado → miembro:** lo decide solo el celular que archiva, una vez. Antes de cerrar, ese celular baja el historial completo del grupo, así que `guestPlayed` cuenta también las rondas que archivaron otros. Bajar rondas en otro celular no promueve a nadie. No se espera nada **después** de cerrar: la recarga de la nube reiniciaría la jugada antes de archivarla en el celular.
- (Historial en la nube) **`archCount`:** se queda como respaldo. Cubre el arranque antes de la primera descarga, el uso sin red y al observador, que no baja historial. Ahora también avisa a `historial.js` cuando cambia el número de cerradas. Su intervalo bajó de 30 s a 20 s para que una ronda archivada en otro celular llegue en menos de 30 s (en el E2E llegó en 12.7 s).
- (Historial en la nube) **Totales de una ronda bajada:** salen de `round_results`, redondeados a centavos (lo mismo que muestra Totales). El desglose (ganancias, pérdidas, Poya y fondo) sale de `round_archive`. En el celular que archivó, su entrada local se reemplaza por la de la nube (gana la nube) y conserva su id.
- (Historial en la nube) **Jugador que este celular no tiene** (por ejemplo, borrado del grupo): sus montos quedan con el id `sb:<uuid>`, el mismo que le daría `loadPlayerSnapshot`, y su nombre viaja en `playersSnap`. **No** se da de alta de nuevo, para no revivir fichas borradas. Si sigue en el grupo, `loadPlayerSnapshot` ya lo creó.
- (Historial en la nube) **Ids en la copia del día:** se traducen todos los textos que son un id local del celular que archivó (`snapshot.ids`) o un `sb:<uuid>`, ya sean claves, valores, listas o mitades de una clave `a|b`. Las claves con `stablePid` (`profile_id`) no se tocan porque ya son iguales en todos los aparatos. Si un invitado sin perfil tuvo de `stablePid` su id local, su clave de duelo podría no coincidir en el **detalle del día** de otro celular. No afecta los montos guardados. El campo se busca por nombre en el celular que baja la ronda. La mesa (`teeMap`) no se traduce: el WHS usa `tees`, que viaja completo.
- (Historial en la nube) **Peso:** cada celular guarda ahora la copia del día de todas las rondas del grupo. Para que ocupe menos, se le quitan los campos de trabajo de la sincronización (`_sb*`, `_stBase`, `_puttsBase`, `poyaLive`). La descarga es completa (sin `p_since`) y solo se hace al entrar al grupo, cuando cambia el número de cerradas y al archivar. Si un grupo junta cientos de rondas, conviene usar `p_since`.
- (Historial en la nube) **Migración con una ronda cerrada en la base:** la regla 3 del FLUJO pide enseñar toda migración cuando ya hay rondas cerradas. Esta solo agrega una función y la ronda cerrada es de los usuarios de prueba, así que la apliqué como pedía la instrucción del historial ("detente antes de cualquier cambio que no sea solo agregar").
- (Historial en la nube) La prueba de la función como **observador** se hizo con `npm test` y revisando la lógica (`v_full := is_group_member(...)`, que es falso para el observador). Para probarla en la base había que volver observador a un usuario de prueba con permisos de servicio, y ese paso quedó bloqueado. Beto (jugador) y alguien de fuera sí se probaron en la base.
- (Partida rápida) La partida rápida **siempre se guarda en un grupo**, como en 18 EDGE: el asistente ofrece los grupos que ya tienen a todos los elegidos (primero el que tiene exactamente a esos) o "Grupo nuevo" con nombre por omisión hecho de los usuarios.
- (Partida rápida) Solo salen amigos **aceptados**. Solo se configura la **Poya**; individuales, parejas y juegos quedan apagados y se prenden en Más › Apuestas como siempre.
- (Partida rápida) Quien la crea queda como **capturista de todos** (igual que el selector de "quién juega"). No se reusa un grupo cuya jugada ya tiene scores.
- (Partida rápida) **Campos** en la barra principal ahora es la lista de campos (como Golf Caddy). La edición del campo (par, ventajas, salidas) sigue en la jugada, en Más › Campo. El GPS desde Campos solo agrega el campo a la lista.
- (Partida rápida) Para que el amigo vea el grupo nuevo sin recargar, la app revisa `group_members` cada 20 s (en el E2E tardó 20.5 s). No hizo falta migración: las reglas actuales ya dejan que un miembro agregue jugadores aprobados.
- (9 hoyos) **Handicap:** se usan los golpes de siempre (ventaja de 18 hoyos) en los 9 hoyos que se juegan. Con HJ 10 en los hoyos 1–9 de El Bosque son 5 golpes (≈ la mitad), igual que si en 18 EDGE solo se jugara una vuelta. Golf Caddy hace lo mismo. No se usa el "medio índice" del WHS.
- (9 hoyos) **Individuales y parejas:** la vuelta jugada es la "1a vuelta" del orden de juego y se paga a `u1`. No hay 2a, Medal, Match de presiones ni doble o nada. Es la fórmula de 18 EDGE cuando solo se completa la 1a vuelta ("solo 1a completa: frontSum·u1"); no hay fórmula nueva.
- (9 hoyos) **Poya:** una sola bolsa, como en Golf Caddy, que obliga "total" en 9 hoyos. Junta los % de 1a, 2a y Medal más los oyeses de los par 3 que no se juegan. La gana el mejor neto de los 9 con el tope de la 1a vuelta. Los oyeses son los par 3 de esa vuelta; el invitado paga solo esos. MP: el peor neto de los 9. Así lo que se reparte es igual a lo que entra, como en 18.
- (9 hoyos) **Castigo:** pierde los hoyos que le faltan de su vuelta; la vuelta que no se juega no cuenta. **Stableford y Best Ball** se pagan al terminar los 9 hoyos. **WHS:** las rondas de 9 hoyos no cuentan para el índice (igual que en 18 EDGE).
- (9 hoyos) "9 o 18" y la vuelta se eligen antes del primer score: en Apuestas o en el paso 1 de la partida rápida. Con scores ya no se pueden cambiar.
- (9 hoyos) Al entrar a un grupo, la app trae en ese momento la configuración del día (`round_state`), sin esperar el refresco de 15 s. Sin esto, otro celular veía unos segundos la ronda como de 18 hoyos.
- (Resumen) El resumen sale solo **una vez por jugada y por celular** cuando todos terminaron (también a los que no tocaron el último "Terminar"), y en cualquier pestaña de la jugada. Después se abre con "🏁 Ver resumen". Posición por **neto** contra par. El $ es el de `archiveTotals()`: lo mismo que se guarda al archivar.
- (Resumen) **Reabrir** (como Golf Caddy: desde el resumen) quita "terminado" a todos. Solo lo puede hacer quien abrió la jugada o el administrador, y **solo mientras no esté archivada**. Una ronda archivada no se reabre, para que su dinero no cambie (regla 🛑). El "Reabrir" por jugador del administrador sigue igual.
- (Resumen) Si falta repartir parte de la Poya (oyeses o premios sin ganador), el resumen lo dice en rojo.
- (Resumen) **Arreglo de sincronización:** `rounds.cfg` se guardaba completo y, si dos celulares escribían a la vez, ganaba el último. Con dos jugadores tocando "Terminar" juntos, uno quedaba sin terminar. Ahora la escritura es condicional (`updated_at` igual al leído). Si otro escribió en medio, se vuelve a leer y a mezclar (máx. 4 intentos). Sin base nueva. Afecta todo lo que viaja en `rounds.cfg` (casillas, responsables, montos, oyeses de la Poya, terminado, DQ, salidas).
- (Resumen) Las ventanas de solo lectura (`data-live`, hoy solo el resumen) ya no pausan el refresco automático. Antes, con el resumen abierto, el celular dejaba de recibir cambios (Beto tardó 55 s en ver la jugada reabierta).
- (Shotgun) **Vueltas y dinero:** en shotgun `cfg.start` queda en 1, así que la 1a vuelta es la de los hoyos 1–9 y la 2a la de los 10–18 **para todos**, sin importar de qué hoyo salga cada foursome. Así individuales, parejas, Medal y Poya usan las mismas fórmulas de siempre y un duelo entre foursomes distintos se compara hoyo por hoyo igual. Es lo más cercano a 18 EDGE (no hay fórmula nueva). Los skins también se cuentan en orden 1→18.
- (Shotgun) Lo que **sí** sigue el orden de cada foursome (del hoyo de salida, del 18 pasa al 1): la racha de birdies (rayas automáticas), los hoyos que pierde un Castigo y la navegación de Scores.
- (Shotgun) Cada foursome sale de un hoyo **distinto** (si eliges uno ya ocupado, se intercambian). Por omisión: 1, 10, 5, 14, 3, 12… para repartirlos en el campo. Los jugadores "sin foursome" no tienen hoyo propio (salen del 1).
- (Shotgun) **Sin doble o nada:** se decide "antes del último hoyo", y en shotgun cada foursome termina en un hoyo distinto. Igual que en 9 hoyos y con presiones, sale "no aplica en shotgun".
- (Shotgun) Solo en rondas de **18 hoyos**, y se elige antes del primer score (en Apuestas › Salida o en el paso 4 de la partida rápida, si hay 2 o más foursomes). Con scores, solo se puede ver. Sin cambio en la base: `cfg.shotgun` viaja en `round_state`.
- (Mapa y avance) **Avance solo:** como en Golf Caddy, cuando todo el foursome tiene score en el hoyo que tienes en pantalla, pasa al siguiente sin completar en el orden del foursome (salida del 10, shotgun o 9 hoyos). Solo se dispara cuando el hoyo **se completa** (capturado aquí o recién llegado de otro celular), no al entrar a un hoyo ya completo, y nunca con la ventana de score abierta. No cuentan los DQ ni los que se fueron. En shotgun con "Todos" no hay un orden, así que no se mueve. Se apaga en Ajustes › Scores (solo en ese celular).
- (Mapa y avance) El paso al siguiente hoyo **al guardar** (18 EDGE: cuando ya no queda nadie que este celular lleve) ahora sigue el orden de juego. Antes era `hoyo + 1`: saliendo del 10, en el 18 se quedaba atorado y en el 9 brincaba al 10, que ya se había jugado. Lo demás de ese paso no cambia (sigue sin esperar a los jugadores que llevan otros celulares).
- (Mapa y avance) Al **entrar a Scores** (desde otra pestaña o grupo), al cambiar de foursome o al empezar una jugada nueva, la pantalla abre en el hoyo actual: el primero en que le falta score a alguien que este celular lleva. Si no lleva a nadie de ese foursome, el primero que el foursome no ha completado. Antes abría donde se había quedado (al empezar, en el 1 aunque la salida fuera del 10). Si navegas a mano, se respeta mientras sigas en Scores.
- (Mapa y avance) **Mapa de hoyos:** a diferencia de Golf Caddy, se puede abrir cualquier hoyo (18 EDGE ya lo permite con "Ir al hoyo"), y no trae su botón "Finalizar", que en realidad borraba la partida.
- (Roles) **Los roles del grupo solo cuentan para administrar a la gente del grupo** (quién promueve, quién saca, foto del grupo). No dan poderes de dinero: DQ, corrección de handicap, Emergencia/Castigo y archivar siguen siendo del admin de la app o de quien abrió la jugada, como en 18 EDGE.
- (Roles) **Sacar no borra la fila:** queda como "sacado" (`status = removed`) para que no vuelva solo con el link ni lo vuelva a meter la sincronización de otro celular. El dueño o un admin lo pueden "volver a meter". Sus rondas archivadas, su dinero y su ficha en el grupo no cambian; solo deja de ver el grupo.
- (Roles) **Salir del grupo** sí deja volver con el link. Si sale el dueño, el grupo pasa al **admin** más antiguo y, si no hay, al miembro más antiguo (Golf Caddy lo pasa al miembro más antiguo sin ver si es admin). Si no queda nadie, el siguiente que entre queda de dueño. El grupo **nunca se borra** (Golf Caddy lo borraba al quedar vacío; aquí tiene rondas y dinero).
- (Roles) Agregué **"Pasarle el grupo"** (el dueño se lo pasa a otro y queda de admin). Golf Caddy pide "transferir la propiedad" antes de sacar al dueño pero no tenía cómo hacerlo.
- (Roles) No traje **"Eliminar grupo"** de Golf Caddy: borraría rondas archivadas y dinero.
- (Roles) El **admin de la app** (Paco) puede todo lo del dueño en cualquier grupo y no se le puede sacar. Un **observador** puede estar en el grupo y salir, pero no administra ni puede ser admin o dueño.
- (Roles) Dueño inicial de los grupos que ya existían: quien lo creó (si no es miembro, el miembro más antiguo).
- (Roles) **Segunda migración aplicada sin enseñártela antes** (`20261221010000_roles_grupo_lista.sql`): la prueba E2E encontró que `group_member_list` fallaba porque `profiles.username` es `citext`. Solo convierte ese dato a texto dentro de la función que ya habías aprobado; no cambia datos ni permisos.
- (Roles) Si a alguien lo sacan y ese era su único grupo, o su jugada tiene scores sin subir, la copia de su celular se queda hasta la siguiente limpieza normal; ya no puede ver ni subir nada del grupo.
- (Perfil de amigo) **Solo lo ven los amigos aceptados** (y el admin de la app). Una solicitud pendiente o alguien que solo sale en la búsqueda no tiene perfil; en Golf Caddy se abría desde la lista de amigos.
- (Perfil de amigo) **Se enseña solo lo de golf:** foto, nombre, usuario, índice, si es observador, desde cuándo son amigos, grupos en común y sus rondas archivadas (fecha, campo, golpes, vs par, putts). **No** se enseña su dinero, sus units, su correo, teléfono o nacimiento, ni el nombre de grupos donde tú no estás. Sus rondas sí incluyen las de grupos donde tú no estás (sin decir el grupo), como el historial de Golf Caddy.
- (Perfil de amigo) "Index" y "Attest" de Golf Caddy eran números fijos. Aquí sale el **índice real** del perfil y, en lugar de "Attest", números calculados de sus rondas: rondas, promedio, mejor ronda y putts por ronda. Promedio, mejor ronda y putts cuentan **solo rondas de 18 hoyos completas** (no se mezclan con las de 9).

## Fase 0 — 2026-12-18

**Qué cambió**
- `npm test` (`node --test` + jsdom) con 55 pruebas en `tests/`: WHS y handicap de juego, rayas de premio, individuales, parejas y fivesomes, Poya, juegos.
- `README.md` con cómo correrlas. Sin cambios en `index.html`.

**Cómo se probó**
- Las 55 pasan contra el código actual.
- Prueba de mutación: quitar `match·u3` de los duelos y el `× par 3` del costo del invitado rompe 4 pruebas; al restaurar vuelven a pasar.

**Casos cubiertos (de `18EDGE-calculos.md`)**
- WHS: CH 16 / PH 13 (80%), índice inverso 12.4, diferencial 14.3, Regla 5.2 (3 rondas → 10.0), soft cap 13.5, golpes por hoyo (incluye plus).
- Rayas: racha 1+2+3 = 6, hoyo en uno/albatros/águila, racha saliendo por el 10, manuales.
- Individuales: Juan vs Pedro +$40 (rayas 100%), +$80 (rayas 80%), +$40 y +$100 (presiones 100% y 80%), tabla de `pressRun`, máximos 5/8, ventaja automática/manual/ajuste, doble o nada (empate, doble, nada), DQ.
- Parejas: altas/bajas, dinero ±$60, ventaja al de mayor HJ, oyes de parejas, presiones T=3, fivesomes en `archiveTotals`.
- Poya: $5,400, $333.33 con tope −3, sin tope, oyeses (incluye invitado), MP, tope de handicap.
- Juegos: Skins +$400 y acumulado, Stableford +$300/−$100, Best Ball Match y Medal.

**Pendientes**
- Ninguno de la fase. Los riesgos A–G de `18EDGE-calculos.md` no se fijaron como prueba porque las Fases 2–3 los corrigen a propósito.

## Fase 1 — 2026-12-19

**Qué cambió**
- Migración `20261218010000_fase1_grupos.sql` (aplicada): `is_group_member` revisa `group_members`; nuevas `can_view_group` / `can_view_round` para lecturas; políticas de select de grupos, miembros, jugadores, rondas, scores, apuestas y resultados sin el "observador ve todo".
- Trigger `rounds_privileged_cfg`: DQ y chOverride solo admin; Emergencia/Castigo (`cfg.exit`) solo admin o quien abrió la jugada.
- App: el observador también se auto-une por link; "Cerrar/Reabrir periodo" solo admin.

**Cómo se probó**
- Prueba e2e contra la Supabase nueva con 4 usuarios temporales (2 jugadores en 2 grupos, admin, observador): 36/36 OK. Cubre crear grupo, link de WhatsApp, alta de invitado, jugada, scores, Poya, apuestas, DQ/Emergencia, archivar (`close_round`) y Totales. Usuarios y datos borrados al final (0 perfiles, 0 grupos).
- `npm test`: 55/55.

**Pendientes**
- Probarlo en la app con cuentas reales cuando Sebastian se registre (y promoverlo a admin).

## Fase 2 — 2026-12-19

**Qué cambió**
- Migraciones `20261219000000_fase2_nube`, `20261219010000_membresia_upsert` y `20261219020000_observador_poya` (aplicadas): tablas `round_state` y `group_state` (RLS: solo miembros que juegan y el admin; Realtime), guardia de periodos, `observer_open_rounds()`, política de UPDATE para el upsert de membresía (quita los 403 de la consola) y helper `round_status_of`.
- `nube.js`: mezcla por campo de 3 vías. Viajan sistema/umbrales/80%/salida/PCC/mesa de la ronda, doble o nada, parejas (montos y oyeses), fivesomes, juegos, rayas manuales, drinks, ajuste acumulado + historial, fondo (aportación, quién aporta, movimientos) y periodos. Se dispara después de cada sync, de cada recarga, por Realtime y cada 15 s.
- `index.html`: signo del ajuste corregido; historial de ajustes por grupo (`adjHist`).

**Cómo se probó**
- `npm test`: 63/63 (8 nuevas: mezcla, ida y vuelta entre dos celulares con ids distintos y mismo dinero, grupo, signo del ajuste).
- E2E en dos navegadores aislados con dos usuarios del mismo grupo (servidor local con la rama y la Supabase real): Ana cambió Presiones/80%/montos/Skins → Beto lo vio en ~3 s sin recargar, con el mismo dinero (individuales −300/+300, juegos −1400/+1400). Cambios simultáneos (Beto: monto de Skins; Ana: Stableford + drink) → los dos sobrevivieron en ambos. Fondo cambiado por Beto → Ana lo vio.
- Prueba de RLS repetida: 41/41 (observador sin `round_state`, sin cfg con apuestas, con Poya en vivo). Usuarios y datos de prueba borrados.

**Pendientes**
- Fase 3: historial y totales completos en la nube.

## Fase 3 — 2026-12-19

**Qué cambió**
- Total al archivar = individuales + parejas + fivesomes + Poya + **juegos**; el desglose por jugador (incluye ganancias/pérdidas brutas, premio y entrada de Poya y fondo) y una copia del día (config, campo, mesas, jugadores) se guardan en `round_archive` (migración `20261219030000_fase3_archivo`, función `save_round_archive`).
- Antes de archivar, la app recarga de la nube para que el total salga de los datos compartidos.
- Poya por orden de salida; texto de Presiones (5 en individuales, 8 en parejas); campo por id (viaja completo en `round_state` y `course_id` se usa al armar desde la nube); sesión en `localStorage`; service worker `sw.js` (primero la red, sin red lo guardado).
- `_emptyCloudCurrent` y `nube.ensureShape`: la jugada siempre trae los campos de Parejas.

**Cómo se probó**
- `npm test`: 70/70 (7 nuevas: juegos en el total y cuadre, detalle, Poya por el 10, texto, campo por id, campo distinto, jugada sin campos de Parejas).
- E2E en navegador con 4 jugadores de prueba, Individuales + Parejas + Poya + Skins + Stableford + Best Ball: tras recargar, la sesión siguió abierta, el service worker controlaba la página y parejas/juegos volvieron de la nube; al archivar, `round_results` quedó idéntico a la pantalla (Ana +1320 con +500 de juegos; cuadre 0) y `round_archive` guardó desglose y copia. Datos y usuarios borrados.

**Pendientes**
- Recalcular en el servidor (ver decisiones).

## Fase 4 — 2026-12-19

**Qué cambió**
- Migración `20261219040000_fase4_golfcaddie` (solo agrega): teléfono, nacimiento y foto en `profiles`; foto en `groups`; tabla `friendships` con funciones `search_people`, `friend_request/respond/cancel`, `my_friends` (nunca devuelven correo); bucket `fotos` con políticas; `hole_scores.putts` con candado (≤ golpes); `courses.holes/nines` y `course_combo()`; `my_round_history()`.
- `caddie.js` (nuevo): combinaciones de 27 hoyos, simbología, OUT/IN/TOT, leaderboard con empates, putts y las llamadas de amigos, fotos e historial. `nube.js` sincroniza los putts.
- En la app actual: teléfono y nacimiento en el registro; putts en la captura del score; en Tarjetas, 🏅 Leaderboard (bruto/neto) y 📋 Tarjeta con simbología y putts; tarjeta de campos de 27 hoyos en ⛳ Campo; pestañas nuevas 🤝 Amigos (perfil, foto, foto del grupo, búsqueda y solicitudes) y 📜 Historial.

**Cómo se probó**
- `npm test`: 83/83 (13 nuevas: 27 hoyos igual que la función SQL, simbología, totales, leaderboard con empates y neto, putts recortados en el modal, putts sin efecto en el dinero, registro, mezcla de putts).
- E2E en la base con 5 usuarios temporales (alta pública, observador y pendiente): 54/54 (registro, privacidad del perfil, amigos, fotos y permisos, putts y candados, historial).
- Dos navegadores: los putts de Ana llegan a Beto y al revés; Beto no puede cambiar los de Ana; amistad pedida y aceptada desde la pantalla; leaderboard correcto. Todo borrado al final.

**Pendientes**
- El diseño de estas pantallas es el de 18 EDGE: el de Golf Caddy va en la Fase 5.

## Fase 6 — 2026-12-19 (adelantada, antes de la Fase 5)

**Qué cambió**
- `docs/PARA-FLUTTER.md` para el equipo de la app nativa:
  - conexión y registro;
  - roles;
  - las 14 tablas con quién lee y quién escribe;
  - claves de `round_state` y `group_state` con su regla de mezcla;
  - funciones (RPC) y reglas que hace cumplir el servidor;
  - Realtime, Storage y el flujo de una jugada;
  - dónde está la especificación del dinero.
- No hay `engine/`: la especificación del dinero son `18EDGE-calculos.md` y las 83 pruebas de `tests/`, con la tabla función → prueba.

**Cómo se probó**
- El inventario de tablas, funciones, triggers, políticas y Realtime se sacó de la base en vivo, no de memoria. Los permisos de `group_members` y `players` se corrigieron contra `pg_policies`.

**Pendientes**
- Actualizarlo al cerrar la Fase 5 si el rediseño cambia nombres de funciones o pantallas.

## Fase 5 — 2026-12-19

**Qué cambió**
- Nombre **Golf Caddie** en todo: título, `manifest.json`, `instalar.html`, íconos y textos (solo queda "motor de apuestas de 18 EDGE" en Acerca de).
- Paleta de Golf Caddy en variables CSS (verde oscuro `#0A2824`, verde `#158606`, lima `#CBFE48`, fondo `#EFF0ED`), tema claro siempre.
- Barra de abajo de 5 con botón central (Campos); las 14 pestañas de 18 EDGE quedan en sub-pestañas o en "Más" (mapa en `docs/MAPA-PANTALLAS.md`). La app abre en **Inicio** (saludo, seguir en la jugada, mis grupos, últimas partidas). **Ajustes** nueva (cuenta, instalar, acerca de).
- Rediseño sin tocar la lógica ni los ids: login y registro en dos pasos; barra de la jugada en verde; Scores con el hoyo en grande y una burbuja por jugador con el color de su score; captura con botones grandes; Poya con la bolsa arriba; botones de modo como pastillas.
- Tocar un grupo en Inicio entra directo a él.

**Cómo se probó**
- `npm test`: 83/83 después de cada paso.
- Todas las pantallas revisadas a 375 px con un usuario de prueba en un grupo de 4: ninguna se sale de lado.

**Pendientes**
- Ninguno de la fase. La Fase 4 dejó anotado lo del foursome en el segundo celular; no se tocó (es lógica).

## Fase 6 (cierre) — 2026-12-19

**Qué cambió**
- `docs/PARA-FLUTTER.md` revisada otra vez contra la base en vivo, ya con la Fase 5 terminada:
  - las 14 tablas y las 5 de Realtime coinciden;
  - se agregaron las 7 funciones internas que faltaban (ayudantes de políticas y triggers);
  - la Fase 5 no cambió la base ni los nombres de funciones; solo se agregó la sección de diseño (10b).
- Producción verificada: la página y sus archivos responden 200 y la versión publicada es la de la Fase 5.

**Cómo se probó**
- `npm test`: 83/83.

## Partida de prueba en El Bosque — 2026-12-19

**Qué se hizo**
- Partida completa en producción con 4 usuarios de prueba, cada uno en su navegador: armar la jugada, Individuales + Parejas + Poya a $20/$500, captura de 18 hoyos con putts y oyeses, "Terminar jugada" de los 4 y archivar.
- Resultado: Caro +$2,180, Ana +$640, Beto −$1,060, Dani −$1,760; cuadre $0 en los 4 celulares y en `round_results`.

**Qué se corrigió**
- Sin grupos de Paco precargados.
- Contador de rondas archivadas con la nube (Inicio, Grupos, selector de grupo y barra de la jugada).
- `npm test`: 86/86 (3 nuevas en `tests/grupos.test.js`).

## Resumen general — 2026-12-19

- **Fase 0:** red de pruebas del dinero (`npm test`, hoy 83 casos) contra `index.html` sin tocar la lógica.
- **Fase 1:** cada quien ve solo sus grupos; el admin ve todos; DQ, Emergencia, Castigo y cierre de periodo con candado en el servidor.
- **Fase 2:** todo a la nube y en vivo: config del día, duelos, ajuste de ventajas, parejas, fivesomes, juegos, rayas manuales, drinks, fondo y periodos (`round_state` y `group_state`, mezcla por campo).
- **Fase 3:** el total archivado incluye los juegos, con desglose y copia del día (`round_archive`). Se corrigieron la Poya saliendo por el 10, el texto de Presiones, el campo por id y la sesión; se agregó el service worker.
- **Fase 4:** funciones de Golf Caddy: amigos (sin exponer correo), fotos, teléfono y nacimiento, putts, leaderboard, tarjeta con simbología, 27 hoyos e historial.
- **Fase 5:** diseño de Golf Caddy (nombre, paleta, barra de 5 con "Más" en la jugada, abre en Inicio, tema claro).
- **Fase 6:** guía para Flutter (`docs/PARA-FLUTTER.md`), revisada contra la base en vivo al final.
- **Todas las fases del flujo están terminadas y en producción.**
- **Pendientes de Sebastian:**
  - registrarse para que lo haga admin;
  - `GOLFCORE_KEY` en Vercel;
  - llave de Resend;
  - revocar la llave de Google Cloud que trae el código de Golf Caddy.

## Historial en la nube — 2026-12-20 (rama `historial-nube`)

**Qué cambió**
- Migración `20261220000000_historial_nube.sql` (aplicada; solo agrega): `group_history(p_group_id, p_since)` (`SECURITY DEFINER`). Devuelve las rondas cerradas con `totals` (`round_results`), `players`, `results` y `snapshot` (`round_archive`). El observador recibe `results` y `snapshot` en null. Las rondas sin `round_archive` salen solo con sus totales.
- Al archivar:
  - el cálculo del ajuste pasó a `adjLogOf()` y viaja en `snapshot.adjLog`;
  - `detail.played` va por jugador;
  - la entrada local lleva `cloudId` (= `round_id`) y ese mismo id.
- `historial.js` (nuevo): traduce los ids de la copia del día a los de este celular y mezcla por `cloudId`. Gana la nube, sin duplicados. Lo local sin red se queda marcado como "solo en este celular" (en Estadísticas y en el detalle del día). Ordena por fecha. Se refresca al entrar al grupo, cuando cambia el conteo de cerradas, cuando este celular ve que otro cerró la jugada en curso y al archivar. Lo derivado (Poya histórica, Estadísticas, WHS, invitados, ajustes, "última salida", grupo vacío) sale de `g.history` sin cambios.

**Cómo se probó**
- `npm test`: 94/94 (8 nuevas en `tests/historial.test.js`):
  - dos celulares con ids distintos: mismo dinero, misma Poya histórica, mismo `whsReplay` y mismo `guestPlayed`;
  - el detalle del día se recalcula igual en el otro celular;
  - se guardan `adjLog`, `played` y `cloudId`;
  - mezcla sin duplicados, con lo local conservado y lo viejo sin `round_archive` con su total;
  - jugador ausente;
  - juegos en el total y cuadre 0;
  - el observador no recibe desglose;
  - traductor.
- Prueba de mutación: si se quita la traducción de ids, fallan 3 pruebas.
- Prueba de la función en la base (dentro de una transacción que se deshace): Beto recibe la ronda con desglose y copia; alguien fuera del grupo no recibe nada; `anon` no puede ejecutarla.
- E2E con los 4 usuarios de prueba (servidor local con la rama y la Supabase real, Playwright con 4 navegadores aislados):
  - Beto, que no archivó, ve la ronda del 2026-12-19 en Estadísticas, en la Poya histórica y en el detalle del día: Caro +$2,180, Ana +$640, Beto −$1,060, Dani −$1,760. "Repetir los jugadores de la última jugada" también sale de la nube.
  - Ana archivó una ronda corta con Skins: Caro la vio en 12.7 s sin recargar, con los mismos montos (Caro +$600, los demás −$200; todo de juegos; cuadre 0). En `round_archive`, `amount` = juegos y `played` = true.
  - Con el `localStorage` de Dani borrado, al volver a entrar recuperó las 2 rondas en ~1 s.
- Datos: quedan 2 rondas cerradas del grupo de prueba (2026-12-19 y 2026-12-20). No quedan jugadas abiertas. Los usuarios de prueba se conservan.

**Pendientes**
- Merge a `main` cuando Sebastian diga "súbelo".


## Partida rápida con amigos — 2026-12-21 (rama `partida-rapida`)

**Qué cambió**
- ⛳ **Campos** (botón central) es la lista de campos con buscador. Cada campo tiene "Jugar ›", que abre un asistente de 5 pasos:
  1. salida (hoyo 1 o 10);
  2. jugadores (yo + amigos aceptados);
  3. Poya (sí/no y entrada);
  4. foursomes (se arman solos: hasta 6 = uno; más = grupos de 3–4 parejos; se pueden mover a mano, máximo 6);
  5. grupo (uno existente con esos jugadores, o uno nuevo).
- Al crear: se arma la jugada (campo, fecha de hoy, quién juega, foursomes, salida y Poya) y la app entra directo a Scores.
- `caddie.js`: `autoFoursomes`, `groupsContaining`, `groupSize`, `groupMembers`.
- `index.html`: `vCampos`, `quickPlayerFor`, `applyQuickMatch`, `showQuickMatch` y `checkNewGroups` (avisa "Te agregaron a …" y carga el grupo nuevo).

**Cómo se probó**
- `npm test`: 99/99 (5 nuevas en `tests/partida-rapida.test.js`):
  - tamaños de foursomes;
  - grupos que contienen a los elegidos;
  - grupo nuevo con salida 10 y Poya de $300 → bolsa $900;
  - reusar un grupo sin perder su jugada en la nube;
  - errores: grupo con scores, menos de 2 personas, campo que no existe.
- E2E (servidor local + Supabase real, Playwright):
  - Ana buscó "bosque" y armó la partida con Beto y Caro, salida 10 y Poya $200, en un grupo nuevo. Quedó en Scores con los 3 jugadores y la jugada en la nube.
  - Beto, parado en Inicio y sin recargar, recibió el aviso a los 20.5 s y vio la misma jugada.
- Datos de prueba que quedan: amistades Ana–Beto y Ana–Caro; grupos "Partida rápida E2E" y "Partida rápida E2E 2" con su jugada abierta (sin scores). No se borraron porque borrar no es "solo agregar".

## Ronda de 9 hoyos — 2026-12-21 (rama `ronda-9-hoyos`)

**Qué cambió**
- `cfg.holes = 9` (sin la clave = 18). La salida dice qué vuelta se juega: 1 → hoyos 1–9, 10 → hoyos 10–18. Viaja en `round_state` (`nube.js`, `CFG_KEYS`); si la nube no la trae, la ronda es de 18. Al empezar una jugada nueva vuelve a 18.
- `index.html`:
  - ayudantes `isNine`, `nHoles`, `playHoles`;
  - Terminar (`holesDone`) cuenta los 9 hoyos;
  - Scores: la navegación y "Ir al hoyo" se quedan en la vuelta y el Avance tiene una sola columna;
  - Tarjetas: `headerRow`/`rowSub`/`scoreRow` muestran solo la vuelta y su total;
  - Resumen y "¿Por qué gana o pierde?": sin 2a, Medal ni doble o nada;
  - Poya: una sola bolsa; juegos: Stableford y Best Ball con 9 hoyos;
  - Castigo: solo en la vuelta jugada;
  - selector "Hoyos" en Apuestas y en el paso 1 de la partida rápida;
  - el historial muestra "9 hoyos (10 al 18)".
- Las rondas de 18 no cambian: las mismas 99 pruebas de antes pasan igual.

**Cómo se probó**
- `npm test`: 107/107 (8 nuevas en `tests/nueve-hoyos.test.js`):
  - individuales del 1 al 9 (+$80) y del 10 al 18 (−$60), con los mismos números del ejemplo 4.4;
  - Castigo;
  - Poya del 1 al 9 y del 10 al 18 (bolsa $4,000, oyeses de 2 par 3, cuadre 0, MP);
  - Stableford y Best Ball;
  - Terminar, Tarjeta y "Ir al hoyo";
  - partida rápida de 9 hoyos y el viaje de `cfg.holes`.
- Prueba de mutación: si se quitan el arreglo del Castigo o la bolsa única, fallan 3 pruebas.
- E2E (servidor local + Supabase real), en "Partida rápida E2E", 9 hoyos del 10 al 18, Poya $200:
  - Ana capturó los 9 hoyos de los 3.
  - Beto vio la misma ronda de 9 en 3.1 s, con el mismo dinero: individuales Ana +$220, Beto −$80, Caro −$140; Poya: bolsa $600 repartida completa (Ana +$340, Beto −$200, Caro −$140).
  - Ana archivó; Beto la recibió en su historial en 10.5 s: Ana +$560, Beto −$280, Caro −$280, cuadre 0, copia con `holes: 9`. La jugada siguiente quedó de 18 hoyos.
- Datos de prueba: "Partida rápida E2E" ahora tiene 1 ronda cerrada de 9 hoyos (2026-12-21).

## Resumen al terminar + Reabrir — 2026-12-21 (rama `resumen-reabrir`)

**Qué cambió**
- `index.html`:
  - `roundSummary()`: posición por neto, golpes por vuelta, neto, putts, $ del día (`archiveTotals`), premios de la Poya y lo que falta repartir;
  - `showRoundSummary()`: ventana "🏁 Resumen de la jugada" con Ver detalle, 🔓 Reabrir jugada y Cerrar;
  - `maybeAutoSummary()`: sale sola al terminar todos, se cierra sola si alguien reabre y vuelve a salir al terminar otra vez;
  - `canReopenRound()` y `reopenRound()`;
  - botones "🏁 Ver resumen" y "🔓 Reabrir jugada" en la tarjeta "Terminar jugada" (el observador ve "Ver resumen" en su tabla, sin dinero ni Reabrir).
- `supabase.js`:
  - `_writePlayingIds` escribe `rounds.cfg` solo si nadie escribió en medio; si alguien escribió, vuelve a mezclar;
  - `_overlayOpen` no cuenta las ventanas `data-live`.

**Cómo se probó**
- `npm test`: 112/112 (5 nuevas en `tests/resumen.test.js`):
  - posiciones, vueltas y el mismo $ que se archiva (cuadre 0);
  - 9 hoyos;
  - sale una vez, Reabrir, vuelve a salir y se cierra solo;
  - lo que falta repartir;
  - observador sin dinero ni Reabrir.
- E2E (servidor local + Supabase real), en "Partida rápida E2E 2", 9 hoyos:
  - Ana terminó lo suyo y todavía no salió el resumen (faltaba Beto, que lleva su score en su celular).
  - Beto terminó y le salió al momento; a Ana le salió solo en 2.4 s, con el mismo resumen.
  - Beto no ve "Reabrir"; Ana sí.
- Carrera, 3 vueltas: Ana reabre y Beto lo ve en 2.5–3.1 s; el resumen se cierra solo. Los dos tocan "Terminar" en el mismo instante: los dos ven todo terminado en 4.6 s, la nube queda con 3/3 y el resumen sale solo en los dos.
- Prueba de mutación: con la escritura condicional apagada, la misma carrera deja 1/3 en la nube y a nadie le sale el resumen.
- Datos de prueba: la jugada de "Partida rápida E2E 2" quedó de 9 hoyos, con scores y terminada (abierta, sin archivar).

## Salida shotgun por foursome — 2026-12-21 (rama `salida-shotgun`)

**Qué cambió**
- `cfg.shotgun = { foursome: hoyo }` (sin la clave = salida normal). Viaja en `round_state` (`nube.js`, `CFG_KEYS`); si la nube no la trae, se quita. Al empezar una jugada nueva se quita.
- `index.html`:
  - `isShotgun()`, `sgStarts()` (completa a los foursomes sin hoyo con el primero libre de `SG_PREF`), `startOfGrp(g)` y `startOfPid(pid)`;
  - `holeOrder(start)` acepta cualquier hoyo (para 1 y 10 da lo mismo que antes);
  - racha de birdies (`autoBonusAt`, `autoBonusTag`, `recalcUnits`) y Castigo en `duelCalc` con el orden de cada jugador;
  - doble o nada apagado en shotgun;
  - Apuestas › Salida: opción "Shotgun" y un selector de hoyo por foursome;
  - Scores: entra en el hoyo de salida del foursome elegido, ◀ ▶ dan la vuelta (18 ↔ 1) y el encabezado dice "shotgun: foursome 2 sale del 5";
  - partida rápida, paso 4: "Todos del mismo hoyo / Shotgun" y el hoyo de cada foursome. `applyQuickMatch` rechaza dos foursomes en el mismo hoyo.

**Cómo se probó**
- `npm test`: 121/121 (9 nuevas en `tests/shotgun.test.js`):
  - orden de hoyos;
  - hoyos por omisión sin repetir;
  - racha 18 → 1;
  - mismo dinero que saliendo del 1;
  - Castigo en el orden del foursome;
  - sin doble o nada (sin NaN);
  - partida rápida;
  - `cfg.shotgun` en la nube;
  - navegación de Scores.
- Prueba de mutación: con el orden de siempre en el Castigo, en la racha o con doble o nada prendido, falla una prueba cada vez.
- E2E (servidor local + Supabase real), grupo nuevo "Shotgun E2E", 18 hoyos:
  - Ana armó la partida con el asistente: Ana y Caro foursome 1 (sale del 1), Beto foursome 2 (sale del 5).
  - Beto la recibió en 13.3 s; su Scores abrió en el hoyo 5 y ▶ desde el 18 lo llevó al 1.
  - Cada celular capturó a los suyos. Beto hizo birdie en el 18 y en el 1: en los dos celulares su hoyo 1 vale 2 rayas ("birdies seguidos x2").
  - Mismo dinero en los dos: individuales Ana −20, Beto +460, Caro −440; Poya Ana +20, Beto +80, Caro −100 (bolsa 600, cuadra en 0).
  - Ana archivó (`3b050210…`); Beto la tiene en su historial con totales Ana 0, Beto +540, Caro −540, y la copia guarda el shotgun. La jugada nueva sale normal.
- Datos de prueba: grupo "Shotgun E2E" (Ana, Beto, Caro) con 1 ronda cerrada.

## Mapa de hoyos + avance solo — 2026-12-21 (rama `mapa-avance`)

**Qué cambió** (solo la pantalla de Scores; ningún monto se toca)
- `index.html`:
  - `advIds`, `holeStatus`, `playOrderOf`, `nextOpenHole`, `currentHoleOf` y `sgEntryKey`;
  - en `vS()`: el avance solo, la entrada al hoyo actual (reemplaza el salto del shotgun) y el botón "🗺️ Mapa de hoyos";
  - `holeMapHtml()`: cuadrícula 1a/2a vuelta con ✓ (todo el foursome), ◐ (faltan scores), el par, el hoyo actual marcado y el de salida con "sale". Tocar un hoyo lleva a él y cierra el mapa. En 9 hoyos solo salen los 9 que se juegan;
  - al guardar un score, el paso al siguiente hoyo sigue el orden de juego;
  - Ajustes › Scores: casilla "Pasar solo al siguiente hoyo…" (`S.autoAdv`, solo local).

**Cómo se probó**
- `npm test`: 130/130 (9 nuevas en `tests/mapa-avance.test.js`):
  - estado de cada hoyo y siguiente pendiente;
  - avance al completarse;
  - no se mueve al entrar a un hoyo completo ni con la casilla apagada;
  - salida del 10 (18 → 1, en el último se queda y avisa);
  - shotgun (y "Todos" sin avance);
  - 9 hoyos;
  - avance al guardar en orden;
  - el mapa;
  - la entrada al hoyo actual (nunca con la ventana abierta).
- Prueba de mutación: si avanza al entrar a un hoyo completo, con el `hoyo + 1` de antes o con avance en shotgun "Todos", falla una prueba cada vez.
- E2E (servidor local + Supabase real), "Shotgun E2E", partida rápida con salida del 10:
  - Ana y Beto abrieron Scores en el hoyo 10.
  - Ana regresó al 10 a esperar a Beto; el mapa lo marcaba a medias.
  - Beto capturó con la ventana de score y su celular pasó al 11. El de Ana pasó solo al 11 en 3.3 s, con el aviso "Hoyo 10 completo: pasas al hoyo 11".
  - Beto saltó al 18, capturó y pasó al 1.
  - Al volver a entrar, los dos abrieron en el 11.
  - El mapa de Ana: 10 ✓, 11 actual, 18 ◐; tocar el 18 la llevó ahí.
- Datos de prueba: la jugada de "Shotgun E2E" quedó abierta con 4 scores (hoyos 10 y 18), sin archivar.

## Roles en el grupo — 2026-12-21 (rama `roles-grupo`)

**Qué cambió**
- Migración `supabase/migrations/20261221000000_roles_grupo.sql`:
  - `group_members` gana `role` (`owner`/`admin`/`member`), `status` (`active`/`left`/`removed`), `status_by` y `status_at`. Un solo dueño por grupo. Las filas que ya había quedan activas; el creador de cada grupo queda de dueño;
  - solo los miembros **activos** ven y juegan el grupo (`is_group_member`, `can_view_group`, política de `groups`);
  - trigger `group_members_guard`: rol y status solo cambian con las funciones nuevas;
  - funciones `group_member_list`, `group_set_role`, `group_transfer_owner`, `group_remove_member`, `group_readmit`, `group_leave` y `group_join` (el link de WhatsApp ya entra por aquí);
  - la foto del grupo la cambian el dueño o un admin del grupo (antes, el creador).
- Migración `20261221010000_roles_grupo_lista.sql`: arreglo de `group_member_list` (`username` es `citext`; sin el cambio la lista no cargaba).
- `caddie.js`: `memberActions` (qué botones salen, mismas reglas que la base), `ROLE_LABEL` y las llamadas a las funciones; la partida rápida ya no cuenta a los que salieron o sacaron.
- `supabase.js`: `joinGroupByLink` usa `group_join`.
- `index.html`: pantalla **👥 Miembros** (`vMiembros`, pestaña `gm`), con botón en cada grupo de Grupos y en la foto del grupo de Amigos. Muestra a los del grupo con su rol, y al dueño y a los admins también los sacados y los que salieron. Si el link es de un grupo del que te sacaron, el aviso lo dice.
- `index.html`: el link de WhatsApp se atiende una sola vez aunque `refreshSession` lo pida varias veces al abrir la app (antes el aviso salía repetido, 3 veces en la prueba).

**Cómo se probó**
- `npm test`: 143/143 (13 nuevas en `tests/roles-grupo.test.js`): botones de dueño, admin, miembro, admin de la app y observador; sacados y los que salieron; partida rápida sin los inactivos; la pantalla con cada rol, las llamadas a la base, cancelar la confirmación, salir del grupo y el link atendido una sola vez.
- Prueba de mutación: si un admin puede sacar admins, si un miembro puede volver a meter, si un observador puede subir a admin o si un sacado cuenta en la partida rápida, falla una prueba cada vez. Sin el candado del link, también falla.
- E2E con sesiones reales (ana, beto, caro, dani) y el servidor local, grupo nuevo "Roles E2E" creado por Beto: 29/29.
  - En la base: un miembro no saca, no se promueve, no cambia su rol directo en la tabla ni la foto; el dueño promueve; el admin cambia la foto y saca miembros, pero no promueve, no saca al dueño ni al admin de la app.
  - Dani sacada: no ve el grupo ni la lista; el link, el alta vieja y la sincronización de Beto no la regresan.
  - Volver a meter, pasar el grupo (Beto queda admin), Caro sale y el grupo regresa a Beto (admin más antiguo); Caro vuelve con el link como miembro.
  - En la pantalla: los botones de cada quien; "Hacer admin", "Quitar admin", "Sacar" (con confirmación, pasa a "Sacados") y "Volver a meter"; Dani abre la app con el link y ve una vez "Te sacaron de este grupo…" y el grupo desaparece de su celular; Caro (miembro) solo ve "Salir del grupo", sale y el grupo se quita de su celular.
- Datos de prueba: grupo "Roles E2E" (Beto dueño; Caro salió; Ana y Dani miembros), sin rondas.

## Perfil de un amigo — 2026-12-22 (rama `perfil-amigo`)

**Qué cambió**
- Migración `supabase/migrations/20261222000000_perfil_amigo.sql` (solo agrega funciones de lectura): `friend_profile(perfil)` y `friend_round_history(perfil, límite)`, más `_friend_can_view` interna. Solo para amigos aceptados o el admin de la app.
- `caddie.js`: `profileStats` (rondas, promedio y mejor ronda de 18, putts por ronda) y las llamadas `friendProfile` y `friendHistory`.
- `index.html`: botón **Perfil** en cada amigo de 🤝 Amigos y pantalla nueva `vPerfilAmigo` (pestaña `fa`) con "← Amigos": ficha del amigo, grupos en común, 📊 Números y 📜 Sus rondas. En Golf Caddy esa pantalla enseñaba al usuario actual en vez del amigo.

**Cómo se probó**
- `npm test`: 149/149 (6 nuevas en `tests/perfil-amigo.test.js`): números con rondas de 9 y 18, empates y vacío; desde Amigos abre al amigo (no a mí) y sin dinero; sin rondas ni grupos en común; el aviso cuando la base dice que no es tu amigo; abre sin grupo elegido.
- Prueba de mutación: si el promedio mezcla rondas de 9 o si el botón Perfil no abre la ficha, fallan pruebas.
- Migración aplicada en `zgcpojdrvmirvgurugst` con tu OK (2026-12-22); rondas cerradas siguen en 4.
- E2E con sesiones reales (ana, beto, caro, dani) y el servidor local: 26/26.
  - En la base: Ana y Beto se ven los dos (sin correo, teléfono ni nacimiento); las rondas de Beto que ve Ana son las mismas de su propio historial (golpes, par y putts), sin grupo, units ni dinero. Dani, Beto↔Caro, uno mismo, una solicitud pendiente y sin sesión: no ven nada. La función interna no se puede llamar. El admin de la app sí ve a cualquiera.
  - En la pantalla: Ana ve "Perfil" en Beto y Caro, abre a Beto (índice, grupos en común, números y 4 rondas, sin dinero) y "← Amigos" regresa. Dani no tiene botón Perfil; si abre la pestaña a la fuerza, sale el aviso y nada de Beto.
- Datos de prueba: ninguno nuevo (la solicitud de Dani a Beto se canceló al final).

## Yardas por hoyo — 2026-12-22 (rama `yardas-hoyo`)

**Qué cambió** (sin migración: las yardas viajan con el campo de la jugada, en `round_state`)
- `caddie.js`: `cleanYard` (entero de 30 a 800, si no queda vacío), `yardsArr` (siempre 18) y `hasYards`.
- `nube.js`: `courseData` sube `yds` de cada mesa solo si tiene alguna; `courseKeyFor` las adopta en el otro celular sin perder el id local de la mesa. Una mesa sin yardas viaja igual que antes.
- `index.html`:
  - **Campo**: tarjeta nueva 📏 *Yardas por hoyo* con una fila por mesa (18 casillas y total). Un valor fuera de rango no se guarda y sale el aviso. El observador la ve en solo lectura (si hay yardas).
  - **Scores**: bajo el hoyo sale `· 375 yd (Blancas)` con las de **tu** mesa; en la ventana de captura, las de la mesa del jugador que estás capturando.
  - **Tarjeta**: fila *Yardas (mesa)* con total, según la mesa del jugador.
  - Solo informativas: no tocan hándicaps, apuestas ni dinero.

**Cómo se probó**
- `npm test`: 157/157 (8 nuevas en `tests/yardas.test.js`).
- Prueba de mutación: si la ventana de captura usa mi mesa en vez de la del jugador, si el otro celular no adopta las yardas o si se aceptan 1200 yd, fallan pruebas.
- E2E con sesiones reales (Ana y Beto) y el servidor local, jugada abierta de "Shotgun E2E": 18/18.
  - Ana las captura en Campo (total al teclear, 1200 rechazado con aviso); a Beto le llegan en ~1–2 s, iguales.
  - Scores: los dos ven las de Blancas en los hoyos 11 y 14; al pasar a Caro a Azules, en el celular de Beto la captura de Caro dice 405 yd (Azules) y arriba Beto sigue viendo las suyas (Blancas).
  - Tarjeta de Beto con la fila de Yardas y total; `calc()` da lo mismo con y sin yardas.
  - Con una ventana abierta (p. ej. "Ya estás en la jugada") la pantalla se actualiza al cerrarla, como el resto de la app.
- Datos de prueba: "Shotgun E2E" queda con yardas en Azules y Blancas de El Bosque; Caro quedó en Blancas por nombre (antes "Automática", que daba Blancas).

**Visto de paso (de antes, no es de esta función)**
- En Campo, regresar a un jugador a "Automática" no se queda: la nube vuelve a poner la mesa que tenía (`supabase.js`, mezcla de `teeMap` + mesa desde `teeName`).
- Un cambio de mesa hecho en los primeros ~2 s de abrir la app se puede perder con la primera bajada de la nube.
## Mesa de cada jugador entre celulares — 2026-12-22 (rama `mesa-sync`)

Dos fallas que ya venían de 18 EDGE (vistas en la E2E de yardas) y una tercera que salió al revisarlas.

**Causa**
- `supabase.js` guardaba "lo último visto de la nube" (`_sbFmt`) a veces con las claves de la nube (uuid, al subir) y a veces con los ids de este celular (al bajar). Al comparar, la llave de un jugador no coincidía y la fusión creía que el celular nunca la había visto:
  - al **bajar**, mandaba la nube: un cambio de mesa hecho justo antes de una bajada se perdía;
  - al **subir** después de una bajada, mandaba lo local: lo que este celular quitó no se borraba de la nube.
- "Automática" en Campo **borraba** la mesa del jugador. La mesa habitual (`teeName`) vive solo en cada celular, así que otro celular la volvía a subir (o calculaba al jugador con otra mesa).
- El selector de mesa en Campo comparaba el **nombre** guardado con el **id** de la mesa: siempre decía "Automática" aunque el jugador tuviera Azules.

**Qué cambió**
- `supabase.js`: `_sbFmt` se guarda siempre en claves de la nube; al bajar se traduce a ids locales solo para comparar (`E._fmtSeenLocal`: claves de `recBy` y `teeMap`, valores de `poyaHoyeses`).
- `index.html`: "Automática" se guarda como `TEE_AUTO` (`'*'`) y viaja; `whsTeeIdFor` con `'*'` usa la mesa de la ronda (ni la propia ni la habitual). El selector marca la mesa por nombre o id (`teeIs`). El historial viejo sin `tees` acepta `'*'`.
- De paso (misma causa): un **oyes de la Poya** que otro celular cambió ahora se adopta al bajar; antes el celular que no lo tocó se quedaba con el viejo y la Poya podía repartir distinto en cada celular.

**Cómo se probó**
- `npm test`: 154/154 (5 nuevas en `tests/mesa-sync.test.js`, con las funciones reales de subida y bajada de `supabase.js`, dos "celulares" y una nube falsa en memoria): selector, Automática con bajadas en medio y otro celular con mesa habitual, cambio justo antes de una bajada, `_sbFmt` en uuid, oyes cambiado en otro celular.
- Sin el arreglo de `supabase.js` fallan 3; si "Automática" vuelve a borrar o `whsTeeIdFor` ignora `'*'`, falla la de Automática.
- E2E con sesiones reales (Ana y Beto), jugada abierta de "Shotgun E2E": 13/13 (con el código de `main` falla: Beto no recibe el cambio y el selector dice "Automática"). Caro a Azules llega a Beto; Automática se queda en los dos 6 s después y al reabrir la app; un cambio justo al abrir no se pierde y llega al otro.
- Datos de prueba: Caro quedó en Blancas por nombre, como estaba.

## Selectores de Scores en Safari — 2026-12-26

- `index.html`: los selectores "Ir al hoyo" y "Foursome" salían con letra blanca sobre fondo casi blanco en el motor de Safari. Ahora no usan el estilo del sistema (`appearance:none`) y traen su propia flecha. Solo CSS.
- **Cómo se probó:** `npm test` 162/162; en Chromium y WebKit a 320, 375 y 1280 px se leen bien, no se salen y cambian de hoyo. Falta verlo en un iPhone físico.
- La cuenta de prueba `ana` dejó de ser admin de la app (ahora `player`). La base queda sin admins hasta que se registren los reales.

## Catálogo de campos automático — 2026-12-29 (rama `campos-catalogo`; EN PRODUCCIÓN)

**Qué cambió**
- Migración `20261230000000_campos_catalogo.sql` (solo agrega): columnas en `courses` (`tees`, `city`, `region`, `active`, `source_*`), tablas `course_sources` y `course_sync_runs` (solo las lee el admin) y el reloj mensual (`pg_cron`, día 1).
- Edge Function `sync-campos`: baja de GolfCore los campos de Guanajuato, Aguascalientes, Querétaro, San Luis Potosí, Jalisco y Michoacán. Máximo 8 consultas por lote, nunca pasa de lo incluido en el plan y deja 5 de reserva.
- `campos.js`: agrega el catálogo a la lista de cada celular y la tarjeta "Campos" en Admin (ocultar, permitir, aceptar o descartar cambios, agregar).
- Se quitó la búsqueda por GPS (`api/golf.js` y `vercel.json`). Crédito a GolfCore donde salen sus datos.

**Decisiones**
- El par, las ventajas y los ratings de un campo publicado no se modifican: un cambio aceptado crea una versión nueva ("Campo (2027)") y oculta la anterior, porque el historial se recalcula con el campo.
- Los 10 campos originales no se tocan. Los que se parecen a uno de ellos no se publican sin que el admin diga.
- Sin los 18 pares y ventajas 1–18 no se publica. Ratings y yardas marcados "estimated" no se usan. Las mesas GHAP mandan.

**Cómo se probó:** `npm test` 192/192 (16 nuevas) y una Supabase local con todas las migraciones y un GolfCore falso: permisos, llenado, mes siguiente, reloj y pantallas a 375 px. Después, primer llenado real (abajo).

**Para publicar, en este orden**
1. Secreto `GOLFCORE_KEY` en Supabase › Edge Functions › Secrets (en Vercel ya no se usa).
2. Aplicar la migración (con OK de Sebastian) y `supabase functions deploy sync-campos`.
3. Primer llenado desde Admin › Campos › "Actualizar ahora"; revisar la lista.
4. `select vault.create_secret('https://zgcpojdrvmirvgurugst.supabase.co/functions/v1/sync-campos','course_sync_url');` para encender el reloj.
5. Merge a `main`.

**Avance 2026-12-29:** pasos 1 a 3 hechos (migración aplicada, función desplegada, primer llenado). 55 campos, 68 consultas aprox.: 36 publicados, 7 ya cargados, 4 por revisar, 8 incompletos (sin 18 hoyos). El filtro `region` de GolfCore no sirve con nombres de estado: se pide todo México y se separa aquí. Reloj apagado (falta `course_sync_url`) y app sin publicar. GolfCore trae ventajas distintas en Campestre de León, Santa Margarita y El Campanario, y par y ventajas distintos en El Molino: no se tocaron; comparar con la tarjeta del club.

**Publicado 2026-12-29:** app en `main` (`d8deba2`) y reloj encendido (día 1 de cada mes; se probó una vez: 200, 0 consultas). De los 4 por revisar: Golf Bosque Monarca Altozano publicado; El Bosque de Gran Jardín, La Loma Residencial y Club de Golf Norte descartados por repetidos. Total 47 campos. Pendiente: comparar con la tarjeta del club El Molino, Campestre de León, Santa Margarita y El Campanario (GolfCore trae datos distintos). Para apagar el reloj: `delete from vault.secrets where name = 'course_sync_url';`.

## Registro con correo confirmado y avisos — 2026-12-30 (rama `campos-catalogo`; SIN publicar)

**Qué cambia**
- El perfil nace cuando la persona confirma su correo (migración `20261230100000_confirmar_correo.sql`). Un correo falso nunca llega a la lista del admin. Los 56 de 18 EDGE ya están confirmados y no les afecta.
- Avisos desde la base (`avisar_registro`, pg_net → Resend, texto plano): a los admins cuando nace un perfil pendiente; al jugador cuando lo aprueban. La llave va en Vault como `resend_api_key`; sin ella no se manda nada y el registro sigue. La app ya no llama a `notify-admin`.
- Pantalla "Confirma tu correo" con reenvío; el login lleva ahí si falta confirmar. El registro pide nombre y apellido.
- Correos de confirmar y de contraseña en español (`supabase/templates`).
- De paso: el "atrás" ya no se pega si se recarga en Registro, y los avisos del login no se borran solos.

**Cómo se probó:** `npm test` 234/234 y recorrido completo en una Supabase local aparte con buzón y Resend falsos.

**Para publicar, en este orden**
1. Sebastian guarda la llave de Resend en Supabase › Vault con el nombre `resend_api_key`.
2. `supabase db push --remote=<ref>` y `supabase config push --remote=<ref>` (solo cambia `enable_confirmations` y las dos plantillas; revisar con `config diff`).
3. Push a `main`.
4. Registro real de prueba con un correo propio.

**Respaldos:** Supabase no hace ninguno (revisado 2026-12-30). Desde esa fecha hay copia diaria en la laptop de Sebastian (fuera del repo), con restauración ensayada; en enero de 2027 pasa a la nube. No incluye fotos.
