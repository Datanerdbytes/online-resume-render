import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

// The web service's Render health check (render.yaml healthCheckPath) must
// never depend on the API, the database, or the publish state. This test loads
// the real route handler and pins its liveness contract so a future edit that
// reintroduces a network call or a non-200 path fails CI instead of silently
// taking the public site down again.
function loadHealthz() {
  const source = readFileSync(
    new URL("../src/app/healthz/route.ts", import.meta.url),
    "utf8"
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const compiledModule = { exports: {} };
  // A "fetch" that throws if called: the liveness route must not perform any
  // outbound request, so touching fetch here would fail the test.
  const fetch = () => {
    throw new Error("healthz must not call fetch");
  };
  const NextResponse = {
    json: (data, init = {}) => ({
      status: init.status ?? 200,
      headers: init.headers ?? {},
      body: data,
      async json() {
        return data;
      },
    }),
  };
  vm.runInNewContext(
    code,
    {
      module: compiledModule,
      exports: compiledModule.exports,
      process: { env: {} },
      fetch,
      NextResponse: undefined,
      require: (name) => {
        if (name === "next/server") return { NextResponse };
        throw new Error(`unexpected require: ${name}`);
      },
      Response,
      Promise,
      JSON,
    },
    { filename: "healthz-route" }
  );
  return compiledModule.exports;
}

test("healthz returns 200 ok without any network or data dependency", async () => {
  const route = loadHealthz();
  assert.equal(typeof route.GET, "function");
  assert.equal(route.dynamic, "force-dynamic");

  const response = await route.GET();
  assert.equal(response.status, 200);
  // Compare via JSON: the handler runs in a vm context, so its object literals
  // have a different realm's prototype and deepStrictEqual would reject them.
  assert.deepEqual(JSON.parse(JSON.stringify(await response.json())), {
    status: "ok",
  });
  assert.equal(response.headers["Cache-Control"], "no-store");
});
