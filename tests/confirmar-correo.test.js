// Registro con correo confirmado (2026-12-30).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp, BOSQUE_PAR, BOSQUE_VENT } = require('./escenario');
const raiz = path.join(__dirname, '..');

const app = nuevaApp();
app.ev(fs.readFileSync(path.join(raiz, 'caddie.js'), 'utf8'));
const vis = id => app.ev(`document.getElementById('${id}').style.display`);
const login = stub => app.ev(`S.unlocked=false;S.courses={eb:{name:'El Bosque',par:${JSON.stringify(BOSQUE_PAR)},vent:${JSON.stringify(BOSQUE_VENT)}}};window.EDGE18=Object.assign(window.EDGE18||{},{configured:true,profile:null,session:null},${stub});vLogin()`);

test('Registro: al crear la cuenta pide confirmar el correo y dice a cuál se mandó', async () => {
  login('{signUp:async()=>({user:{id:1},session:null})}');
  app.ev(`document.getElementById('lgSignup').click();document.getElementById('suFed').value='Ana López';document.getElementById('suEmail').value='Ana@Correo.com ';
    (function(){const k=Object.keys(S.courses).find(k=>dbTeesFor(S.courses[k].name));const c=document.getElementById('suCourse');c.value=k;c.onchange();document.getElementById('suTee').value='0';document.getElementById('suCh').value='14'})()`);
  await app.ev("document.getElementById('suGo').onclick()");
  assert.equal(vis('cfBox'), 'block');
  assert.equal(vis('suBox'), 'none');
  assert.equal(app.ev("document.getElementById('cfEmail').textContent"), 'ana@correo.com');
});

test('Login sin confirmar: lleva a la pantalla para reenviar el enlace', async () => {
  login("{signIn:async()=>{throw new Error('Email not confirmed')},resendConfirmation:async e=>{window._re=e}}");
  app.ev("document.getElementById('lgEmail').value='beto@correo.com';document.getElementById('lgPass').value='x'");
  await app.ev("document.getElementById('lgGo').onclick()");
  assert.equal(vis('cfBox'), 'block');
  await app.ev("document.getElementById('cfGo').onclick()");
  assert.equal(app.ev('window._re'), 'beto@correo.com');
  assert.match(app.ev("document.getElementById('cfMsg').textContent"), /otro enlace/);
});

test('Otros errores del login se quedan en el login', async () => {
  login("{signIn:async()=>{throw new Error('Invalid login credentials')}}");
  app.ev("document.getElementById('lgEmail').value='beto@correo.com';document.getElementById('lgPass').value='x'");
  await app.ev("document.getElementById('lgGo').onclick()");
  assert.equal(vis('cfBox'), 'none');
  assert.match(app.ev("document.getElementById('lgErr').textContent"), /incorrectos/);
});

test('El registro pide nombre con apellido y la app ya no llama a notify-admin', () => {
  const s = fs.readFileSync(path.join(raiz, 'supabase.js'), 'utf8');
  assert.match(s, /Escribe tu nombre completo, con apellido/);
  assert.doesNotMatch(s, /functions\/v1\/notify-admin/);
});

test('El aviso de contraseña actualizada no se borra si el login se pinta otra vez', () => {
  login('{}');
  app.ev('window._pwResetDone=true;vLogin();vLogin()');
  assert.match(app.ev("document.getElementById('lgErr').textContent"), /Contraseña actualizada/);
  app.ev('window._lgMsg=null');
});

// Fabricio Jiménez (2026-12-31): puso su nombre con espacio y acento en Usuario
// y el error lo mandaba al paso 1, como si su nombre completo estuviera mal.
const registro = usuario => {
  login('{}');
  app.ev(`window._enviado=null;window.EDGE18.client={auth:{signUp:async d=>{window._enviado=d;return {data:{user:{id:'1',identities:[{}]},session:null}}}}};
    document.getElementById('lgSignup').click();
    (function(){const k=Object.keys(S.courses).find(k=>dbTeesFor(S.courses[k].name));const c=document.getElementById('suCourse');c.value=k;c.onchange();document.getElementById('suTee').value='0';document.getElementById('suCh').value='14'})();
    document.getElementById('suFed').value='Fabricio Jiménez';document.getElementById('suNext').click();
    document.getElementById('suEmail').value='fabricio@correo.com';document.getElementById('suPass').value='12345678';
    document.getElementById('suUser').value=${JSON.stringify(usuario)}`);
  return app.ev("document.getElementById('suGo').onclick()");
};
const conSupabase = () => { app.ev(fs.readFileSync(path.join(raiz, 'supabase.js'), 'utf8')); };

test('Usuario con espacio y acento se arregla solo y la cuenta se crea', async () => {
  conSupabase();
  await registro('Fabricio Jiménez');
  assert.equal(app.ev("document.getElementById('suErr1').textContent+document.getElementById('suErr').textContent"), '');
  assert.equal(app.ev('window._enviado.options.data.username'), 'fabricio_jimenez');
  assert.equal(app.ev('window._enviado.options.data.federation_name'), 'Fabricio Jiménez');
  assert.equal(vis('cfBox'), 'block');
});

test('Al salir del campo Usuario se ve cómo va a quedar', () => {
  conSupabase();
  login('{}');
  app.ev("const _u=document.getElementById('suUser');_u.value=' Toño  Núñez ';_u.dispatchEvent(new Event('change'))");
  assert.equal(app.ev("document.getElementById('suUser').value"), 'Tono_Nunez');
});

test('Un usuario muy corto da el error en el paso 2, junto al campo', async () => {
  conSupabase();
  await registro('Jo');
  assert.match(app.ev("document.getElementById('suErr').textContent"), /usuario debe tener de 3 a 30/);
  assert.equal(vis('suStep2'), 'block');
  assert.equal(app.ev('window._enviado'), null);
});

// Pendientes menores del acceso (2026-12-31)
const txt = id => app.ev(`document.getElementById('${id}').textContent`);
const pon = o => Object.entries(o).forEach(([k, v]) => app.ev(`document.getElementById('${k}').value=${JSON.stringify(v)}`));
const eligeCampo = () => app.ev("(function(){const c=document.getElementById('suCourse');c.value=[...c.options].map(o=>o.value).filter(Boolean)[0];c.onchange();document.getElementById('suTee').value='0'})()");
test('Continuar revisa el paso 1 y no avanza con datos faltantes', () => {
  login('{}'); app.ev("document.getElementById('lgSignup').click()");
  const sigue = () => app.ev("document.getElementById('suNext').onclick()");
  sigue(); assert.equal(vis('suStep2'), 'none'); assert.match(txt('suErr1'), /Federación/);
  pon({ suFed: 'Ana' }); sigue(); assert.match(txt('suErr1'), /apellido/);
  pon({ suFed: 'Ana López' }); sigue(); assert.match(txt('suErr1'), /Elige el campo/);
  eligeCampo(); sigue(); assert.match(txt('suErr1'), /handicap de campo/); assert.equal(app.ev('document.activeElement.id'), 'suCh');
  pon({ suCh: '14', suPhone: '123' }); sigue(); assert.match(txt('suErr1'), /10 dígitos/);
  pon({ suPhone: '', suBirth: '2015-01-01' }); sigue(); assert.match(txt('suErr1'), /mayor de 18/);
  pon({ suBirth: '' }); sigue(); assert.equal(vis('suStep2'), 'block'); assert.equal(txt('suErr1'), '');
});
test('Login vacío avisa en español sin ir al servidor', async () => {
  login('{signIn:async()=>{window._fue=1}}'); app.ev('window._fue=0');
  await app.ev("document.getElementById('lgGo').onclick()");
  assert.equal(txt('lgErr'), 'Escribe tu correo y tu contraseña.'); assert.equal(app.ev('window._fue'), 0);
});
test('El registro ofrece todo el catálogo de la nube, sin repetir, y calcula con sus mesas', async () => {
  const par = Array(18).fill(4);
  app.ev('window._suCat=null');
  login(`{client:{rpc:async n=>({data:n==='campos_registro'?[{name:'EL BOSQUE',par:${JSON.stringify(par)},tees:[]},{name:'Campo Nuevo QA',par:${JSON.stringify(par)},tees:[{name:'Azules',cr:72,slope:113}]},{name:'Sin mesas QA',par:${JSON.stringify(par)},tees:[]}]:[],error:null})}}`);
  app.ev("document.getElementById('lgSignup').click()"); await new Promise(r => setTimeout(r, 20));
  const op = app.ev("[...document.getElementById('suCourse').options].map(o=>o.textContent).join('|')");
  assert.match(op, /Campo Nuevo QA/); assert.doesNotMatch(op, /EL BOSQUE|Sin mesas QA/);
  app.ev("(function(){const c=document.getElementById('suCourse');c.value=[...c.options].find(o=>o.textContent==='Campo Nuevo QA').value;c.onchange();document.getElementById('suTee').value='0';document.getElementById('suCh').value='14';document.getElementById('suCh').oninput()})()");
  assert.match(txt('suHiCalc'), /14\.0/);
  assert.equal(app.ev("Object.values(S.courses).some(c=>c.name==='Campo Nuevo QA')"), false);
  app.ev('window._suCat=null');
});
test('Los errores del servidor salen en español', () => {
  for (const [en, es] of [['missing email or phone', /Escribe tu correo/], ['Unable to validate email address: invalid format', /no es válido/], ['Error sending confirmation email', /mandar el correo/], ['email rate limit exceeded', /mandar el correo/], ['Database error saving new user', /problema/], ['Password is known to be weak and easy to guess, please choose a different one.', /muy fácil/]])
    assert.match(app.ev(`errMsg({message:${JSON.stringify(en)}})`), es);
});
