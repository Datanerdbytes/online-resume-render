import assert from "node:assert/strict";
import { File } from "node:buffer";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Harness that loads TS modules with fetch replaced by a controllable upstream.
function harness(options = {}) {
  const env = {
    ADMIN_WEB_ORIGIN: "http://localhost:3000",
    NODE_ENV: "development",
    ...options.env,
  };
  const cache = new Map();
  let upstream =
    options.fetch ??
    (async () => {
      throw new Error("upstream unavailable");
    });
  function load(relative) {
    if (cache.has(relative)) return cache.get(relative);
    const source = readFileSync(
      new URL(`../src/${relative}.ts`, import.meta.url),
      "utf8"
    );
    const code = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    }).outputText;
    const compiledModule = { exports: {} };
    cache.set(relative, compiledModule.exports);
    vm.runInNewContext(
      code,
      {
        module: compiledModule,
        exports: compiledModule.exports,
        require: (id) => {
          if (id === "server-only") return {};
          if (id === "@tanstack/react-query")
            return {
              QueryClient: class {},
              useMutation: () => ({}),
              useQueryClient: () => ({}),
              useQuery: () => ({}),
            };
          if (id === "react") return { useRef: (current) => ({ current }) };
          if (id === "@/lib/project-management")
            return load("lib/project-management");
          if (id === "@/lib/portfolio") return load("lib/portfolio");
          if (id === "@/lib/avatar")
            return {
              AVATAR_PATH: "/api/resume/profile/avatar",
              AVATAR_ACCEPT: "image/jpeg,image/png,image/webp",
              AVATAR_MAX_BYTES: 2 * 1024 * 1024,
              AVATAR_UPLOAD_MAX_BYTES: 2 * 1024 * 1024 + 64 * 1024,
              BANNER_PATH: "/api/resume/profile/banner",
              validateAvatarFile: () => null,
              validateScreenshotFile: () => null,
            };
          if (id === "@/lib/api") return {};
          throw new Error(`Unexpected import: ${id}`);
        },
        process: { env },
        URL,
        Headers,
        Request,
        Response,
        Date,
        TextEncoder,
        AbortController,
        FormData,
        fetch: (...args) => upstream(...args),
        setTimeout: (callback) => {
          const id = (Math.random() * 1e9) | 0;
          globalThis.__timerCallbacks =
            globalThis.__timerCallbacks || new Map();
          globalThis.__timerCallbacks.set(id, callback);
          return id;
        },
        clearTimeout: (id) => {
          globalThis.__timerCallbacks?.delete(id);
        },
      },
      { filename: relative }
    );
    return compiledModule.exports;
  }
  return {
    load,
    setFetch: (fn) => {
      upstream = fn;
    },
  };
}

async function runDelete(h, slug) {
  const { deleteProject } = h.load("lib/project-queries");
  let threw = null;
  try {
    await deleteProject(slug);
  } catch (err) {
    threw = err;
  }
  return threw;
}

test("deleteProject sends DELETE to /api/projects/{slug} with admin headers", async () => {
  const h = harness();
  let captured;
  h.setFetch(async (url, init) => {
    captured = { url, init };
    return new Response(null, { status: 204 });
  });
  await runDelete(h, "resume-site");
  assert.equal(captured.url, "/api/projects/resume-site");
  assert.equal(captured.init.method, "DELETE");
  assert.equal(captured.init.headers["Content-Type"], "application/json");
  assert.equal(
    captured.init.headers["X-Requested-With"],
    "online-resume-admin"
  );
  assert.equal(captured.init.cache, "no-store");
});

test("deleteProject resolves on upstream 204", async () => {
  const h = harness();
  h.setFetch(async () => new Response(null, { status: 204 }));
  assert.equal(await runDelete(h, "resume-site"), null);
});

test("deleteProject throws ApiError on non-204 with sanitized message", async () => {
  const h = harness();
  h.setFetch(
    async () =>
      new Response(JSON.stringify({ detail: "raw backend secret" }), {
        status: 404,
        headers: new Headers({ "content-type": "application/json" }),
      })
  );
  const err = await runDelete(h, "gone");
  assert.equal(err.status, 404);
  assert.equal(
    err.message,
    "The project was not found. It may have been removed. Your draft is preserved."
  );
  assert.equal(String(err).includes("raw backend secret"), false);
});

test("deleteProject treats network errors as 502 outages", async () => {
  const h = harness();
  h.setFetch(async () => {
    throw new Error("raw upstream secret");
  });
  const err = await runDelete(h, "resume-site");
  assert.equal(err.status, 502);
  assert.equal(
    err.message,
    "The projects service is unavailable. Please try again."
  );
});

test("deleteProject rejects 503 upstream as 503 outage", async () => {
  const h = harness();
  h.setFetch(async () => new Response(null, { status: 503 }));
  const err = await runDelete(h, "resume-site");
  assert.equal(err.status, 503);
  assert.equal(
    err.message,
    "The projects service is unavailable. Please try again."
  );
});

test("uploadProjectScreenshot sends a multipart same-origin mutation and validates response", async () => {
  const h = harness();
  let captured;
  h.setFetch(async (url, init) => {
    captured = { url, init };
    return Response.json({
      id: 4,
      slug: "resume-site",
      title: "Resume site",
      summary: "Portfolio",
      technologies: [],
      repository_url: null,
      demo_url: null,
      display_order: 0,
      is_sample: false,
      screenshot_url: "/api/v1/projects/resume-site/screenshot",
      screenshot_updated_at: "2026-10-23T00:00:00Z",
    });
  });

  const result = await h
    .load("lib/project-queries")
    .uploadProjectScreenshot(
      "resume-site",
      new File([new Uint8Array(32)], "screen.png", { type: "image/png" })
    );
  assert.equal(captured.url, "/api/projects/resume-site/screenshot");
  assert.equal(captured.init.method, "PUT");
  assert.equal(
    captured.init.headers["X-Requested-With"],
    "online-resume-admin"
  );
  assert.equal(captured.init.cache, "no-store");
  assert.equal(captured.init.body.get("file").name, "screen.png");
  assert.equal(
    result.screenshot_url,
    "/api/v1/projects/resume-site/screenshot"
  );
});

test("uploadProjectScreenshot returns a controlled error on upstream failure", async () => {
  const h = harness();
  h.setFetch(async () => new Response(null, { status: 413 }));
  await assert.rejects(
    h.load("lib/project-queries").uploadProjectScreenshot("resume-site", {
      name: "screen.png",
      type: "image/png",
      size: 32,
    }),
    (error) =>
      error.status === 413 &&
      error.message === "GIFs must be 4 MB or smaller; other images 2 MB."
  );
});

test("removeProjectScreenshot uses DELETE and requires an empty 204 response", async () => {
  const h = harness();
  let captured;
  h.setFetch(async (url, init) => {
    captured = { url, init };
    return new Response(null, { status: 204 });
  });
  await h.load("lib/project-queries").removeProjectScreenshot("resume-site");
  assert.equal(captured.url, "/api/projects/resume-site/screenshot");
  assert.equal(captured.init.method, "DELETE");
});

function portfolioStatus() {
  return {
    owner_id: "owner-1",
    is_published: true,
    has_unpublished_changes: false,
    revision: 4,
    published_at: "2026-11-12T00:00:00.000Z",
    profile_complete: true,
    has_work: true,
  };
}

test("publish forwards the saved revision and validates the returned status", async () => {
  const h = harness();
  let captured;
  h.setFetch(async (url, init) => {
    captured = { url, init };
    return Response.json(portfolioStatus());
  });
  const result = await h
    .load("lib/project-queries")
    .publishPortfolioRevision(3);
  assert.equal(captured.url, "/api/portfolio/publish");
  assert.equal(captured.init.method, "POST");
  assert.deepEqual(JSON.parse(captured.init.body), { revision: 3 });
  assert.equal(
    captured.init.headers["X-Requested-With"],
    "online-resume-admin"
  );
  assert.deepEqual(result, portfolioStatus());
});

test("publication errors stay sanitized and map to retryable guidance", async () => {
  for (const [status, detail, expected] of [
    [
      409,
      "raw backend detail",
      "Your draft changed while publishing. Refresh this preview, then publish the latest saved version.",
    ],
    [
      400,
      "Add your name, headline, and introduction before publishing.",
      "Add your name, headline, and introduction in the profile step before publishing. Your draft is saved.",
    ],
    [
      502,
      "raw proxy or database detail",
      "We couldn’t update publication. Please retry; your draft is saved.",
    ],
  ]) {
    const h = harness();
    h.setFetch(
      async () =>
        new Response(JSON.stringify({ detail }), {
          status,
          headers: new Headers({ "content-type": "application/json" }),
        })
    );
    const { publishPortfolioRevision } = h.load("lib/project-queries");
    await assert.rejects(
      publishPortfolioRevision(3),
      (error) => error.status === status && error.message === expected
    );
  }

  const outage = harness();
  outage.setFetch(async () => {
    throw new Error("upstream unavailable");
  });
  const { publishPortfolioRevision: publishThroughOutage } = outage.load(
    "lib/project-queries"
  );
  await assert.rejects(
    publishThroughOutage(3),
    (error) => error.status === 502
  );
});

test("the publication status read validates the payload and maps auth failures", async () => {
  const h = harness();
  let captured;
  h.setFetch(async (url, init) => {
    captured = { url, init };
    return Response.json({ unexpected: true });
  });
  const { fetchPortfolioStatus } = h.load("lib/project-queries");
  await assert.rejects(
    fetchPortfolioStatus(),
    (error) =>
      error.status === 502 && error.message === "Invalid publication status"
  );
  assert.equal(captured.url, "/api/portfolio");
  assert.equal(captured.init.method, "GET");

  const unauthorized = harness();
  unauthorized.setFetch(async () => new Response(null, { status: 401 }));
  const { fetchPortfolioStatus: fetchWhileSignedOut } = unauthorized.load(
    "lib/project-queries"
  );
  await assert.rejects(
    fetchWhileSignedOut(),
    (error) =>
      error.status === 401 &&
      error.message ===
        "Your session could not be verified. Sign in in another tab, then retry here."
  );
});

test("addSkillItem forwards its stable idempotency key", async () => {
  const h = harness();
  let captured;
  h.setFetch(async (url, init) => {
    captured = { url, init };
    return Response.json(
      { id: 4, item: "Python", display_order: 1 },
      { status: 201 }
    );
  });

  await h
    .load("lib/project-queries")
    .addSkillItem(
      2,
      { item: "Python", display_order: 1 },
      "a49ca978-f74c-46d9-9462-41ddc513f66c"
    );

  assert.equal(captured.url, "/api/resume/skills/2/items");
  assert.equal(captured.init.method, "POST");
  assert.equal(
    captured.init.headers["idempotency-key"],
    "a49ca978-f74c-46d9-9462-41ddc513f66c"
  );
});
