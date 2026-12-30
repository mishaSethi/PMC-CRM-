import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth/tokens";

/**
 * Quick, optimistic check: send people without a session cookie to the login
 * page. It does NOT prove the session is valid – every page section, Server
 * Action and Route Handler checks the session against the database itself.
 */

// /api/analytics needs no session cookie: each of its routes checks the API's Bearer
// token itself (src/modules/analytics-api/http.ts) and answers 401 without it.
// /api/grok-bot/results is where the Grok Bot posts answers; it checks GROK_BOT_CALLBACK_SECRET itself.
const PUBLIC_PATHS = ["/login", "/setup", "/forgot-password", "/reset-password", "/api/health", "/api/analytics", "/api/grok-bot/results"];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (isPublic || request.cookies.has(SESSION_COOKIE)) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  if (pathname !== "/" && pathname !== "/dashboard") url.searchParams.set("next", pathname + search);
  return NextResponse.redirect(url);
}

export const config = {
  // Skip Next.js internals and static files.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|brand/|.*\\.(?:png|jpg|jpeg|svg|webp|ico)$).*)"],
};
