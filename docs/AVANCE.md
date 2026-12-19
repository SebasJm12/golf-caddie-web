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
