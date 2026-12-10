import { NextResponse } from "next/server";

// Dedicated process-liveness probe for Render's web service health check.
//
// This route must stay free of every dependency that can fail independently of
// the Next.js process:
//   - no FastAPI call (the API cold-starts and can 503 while this is healthy),
//   - no database or auth lookup,
//   - no resume/publication read (the homepage returns 404 "Portfolio not
//     published" when the owner has not published, which is a valid state).
//
// The previous healthCheckPath of "/" coupled web liveness to the publish
// state, so an unpublished portfolio made Render restart and fail to wake an
// otherwise-healthy instance. Keep this endpoint a pure 200 so the platform
// can always distinguish "process is up" from "content/API is unavailable".
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(
    { status: "ok" },
    { headers: { "Cache-Control": "no-store" } }
  );
}
