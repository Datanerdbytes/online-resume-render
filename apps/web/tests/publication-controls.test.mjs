import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Drives the real preview component through its state transitions without a
// browser. The publish call must use a freshly fetched revision, not the stale
// server-rendered `initial` prop that a resume import has already advanced.
function loadControls(fetch, initialRevision = 3, overrides = {}) {
  const initial = {
    owner_id: "owner-1",
    is_published: false,
    has_unpublished_changes: true,
    revision: initialRevision,
    published_at: null,
    profile_complete: true,
    has_name: true,
    has_work: true,
    ...overrides,
  };
  const pendingEffects = [];
  const publishedRevisions = [];
  const component = { exports: {} };
  const code = ts.transpileModule(
    readFileSync(
      new URL("../src/components/publication-controls.tsx", import.meta.url),
      "utf8"
    ),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }
  ).outputText;
  const queries = {
    publicationFailure: (status) => `publication error ${status}`,
  };
  vm.runInNewContext(code, {
    module: component,
    exports: component.exports,
    require: (id) => {
      if (id === "react") {
        let slot = 0;
        const slots = [];
        return {
          useRef: (value) => ({ current: value }),
          useState: (value) => {
            const i = slot++;
            if (slots[i] === undefined) slots[i] = value;
            return [
              slots[i],
              (next) => {
                slots[i] = typeof next === "function" ? next(slots[i]) : next;
              },
            ];
          },
        };
      }
      if (id === "next/navigation")
        return { useRouter: () => ({ refresh: () => pendingEffects.push(1) }) };
      if (id === "next/link") return () => null;
      if (id === "@/components/ui/button") return { Button: () => null };
      if (id === "@/components/confirm-dialog")
        return { ConfirmDialog: () => null };
      if (id === "@/components/share-link-button")
        return { ShareLinkButton: () => null };
      if (id === "@/lib/portfolio")
        return {
          isPortfolioStatus: (value) =>
            value &&
            typeof value.revision === "number" &&
            "profile_complete" in value,
        };
      if (id === "@/lib/project-queries") return queries;
      if (id === "react/jsx-runtime")
        return {
          jsx: (type, props) => ({ type, props }),
          jsxs: (type, props) => ({ type, props }),
        };
      throw new Error(`Unexpected import: ${id}`);
    },
    AbortSignal,
    fetch: (...args) => fetch(...args, publishedRevisions),
  });
  const view = component.exports.PublicationControls({ initial });
  return { view, publishedRevisions, pendingEffects };
}

async function clickPublish(view) {
  const children = view.props.children;
  const controls = children.find((child) => child.type === "div");
  const button = controls.props.children[0];
  // onClick is `() => void update("publish")` — it discards the promise, so
  // drain the microtask queue (and the fetch promises behind it) explicitly.
  button.props.onClick();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

test("preview publishes the latest revision after an import advanced it", async () => {
  const { view, publishedRevisions } = loadControls(
    async (url, _init, sent) => {
      if (url === "/api/portfolio")
        return Response.json({
          owner_id: "owner-1",
          is_published: false,
          has_unpublished_changes: true,
          revision: 7,
          published_at: null,
          profile_complete: true,
          has_name: true,
          has_work: true,
        });
      sent.push(JSON.parse(_init.body).revision);
      return Response.json({
        owner_id: "owner-1",
        is_published: true,
        has_unpublished_changes: false,
        revision: 7,
        published_at: "2026-12-10T00:00:00Z",
        profile_complete: true,
        has_name: true,
        has_work: true,
      });
    }
  );
  await clickPublish(view);
  assert.deepEqual(JSON.parse(JSON.stringify(publishedRevisions)), [7]);
});

test("preview stops before publishing when the latest profile has no name", async () => {
  const { view, publishedRevisions } = loadControls(
    async (url, _init, sent) => {
      if (url === "/api/portfolio")
        return Response.json({
          owner_id: "owner-1",
          is_published: false,
          has_unpublished_changes: true,
          revision: 7,
          published_at: null,
          profile_complete: false,
          has_name: false,
          has_work: true,
        });
      sent.push("unexpected publish");
      return Response.json({});
    }
  );
  await clickPublish(view);
  assert.deepEqual(publishedRevisions, []);
});
