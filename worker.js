import { onRequestPost as handleTranslate } from "./functions/api/translate.js";
import { onRequestGet as handleStateGet, onRequestPost as handleStatePost } from "./functions/api/state.js";
import { onRequestPost as handleTutor } from "./functions/api/tutor.js";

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
      return handleTranslate({ request, env });
    }

    if (url.pathname === "/api/tutor") {
      if (request.method !== "POST") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
          status: 405,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      return handleTutor({ request, env });
    }

    if (url.pathname === "/api/state") {
      if (request.method === "GET") {
        return handleStateGet({ request, env });
      }
      if (request.method === "POST") {
        return handleStatePost({ request, env });
      }
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }

    return new Response("Not Found", { status: 404 });
  },
};
