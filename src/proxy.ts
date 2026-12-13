import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, SESSION_DAYS } from "@/lib/auth/cookie";

/**
 * Keeps people logged in indefinitely: every visit pushes the session cookie's expiry
 * another 400 days out. (Validity is still checked against the database on each page.)
 */
export function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token) {
    response.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_DAYS * 24 * 60 * 60,
    });
  }
  return response;
}

export const config = {
  // Pages only; skip static assets.
  matcher: ["/((?!_next/|favicon.ico|manifest.webmanifest|icon).*)"],
};
