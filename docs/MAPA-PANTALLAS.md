# Fase 5 — Mapa de pantallas (propuesta, espera OK)

Fuente del diseño: `Proyectos/golfcaddie/golf-frontend` (commit 24cbc39).
- **Colores** (`lib/global/vars/colors.dart`): fondo verde oscuro `#0A2824`, acento lima `#CBFE48`, botón verde `#158606`, fondo claro `#EFF0ED`, ícono apagado `#61938D`, texto gris `#6C6D6A`.
- **Letra:** la del sistema, en pesos 400/500/700. Golf Caddy no trae una tipografía propia.
- **Logo:** `lib/assets/logoprincipal.png` y `logoblanco.png`.
- **Barra inferior:** Inicio · Estadísticas · ⛳ (botón central) · Amigos/Grupos · Ajustes.

## Barra inferior (5 pestañas, siempre visible fuera de la jugada)

| Pestaña | Qué contiene (pestañas actuales de 18 EDGE) |
| --- | --- |
| 🏠 **Inicio** | Mi perfil (foto y datos), botón grande "Jugar con mi grupo" (= 👥 Hoy → elegir grupo), mis grupos y 📜 Historial |
| 📊 **Estadísticas** | 🏁 Totales · 📈 Mi record · 🏌️ Handicaps |
| ⛳ **Campos** (botón central) | Lista de campos con buscador y "Jugar ›" (partida rápida: salida, jugadores, Poya, foursomes, grupo) · buscar campos por GPS. La edición del campo (par, ventajas, salidas WHS, 27 hoyos) está en la jugada, Más › Campo |
| 👥 **Amigos/Grupos** | 🤝 Amigos (buscar y solicitudes) · Grupos (lista, crear, foto del grupo) |
| ⚙️ **Ajustes** | 👤 Alta · 🛡️ Admin (solo admin) · 📖 Manual · instalar la app · cerrar sesión |

## La jugada (sección propia al entrar a un grupo)

- Arriba: barra del grupo (nombre, foto, fecha y campo) con **← Salir**.
- Abajo, en lugar de la barra principal, las pestañas de la jugada: **Scores · Tarjetas · Poya · Apuestas · Más**.
  - **Más** abre: Hoy (quién juega y foursomes), Juegos y Resumen.
  - Tarjetas ya trae Individual, Parejas, 🏅 Leaderboard y 📋 Tarjeta.
- El observador ve lo mismo sin Apuestas ni Alta, como hoy.
- Alternativa: las 7 pestañas de la jugada en una barra que se desliza de lado. En 375 px quedan muy apretadas; por eso propongo "Más".

## Orden del rediseño (sin cambiar la lógica)

1. Variables CSS de Golf Caddy, nombre "Golf Caddie" (título, `manifest.json`, `instalar.html`, íconos) y barra inferior.
2. Login y registro.
3. Inicio + Hoy.
4. Scores y el modal de captura.
5. Tarjetas, Poya, Apuestas, Juegos y Resumen.
6. Estadísticas, Campos, Amigos/Grupos y Ajustes.

Cada paso se revisa en 375 px y con `npm test` en verde.

## Para decidir
1. ¿La barra de la jugada con "Más" (recomendado) o deslizable con las 7?
2. ¿La app abre en Inicio (recomendado: el botón "Jugar con mi grupo" queda a la mano) o en Campos, como Golf Caddy?
3. ¿Tema oscuro verde siempre, como Golf Caddy, o claro de día y oscuro de noche, como 18 EDGE hoy?
