import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export class SmokeCheckError extends Error {
  constructor(message) {
    super(message);
    this.name = "SmokeCheckError";
  }
}

export function deploymentUrl(value) {
  const result = JSON.parse(value);
  // The CLI wraps JSON in agent mode and returns the deployment directly in CI.
  const deployment = result.deployment ?? result;
  if (
    (result.status !== undefined && result.status !== "ok") ||
    deployment.readyState !== "READY"
  ) {
    throw new SmokeCheckError("Deployment is not ready; refusing promotion.");
  }
  const url = new URL(deployment.url);
  if (
    url.protocol !== "https:" ||
    !url.hostname.endsWith(".vercel.app") ||
    url.origin !== deployment.url
  ) {
    throw new SmokeCheckError(
      "Unexpected deployment origin; refusing promotion."
    );
  }
  return url.origin;
}

export function parseResponse(raw) {
  if (typeof raw === "object" && raw !== null && "body" in raw) {
    return raw;
  }
  const str = String(raw);
  const match = str.match(/\n__STATUS__:(\d{3})$/);
  if (match) {
    return {
      status: parseInt(match[1], 10),
      body: str.slice(0, match.index),
    };
  }
  return { status: 200, body: str };
}

export function validateResponse(kind, path, rawResponse) {
  const { status, body } = parseResponse(rawResponse);

  if (body.includes("Sign in")) {
    throw new SmokeCheckError(
      `${kind} ${path}: authentication or sign-in screen detected.`
    );
  }

  if (path.endsWith("/health") || path.endsWith("/ready")) {
    if (status !== 200) {
      throw new SmokeCheckError(`${kind} ${path} returned HTTP ${status}`);
    }
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      throw new SmokeCheckError(`${kind} ${path} returned invalid JSON`);
    }
    if (data.status !== "ok") {
      throw new SmokeCheckError(`${kind} ${path} check failed.`);
    }
    return;
  }

  // When no portfolio has been published in a clean database:
  if (status === 404) {
    if (path === "/") {
      return;
    }
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      throw new SmokeCheckError(
        `${kind} ${path} returned non-JSON HTTP 404 response`
      );
    }
    if (data.detail !== "Portfolio not published") {
      throw new SmokeCheckError(`Unexpected 404 response on ${kind} ${path}`);
    }
    return;
  }

  if (status !== 200) {
    throw new SmokeCheckError(
      `${kind} ${path} returned unexpected HTTP ${status}`
    );
  }

  if (path === "/") {
    if (
      !body.includes('id="main-content"') ||
      !body.includes('id="projects"')
    ) {
      throw new SmokeCheckError("Portfolio homepage did not render.");
    }
    return;
  }
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    throw new SmokeCheckError(`${kind} ${path} returned invalid JSON`);
  }
  if (path.endsWith("/resume")) {
    if (!data.profile?.name || !Array.isArray(data.skills)) {
      throw new SmokeCheckError(
        "Resume read did not return stored profile data."
      );
    }
  } else if (path.endsWith("/projects")) {
    if (
      !Array.isArray(data.items) ||
      !data.items.every(
        (item) =>
          item &&
          typeof item.slug === "string" &&
          typeof item.title === "string" &&
          Array.isArray(item.technologies)
      )
    ) {
      throw new SmokeCheckError(
        `${kind} project read returned an invalid response.`
      );
    }
  } else {
    throw new SmokeCheckError(`Unknown smoke check: ${path}`);
  }
}

export function smoke(kind, origin, request) {
  const paths =
    kind === "api"
      ? [
          "/api/v1/health",
          "/api/v1/ready",
          "/api/v1/public/resume",
          "/api/v1/public/projects",
        ]
      : ["/", "/api/health", "/api/public/resume", "/api/public/projects"];
  if (!["api", "web"].includes(kind)) throw new Error("Expected api or web.");
  for (const path of paths) {
    const response = parseResponse(request(path, origin));
    validateResponse(kind, path, response);
    const detail = response.status === 404 ? " (clean database: 404)" : "";
    console.log(`${kind} ${path}: passed${detail}`);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [kind, target] = process.argv.slice(2);
  let currentPath = null;
  try {
    const origin = target?.startsWith("https://")
      ? target
      : deploymentUrl(readFileSync(target, "utf8"));
    if (kind === "url") {
      console.log(origin);
    } else {
      smoke(kind, origin, (path, url) => {
        currentPath = path;
        return execFileSync(
          "vercel",
          [
            "--scope",
            "quantum-data1",
            "curl",
            path,
            "--deployment",
            url,
            "--",
            "-w",
            "\n__STATUS__:%{http_code}",
            "--silent",
            "--show-error",
            "--max-time",
            "30",
            "--retry",
            "2",
            "--retry-delay",
            "1",
            "--retry-all-errors",
          ],
          {
            cwd: kind === "api" ? "apps/api" : ".",
            encoding: "utf8",
            timeout: 120_000,
            maxBuffer: 4 * 1024 * 1024,
          }
        );
      });
    }
  } catch (error) {
    // Keep credential-bearing response bodies and CLI errors out of CI logs.
    if (error instanceof SmokeCheckError) {
      console.error(`Deployment smoke check failed: ${error.message}`);
    } else if (
      error &&
      typeof error === "object" &&
      "status" in error &&
      typeof error.status === "number" &&
      currentPath
    ) {
      console.error(
        `Deployment smoke check failed: request exited with status ${error.status} for ${kind} ${currentPath}.`
      );
    } else {
      console.error(
        "Deployment smoke check failed; inspect the deployment's health and data routes."
      );
    }
    process.exitCode = 1;
  }
}
