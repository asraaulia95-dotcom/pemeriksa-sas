let working = null;

async function listModels(key) {
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": key } });
  const j = await r.json().catch(() => ({}));
  const ver = (n) => parseFloat(n.split("-")[1]);
  const names = (j.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map((m) => m.name.replace("models/", ""))
    .filter((n) => /^gemini-[\d.]+-flash(-lite)?$/.test(n));
  const full = names.filter((n) => !n.endsWith("-lite")).sort((a, b) => ver(b) - ver(a));
  const lite = names.filter((n) => n.endsWith("-lite")).sort((a, b) => ver(b) - ver(a));
  return [...full, ...lite];
}

async function candidates(key) {
  if (process.env.GEMINI_MODEL) return [process.env.GEMINI_MODEL];
  let list = [];
  try { list = await listModels(key); } catch {}
  if (!list.length) list = ["gemini-2.5-flash", "gemini-2.5-flash-lite"];
  if (working && list.includes(working)) list = [working, ...list.filter((m) => m !== working)];
  return list.slice(0, 5);
}

async function callGemini(model, key, parts) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: "application/json", temperature: 0 } }),
  });
  const j = await r.json().catch(() => ({}));
  return { r, j };
}

exports.handler = async (event) => {
  const H = { "content-type": "application/json" };
  const gkey = process.env.GEMINI_API_KEY;

  if (event.httpMethod === "GET") {
    if (event.queryStringParameters && event.queryStringParameters.test && gkey) {
      const tried = [];
      for (const m of await candidates(gkey)) {
        const { r, j } = await callGemini(m, gkey, [{ text: 'Balas JSON: {"a":1}' }]);
        tried.push({ model: m, status: r.status, pesan: (j.error && j.error.message || "").slice(0, 160) });
        if (r.ok) break;
      }
      return { statusCode: 200, headers: H, body: JSON.stringify(tried, null, 1) };
    }
    return { statusCode: 200, headers: H, body: JSON.stringify({ ok: true, kode: !!process.env.KODE_AKSES }) };
  }
  if (event.httpMethod !== "POST") return { statusCode: 405, headers: H, body: "{}" };

  const kodeBenar = process.env.KODE_AKSES;
  const kode = event.headers["x-kode"] || event.headers["X-Kode"] || "";
  if (kodeBenar && kode !== kodeBenar) return { statusCode: 401, headers: H, body: JSON.stringify({ error: "kode salah" }) };

  let b;
  try { b = JSON.parse(event.body || "{}"); } catch { return { statusCode: 400, headers: H, body: "{}" }; }
  const content = (b.messages && b.messages[0] && b.messages[0].content) || [];

  if (gkey) {
    const parts = content.map((c) =>
      c.type === "image"
        ? { inline_data: { mime_type: c.source.media_type, data: c.source.data } }
        : { text: c.text });
    let last = { status: 500, body: { error: "tidak ada model" } };
    for (const m of await candidates(gkey)) {
      const { r, j } = await callGemini(m, gkey, parts);
      if (r.ok) {
        working = m;
        const text = ((j.candidates || [])[0]?.content?.parts || []).map((p) => p.text || "").join("");
        return { statusCode: 200, headers: H, body: JSON.stringify({ content: [{ type: "text", text }] }) };
      }
      last = { status: r.status, body: j };
      if (![429, 503, 404].includes(r.status)) break;
    }
    return { statusCode: last.status, headers: H, body: JSON.stringify(last.body) };
  }

  if (!process.env.ANTHROPIC_API_KEY)
    return { statusCode: 500, headers: H, body: JSON.stringify({ error: "Isi GEMINI_API_KEY atau ANTHROPIC_API_KEY di Netlify" }) };
  b.model = "claude-sonnet-5-5";
  b.max_tokens = Math.min(+b.max_tokens || 4000, 4000);
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify(b),
  });
  return { statusCode: r.status, headers: H, body: await r.text() };
};
