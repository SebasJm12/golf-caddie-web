// Arma una jugada de prueba dentro de la app cargada (mismo S que usa la UI).
const { cargarApp } = require('./cargar-app');

// El Bosque (de DEF en index.html): par 72, 4 par 3 (hoyos 3, 7, 12 y 15).
const BOSQUE_PAR = [5, 4, 3, 4, 4, 4, 3, 5, 4, 5, 4, 3, 4, 4, 3, 4, 4, 5];
const BOSQUE_VENT = [7, 17, 9, 11, 13, 1, 15, 5, 3, 12, 8, 18, 2, 4, 16, 6, 10, 14];

function nuevaApp() {
  const app = cargarApp();
  // Trae valores del ámbito de la app como objetos de Node (JSON ida y vuelta).
  app.json = expr => JSON.parse(app.ev('JSON.stringify(' + expr + ')'));
  /**
   * Monta S con un solo grupo y una ronda nueva (freshRound) en un campo de prueba.
   * d: { players, scores, units, cfg, poya, games, tees, teeId, extra, history, par, vent }
   */
  app.montar = d => {
    const datos = Object.assign({ par: BOSQUE_PAR, vent: BOSQUE_VENT, scores: {}, units: {} }, d);
    app.ev(`(function(d){
      S.courses={prueba:{name:'Prueba',par:d.par,vent:d.vent}};
      if(d.tees)S.courses.prueba.tees=d.tees;
      S.players=d.players;
      const R=freshRound('prueba');
      Object.assign(R.cfg,d.cfg||{});
      R.scores=d.scores;R.units=d.units;
      R.playing=d.players.map(p=>p.id); // quién juega hoy (lo marca la pantalla Hoy)
      if(d.teeId)R.teeId=d.teeId;
      if(d.poya)Object.assign(R.poya,d.poya);
      if(d.games){R.games=defGames();Object.keys(d.games).forEach(k=>Object.assign(R.games[k],d.games[k]))}
      Object.assign(R,d.extra||{});
      S.groups={g:{id:'g',name:'Prueba',history:d.history||[],current:R}};
      S.activeGroup='g';
    })(${JSON.stringify(datos)})`);
  };
  return app;
}

// Tarjeta de 18 hoyos a par, con cambios {indiceDeHoyo: golpes}.
const aPar = (cambios = {}, par = BOSQUE_PAR) => par.map((p, h) => (h in cambios ? cambios[h] : p));

module.exports = { nuevaApp, aPar, BOSQUE_PAR, BOSQUE_VENT };
