const ECNU_ENDPOINT = "https://chat.ecnu.edu.cn/open/api/v1/chat/completions";
const ALLOWED_MODELS = new Set(["ecnu-max", "ecnu-plus"]);
const MAX_IMAGES = 4;
const MAX_IMAGE_DATA_URL_LENGTH = 4_800_000;
const MAX_TOTAL_IMAGE_DATA_LENGTH = 16_000_000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function normalizeText(content) {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((item) => (typeof item === "string" ? item : item?.text || ""))
      .join("")
      .trim();
  }
  return "";
}

function normalizeImages(value) {
  if (value === undefined) return { images: [] };
  if (!Array.isArray(value)) return { error: "图片内容格式无法识别。" };
  if (value.length > MAX_IMAGES) return { error: `每道测试题最多上传 ${MAX_IMAGES} 张图片。` };

  const images = [];
  let totalLength = 0;
  for (const item of value) {
    const dataUrl = String(typeof item === "string" ? item : item?.dataUrl || "").trim();
    if (!/^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(dataUrl)) {
      return { error: "图片需要使用 JPG、PNG 或 WebP 格式。" };
    }
    if (dataUrl.length > MAX_IMAGE_DATA_URL_LENGTH) {
      return { error: "其中一张图片体积较大，请压缩后重新上传。" };
    }
    totalLength += dataUrl.length;
    if (totalLength > MAX_TOTAL_IMAGE_DATA_LENGTH) {
      return { error: "本题图片的总体积较大，请减少图片数量或压缩图片。" };
    }
    images.push(dataUrl);
  }
  return { images };
}

async function generateOne(request, env) {
  const apiKey = String(request.headers.get("x-ecnu-api-key") || env.ECNU_API_KEY || "").trim();
  if (!apiKey) {
    return json({ error: "请在网页中输入华东师大 API 令牌。" }, 401);
  }

  let input;
  try {
    input = await request.json();
  } catch {
    return json({ error: "请求内容需要使用 JSON 格式。" }, 400);
  }
  if (!input || typeof input !== "object") {
    return json({ error: "请求内容格式无法识别。" }, 400);
  }

  const model = ALLOWED_MODELS.has(input.model)
    ? input.model
    : ALLOWED_MODELS.has(env.ECNU_DEFAULT_MODEL)
      ? env.ECNU_DEFAULT_MODEL
      : "ecnu-max";
  const instructions = String(input.instructions || "").trim();
  const prompt = String(input.prompt || "").trim();
  const temperature = Math.max(0, Math.min(1, Number(input.temperature ?? 0.7)));
  const normalizedImages = normalizeImages(input.images);
  if (normalizedImages.error) return json({ error: normalizedImages.error }, 400);
  const images = normalizedImages.images;

  if (!instructions || (!prompt && !images.length)) {
    return json({ error: "候选 SKILL 与测试题文字或图片需要填写。" }, 400);
  }
  if (instructions.length > 60_000 || prompt.length > 30_000) {
    return json({ error: "本次输入超过网页设置的长度范围。" }, 400);
  }

  const userText = prompt || "请阅读图片中的内容，并按照系统指令完成任务。";
  const userContent = images.length
    ? [
        { type: "text", text: userText },
        ...images.map((url) => ({ type: "image_url", image_url: { url } })),
      ]
    : userText;

  let upstream;
  try {
    upstream = await fetch(ECNU_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: instructions },
          { role: "user", content: userContent },
        ],
        temperature,
        stream: false,
      }),
    });
  } catch {
    return json({ error: "暂时无法连接华东师大 API，请稍后重试。" }, 502);
  }

  let payload;
  try {
    payload = await upstream.json();
  } catch {
    return json({ error: `华东师大 API 返回了无法读取的内容（HTTP ${upstream.status}）。` }, 502);
  }

  if (!upstream.ok) {
    const detail = normalizeText(payload?.error?.message || payload?.message || "");
    const safeDetail = detail.slice(0, 240);
    return json(
      {
        error: safeDetail
          ? `生成失败（HTTP ${upstream.status}）：${safeDetail}`
          : `生成失败（HTTP ${upstream.status}）。`,
      },
      upstream.status === 429 ? 429 : 502,
    );
  }

  const text = normalizeText(payload?.choices?.[0]?.message?.content);
  if (!text) {
    return json({ error: "华东师大 API 本次未返回文本内容。" }, 502);
  }

  return json({
    text,
    model,
    responseId: payload.id || null,
    usage: payload.usage || null,
  });
}

async function verifyToken(request, env) {
  const apiKey = String(request.headers.get("x-ecnu-api-key") || env.ECNU_API_KEY || "").trim();
  if (!apiKey) return json({ valid: false, error: "请输入华东师大 API 令牌。" }, 400);

  let upstream;
  try {
    upstream = await fetch("https://chat.ecnu.edu.cn/open/api/v1/models", {
      headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
    });
  } catch {
    return json({ valid: false, error: "暂时无法连接华东师大 API。" }, 502);
  }

  if (!upstream.ok) {
    return json({ valid: false, error: `令牌验证失败（HTTP ${upstream.status}）。` }, 401);
  }
  return json({ valid: true, provider: "ChatECNU" });
}

export default {
  async fetch(request, env, ctx) {
    void ctx;
    const url = new URL(request.url);

    if (url.pathname === "/api/status" && request.method === "GET") {
      return json({
        configured: Boolean(env.ECNU_API_KEY),
        defaultModel: ALLOWED_MODELS.has(env.ECNU_DEFAULT_MODEL)
          ? env.ECNU_DEFAULT_MODEL
          : "ecnu-max",
        provider: "ChatECNU",
      });
    }

    if (url.pathname === "/api/generate-one" && request.method === "POST") {
      return generateOne(request, env);
    }

    if (url.pathname === "/api/verify-token" && request.method === "POST") {
      return verifyToken(request, env);
    }

    if (url.pathname === "/favicon.ico") {
      return new Response(null, { status: 204 });
    }

    if (url.pathname !== "/") {
      return new Response("Not found", { status: 404 });
    }

    return new Response(page, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  },
};
