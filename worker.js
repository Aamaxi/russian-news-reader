import { onRequestPost } from "./functions/api/translate.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/translate") {
      if (request.method !== "POST") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
          status: 405,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      return onRequestPost({ request, env });
    }
    return new Response("Not Found", { status: 404 });
  },
};
