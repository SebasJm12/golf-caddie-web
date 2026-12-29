// Roles en el grupo (Golf Caddy): dueño, admin y miembro. Las reglas de
// verdad las hace cumplir la base (funciones group_*); aquí se prueba que
// la app enseña los mismos botones y llama a la función correcta.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../caddie.js');
const { nuevaApp, aPar } = require('./escenario');

const fila = (id, role, extra) => Object.assign({ profile_id: id, role, status: 'active', is_observer: false, is_app_admin: false }, extra || {});
const acts = (me, t) => C.memberActions(Object.assign({ id: 'yo' }, me), t);

test('dueño: promueve, quita admin, pasa el grupo y saca a admins y miembros', () => {
  const me = { role: 'owner' };
  assert.deepEqual(acts(me, fila('m', 'member')), ['promote', 'owner', 'remove']);
  assert.deepEqual(acts(me, fila('a', 'admin')), ['demote', 'owner', 'remove']);
  assert.deepEqual(acts(me, fila('yo', 'owner')), ['leave']);
});

test('admin: solo saca miembros; no toca a otros admins ni al dueño', () => {
  const me = { role: 'admin' };
  assert.deepEqual(acts(me, fila('m', 'member')), ['remove']);
  assert.deepEqual(acts(me, fila('a2', 'admin')), []);
  assert.deepEqual(acts(me, fila('d', 'owner')), []);
  assert.deepEqual(acts(me, fila('yo', 'admin')), ['leave']);
});

test('miembro: no administra; solo puede salir', () => {
  const me = { role: 'member' };
  assert.deepEqual(acts(me, fila('m', 'member')), []);
  assert.deepEqual(acts(me, fila('d', 'owner')), []);
  assert.deepEqual(acts(me, fila('yo', 'member')), ['leave']);
});

test('nadie saca al dueño ni al admin de la app; un observador no sube a admin', () => {
  assert.deepEqual(acts({ appAdmin: true, role: null }, fila('d', 'owner')), []);
  assert.deepEqual(acts({ role: 'owner' }, fila('paco', 'member', { is_app_admin: true })), ['promote', 'owner']);
  assert.deepEqual(acts({ role: 'owner' }, fila('obs', 'member', { is_observer: true })), ['remove']);
  // El admin de la app puede todo lo del dueño aunque no sea miembro.
  assert.deepEqual(acts({ appAdmin: true, role: null }, fila('a', 'admin')), ['demote', 'owner', 'remove']);
});

test('observador con rol en el grupo no administra (la base tampoco lo deja)', () => {
  assert.deepEqual(acts({ role: 'owner', observer: true }, fila('m', 'member')), []);
  assert.deepEqual(acts({ role: 'owner', observer: true }, fila('yo', 'owner')), ['leave']);
});

test('sacados: el dueño o un admin los vuelven a meter; los que salieron no tienen botón', () => {
  const sacado = fila('x', 'member', { status: 'removed' }), salio = fila('y', 'member', { status: 'left' });
  assert.deepEqual(acts({ role: 'owner' }, sacado), ['readmit']);
  assert.deepEqual(acts({ role: 'admin' }, sacado), ['readmit']);
  assert.deepEqual(acts({ role: 'member' }, sacado), []);
  assert.deepEqual(acts({ role: 'owner' }, salio), []);
});

test('partida rápida: un grupo donde alguien ya no está activo no cuenta como "ya tiene a todos"', () => {
  const rows = [
    { group_id: 'g1', profile_id: 'a', status: 'active' }, { group_id: 'g1', profile_id: 'b', status: 'removed' },
    { group_id: 'g2', profile_id: 'a', status: 'active' }, { group_id: 'g2', profile_id: 'b', status: 'active' }, { group_id: 'g2', profile_id: 'c', status: 'left' },
  ];
  assert.deepEqual(C.groupsContaining(rows, ['a', 'b']), ['g2']);
  assert.equal(C.groupSize(rows, 'g2'), 2);
  // Filas sin status (antes de la migración) cuentan como activas.
  assert.deepEqual(C.groupsContaining([{ group_id: 'g', profile_id: 'a' }], ['a']), ['g']);
});

// --- Pantalla de Miembros (app cargada en jsdom, nube falsa) ---------------
const CADDIE_SRC = fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8');
const ROWS = [
  fila('yo', 'owner', { username: 'ana', name: 'Ana' }),
  fila('b', 'admin', { username: 'beto', name: 'Beto' }),
  fila('c', 'member', { username: 'caro', name: 'Caro' }),
  fila('x', 'member', { username: 'dani', name: 'Dani', status: 'removed', status_at: '2026-12-21T10:00:00Z' }),
];
const tick = () => new Promise(r => setTimeout(r, 0));
function pantalla(rows, myRole) {
  const app = nuevaApp();
  app.ev(CADDIE_SRC);
  app.montar({ players: [{ id: 'p1', name: 'Ana', hp: 10 }], scores: { p1: aPar() } });
  app.ev(`(function(rows){
    if(!document.getElementById('v')){const d=document.createElement('div');d.id='v';document.body.appendChild(d)}
    window.__llamadas=[];
    window.EDGE18={client:{},session:{user:{id:'yo'}},profile:{id:'yo',role:'player',username:'ana'},isAdmin:false,_groupUuidOf:k=>k==='g'?'uuid-g':null};
    const rec=n=>(...a)=>{window.__llamadas.push([n,...a]);return Promise.resolve(null)};
    CADDIE.groupMemberList=gid=>{window.__llamadas.push(['list',gid]);return Promise.resolve(rows)};
    ['groupSetRole','groupTransfer','groupRemove','groupReadmit','groupLeave'].forEach(n=>CADDIE[n]=rec(n));
    gmGroup='g';tab='gm';vMiembros();
  })(${JSON.stringify(rows.map(r => r.profile_id === 'yo' ? Object.assign({}, r, { role: myRole }) : r))})`);
  return app;
}
// El aviso de confirmación de la app (askConfirm): tocar el botón principal o Cancelar.
const responder = (app, ok) => app.ev(`document.querySelector('#cfmOvl #${ok ? 'cfmOk' : 'cfmNo'}').click()`);
const botones = (app, pid) => app.json(`[...document.querySelectorAll('[data-gmrow="${pid}"] [data-gma]')].map(b=>b.dataset.gma)`);

test('pantalla de Miembros: el dueño ve los botones de cada quien y la lista de sacados', async () => {
  const app = pantalla(ROWS, 'owner');
  await tick();
  assert.deepEqual(app.json('window.__llamadas'), [['list', 'uuid-g']]);
  assert.deepEqual(botones(app, 'b'), ['demote', 'owner', 'remove']);
  assert.deepEqual(botones(app, 'c'), ['promote', 'owner', 'remove']);
  assert.deepEqual(botones(app, 'x'), ['readmit']);
  assert.deepEqual(botones(app, 'yo'), ['leave']);
  const txt = app.ev("document.getElementById('gmBox').textContent");
  assert.match(txt, /En el grupo \(3\)/);
  assert.match(txt, /Sacados \(1\)/);
  assert.match(txt, /Dueño/);
});

test('pantalla de Miembros: un miembro solo ve "Salir del grupo"', async () => {
  const app = pantalla(ROWS.filter(r => r.status === 'active'), 'member');
  await tick();
  assert.deepEqual(botones(app, 'b'), []);
  assert.deepEqual(botones(app, 'c'), []);
  assert.deepEqual(botones(app, 'yo'), ['leave']);
});

test('Sacar y Hacer admin llaman a la base con el grupo y la persona', async () => {
  const app = pantalla(ROWS, 'owner');
  await tick();
  app.ev(`document.querySelector('[data-gmrow="c"] [data-gma="remove"]').click()`);
  assert.match(app.ev("document.getElementById('cfmOvl').textContent"), /¿Sacar a Caro del grupo\?/);
  responder(app, true);
  await tick();
  app.ev(`document.querySelector('[data-gmrow="c"] [data-gma="promote"]').click()`);
  assert.equal(app.ev("!!document.getElementById('cfmOvl')"), false, 'Hacer admin no pregunta');
  await tick();
  const ll = app.json('window.__llamadas').filter(x => x[0] !== 'list');
  assert.deepEqual(ll, [['groupRemove', 'uuid-g', 'c'], ['groupSetRole', 'uuid-g', 'c', 'admin']]);
});

test('si cancela la confirmación no se saca a nadie', async () => {
  const app = pantalla(ROWS, 'owner');
  await tick();
  app.ev(`document.querySelector('[data-gmrow="c"] [data-gma="remove"]').click()`);
  responder(app, false);
  await tick();
  assert.equal(app.ev("!!document.getElementById('cfmOvl')"), false);
  assert.deepEqual(app.json('window.__llamadas').filter(x => x[0] !== 'list'), []);
});

test('Salir del grupo: llama a la base y quita el grupo de este celular', async () => {
  const app = pantalla(ROWS, 'member');
  await tick();
  app.ev(`document.querySelector('[data-gmrow="yo"] [data-gma="leave"]').click()`);
  responder(app, true);
  await tick();
  assert.deepEqual(app.json('window.__llamadas').filter(x => x[0] !== 'list'), [['groupLeave', 'uuid-g']]);
  assert.equal(app.ev("S.groups.g===undefined&&S.activeGroup===null&&tab==='groups'"), true);
});

test('link de un grupo del que te sacaron: un solo intento y un solo aviso aunque lo llamen 3 veces', async () => {
  const app = nuevaApp();
  app.ev(`history.replaceState(null,'','/?g=uuid-x');S.unlocked=true;window.__joins=0;window.__fl=[];
    window.flash=m=>window.__fl.push(m);
    window.EDGE18={resolveDeepLinkGroup:()=>null,joinGroupByLink:async()=>{window.__joins++;await new Promise(r=>setTimeout(r,5));throw new Error('Te sacaron de este grupo. Pídele al dueño o a un admin que te vuelva a meter.')}};
    window.__p=Promise.all([honorDeepLink(),honorDeepLink(),honorDeepLink()]);`);
  await app.ev('window.__p');
  assert.equal(app.ev('window.__joins'), 1);
  assert.deepEqual(app.json('window.__fl'), ['Te sacaron de este grupo. Pídele al dueño o a un admin que te vuelva a meter.']);
  assert.equal(app.ev('location.search'), '');
});
