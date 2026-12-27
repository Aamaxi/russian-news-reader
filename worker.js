import { onRequestPost as handleTranslate } from "./functions/api/translate.js";
import { onRequestGet as handleStateGet, onRequestPost as handleStatePost } from "./functions/api/state.js";
import { onRequestPost as handleTutor } from "./functions/api/tutor.js";
import { onRequestGet as handlePushGet, onRequestPost as handlePushPost } from "./functions/api/push.js";
import { onRequestPost as handleJobs } from "./functions/api/jobs.js";

export default {
  async fetch(request, env, ctx) {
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

    if (url.pathname === "/api/jobs") {
      if (request.method !== "POST") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
          status: 405,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      return handleJobs({ request, env });
    }

    if (url.pathname === "/api/push") {
      const waitUntil = ctx && typeof ctx.waitUntil === "function" ? ctx.waitUntil.bind(ctx) : undefined;
      if (request.method === "GET") {
        return handlePushGet({ request, env, waitUntil });
      }
      if (request.method === "POST") {
        return handlePushPost({ request, env, waitUntil });
      }
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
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

  async scheduled(controller, env, ctx) {
    const token = env.GITHUB_DISPATCH_TOKEN;
    if (!token) {
      console.error("Cron skipped: GITHUB_DISPATCH_TOKEN secret is not configured in Cloudflare.");
      return;
    }

    const repo = env.GITHUB_REPO || "Aamaxi/russian-news-reader";
    const workflow = env.GITHUB_WORKFLOW || "scrape.yml";
    const endpoint = `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`;

    const dispatchPromise = fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "russian-news-reader-worker",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "main" }),
    }).then(async (res) => {
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        console.error(`GitHub workflow_dispatch failed (${res.status}): ${text}`);
      } else {
        console.log(`Dispatched ${workflow} via Cloudflare Cron (${controller.cron})`);
      }
    }).catch((err) => {
      console.error("GitHub workflow_dispatch error:", err);
    });

    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(dispatchPromise);
    } else {
      await dispatchPromise;
    }
  },
};
