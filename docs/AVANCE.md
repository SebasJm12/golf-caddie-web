# Avance

Bitácora por fase del flujo de `docs/FLUJO.md`.

## Decisiones a revisar

- (Fase 0) Las pruebas cargan `index.html` completo en jsdom en lugar de extraer funciones a `engine/`: así no se toca ni una línea de la lógica. Cuando la Fase 2/3 mueva cálculos, las pruebas siguen igual.
- (Fase 0) `.vercelignore` deja fuera de Vercel `tests/`, `docs/`, `supabase/` y `package.json` (la app no necesita dependencias para servirse).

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
