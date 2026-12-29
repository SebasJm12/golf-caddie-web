# Rediseño con las pantallas de Golf Caddy (2026-12-29)

Referencia: `docs/pantallas/` (126 PNG, sin subir a git). Rama `rediseno-golf-caddy`, desde `main` 278ffc9.

## Reglas (las puso Sebastian)
1. Tema claro siempre. Las pantallas de juego del diseño vienen en verde oscuro: se usa su acomodo con fondo claro; el verde oscuro queda para encabezados, barra inferior y botones.
2. No se cambian cálculos, datos ni funciones. Lo que el diseño muestra y la app no tiene se anota aquí, no se construye.
3. Las funciones de 18 EDGE que no salen en el diseño se conservan con el mismo estilo.
4. El nombre es "Golf Caddie" (no "App Golf"). Nombres y montos de las imágenes son de ejemplo.

Decisiones: splash al abrir = sí · "Comenzar un nuevo juego" como primer paso = sí · Amigos y Grupos juntos con filtro Todos / Amigos / Grupos.

## Qué cambió (por pantalla)
| Pantalla | Antes | Ahora |
| --- | --- | --- |
| Arranque | — | Splash verde "Bienvenido a Golf Caddie" ~1 s |
| Todas | Franja verde con el logo arriba | Encabezado blanco por pantalla (‹ Regresar · título); sub-pestañas como control segmentado; botón central con la pelota |
| Login | Fondo verde y tarjeta | Fondo claro, campos con etiqueta en el borde, ojo para ver la contraseña |
| Registro | Un solo bloque | "Paso 1 de 2" (tus datos y handicap) y "Paso 2 de 2" (cuenta); mismos campos y validaciones |
| Inicio | Tarjeta "Hola" + listas | Encabezado verde "¡Bienvenido …!" con índice y foto; tarjeta de jugada; "Jugadas recientes" en tarjetas (score, vs par, putts, units, campo, dinero); Mis grupos |
| Inicio (2a vuelta) | Tarjeta "Hola" + listas | Igual al Home de Golf Caddy: "miembro desde", "¡Bienvenido …!", Attest % e Index; avisos "Jugada en curso" y "Confirma el cierre"; "Jugadas recientes" con tus rondas (tu foto y nombre • índice, fecha, Score y vs par, Putts, Units, campo, botón lima y quién confirmó el cierre). Sin dinero; el dinero sigue en Historial. Se conserva "Mis grupos" (fila de grupos) para entrar a un grupo desde Inicio, aunque el diseño no la trae |
| Tarjeta de una ronda (nueva vista, botón lima) | — | Scorecard de la jugada archivada: par y golpes de todos hoyo por hoyo, tus putts, OUT/IN/Total y el Attest de cada jugador |
| Historial | Tabla | Tarjetas de partida (con su parte de Poya) |
| Perfil de amigo | Tarjeta | Encabezado verde con foto grande; números; "Historial de juegos" en tarjetas |
| Amigos y Grupos | Dos pestañas | Filtro Todos / Amigos / Grupos; "Todos" junta amigos y grupos en una lista con buscador y solicitudes arriba |
| Mi perfil (foto, teléfono, nacimiento) | En Amigos | En Ajustes; tocar tu foto en Inicio lleva ahí |
| Foto del grupo | En Amigos (solo grupo activo) | En Miembros del grupo (encabezado con "N miembros") |
| Jugar (botón central) | Lista de campos | "Comenzar un nuevo juego" → Seleccionar campo (miniatura, slope) → hoja paso a paso (9/18 hoyos en tarjetas, jugadores con palomita verde) |
| Barra de la jugada | Fecha, observar y borrar siempre visibles | Compacta; esas tres en "Más opciones" (se queda abierta mientras la uses) |
| Scores | Bloque grande con flechas | "Hoyo 7 ▾" (toca para ir a otro), par/ventaja/yardas, foursome y mapa en botones; renglón por jugador con cuadro de score; flechas lime abajo |
| Captura del score | Botones grandes | Hoja: Score y Putts con −/+ en renglón, rayas y Drinks como íconos, oyeses igual, "Guardar puntaje" |
| Leaderboard | Tabla | Lista: lugar, jugador, "golpes thru hoyos", vs par y F al terminar; filtros Medal bruto / Puntaje neto |
| Apuestas | Solo configuración | Arriba una tarjeta por duelo (En juego/Terminado, hoyo actual, dinero de cada lado, montos); al tocarla abre su detalle. La configuración, plegada abajo (recuerda si la abriste); hoyos, salida y 80 % siguen arriba hasta el primer score |
| Resumen al terminar | Tabla y botones | Misma tabla + "Balance final" (Ganaste/Perdiste) + "Desliza para archivar la ronda" (archiva igual que el botón de la barra) |

Sin cambio de lógica. Revisión independiente hecha; sus hallazgos se corrigieron (Poya en Historial, errores del registro en el paso correcto, secciones plegables que no se cierran solas, splash con tope de 2.5 s). Pruebas nuevas en `tests/rediseno.test.js`. Las pruebas que leían el HTML viejo (tabla del perfil de amigo y del leaderboard) se ajustaron al acomodo nuevo, con los mismos datos.

## Attest (función nueva, la pidió Sebastian el 2026-12-29)
Otro jugador de la misma jugada confirma que el resultado es el real. Basta uno. Se confirma con la jugada ya archivada, desde el aviso "Confirma el cierre" de Inicio o desde la tarjeta de la ronda. Un botón confirma a todos los demás de esa jugada; nadie se confirma a sí mismo.
- Migración `20261229000000_attest.sql`: tablas `round_attest` (solo lectura para quien ve el grupo; se escribe con `attest_round`) y `round_attest_roster` (foto de quién jugó y con qué cuenta al archivar; nadie la lee directo), un trigger en `rounds`, funciones `attest_round`, `my_pending_attests`, `round_card` y `my_round_history` con dos columnas más (`players`, `attested_by`). No cambia datos existentes.
- Por qué la foto: `players.profile_id` lo puede editar cualquier miembro del grupo; sin la foto alguien podía ligarse a la fila de otro y confirmarse a sí mismo (hallazgo de la revisión de seguridad).
- Reabrir una jugada archivada borra sus confirmaciones: hay que volver a confirmar.
- Un observador no confirma.
- "Attest %" = rondas tuyas confirmadas por otro ÷ rondas con más de un jugador.
- Probada en una Supabase local con todas las migraciones: no se confirma con la jugada abierta, no duplica, alguien de otro grupo no puede confirmar ni ver la tarjeta, y el historial dice quién confirmó.

## Lo que el diseño trae y la app no tiene (anotado, no construido)
- Entrar con Apple o con Google.
- Invitación a juego de otra persona (en su lugar sale tu jugada en curso y los cierres por confirmar).
- Fotos y ciudad de los campos (se usa una miniatura dibujada).
- "Invitar" por correo en la lista de amigos.
- "Pendiente" en miembros del grupo (invitaciones por aceptar).
- Asistencia ("Take assistance").
- Tarjeta de todo el grupo en una sola tabla con IN/Total/HCP/NET y trofeo al mejor neto (la app tiene la tarjeta por jugador y el leaderboard).
- En el Resumen: lista "le debes / te debe" persona por persona y desglose de oyeses/puntos por jugador.
- Barra de juego con Leaderboard y Apuestas entre las flechas (la app ya los tiene en la barra de abajo).

## Pendiente
- Revisarlo en un celular real (iPhone/Safari y Android) antes de subir.
- Subir a producción solo con el visto bueno de Sebastian.
