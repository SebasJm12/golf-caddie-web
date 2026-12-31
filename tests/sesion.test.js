// Sesión y seguridad del acceso (revisión 2026-12-31): la app con supabase.js
// completo y un cliente de Supabase falso.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp } = require('./escenario');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'supabase.js'), 'utf8');
const espera = (ms = 30) => new Promise(r => setTimeout(r, ms));
const perfil = (id, extra) => ({ id, username: id, federation_name: 'Persona ' + id, email: id + '@example.com', role: 'player', status: 'approved', handicap_index: 10, ...extra });
const LLAVE = 'sb-prueba-auth-token';

async function abrir({ sesion = null, red = true, prof = {}, local = {} } = {}) {
  const a = nuevaApp(), w = a.w, n = { red, prof, lista: [], oyentes: [], salidas: 0 };
  Object.entries(local).forEach(([k, v]) => w.localStorage.setItem(k, v));
  if (sesion) w.localStorage.setItem(LLAVE, JSON.stringify({ access_token: 't', user: { id: sesion } }));
  const ses = () => JSON.parse(w.localStorage.getItem(LLAVE));
  const avisa = (ev, s) => n.oyentes.forEach(f => f(ev, s));
  const falla = { data: null, error: { message: 'TypeError: Failed to fetch', code: '' } };
  const consulta = tabla => {
    const q = { _id: null, single: async () => !n.red ? falla : n.prof[q._id] ? { data: { ...n.prof[q._id] }, error: null } : { data: null, error: { code: 'PGRST116' } } };
    const p = new Proxy(q, { get: (o, k) => k in o ? o[k] : k === 'eq' ? (c, v) => { if (c === 'id') o._id = v; return p; }
      : k === 'then' ? (ok, no) => Promise.resolve(n.red ? { data: tabla === 'profiles' ? n.lista : [], error: null } : falla).then(ok, no) : () => p });
    return p;
  };
  const canal = { on: () => canal, subscribe: () => canal };
  w.EDGE18_CONFIG = { SUPABASE_URL: 'https://prueba.supabase.co', SUPABASE_ANON_KEY: 'x' };
  w.supabase = { createClient: () => ({
    auth: {
      storageKey: LLAVE,
      onAuthStateChange: f => { n.oyentes.push(f); },
      getSession: async () => ({ data: { session: ses() }, error: null }),
      signInWithPassword: async ({ email }) => { const s = { access_token: 't', user: { id: email.split('@')[0] } }; w.localStorage.setItem(LLAVE, JSON.stringify(s)); avisa('SIGNED_IN', s); return { data: { session: s }, error: null }; },
      updateUser: async () => { avisa('USER_UPDATED', ses()); return { data: {}, error: null }; },
      signOut: async () => { n.salidas++; if (!n.red) return { error: { message: 'Failed to fetch' } }; await espera(10); w.localStorage.removeItem(LLAVE); avisa('SIGNED_OUT', null); return { error: null }; },
      _removeSession: async () => { w.localStorage.removeItem(LLAVE); avisa('SIGNED_OUT', null); },
    },
    from: consulta, rpc: () => consulta('rpc'), channel: () => canal, removeChannel: async () => {},
  }) };
  a.ev(SRC);
  const E = w.EDGE18;
  n.recargas = 0; E._recargar = () => { n.recargas++; };
  await espera();
  const entra = async id => { a.ev(`document.getElementById('lgEmail').value='${id}@example.com';document.getElementById('lgPass').value='12345678'`); await a.ev("document.getElementById('lgGo').onclick()"); await espera(); };
  return { a, w, E, n, avisa, entra, dentro: () => a.ev('S.unlocked'), login: () => !!w.document.getElementById('lgGo'), err: () => w.document.getElementById('lgErr').textContent };
}

test('Admin: un nombre con código se ve como texto y no se ejecuta', async () => {
  const malo = perfil('malo', { status: 'pending', federation_name: 'Mal <img src=x onerror=alert(1)>', username: 'a"><b>x' });
  const t = await abrir({ sesion: 'jefe', prof: { jefe: perfil('jefe', { role: 'admin' }) } });
  t.n.lista = [malo];
  t.a.ev("document.getElementById('v').innerHTML='';window.vAdmin()"); await espera();
  const l = t.w.document.getElementById('admList');
  assert.match(l.textContent, /Mal <img src=x/);
  assert.equal(l.querySelectorAll('img').length, 0);
});

test('Lo que baja de la nube no puede traer etiquetas ni comillas dobles', async () => {
  const t = await abrir();
  assert.equal(t.a.ev(`JSON.stringify(EDGE18._sinCodigo({teams:[{id:'x"><img src=x>',amt:5}],n:null,ok:true,s:"L'Ñ & 😀"}))`),
    JSON.stringify({ teams: [{ id: 'x”›‹img src=x›', amt: 5 }], n: null, ok: true, s: "L'Ñ & 😀" }));
  // y pasa por ahí toda respuesta de la base, sin tocar las de sesión
  t.w.Response = Response;
  const resp = txt => async () => new Response(txt, { status: 200, headers: { 'content-type': 'application/json', 'content-range': '0-0/1' } });
  t.w.fetch = resp('[{"a":"<b>","n":1.50}]');
  const r = await t.E._fetchLimpio('https://p.supabase.co/rest/v1/round_state');
  assert.deepEqual(await r.json(), [{ a: '‹b›', n: 1.5 }]);
  assert.equal(r.headers.get('content-range'), '0-0/1');
  t.w.fetch = resp('{"token":"<x>"}');
  assert.deepEqual(await (await t.E._fetchLimpio('https://p.supabase.co/auth/v1/token')).json(), { token: '<x>' });
});

test('Se cae la señal a media ronda: sigue dentro, y al volver se revisa la cuenta', async () => {
  const t = await abrir({ sesion: 'ana', prof: { ana: perfil('ana') } });
  assert.equal(t.dentro(), true);
  t.n.red = false;
  t.avisa('SIGNED_IN', { user: { id: 'ana' } }); await espera();
  assert.equal(t.dentro(), true); assert.equal(t.login(), false); assert.equal(t.E.profile.id, 'ana');
  t.avisa('INITIAL_SESSION', null); await espera();
  assert.equal(t.dentro(), true);
  t.n.red = true; t.w.dispatchEvent(new t.w.Event('online')); await espera();
  assert.equal(t.E._sinRed, false); assert.equal(t.dentro(), true);
});

test('Abrir la app sin señal: entra con el último perfil aprobado; sin él, pide entrar', async () => {
  const con = await abrir({ sesion: 'ana', red: false, local: { 'edge18.perfil.v1': JSON.stringify(perfil('ana')) } });
  assert.equal(con.dentro(), true);
  const otro = await abrir({ sesion: 'beto', red: false, local: { 'edge18.perfil.v1': JSON.stringify(perfil('ana')) } });
  assert.equal(otro.dentro(), false);
  const vencido = await abrir({ sesion: 'ana', red: false, local: { 'edge18.perfil.v1': JSON.stringify(perfil('ana', { expires_at: '2020-01-01' })) } });
  assert.equal(vencido.dentro(), false);
});

test('Salir sin señal borra la sesión de verdad', async () => {
  const t = await abrir({ sesion: 'ana', prof: { ana: perfil('ana') } });
  t.n.red = false;
  await t.E.signOut(); await espera();
  assert.equal(t.w.localStorage.getItem(LLAVE), null);
  assert.equal(t.w.localStorage.getItem('edge18.perfil.v1'), null);
  assert.equal(t.dentro(), false); assert.equal(t.login(), true);
});

for (const [que, extra, dice] of [['suspendida', { status: 'suspended' }, /suspendido/], ['rechazada', { status: 'rejected' }, /no fue aceptada/], ['vencida', { expires_at: '2020-01-01' }, /venció/]]) {
  test('Cuenta ' + que + ': no entra y el login dice por qué', async () => {
    const t = await abrir({ prof: { ana: perfil('ana', extra) } });
    await t.entra('ana');
    assert.equal(t.dentro(), false);
    assert.match(t.err(), dice);
    assert.equal(t.w.localStorage.getItem(LLAVE), null);
  });
}

test('Contraseña correcta pero sin poder cargar la cuenta: lo dice', async () => {
  const t = await abrir({ red: false });
  await t.entra('ana');
  assert.match(t.err(), /No hay conexión/);
});

test('Entra otra cuenta en el mismo aparato: no ve lo de la anterior, y a su dueña le vuelve todo', async () => {
  const prof = { ana: perfil('ana'), beto: perfil('beto') };
  const t = await abrir({ prof });
  t.w.localStorage.setItem('edge18.dueno.v1', 'ana');
  t.w.localStorage.setItem('golfbets.v3', '{"de":"ana"}');
  t.w.localStorage.setItem('edge18.pendingScores.v1', '{"sin":"subir"}');
  await t.entra('beto');
  const ls = k => t.w.localStorage.getItem(k);
  assert.equal(t.n.recargas, 1);
  assert.match(t.w.document.getElementById('v').textContent, /Abriendo tu cuenta/); // y nada lo repinta
  t.a.ev('save()'); // nadie vuelve a escribir lo viejo antes de recargar
  assert.equal(ls('golfbets.v3'), null); assert.equal(ls('edge18.pendingScores.v1'), null); assert.equal(ls('edge18.dueno.v1'), 'beto');
  assert.ok(ls(LLAVE), 'la sesión de Beto sigue');
  const u = await abrir({ prof, local: { 'edge18.dueno.v1': 'beto', 'golfbets.v3': '{"de":"beto"}', 'edge18.de.ana.golfbets.v3': ls('edge18.de.ana.golfbets.v3'), 'edge18.de.ana.edge18.pendingScores.v1': ls('edge18.de.ana.edge18.pendingScores.v1') } });
  await u.entra('ana');
  assert.equal(u.w.localStorage.getItem('golfbets.v3'), '{"de":"ana"}');
  assert.equal(u.w.localStorage.getItem('edge18.pendingScores.v1'), '{"sin":"subir"}');
});

test('La misma cuenta, o un aparato que aún no tiene dueño, no recarga ni pierde nada', async () => {
  const t = await abrir({ sesion: 'ana', prof: { ana: perfil('ana') } });
  assert.equal(t.n.recargas, 0); assert.equal(t.w.localStorage.getItem('edge18.dueno.v1'), 'ana');
  t.avisa('TOKEN_REFRESHED', { user: { id: 'ana' } }); await espera();
  assert.equal(t.n.recargas, 0); assert.equal(t.dentro(), true);
});

test('Contraseña nueva: no se borra lo escrito y termina en el login con el aviso', async () => {
  const t = await abrir({ sesion: 'ana', prof: { ana: perfil('ana') } });
  t.avisa('PASSWORD_RECOVERY', { user: { id: 'ana' } }); await espera();
  const c = id => t.w.document.getElementById(id);
  c('rcPass').value = 'nueva12345'; c('rcPass2').value = 'nueva12345';
  t.avisa('SIGNED_IN', { user: { id: 'ana' } }); await espera();
  assert.equal(c('rcPass').value, 'nueva12345');
  await c('rcGo').onclick(); await espera(60);
  assert.equal(t.login(), true); assert.equal(t.dentro(), false);
  assert.match(t.err(), /Contraseña actualizada/);
});

test('Recargar a media "Contraseña nueva" vuelve a pedirla; al terminar ya no', async () => {
  const t = await abrir({ sesion: 'ana', prof: { ana: perfil('ana') } });
  t.avisa('PASSWORD_RECOVERY', { user: { id: 'ana' } }); await espera();
  assert.equal(t.w.sessionStorage.getItem('edge18.rec'), '1');
  await t.E.signOut(); await espera();
  assert.equal(t.w.sessionStorage.getItem('edge18.rec'), null);
});

test('Un nombre con comillas es el mismo aquí y en la nube (no se duplica)', async () => {
  const t = await abrir({ sesion: 'ana', prof: { ana: perfil('ana') } });
  t.a.ev(`S.players.push({id:'pm',name:'Juan "Memo" Pérez',hp:9});save()`);
  const local = t.a.ev("S.players.find(p=>p.id==='pm').name");
  assert.equal(local, t.E._sinCodigo('Juan "Memo" Pérez'));
  assert.equal(t.E._normName('Juan "Memo" Pérez'), t.E._normName(local));
  t.a.ev('save()'); assert.equal(t.a.ev("S.players.find(p=>p.id==='pm').name"), local, 'guardar otra vez no lo cambia');
});

test('Enlace de contraseña de otra persona: no entra ni toca los scores sin subir de la dueña', async () => {
  const mapa = '{"rounds":{"x":"R1"}}', pend = '{"g|r|p|1":{"gross":5}}';
  const t = await abrir({ prof: { beto: perfil('beto') }, local: { 'edge18.dueno.v1': 'ana', 'edge18.pendingScores.v1': pend, 'edge18.sbmap.v1': mapa, 'golfbets.v3': '{"de":"ana"}' } });
  let bajo = 0; t.E.loadPlayerSnapshot = async () => { bajo++; };
  t.w.localStorage.setItem(LLAVE, JSON.stringify({ access_token: 't', user: { id: 'beto' } }));
  t.avisa('PASSWORD_RECOVERY', { user: { id: 'beto' } }); await espera();
  assert.ok(t.w.document.getElementById('rcPass'));
  assert.equal(bajo, 0); assert.equal(t.dentro(), false); assert.equal(t.E.profile, null);
  const ls = k => t.w.localStorage.getItem(k);
  assert.equal(ls('edge18.pendingScores.v1'), pend); assert.equal(ls('edge18.sbmap.v1'), mapa); assert.equal(ls('edge18.dueno.v1'), 'ana');
  t.avisa('SIGNED_OUT', null); await espera(); // terminó en otra pestaña
  assert.equal(t.w.sessionStorage.getItem('edge18.rec'), null);
});

test('Dos pestañas: si en la otra entra alguien más, esta recarga y no guarda lo viejo', async () => {
  const t = await abrir({ sesion: 'ana', prof: { ana: perfil('ana'), beto: perfil('beto') } });
  t.w.localStorage.setItem('edge18.dueno.v1', 'beto'); t.w.localStorage.setItem('golfbets.v3', '{"de":"beto"}');
  t.w.dispatchEvent(new t.w.StorageEvent('storage', { key: 'edge18.dueno.v1', newValue: 'beto' }));
  t.a.ev('save()');
  assert.equal(t.n.recargas, 1); assert.equal(t.w.localStorage.getItem('golfbets.v3'), '{"de":"beto"}');
  const u = await abrir({ sesion: 'ana', prof: { ana: perfil('ana'), beto: perfil('beto') } }); // sin el aviso, por si no llega
  u.w.localStorage.setItem('edge18.dueno.v1', 'beto');
  u.w.localStorage.setItem(LLAVE, JSON.stringify({ access_token: 't', user: { id: 'beto' } }));
  u.avisa('SIGNED_IN', { user: { id: 'beto' } }); await espera();
  assert.equal(u.n.recargas, 1); assert.equal(u.dentro(), false);
});
