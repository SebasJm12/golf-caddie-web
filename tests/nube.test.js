// Fase 2: mezcla por campo y viaje de parejas/juegos/doble o nada/config entre celulares.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const N = require('../nube.js');
const { nuevaApp, aPar, BOSQUE_PAR } = require('./escenario');

const NUBE_SRC = fs.readFileSync(path.join(__dirname, '..', 'nube.js'), 'utf8');

test('merge3: sin base, solo se aporta lo que la nube no tiene', () => {
  const r = N.merge3({ a: 1, b: 2 }, { a: 9 }, null);
  assert.deepEqual(r.merged, { a: 9, b: 2 });
  assert.deepEqual(r.up, { b: 2 });
});

test('merge3: lo que cambié yo sube; lo que cambió otro baja; nada se pisa', () => {
  const base = { a: 1, b: 1, c: 1 };
  const r = N.merge3({ a: 2, b: 1, c: 1 }, { a: 1, b: 5, c: 1 }, base);
  assert.deepEqual(r.merged, { a: 2, b: 5, c: 1 });
  assert.deepEqual(r.up, { a: 2 });
});

test('merge3: borrar viaja como null y un borrado ajeno se aplica', () => {
  const base = { a: 1, b: 1 };
  const r = N.merge3({ b: 1 }, { a: 1 }, base); // yo borré a; otro borró b
  assert.deepEqual(r.merged, {});
  assert.deepEqual(r.up, { a: null });
});

test('merge3: objetos iguales con claves en otro orden no se suben', () => {
  const r = N.merge3({ x: { u1: 20, u2: 30 } }, { x: { u2: 30, u1: 20 } }, null);
  assert.deepEqual(r.up, {});
});

// Dos celulares con ids locales distintos para los mismos jugadores.
const NOMBRES = ['juan', 'pedro', 'luis', 'beto'];
const UUID = Object.fromEntries(NOMBRES.map(n => [n, 'uuid-' + n]));
function celular(prefijo) {
  const app = nuevaApp();
  app.ev(NUBE_SRC);
  const ids = Object.fromEntries(NOMBRES.map(n => [n, prefijo + n]));
  app.ev(`window.TR={toCloud:x=>(${JSON.stringify(ids)}&&Object.entries(${JSON.stringify(ids)}).find(e=>e[1]===x)||[])[0]?'uuid-'+Object.entries(${JSON.stringify(ids)}).find(e=>e[1]===x)[0]:x,
    fromCloud:x=>{const n=String(x).replace('uuid-','');return (${JSON.stringify(ids)})[n]||x}}`);
  const birdies = hoyos => aPar(Object.fromEntries(hoyos.map(h => [h, BOSQUE_PAR[h] - 1])));
  app.montar({
    players: NOMBRES.map((n, i) => ({ id: ids[n], name: n, hp: [10, 14, 8, 12][i], profile_id: UUID[n] })),
    scores: { [ids.juan]: birdies([0, 1]), [ids.pedro]: aPar({ 3: 6 }), [ids.luis]: birdies([5]), [ids.beto]: aPar() },
    cfg: { playInd: true, playPar: true },
  });
  return { app, ids };
}

test('dos celulares: parejas, juegos, doble o nada y config viajan y dan el mismo dinero', () => {
  const A = celular('a-'), B = celular('b-');
  const ia = A.ids;
  // En A se arma todo lo que en 18 EDGE vivía solo en un celular.
  A.app.ev(`(()=>{const R=curRound();
    R.cfg.mode='presiones';R.cfg.pct80=true;R.cfg.pressInd=3;R.pcc=1;
    R.teams.push({id:'t1',players:['${ia.juan}','${ia.pedro}']},{id:'t2',players:['${ia.luis}','${ia.beto}']});
    R.teamBets['t1|t2']={u1:50,u2:50,u3:100};
    R.teamHoyeses['t1|t2']=Array(18).fill('');R.teamHoyeses['t1|t2'][2]='${ia.luis}';
    R.games=defGames();R.games.skins.on=true;R.games.skins.amt=200;R.games.stable.on=true;R.games.stable.pl=['${ia.juan}','${ia.luis}','${ia.beto}'];
    R.games.bb.on=true;R.games.bb.teams=[{id:'A',players:['${ia.juan}','${ia.beto}']},{id:'B',players:['${ia.pedro}','${ia.luis}']}];
    R.bonusFlags={'${ia.juan}':Array(18).fill(null).map(()=>({}))};R.bonusFlags['${ia.juan}'][0]={sandy:true};
    R.drinks={'${ia.pedro}':{3:['Paloma']}};
    R.fivesomes={f1:{teams:[{id:'t9',players:['${ia.juan}','${ia.luis}']}],teamBets:{},teamHoyeses:{}}};
  })()`);
  const mapa = A.app.json('EDGE18_NUBE.flatRound(curRound(),TR)');
  assert.ok(Object.keys(mapa).every(k => !k.includes('a-')), 'en la nube no viajan ids locales');
  assert.equal(mapa['cfg.mode'], 'presiones');
  assert.deepEqual(mapa.teams[0].players, ['uuid-juan', 'uuid-pedro']);
  // B recibe la mezcla (B nunca había sincronizado: base null)
  const merged = N.merge3(B.app.json('EDGE18_NUBE.flatRound(curRound(),TR)'), mapa, null).merged;
  B.app.ev(`EDGE18_NUBE.applyRound(curRound(),${JSON.stringify(merged)},TR,{defGames})`);
  const ib = B.ids;
  assert.deepEqual(B.app.json('curRound().teams'), [{ id: 't1', players: [ib.juan, ib.pedro] }, { id: 't2', players: [ib.luis, ib.beto] }]);
  assert.equal(B.app.json('curRound().teamHoyeses["t1|t2"][2]'), ib.luis);
  assert.equal(B.app.json('curRound().cfg.mode'), 'presiones');
  assert.equal(B.app.json('curRound().pcc'), 1);
  assert.deepEqual(B.app.json(`curRound().bonusFlags["${ib.juan}"][0]`), { sandy: true, holeout: false, paraguas: false });
  assert.deepEqual(B.app.json(`curRound().drinks["${ib.pedro}"]`), { 3: ['Paloma'] });
  // Mismo dinero en los dos celulares (por nombre de jugador)
  const dinero = (cel) => {
    const por = expr => {
      const m = cel.app.json(expr);
      return Object.fromEntries(Object.entries(cel.ids).map(([n, id]) => [n, m[id] || 0]));
    };
    return { ind: por('calc().tot'), par: por('calcTeams().playerTeamTotal'), juegos: por('gamesMoney()') };
  };
  const dA = dinero(A), dB = dinero(B);
  assert.deepEqual(dB, dA);
  assert.ok(Object.values(dA.juegos).some(x => x !== 0), 'los juegos sí producen dinero en la prueba');
  // Volver a aplanar en B da exactamente lo mismo (no hay ida y vuelta infinita)
  assert.deepEqual(B.app.json('EDGE18_NUBE.flatRound(curRound(),TR)'), merged);
});

test('dos celulares: el doble o nada encendido en uno se aplica en el otro', () => {
  const A = celular('a-'), B = celular('b-');
  const key = A.app.ev('(()=>{const [a,b]=PL();return pkey(a,b)})()');
  A.app.ev(`curRound().dobles['${key}']=true`);
  const mapa = A.app.json('EDGE18_NUBE.flatRound(curRound(),TR)');
  assert.equal(mapa['dobles.' + key], true);
  B.app.ev(`EDGE18_NUBE.applyRound(curRound(),${JSON.stringify(mapa)},TR,{defGames})`);
  assert.equal(B.app.ev(`!!curRound().dobles['${key}']`), true);
});

test('grupo: ajuste acumulado, historial, fondo y periodos hacen ida y vuelta', () => {
  const A = celular('a-'), B = celular('b-');
  const ia = A.ids;
  A.app.ev(`(()=>{const g=S.groups[S.activeGroup];curRound().adj={'uuid-juan|uuid-pedro':-2};
    g.adjHist=[{id:'h1',date:'2026-12-01',log:[{a:'juan',b:'pedro',winner:'juan',dBefore:-4,dAfter:-5}]}];
    g.fundAmt=150;g.fund={'${ia.beto}':false};g.fundAdj=[{id:'m1',pid:'${ia.luis}',date:'2026-12-02',amount:-300,note:'devolución'}];
    g.periods=[{id:'y2026',start:'2026-01-01',end:'2026-12-31',closed:false,closedOn:null}]})()`);
  const mapa = A.app.json('EDGE18_NUBE.flatGroup(S.groups[S.activeGroup],TR)');
  assert.equal(mapa.fundAmt, 150);
  assert.equal(mapa['fundOff.uuid-beto'], true);
  assert.equal(mapa['fundmov.m1'].pid, 'uuid-luis');
  B.app.ev(`EDGE18_NUBE.applyGroup(S.groups[S.activeGroup],${JSON.stringify(mapa)},TR)`);
  const ib = B.ids;
  const g = B.app.json('S.groups[S.activeGroup]');
  assert.deepEqual(g.current.adj, { 'uuid-juan|uuid-pedro': -2 });
  assert.equal(g.adjHist.length, 1);
  assert.equal(g.fundAmt, 150);
  assert.deepEqual(g.fund, { [ib.beto]: false });
  assert.equal(g.fundAdj[0].pid, ib.luis);
  assert.equal(g.periods[0].id, 'y2026');
  assert.deepEqual(B.app.json('EDGE18_NUBE.flatGroup(S.groups[S.activeGroup],TR)'), mapa);
});

test('campo por id: viaja con par, ventajas y mesas; el otro celular lo encuentra o lo crea (riesgos C y D)', () => {
  const A = celular('a-'), B = celular('b-');
  // A juega en "Campestre X" con una mesa; B no tiene ese campo.
  A.app.ev(`(()=>{S.courses.cx={name:'Campestre X',par:${JSON.stringify(BOSQUE_PAR)},vent:[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18],tees:[{id:'t1',name:'Azules',cr:72.5,slope:130}]};curRound().activeCourse='cx'})()`);
  const mapa = A.app.json(`EDGE18_NUBE.flatRound(curRound(),TR,{courseData:k=>EDGE18_NUBE.courseData(S.courses,k,{'Campestre X':'uuid-cx'})})`);
  assert.equal(mapa.course.cid, 'uuid-cx');
  assert.equal(mapa.course.tees[0].slope, 130);
  B.app.ev(`EDGE18_NUBE.applyRound(curRound(),${JSON.stringify(mapa)},TR,{defGames,courseKeyFor:d=>EDGE18_NUBE.courseKeyFor(S.courses,d)})`);
  const c = B.app.json('S.courses[curRound().activeCourse]');
  assert.equal(c.name, 'Campestre X');
  assert.equal(c.cloudId, 'uuid-cx');
  assert.deepEqual(c.vent, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  assert.equal(c.tees[0].name, 'Azules');
  // Mismo handicap de juego en los dos con la mesa de la jugada
  const hj = cel => cel.app.ev(`(()=>{const c=S.courses[curRound().activeCourse];curRound().teeId=c.tees[0].id;const p=PL()[0];return effHp(p.hp,p.id)})()`);
  assert.equal(hj(B), hj(A));
  // Volver a aplanar en B da lo mismo (sin ida y vuelta infinita)
  assert.deepEqual(B.app.json(`EDGE18_NUBE.courseData(S.courses,curRound().activeCourse,null)`), mapa.course);
});

test('campo con el mismo nombre pero par distinto: manda el de la jugada', () => {
  const A = celular('a-'), B = celular('b-');
  A.app.ev(`(()=>{const k=curRound().activeCourse;S.courses[k].par=S.courses[k].par.slice();S.courses[k].par[0]=4})()`);
  const mapa = A.app.json(`EDGE18_NUBE.flatRound(curRound(),TR,{courseData:k=>EDGE18_NUBE.courseData(S.courses,k,null)})`);
  B.app.ev(`EDGE18_NUBE.applyRound(curRound(),${JSON.stringify(mapa)},TR,{defGames,courseKeyFor:d=>EDGE18_NUBE.courseKeyFor(S.courses,d)})`);
  assert.equal(B.app.ev('curCourse().par[0]'), 4);
  assert.deepEqual(B.app.json('calc().tot'), Object.fromEntries(Object.entries(A.app.json('calc().tot')).map(([k, v]) => [k.replace('a-', 'b-'), v])));
});

test('ensureShape: una jugada sin teamBets/teamHoyeses (armada vacía desde la nube) no truena en Parejas', () => {
  const A = celular('a-');
  A.app.ev(`(()=>{const R=curRound();delete R.teamBets;delete R.teamHoyeses;R.teams.push({id:'t1',players:['a-juan','a-pedro']},{id:'t2',players:['a-luis','a-beto']});EDGE18_NUBE.ensureShape(R)})()`);
  assert.equal(typeof A.app.json('calcTeams().playerTeamTotal'), 'object');
});
