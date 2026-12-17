const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORT = Number(process.env.PORT || 10000);
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-20b";
const GROQ_VISION_MODEL = process.env.GROQ_VISION_MODEL || "qwen/qwen3.8-27b";
const ROOT = __dirname;
const rate = new Map();
const MAX_BODY_BYTES = 11 * 1024 * 1024;
const MAX_IMAGES = 3;
const MAX_IMAGE_CHARS = 3_000_000;

function send(res, status, data, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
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
  if (rate.size > 5000) {
    for (const [key, value] of rate) if (now - value.start > 120_000) rate.delete(key);
  }
  return entry.count <= 8;
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    let bytes = 0;
    req.on("data", chunk => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        reject(new Error("حجم درخواست و تصاویر بیش از حد مجاز است. حداکثر سه عکس کم‌حجم انتخاب کنید."));
        req.destroy();
        return;
      }
      raw += chunk.toString("utf8");
    });
    req.on("end", () => {
      try { resolve(JSON.parse(raw || "{}")); }
      catch { reject(new Error("ساختار درخواست معتبر نیست.")); }
    });
    req.on("error", reject);
  });
}
function validateImages(input) {
  if (input == null) return [];
  if (!Array.isArray(input)) throw new Error("فهرست عکس‌ها معتبر نیست.");
  if (input.length > MAX_IMAGES) throw new Error("برای هر درخواست حداکثر سه عکس انتخاب کنید.");
  let total = 0;
  return input.map((item, index) => {
    if (typeof item !== "string" || item.length > MAX_IMAGE_CHARS ||
        !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(item)) {
      throw new Error("فرمت عکس شماره " + (index + 1) + " معتبر نیست.");
    }
    total += item.length;
    return item;
  }).filter(Boolean).filter(() => {
    if (total > 8_000_000) throw new Error("مجموع حجم عکس‌ها زیاد است؛ عکس‌ها را کوچک‌تر کنید.");
    return true;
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
      stockQty: String(p.stockQty || "").slice(0, 50),
      description: String(p.description || "").slice(0, 2500)
    }
  };
  if (!safe.product.name) throw new Error("نام محصول الزامی است.");
  const taskMap = {
    description: "Write a premium, factual natural-stone product description for international B2B buyers. Use the image only for visible appearance.",
    translation: "Translate the supplied product data accurately. Keep codes, measurements and proper names unchanged.",
    buyer_email: "Write a concise professional export introduction email to a potential stone buyer.",
    seo: "Create an SEO title, meta description, search keywords and image alt text for this stone product.",
    technical: "Create a structured product data sheet. Mark every unknown field as 'Not provided'; never guess values.",
    sales_plan: "Suggest plausible buyer segments, positioning, questions to qualify a buyer and next sales steps. Do not invent market statistics.",
    marketing: "Create polished channel-specific marketing copy based on the instructions.",
    visual_analysis: "Analyze the visible image(s) for color family, veining, visible texture, surface appearance, pattern direction, lighting and composition. Separate direct observations from uncertain impressions. Do not identify geological stone type, quarry, mineral composition, durability, grade or authenticity from a photo.",
    listing_from_photo: "Create a polished multilingual-ready product listing using the supplied metadata and visual observations only. Do not infer technical or origin claims from images.",
    photo_feedback: "Give a professional product-photography review: framing, lighting, reflections, background, focus, color balance and concrete retake suggestions. Do not assess stone quality or authenticity.",
    stone_photo_comparison: "Compare the visible appearance of the supplied photos: color, veins, patterns, finish impression and visual consistency. Do not claim they are the same geological material or batch.",
    catalog_strategy: "Create a premium catalog editorial plan: cover direction, collection grouping, product-page hierarchy, short headlines and recommended image order. Use only supplied facts."
  };
  const task = taskMap[safe.task] || taskMap.description;
  const images = validateImages(body.images);
  const imageTasks = ["visual_analysis", "listing_from_photo", "photo_feedback", "stone_photo_comparison"];
  if (imageTasks.includes(safe.task) && images.length === 0) {
    throw new Error("برای این نوع تحلیل، ابتدا حداقل یک عکس انتخاب کنید.");
  }
  if (safe.task === "stone_photo_comparison" && images.length < 2) {
    throw new Error("برای مقایسه، حداقل دو عکس انتخاب کنید.");
  }
  return {
    images,
    system: "You are the senior visual merchandising, product-copy and export assistant for NEW SUN STONE, an Iranian natural-stone supplier. Reply in the requested language with polished, practical, commercially useful output. STRICT FACTUALITY: never invent quarry ownership, geographic origin, certifications, test results, standards, production capacity, stock, price, shipping terms or physical/technical properties. A photo can support descriptions of visible color, pattern, texture, apparent finish, framing and lighting only; it cannot establish geological identity, mineral composition, authenticity, durability, grade or test performance. Clearly mark uncertain visual impressions. Use the supplied product fields as user-provided data, not independently verified facts. If a value is missing, say 'to be confirmed' or 'not provided'.",
    userText: [
      "TASK: " + task,
      "OUTPUT LANGUAGE: " + safe.language,
      "BRAND: " + safe.brand,
      "PRODUCT DATA (user supplied): " + JSON.stringify(safe.product),
      "ADDITIONAL INSTRUCTIONS: " + safe.brief,
      images.length ? "IMAGE INPUT: Inspect only visible visual details. Do not infer hidden or certified properties." : "IMAGE INPUT: No image was supplied.",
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
    const prompt = promptFor(body);
    const usesVision = prompt.images.length > 0;
    const userContent = usesVision
      ? [{ type: "text", text: prompt.userText }, ...prompt.images.map(url => ({
          type: "image_url",
          image_url: { url }
        }))]
      : prompt.userText;
    const model = usesVision ? GROQ_VISION_MODEL : GROQ_MODEL;
    const upstream = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + GROQ_API_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model,
        temperature: usesVision ? 0.35 : 0.55,
        max_completion_tokens: usesVision ? 1800 : 1500,
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: userContent }
        ]
      }),
      signal: AbortSignal.timeout(60_000)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const msg = data?.error?.message || "سرویس هوش مصنوعی پاسخ مناسبی نداد.";
      return send(res, upstream.status === 429 ? 429 : 502, { error: String(msg).slice(0, 500) });
    }
    const text = data?.choices?.[0]?.message?.content;
    if (!text) return send(res, 502, { error: "پاسخ خالی از هوش مصنوعی دریافت شد." });
    return send(res, 200, { text, model, vision: usesVision });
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
  if (req.method === "GET" && req.url.split("?")[0] === "/healthz") {
    return send(res, 200, { ok: true, service: "sunstone-ai-catalog", visionModel: GROQ_VISION_MODEL });
  }
  if (req.url.split("?")[0] === "/api/ai" && req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" });
    return res.end();
  }
  if (req.method === "POST" && req.url.split("?")[0] === "/api/ai") return handleAI(req, res);
  if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res);
  send(res, 405, { error: "متد پشتیبانی نمی‌شود." });
});
server.listen(PORT, "0.0.0.0", () => console.log("Sunstone AI Catalog listening on " + PORT));
