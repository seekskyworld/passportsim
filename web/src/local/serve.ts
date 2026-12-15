// A loopback-only preview host. The optional XiaoZhi relay does not run in the public site.
import playRelay from "../edge/playRelay.js";
import { allowedUpgrade, checkRoute, cloudSocket, type CloudSession } from "./cloud";

const root = import.meta.dir + "/../../dist";
const port = 4173;
const types = new Map([
  ["html", "text/html; charset=utf-8"], ["js", "text/javascript"],
  ["css", "text/css"], ["wasm", "application/wasm"], ["svg", "image/svg+xml"],
  ["png", "image/png"], ["pebundle", "application/octet-stream"],
  ["bin", "application/octet-stream"], ["elf", "application/octet-stream"]
]);
Bun.serve<CloudSession>({
  hostname: "127.0.0.1",
  port,
  websocket: cloudSocket,
  async fetch(request, server) {
    const url = new URL(request.url);
    if (url.pathname === "/v1/network") {
      const service = url.searchParams.get("service");
      if (request.method !== "POST" || !allowedUpgrade(request.headers.get("host"), request.headers.get("origin"), port)
          || (service !== "xiaozhi" && service !== "passport")) return new Response("Forbidden", {status:403});
      const route = await checkRoute(service).catch(() => null);
      return Response.json(route, {status: route ? 200 : 503, headers: { "Cache-Control": "no-store" }});
    }
    if (url.pathname === "/v1/relay") {
      if (request.method !== "GET" || !allowedUpgrade(request.headers.get("host"), request.headers.get("origin"), port)) {
        return new Response("Forbidden", {status:403});
      }
      if (server.upgrade(request, {data:{service:null,streams:new Map(),attempts:0}})) return;
      return new Response("WebSocket required", {status:400});
    }
    if (!["127.0.0.1:4173", "localhost:4173"].includes(request.headers.get("host") ?? "")) {
      return new Response("Invalid host", { status: 403 });
    }
    if (!["GET", "HEAD"].includes(request.method)) return new Response(null, {status:405});
    const path = url.pathname;
    if (path.startsWith("/play-site/")) return playRelay.fetch(request);
    const name = path === "/" ? "index.html" : path.slice(1);
    const type = types.get(name.split(".").pop() ?? "");
    if (!type || !/^[\w-]+\.[a-z]+$/.test(name)) return new Response(null, {status:404});
    const file = Bun.file(root + "/" + name);
    if (!await file.exists()) return new Response(null, {status:404});
    return new Response(file, { headers: {
      "Cache-Control": "no-store",
      "X-Frame-Options": "SAMEORIGIN",
      "Content-Type": type,
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff"
    }});
  }
});
