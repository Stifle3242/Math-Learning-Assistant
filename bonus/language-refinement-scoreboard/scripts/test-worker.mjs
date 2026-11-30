import assert from "node:assert/strict";
import worker from "../worker/runtime.js";

const statusResponse = await worker.fetch(
  new Request("https://example.test/api/status"),
  {},
  {},
);
assert.equal(statusResponse.status, 200);
assert.deepEqual(await statusResponse.json(), {
  configured: false,
  defaultModel: "ecnu-max",
  provider: "ChatECNU",
});

const missingSecret = await worker.fetch(
  new Request("https://example.test/api/generate-one", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "ecnu-max",
      instructions: "Use clear Chinese.",
      prompt: "Explain groups.",
      temperature: 0.7,
    }),
  }),
  {},
  {},
);
assert.equal(missingSecret.status, 401);

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (url === "https://chat.ecnu.edu.cn/open/api/v1/models") {
    assert.equal(options.headers.authorization, "Bearer browser-secret");
    return new Response(JSON.stringify({ data: [{ id: "ecnu-max" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  assert.equal(url, "https://chat.ecnu.edu.cn/open/api/v1/chat/completions");
  assert.equal(options.headers.authorization, "Bearer browser-secret");
  const payload = JSON.parse(options.body);
  assert.equal(payload.model, "ecnu-plus");
  assert.equal(payload.messages[0].role, "system");
  assert.equal(payload.temperature, 0.6);
  assert.equal(payload.messages[1].content[0].type, "text");
  assert.equal(payload.messages[1].content[0].text, "Explain groups.");
  assert.equal(payload.messages[1].content[1].type, "image_url");
  assert.match(payload.messages[1].content[1].image_url.url, /^data:image\/png;base64,/);
  return new Response(
    JSON.stringify({
      id: "chatcmpl-test",
      choices: [{ message: { content: "测试回答" } }],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
};

try {
  const generated = await worker.fetch(
    new Request("https://example.test/api/generate-one", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-ecnu-api-key": "browser-secret",
      },
      body: JSON.stringify({
        model: "ecnu-plus",
        instructions: "Use clear Chinese.",
        prompt: "Explain groups.",
        images: [{ dataUrl: "data:image/png;base64,iVBORw0KGgo=" }],
        temperature: 0.6,
      }),
    }),
    {},
    {},
  );
  assert.equal(generated.status, 200);
  const body = await generated.json();
  assert.equal(body.text, "测试回答");
  assert.equal(body.model, "ecnu-plus");
  assert.equal(body.usage.total_tokens, 20);

  const invalidImage = await worker.fetch(
    new Request("https://example.test/api/generate-one", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-ecnu-api-key": "browser-secret",
      },
      body: JSON.stringify({
        model: "ecnu-plus",
        instructions: "Use clear Chinese.",
        prompt: "Explain groups.",
        images: [{ dataUrl: "https://example.test/image.png" }],
      }),
    }),
    {},
    {},
  );
  assert.equal(invalidImage.status, 400);

  const verified = await worker.fetch(
    new Request("https://example.test/api/verify-token", {
      method: "POST",
      headers: { "x-ecnu-api-key": "browser-secret" },
    }),
    {},
    {},
  );
  assert.equal(verified.status, 200);
  assert.deepEqual(await verified.json(), { valid: true, provider: "ChatECNU" });
} finally {
  globalThis.fetch = originalFetch;
}

console.log("Worker API tests passed");
