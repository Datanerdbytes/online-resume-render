import "server-only";
import { createNeonAuth } from "@neondatabase/auth/next/server";

/**
 * The slice of the Neon auth client this app uses. Typed locally because
 * @neondatabase/auth 0.7.0-beta's types are built against better-auth
 * 1.7.6, while the patched better-auth releases (>=1.7.16, required by
 * the npm audit gate) degrade its client methods to `unknown`. The
 * runtime calls are unchanged; this interface restores the result
 * shapes the call sites already rely on.
 */
type AuthResult<T> = {
  data: T | null;
  error: { status: number; message?: string } | null;
};

export interface NeonAuthClient {
  token(): Promise<AuthResult<{ token?: string }>>;
  getSession(): Promise<
    AuthResult<{ user?: { email: string; emailVerified: boolean } }>
  >;
  signOut(): Promise<AuthResult<unknown>>;
  signIn: {
    email(input: {
      email: string;
      password: string;
    }): Promise<AuthResult<unknown>>;
  };
  signUp: {
    email(input: {
      email: string;
      name: string;
      password: string;
    }): Promise<AuthResult<unknown>>;
  };
  requestPasswordReset(input: {
    email: string;
    redirectTo: string;
  }): Promise<AuthResult<unknown>>;
  resetPassword(input: {
    token: string;
    newPassword: string;
  }): Promise<AuthResult<unknown>>;
  emailOtp: {
    sendVerificationOtp(input: {
      email: string;
      type: string;
    }): Promise<AuthResult<unknown>>;
    verifyEmail(input: {
      email: string;
      otp: string;
    }): Promise<AuthResult<unknown>>;
  };
  handler(): {
    GET(request: Request, context: unknown): Promise<Response>;
    POST(request: Request, context: unknown): Promise<Response>;
  };
}

// Lazy initialization keeps public pages/builds available without auth credentials.
export function getNeonAuth(): NeonAuthClient {
  const baseUrl = process.env.NEON_AUTH_BASE_URL;
  const secret = process.env.NEON_AUTH_COOKIE_SECRET;
  if (!baseUrl || !secret || secret.length < 32)
    throw new Error("Neon Auth is not configured");
  return createNeonAuth({
    baseUrl,
    cookies: { secret, sessionDataTtl: 60, sameSite: "lax" },
    // Avoid logging provider response bodies, credentials or cookies.
    logger: {
      error: () => console.error("Neon authentication request failed"),
      warn: () => console.warn("Neon authentication service unavailable"),
    },
  }) as unknown as NeonAuthClient;
}
