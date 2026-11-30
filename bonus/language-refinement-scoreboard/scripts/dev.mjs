import { createServer } from "node:http";
import worker from "../dist/server/index.js";

const port = Number(process.env.SITE_PREVIEW_PORT || 4174);
const server = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const target = new URL(request.url || "/", `http://127.0.0.1:${port}`);
  const webRequest = new Request(target, {
    method: request.method,
    headers: request.headers,
    body: ["GET", "HEAD"].includes(request.method || "GET") ? undefined : body,
  });
  const webResponse = await worker.fetch(webRequest, {}, {});
  response.writeHead(webResponse.status, Object.fromEntries(webResponse.headers));
  response.end(Buffer.from(await webResponse.arrayBuffer()));
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Preview: http://127.0.0.1:${port}`);
});
