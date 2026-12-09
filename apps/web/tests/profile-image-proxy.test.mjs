import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { NextResponse } = require("next/server");

function imageProxy(path, fetch, token = "test-owner-token", maxUploadBytes) {
  const source = readFileSync(
    new URL("../src/lib/profile-image-proxy.ts", import.meta.url),
    "utf8"
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const compiled = { exports: {} };
  vm.runInNewContext(code, {
    module: compiled,
    exports: compiled.exports,
    require: (id) => {
      if (id === "next/server") return { NextResponse };
      if (id === "@/lib/auth")
        return {
          readAdminToken: async () => token,
          validateMutation: () => null,
        };
      if (id === "@/lib/api")
        return {
          API_BASE_URL: "https://api.test",
          COLD_START_RETRY_DELAY_MS: 3000,
          COLD_START_WAKE_TIMEOUT_MS: 60000,
        };
      if (id === "@/lib/avatar") return { AVATAR_UPLOAD_MAX_BYTES: 2162688 };
      throw new Error(`Unexpected import: ${id}`);
    },
    URL,
    Headers,
    AbortController,
    AbortSignal,
    // Immediate execution keeps retry tests fast while still exercising
    // the wake delay between the two attempts.
    setTimeout: (callback) => {
      callback();
    },
    clearTimeout,
    fetch,
  });
  return compiled.exports.createProfileImageHandlers(
    path,
    "Image",
    maxUploadBytes === undefined ? {} : { maxUploadBytes }
  );
}

for (const path of [
  "/api/v1/resume/profile/avatar",
  "/api/v1/resume/profile/banner",
  "/api/v1/projects/example/screenshot",
]) {
  test(`${path} bypasses the old image cache using the upload version`, async () => {
    const proxy = imageProxy(path, async (url, init) => {
      const upstream = new URL(url);
      assert.equal(
        upstream.origin + upstream.pathname,
        `https://api.test${path}`
      );
      assert.equal(upstream.searchParams.has("unrelated"), false);
      assert.equal(init.headers.get("if-none-match"), '"old-image"');
      return new Response(
        upstream.searchParams.get("v") === "123" ? "fresh" : "stale",
        {
          headers: { "Content-Type": "image/webp", ETag: '"new-image"' },
        }
      );
    });
    const response = await proxy.GET(
      new Request("https://site.test/image?v=123&unrelated=ignore", {
        headers: { "If-None-Match": '"old-image"' },
      })
    );
    assert.equal(await response.text(), "fresh");
    assert.equal(response.headers.get("etag"), '"new-image"');
  });
}

test("unversioned image URLs retain the original upstream path", async () => {
  const proxy = imageProxy("/api/v1/resume/profile/avatar", async (url) => {
    assert.equal(String(url), "https://api.test/api/v1/resume/profile/avatar");
    return new Response("image", { headers: { "Content-Type": "image/webp" } });
  });
  assert.equal(
    (await proxy.GET(new Request("https://site.test/image"))).status,
    200
  );
});

test("draft image reads require a session instead of falling back to public content", async () => {
  const proxy = imageProxy(
    "/api/v1/resume/profile/avatar",
    async () => {
      assert.fail("An absent session must not fetch another portfolio's image");
    },
    null
  );
  const response = await proxy.GET(new Request("https://site.test/image"));
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("upload bodies above the default bound return 413 without reaching upstream", async () => {
  const proxy = imageProxy("/api/v1/resume/profile/avatar", async () => {
    assert.fail("An over-limit body must not reach the upstream");
  });
  const response = await proxy.PUT(
    new Request("https://site.test/image", {
      method: "PUT",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: new Uint8Array(2162688 + 1),
    })
  );
  assert.equal(response.status, 413);
  assert.equal((await response.json()).detail, "Image too large");
});

test("the screenshot endpoint opts into a larger upload bound for GIFs", async () => {
  let upstreamBodyLength = 0;
  const proxy = imageProxy(
    "/api/v1/projects/example/screenshot",
    async (_url, init) => {
      upstreamBodyLength = init.body.byteLength;
      return new Response("{}", {
        headers: { "Content-Type": "application/json" },
      });
    },
    "test-owner-token",
    4 * 1024 * 1024 + 64 * 1024
  );
  // Above the 2 MiB raster limit, below the raised screenshot bound.
  const response = await proxy.PUT(
    new Request("https://site.test/image", {
      method: "PUT",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: new Uint8Array(3 * 1024 * 1024),
    })
  );
  assert.equal(response.status, 200);
  assert.equal(upstreamBodyLength, 3 * 1024 * 1024);
});

test("a network failure during upload is retried once through a cold start", async () => {
  const calls = [];
  const proxy = imageProxy(
    "/api/v1/resume/profile/avatar",
    async (url, init) => {
      calls.push(init);
      if (calls.length === 1) throw new Error("gateway timeout");
      return Response.json({ id: 1, name: "Test", headline: "H" });
    }
  );
  const response = await proxy.PUT(
    new Request("https://site.test/image", {
      method: "PUT",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: new Uint8Array(16),
    })
  );
  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
});

test("a 5xx during upload is retried once, then surfaced honestly", async () => {
  const calls = [];
  const proxy = imageProxy("/api/v1/resume/profile/avatar", async () => {
    calls.push(1);
    return Response.json({ detail: "waking up" }, { status: 503 });
  });
  const response = await proxy.PUT(
    new Request("https://site.test/image", {
      method: "PUT",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: new Uint8Array(16),
    })
  );
  assert.equal(response.status, 503);
  assert.equal(calls.length, 2);
});

test("4xx upload responses are definitive and not retried", async () => {
  const calls = [];
  const proxy = imageProxy("/api/v1/resume/profile/avatar", async () => {
    calls.push(1);
    return Response.json({ detail: "Unsupported media type" }, { status: 415 });
  });
  const response = await proxy.PUT(
    new Request("https://site.test/image", {
      method: "PUT",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: new Uint8Array(16),
    })
  );
  assert.equal(response.status, 415);
  assert.equal(calls.length, 1);
});
