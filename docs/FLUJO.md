# Golf Caddie web: flujo de trabajo para Claude Code

> **Para Sebastian.** Guarda este archivo en el repo como `docs/FLUJO.md` y copia los 3 reportes de Golf Caddy a `Proyectos/18edge/golf-caddy/`. Luego pega en Claude Code:
> `Lee docs/FLUJO.md completo y ejecútalo desde la Fase 0. Respóndeme corto y en español.`
> Él avanza solo de fase en fase. Al cerrar cada fase te deja un resumen, y se detiene solo en los puntos marcados con 🛑.

---

## 0. Contexto (léelo una vez)

**Qué construimos.** Golf Caddie web: el motor de apuestas de 18 EDGE (individuales, parejas, Poya, Skins, Stableford, Best Ball y ajuste de ventajas) con la cara y las funciones de Golf Caddy. Los grupos de golf la prueban en web. En **febrero de 2027** sale la app nativa (Flutter) en Play Store y App Store, **conectada a esta misma Supabase**, y los grupos se pasan allá. Todo lo que hagamos en la base debe servirle también a esa app.

**Dónde vive**
- Repo: `SebasJm12/golf-caddie-web`, en local `Proyectos/18edge/golf-caddie-web`. Cada push a `main` despliega en Vercel: https://golf-caddie-web.vercel.app
- Supabase de Golf Caddie: `zgcpojdrvmirvgurugst`. Para correr SQL: `supabase db query --remote=zgcpojdrvmirvgurugst --yes "..."`
- La app es HTML/JS sin framework:
  - `index.html`: UI y todos los cálculos.
  - `supabase.js`: sincronización; expone `window.EDGE18`.
  - `config.js`: URL y publishable key.
- Esquema actual: `supabase/migrations/20261218000000_esquema_18edge.sql`, copiado del 18 EDGE en vivo (commit `ff8b97f`).

**Documentos**
| Archivo | Para qué |
|---|---|
| `Proyectos/18edge/18EDGE-funcional.md` | Cómo se usa 18 EDGE |
| `Proyectos/18edge/18EDGE-tecnico.md` | Arquitectura, estado local `S`, sincronización |
| `Proyectos/18edge/18EDGE-calculos.md` | Fórmulas de dinero y WHS. **Es la verdad de los cálculos.** |
| `Proyectos/18edge/18EDGE-pantallas.md` | Cada pantalla y la función `vX()` que la dibuja |
| `Proyectos/18edge/18EDGE-para-unir.md` | Qué hay que llevar al unir (Parte A obligatoria, A1 datos, A2 permisos, A6 mejoras) |
| `Proyectos/18edge/entrega-18edge/` | Dump del esquema vivo de Paco, notas, diagnóstico max6, golf.js |
| `Proyectos/18edge/golf-caddy/01-analisis-golf-caddy.md` | Golf Caddy: app + backend |
| `Proyectos/18edge/golf-caddy/02-analisis-frontend.md` | Golf Caddy: pantallas Flutter, navegación (§10) |
| `Proyectos/18edge/golf-caddy/03-analisis-game-service.md` | Golf Caddy: partidas en vivo |

## 1. Reglas (siempre)

1. **Nunca** leas ni escribas en la Supabase de Paco (`rtnxrmsdkdljegslprhy`) ni en su Netlify.
2. No pongas llaves, contraseñas ni tokens en el código ni en los docs; solo nombres de variables. No copies la llave de Google Cloud que trae el código de Golf Caddy.
3. **Base de datos:** todo cambio va como archivo nuevo en `supabase/migrations/`.
   - Mientras la base no tenga grupos reales, aplica tú las migraciones que solo **agregan** (tablas, columnas, funciones, políticas).
   - 🛑 Antes de aplicar una que **borre o cambie datos**, o columnas con datos, enséñamela y espera mi OK.
   - Para saber si ya hay datos reales: `select count(*) from rounds where status='closed'`. Si da más de 0, **todas** las migraciones me las enseñas.
4. **Dinero:** ningún cambio puede alterar un resultado de `18EDGE-calculos.md`. Las pruebas de la Fase 0 deben pasar al final de cada fase.
5. Una rama por fase (`fase-1-grupos`, …). Al terminar la fase y con las pruebas en verde, haz merge a `main`; eso despliega.
6. Si una decisión es dudosa, elige lo más parecido a 18 EDGE, anótalo en `docs/AVANCE.md` bajo "Decisiones a revisar" y sigue. No te detengas por dudas menores.
7. **Al cerrar cada fase:**
   - Agrega a `docs/AVANCE.md` un bloque: `## Fase N — fecha`, qué cambió, cómo lo probaste, decisiones y pendientes.
   - Dime ese resumen en **5 líneas máximo**.
   - Sigue con la siguiente fase sin esperar, salvo que yo diga "para".

---

## Fase 0. Red de seguridad (pruebas del dinero)

**Objetivo:** poder cambiar cosas sin romper los cálculos.
- Monta pruebas en Node (por ejemplo `node --test` + jsdom, o extrae a `engine/` las funciones puras de cálculo sin cambiar su lógica; tú decides lo más simple).
- Cubre con casos de `18EDGE-calculos.md`:
  - Rayas y Presiones, al 100% y al 80%.
  - Ventajas por duelo, manual y automática.
  - Doble o nada.
  - Parejas y fivesomes.
  - Poya: vueltas, medal, oyeses, topes y MP.
  - Skins, Stableford y Best Ball.
  - WHS: course handicap e índice inverso.
- Agrega `npm test` y un `README` de cómo correrlas.

**Terminado cuando:** las pruebas pasan contra el código actual sin tocar la lógica.

## Fase 1. Cada quien ve solo sus grupos

**Leer:** `18EDGE-para-unir.md` (A2 y A6).

**Objetivo:** hoy `is_group_member` ignora el grupo, así que cualquier aprobado ve y juega todos los grupos. Debe quedar así:
- El jugador solo ve y juega los grupos donde es miembro; el admin ve todos.
- Se entra a un grupo con el link de WhatsApp (auto-unión) o creándolo.
- Revisa que el flujo de la app siga funcionando con la RLS nueva: crear grupo, unirse por link, dar de alta invitado, jugada, archivar y Totales.
- De paso, aplica los permisos de A2 que el servidor no hace cumplir:
  - "Cerrar periodo" solo el admin.
  - Marcar DQ solo el admin.
  - Emergencia y Castigo solo el admin o el creador.

**Terminado cuando:** con 2 usuarios de prueba en 2 grupos, ninguno ve el grupo del otro, el admin ve ambos, y las pruebas pasan. Borra los usuarios de prueba al final.

## Fase 2. Todo a la nube (la mejora más importante)

**Leer:** `18EDGE-para-unir.md` (A1 completo y A6) y `18EDGE-tecnico.md` (§3 y §5).

**Objetivo:** que todos los celulares vean y calculen lo mismo. Hoy se queda en un solo celular, y tiene que guardarse en Supabase y sincronizarse en vivo (Realtime):
- **Config del día:** Rayas o Presiones, umbrales, 80%, salida por el 1 o el 10, qué se juega (Individuales, Parejas, Poya) y la mesa de cada jugador. Hoy solo se sube al crear la ronda; debe sincronizarse en cada cambio.
- **Duelos:** si se juega, montos de 1a, 2a y Medal, ventaja manual, si se aplica el ajuste y doble o nada.
- **Ajuste de ventajas acumulado** por par de jugadores, con su historial. Es permanente: se conserva entre jugadas.
- **Parejas y fivesomes:** quiénes, montos, si se juega y oyeses.
- **Juegos:** Skins, Stableford y Best Ball (activo, monto, ventaja, equipos y quién juega).
- **Rayas manuales por separado** (sandy, hole out, paraguas), no solo el total, y **drinks**.
- **Fondo del grupo y periodos:** aportación, quién aporta, movimientos manuales y periodos.

**Diseño:** tablas propias donde el dato sea permanente o se consulte después (ajuste de ventajas, fondo, periodos). Donde sea configuración del día, usa `round_bets` por `kind` o `rounds.cfg`. El observador sigue sin ver apuestas: la RLS debe impedirlo.

**Cuidado:** usa siempre la identidad estable de jugador (`stablePid` / `pkey(a,b)`, `18EDGE-tecnico.md` §3.3). Si dos celulares cambian lo mismo, gana el último, pero sin borrar lo que el otro no tocó. Mezcla por campo, no por objeto entero.

**Terminado cuando:** en 2 navegadores con usuarios distintos del mismo grupo, un cambio de apuesta en uno se ve en el otro en segundos, y los dos muestran el mismo dinero. Las pruebas pasan.

## Fase 3. Totales completos y errores conocidos

**Leer:** `18EDGE-calculos.md` y la sección de riesgos de `18EDGE-para-unir.md`.

- Al archivar, el total por jugador debe incluir **Skins, Stableford y Best Ball** (hoy no entran), separado en individuales, parejas, fivesomes, Poya y juegos. Guarda también ganancias y pérdidas brutas, premio y entrada de Poya, aportación al fondo y una copia de la config y de la mesa de cada jugador (A1, "Al cerrar la jugada").
- Mejor aún: que el servidor pueda recalcular. Como mínimo, que los totales salgan de los datos de la nube de la Fase 2 y no del estado local de un celular.
- Corrige:
  - La Poya "1a vuelta" siempre usa los hoyos 1-9, aunque salgan por el 10.
  - El texto de Presiones dice 7, pero en individuales el máximo es 5.
  - El campo se busca por nombre exacto (y si no lo encuentra, toma el primero). Debe ser por id.
  - La sesión vive en `sessionStorage`, así que cerrar la app cierra la sesión. Pásala a `localStorage`.
- Agrega un service worker básico para que la PWA abra sin internet.

**Terminado cuando:** una ronda de prueba con todos los juegos activos archiva con totales que cuadran con el cálculo en pantalla. Las pruebas pasan, con casos nuevos para cada error corregido.

## Fase 4. Funciones de Golf Caddy

**Leer:** reportes `01` (§3 Usuarios, §5 Campos, §6 Rondas, §9 Historial) y `02` (§10 Pantallas).

En la base y la lógica, todavía sin rediseñar:
- **Amigos:** solicitud, aceptar, rechazar, cancelar y buscar por usuario o nombre. **Nunca** expongas el correo (en Golf Caddy la búsqueda lo expone; aquí no).
- **Fotos** de perfil y de grupo en Supabase Storage, con políticas: cada quien sube la suya; la de grupo, el creador o el admin.
- **Registro** con teléfono y fecha de nacimiento (opcionales), además de lo de 18 EDGE.
- **Leaderboard** en bruto y en neto, contra par, con empates (`02` §10).
- **Tarjeta** con OUT/IN/TOT y simbología: birdie, bogey, etc.
- **Putts** por hoyo (columna en `hole_scores`; no puede pasar de los golpes).
- **Campos de 27 hoyos**: combinaciones 1-2, 2-3 y 3-1, con la ventaja renumerada de 1 a 18 (`01` §5, riesgo 13).
- **Historial** de partidas terminadas con datos reales.

**No traer de Golf Caddy:** el backend Node/Postgres, el servicio con VMs por partida ni el WebSocket. Todo eso lo resuelve Supabase.

**Terminado cuando:** cada función se puede usar desde la app actual (aunque se vea como 18 EDGE) y las pruebas pasan.

## Fase 5. UI/UX de Golf Caddy (al final)

🛑 **Antes de empezar:** necesitas el código o el diseño de Golf Caddy. Si no tienes la ruta del repo `golf-frontend` o capturas y logo, **pídemelos y detente aquí**.

- Saca del tema Flutter (`ThemeData`, colores, tipografía, `assets/`) la paleta, la letra, el logo y los íconos. Pásalos a variables CSS. No hay framework: solo CSS y HTML.
- Nombre "Golf Caddie" en todo: título, `manifest.json`, `instalar.html`, íconos, textos y correos.
- **Navegación:** barra inferior de 5 pestañas como Golf Caddy (Perfil, Estadísticas, Campos, Amigos, Ajustes). Acomoda ahí las 14 pestañas de 18 EDGE sin perder ninguna:
  - La jugada (Hoy, Apuestas, Scores, Tarjetas, Poya, Juegos, Resumen) como sección propia al entrar a un grupo.
  - Totales y Mi record en Estadísticas.
  - Admin, Alta y Manual en Ajustes.
- 🛑 Propónme el acomodo en un mapa corto de pantallas antes de rediseñar.
- Rediseña pantalla por pantalla, empezando por login, registro, Hoy y Scores, que son las que más se usan en la cancha. Sin cambiar la lógica.

**Terminado cuando:** toda la app se ve como Golf Caddy, en celular (375 px) se ve bien, y las pruebas pasan.

## Fase 6. Lista para la app nativa

- Escribe `docs/PARA-FLUTTER.md`: tablas, RPC, Realtime, reglas de permisos y cómo se calcula el dinero (apuntando a `engine/` y a sus pruebas, que son la especificación para pasarlo a Dart).
- Haz un último resumen general en `docs/AVANCE.md`.

---

## Pendientes de Sebastian (no los hagas tú)
- Registrarse en la app; luego tú lo promueves a admin/approved por SQL.
- Cargar `GOLFCORE_KEY` en Vercel.
- Llave de Resend para los correos de `notify-admin` (si no está, que los avisos sigan fallando sin romper nada).
- La ruta de `golf-frontend` o el diseño para la Fase 5.
