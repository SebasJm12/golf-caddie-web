# Avance

Bitácora por fase del flujo de `docs/FLUJO.md`.

## Decisiones a revisar

- (Fase 0) Las pruebas cargan `index.html` completo en jsdom en lugar de extraer funciones a `engine/`: así no se toca ni una línea de la lógica. Cuando la Fase 2/3 mueva cálculos, las pruebas siguen igual.
- (Fase 0) `.vercelignore` deja fuera de Vercel `tests/`, `docs/`, `supabase/` y `package.json` (la app no necesita dependencias para servirse).
- (Fase 1) El **observador** ya no ve todos los grupos: solo los suyos, y se une por el link de WhatsApp como los demás (en 18 EDGE veía todo). Sigue sin ver apuestas: solo scores, Poya en vivo y totales cerrados.
- (Fase 1) La **corrección de handicap del día** (`cfg.chOverride`) también quedó solo para el admin en el servidor, igual que el DQ.
- (Fase 1) El servidor no rechaza un cambio de DQ/Emergencia/chOverride sin permiso: **conserva el valor anterior** (el sync sube `cfg` completo y un rechazo rompería la sincronización de ese celular).
- (Fase 1) "Cerrar/Reabrir periodo" se limitó al admin **en la pantalla**; el periodo todavía vive en el celular (pasa a la nube en la Fase 2).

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
