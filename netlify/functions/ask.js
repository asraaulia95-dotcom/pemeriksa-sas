let cached = null;
async function pickModel(key) {
  if (process.env.GEMINI_MODEL) return process.env.GEMINI_MODEL;
  if (cached) return cached;
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": key } });
    const j = await r.json();
    const c = (j.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent") && /^models\/gemini-[\d.]+-flash$/.test(m.name))
      .map((m) => m.name.replace("models/", ""))
      .sort((x, y) => parseFloat(y.split("-")[1]) - parseFloat(x.split("-")[1]));
    if (c.length) return (cached = c[0]);
  } catch {}
  return "gemini-2.5-flash";
}

exports.handler = async (event) => {
  const H = { "content-type": "application/json" };
  if (event.httpMethod === "GET") return { statusCode: 200, headers: H, body: JSON.stringify({ ok: true, kode: !!process.env.KODE_AKSES }) };
  if (event.httpMethod !== "POST") return { statusCode: 405, headers: H, body: "{}" };

  const kodeBenar = process.env.KODE_AKSES;
  const kode = event.headers["x-kode"] || event.headers["X-Kode"] || "";
  if (kodeBenar && kode !== kodeBenar) return { statusCode: 401, headers: H, body: JSON.stringify({ error: "kode salah" }) };

  let b;
  try { b = JSON.parse(event.body || "{}"); } catch { return { statusCode: 400, headers: H, body: "{}" }; }
  const content = (b.messages && b.messages[0] && b.messages[0].content) || [];

  if (process.env.GEMINI_API_KEY) {
    const parts = content.map((c) =>
      c.type === "image"
        ? { inline_data: { mime_type: c.source.media_type, data: c.source.data } }
        : { text: c.text });
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${await pickModel(process.env.GEMINI_API_KEY)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: "application/json", temperature: 0 } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { statusCode: r.status, headers: H, body: JSON.stringify(j) };
    const text = ((j.candidates || [])[0]?.content?.parts || []).map((p) => p.text || "").join("");
    return { statusCode: 200, headers: H, body: JSON.stringify({ content: [{ type: "text", text }] }) };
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
