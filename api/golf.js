// Función de Vercel: consulta GolfCore sin exponer la llave en la app.
// Portada de la función de Netlify `golf` de 18 EDGE (misma lógica).
// La app la sigue llamando en /.netlify/functions/golf (rewrite en vercel.json).
// Uso:  ?near=LAT,LNG&radius=31  -> campos cercanos (radius en millas, máx 250)
//       ?slug=el-bosque-country-club -> detalle del campo (par y ventajas)
// Llave: variable de entorno GOLFCORE_KEY en Vercel (nunca en el código).
const BASE = 'https://api.golfcore.org/v1';

module.exports = async (req, res) => {
  const q = req.query || {};
  const send = (code, body, raw) => {
    res.setHeader('content-type', 'application/json');
    res.setHeader('cache-control', code === 200 ? 'public, max-age=3600' : 'no-store');
    res.status(code).send(raw ? body : JSON.stringify(body));
  };
  let url;
  if (q.slug) {
    if (!/^[a-z0-9-]+$/i.test(q.slug)) return send(400, { error: 'slug inválido' });
    url = `${BASE}/courses/${q.slug}`;
  } else if (q.near) {
    if (!/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(q.near)) return send(400, { error: 'near inválido' });
    const radius = Math.min(250, Math.max(1, Number(q.radius) || 31));
    url = `${BASE}/courses?near=${q.near}&radius=${radius}&limit=30`;
  } else return send(400, { error: 'Falta near o slug' });
  const headers = { accept: 'application/json' };
  if (process.env.GOLFCORE_KEY) headers.authorization = `Bearer ${process.env.GOLFCORE_KEY}`;
  try {
    const r = await fetch(url, { headers });
    const text = await r.text();
    if (!r.ok) return send(r.status, { error: 'GolfCore respondió ' + r.status, detail: text.slice(0, 300) });
    return send(200, text, true);
  } catch (e) {
    return send(502, { error: 'No se pudo contactar a GolfCore' });
  }
};
