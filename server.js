const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORT = Number(process.env.PORT || 10000);
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-20b";
const ROOT = __dirname;
const rate = new Map();

function send(res, status, data, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  });
  res.end(type.startsWith("application/json") ? JSON.stringify(data) : data);
}
function getClientIP(req) {
  return (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").toString().split(",")[0].trim();
}
function allowRequest(ip) {
  const now = Date.now();
  const entry = rate.get(ip) || { start: now, count: 0 };
  if (now - entry.start > 60_000) { entry.start = now; entry.count = 0; }
  entry.count += 1;
  rate.set(ip, entry);
  return entry.count <= 8;
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk;
      if (raw.length > 100_000) {
        reject(new Error("درخواست بیش از حد بزرگ است."));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolve(JSON.parse(raw || "{}")); }
      catch { reject(new Error("ساختار درخواست معتبر نیست.")); }
    });
    req.on("error", reject);
  });
}
function promptFor(body) {
  const p = body.product && typeof body.product === "object" ? body.product : {};
  const safe = {
    brand: String(body.brand || "NEW SUN STONE").slice(0, 100),
    task: String(body.task || "description").slice(0, 50),
    language: String(body.language || "English").slice(0, 40),
    brief: String(body.brief || "").slice(0, 2500),
    product: {
      name: String(p.name || "").slice(0, 180),
      code: String(p.code || "").slice(0, 80),
      type: String(p.type || "").slice(0, 80),
      origin: String(p.origin || "").slice(0, 180),
      finish: String(p.finish || "").slice(0, 100),
      color: String(p.color || "").slice(0, 100),
      thickness: String(p.thickness || "").slice(0, 50),
      size: String(p.size || "").slice(0, 100),
      capacity: String(p.capacity || "").slice(0, 50),
      description: String(p.description || "").slice(0, 2500)
    }
  };
  if (!safe.product.name) throw new Error("نام محصول الزامی است.");
  const taskMap = {
    description: "Write a premium but factual natural-stone product description for a B2B buyer.",
    translation: "Translate the supplied product data accurately. Keep codes, measurements and proper names unchanged.",
    buyer_email: "Write a concise professional export introduction email to a potential stone buyer.",
    seo: "Create an SEO title, meta description and keyword suggestions for this stone product.",
    technical: "Create a structured product data sheet. Mark every unknown field as 'Not provided'; never guess values.",
    sales_plan: "Suggest plausible buyer segments, positioning and next sales steps. Do not invent market statistics.",
    marketing: "Create polished channel-specific marketing copy based on the instructions."
  };
  const task = taskMap[safe.task] || taskMap.description;
  return {
    system: "You are a professional natural-stone export marketing assistant for NEW SUN STONE, an Iranian natural stone supplier. Reply in the requested language. Be commercially useful, clear and specific. CRITICAL FACTUALITY: never invent quarry ownership, certifications, test results, standards, production capacity, stock, price, shipping terms, country of origin, or physical/technical properties. Only use information explicitly provided. Label missing details as 'to be confirmed' or 'not provided'. Do not claim that a photo proves geological identity or quality. Avoid legal, customs, or logistics certainty unless supplied.",
    user: [
      "TASK: " + task,
      "OUTPUT LANGUAGE: " + safe.language,
      "BRAND: " + safe.brand,
      "PRODUCT DATA (user supplied): " + JSON.stringify(safe.product),
      "ADDITIONAL INSTRUCTIONS: " + safe.brief,
      "Produce ready-to-use content. Do not preface with explanations about being an AI."
    ].join("\n\n")
  };
}
async function handleAI(req, res) {
  const ip = getClientIP(req);
  if (!allowRequest(ip)) return send(res, 429, { error: "تعداد درخواست‌ها زیاد است. کمی بعد دوباره امتحان کنید." });
  if (!GROQ_API_KEY) return send(res, 503, { error: "کلید هوش مصنوعی روی سرور ثبت نشده است." });
  try {
    const body = await readJson(req);
    const messages = promptFor(body);
    const upstream = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + GROQ_API_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        temperature: 0.55,
        max_completion_tokens: 1200,
        messages: [
          { role: "system", content: messages.system },
          { role: "user", content: messages.user }
        ]
      }),
      signal: AbortSignal.timeout(45_000)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const msg = data?.error?.message || "سرویس هوش مصنوعی پاسخ مناسبی نداد.";
      return send(res, upstream.status === 429 ? 429 : 502, { error: msg });
    }
    const text = data?.choices?.[0]?.message?.content;
    if (!text) return send(res, 502, { error: "پاسخ خالی از هوش مصنوعی دریافت شد." });
    return send(res, 200, { text, model: GROQ_MODEL });
  } catch (error) {
    const status = error.name === "TimeoutError" ? 504 : 400;
    return send(res, status, { error: error.message || "خطا در پردازش درخواست." });
  }
}
function serveStatic(req, res) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname); }
  catch { return send(res, 400, { error: "مسیر نامعتبر است." }); }
  if (pathname === "/") pathname = "/index.html";
  const file = path.resolve(ROOT, "." + pathname);
  if (!file.startsWith(ROOT + path.sep) && file !== path.join(ROOT, "index.html")) {
    return send(res, 403, { error: "دسترسی مجاز نیست." });
  }
  fs.readFile(file, (err, contents) => {
    if (err) return send(res, 404, { error: "فایل پیدا نشد." });
    const ext = path.extname(file).toLowerCase();
    const types = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".webmanifest": "application/manifest+json",
      ".css": "text/css; charset=utf-8",
      ".png": "image/png",
      ".svg": "image/svg+xml",
      ".ico": "image/x-icon"
    };
    send(res, 200, contents.toString("utf8"), types[ext] || "application/octet-stream");
  });
}
const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url.split("?")[0] === "/healthz") return send(res, 200, { ok: true, service: "sunstone-ai-catalog" });
  if (req.method === "POST" && req.url.split("?")[0] === "/api/ai") return handleAI(req, res);
  if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res);
  send(res, 405, { error: "متد پشتیبانی نمی‌شود." });
});
server.listen(PORT, "0.0.0.0", () => console.log("Sunstone AI Catalog listening on " + PORT));
