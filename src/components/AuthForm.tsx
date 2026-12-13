"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { FormState } from "@/lib/auth/actions";

type Props = {
  mode: "login" | "signup";
  action: (prev: FormState, form: FormData) => Promise<FormState>;
};

export function AuthForm({ mode, action }: Props) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const isSignup = mode === "signup";
  return (
    <form action={formAction} className="card stack">
      <h1>{isSignup ? "Create account" : "Log in"}</h1>
      <label>
        Username
        <input name="username" autoComplete="username" autoCapitalize="none" required />
      </label>
      {isSignup && (
        <label>
          Display name <small>(optional)</small>
          <input name="displayName" autoComplete="nickname" maxLength={30} />
        </label>
      )}
      <label>
        Password
        <input
          name="password"
          type="password"
          autoComplete={isSignup ? "new-password" : "current-password"}
          required
        />
      </label>
      {state?.error && <p className="error">{state.error}</p>}
      <button type="submit" disabled={pending}>
        {isSignup ? "Sign up" : "Log in"}
      </button>
      <p>
        {isSignup ? (
          <>Already have an account? <Link href="/login">Log in</Link></>
        ) : (
          <>New here? <Link href="/signup">Create an account</Link></>
        )}
      </p>
      {!isSignup && <p><small>Forgot your password? Ask the admin to reset it.</small></p>}
    </form>
  );
}
