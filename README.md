# Golf Caddie web (18 EDGE + Golf Caddy)

Sitio estático (`index.html` + `supabase.js` + `config.js`) desplegado en Vercel, con Supabase como backend (`supabase/`). El catálogo de campos se llena una vez al mes desde GolfCore con la Edge Function `sync-campos`.

## Pruebas de dinero

Las pruebas cubren los cálculos de apuestas y handicap con los ejemplos de `18EDGE-calculos.md`: rayas y presiones (100% y 80%), ventajas (manual, automática y ajuste), doble o nada, parejas y fivesomes, Poya (bolsas, topes, oyeses, MP), Skins, Stableford, Best Ball y WHS.

```bash
npm install   # una sola vez (instala jsdom)
npm test
```

Cómo funcionan: `tests/cargar-app.js` abre `index.html` tal cual en jsdom (sin red ni Supabase) y las pruebas llaman a las mismas funciones que usa la app (`duelCalc`, `calcPoya`, `skinsCalc`, `whsCourseHcp`…). `tests/escenario.js` arma una jugada de prueba en `S`. No hay copia de la lógica: si alguien cambia un cálculo en `index.html`, la prueba lo detecta.

Regla: ningún cambio puede alterar un resultado de `18EDGE-calculos.md`; `npm test` debe pasar antes de cada merge a `main`.
