"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeToggle } from "@/components/theme-toggle";

/**
 * The signed-in owner's published portfolio lives at /u/<owner_id>; "/"
 * serves whoever PUBLIC_PORTFOLIO_USER_ID selects, which may be nobody
 * (404) or a different tenant. Resolve the identity when available and
 * fall back to "/" for anonymous visitors. Already on the owner's /u page,
 * link back to "/" instead so the click is not a no-op self-link.
 */
function usePersonalPortfolioHref(pathname: string): string {
  const [href, setHref] = useState("/");
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/auth/me", {
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) return;
        const identity: unknown = await response.json();
        const ownerId =
          identity && typeof identity === "object" && "owner_id" in identity
            ? String(identity.owner_id)
            : "";
        if (!cancelled && /^[a-zA-Z0-9-]{1,128}$/.test(ownerId)) {
          setHref(pathname === `/u/${ownerId}` ? "/" : `/u/${ownerId}`);
        }
      } catch {
        // Keep the "/" fallback; the link label still reads correctly there.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pathname]);
  return href;
}

/** Account pages must not inherit the default portfolio owner's identity. */
export function SiteFrame({
  children,
  defaultHeader,
  defaultFooter,
}: {
  children: ReactNode;
  defaultHeader: ReactNode;
  defaultFooter: ReactNode;
}) {
  const pathname = usePathname();
  const personalPortfolioHref = usePersonalPortfolioHref(pathname);
  const builderPage = pathname === "/build-your-portfolio";
  const editorPage = pathname === "/admin" || pathname.startsWith("/admin/");
  const accountPage =
    editorPage ||
    ["/auth/", "/admin/", "/u/"].some((prefix) => pathname.startsWith(prefix));
  return (
    <>
      {accountPage || builderPage ? (
        <header className="app-topbar">
          <Link
            href={editorPage ? "/admin" : "/build-your-portfolio"}
            className="app-topbar-brand"
          >
            {editorPage ? "Portfolio editor" : "Resume & Portfolio"}
          </Link>
          <nav aria-label={editorPage ? "Editor navigation" : "App navigation"}>
            {editorPage ? (
              <>
                <Link
                  href="/admin"
                  aria-current={pathname === "/admin" ? "page" : undefined}
                >
                  Overview
                </Link>
                <Link
                  href="/admin/resume"
                  aria-current={
                    pathname === "/admin/resume" ? "page" : undefined
                  }
                >
                  Resume
                </Link>
                <Link
                  href="/admin/preview"
                  aria-current={
                    pathname === "/admin/preview" ? "page" : undefined
                  }
                >
                  Preview
                </Link>
                <Link
                  href="/admin/account"
                  aria-current={
                    pathname === "/admin/account" ? "page" : undefined
                  }
                >
                  Account
                </Link>
              </>
            ) : (
              <>
                <Link href={personalPortfolioHref}>
                  View personal portfolio
                </Link>
                {builderPage ? (
                  <Link href="/auth/signin">Sign in</Link>
                ) : (
                  <Link href="/build-your-portfolio">About the app</Link>
                )}
              </>
            )}
            <ThemeToggle />
          </nav>
        </header>
      ) : (
        defaultHeader
      )}
      <div
        className={
          accountPage || builderPage
            ? "site-content site-content-neutral"
            : "site-content"
        }
      >
        <main id="main-content" tabIndex={-1}>
          {children}
        </main>
        {accountPage || builderPage ? (
          <footer className="site-footer">
            <div className="content-width footer-inner">
              <p>Public portfolios. Personal editing access.</p>
              <Link href={personalPortfolioHref}>View personal portfolio</Link>
            </div>
          </footer>
        ) : (
          defaultFooter
        )}
      </div>
    </>
  );
}
