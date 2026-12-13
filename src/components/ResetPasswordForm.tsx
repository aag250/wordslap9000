"use client";

import { useActionState } from "react";
import { adminResetPassword } from "@/lib/auth/actions";

export function ResetPasswordForm() {
  const [state, formAction, pending] = useActionState(adminResetPassword, undefined);
  return (
    <form action={formAction} className="card stack">
      <h2>Reset a password</h2>
      <label>
        Username
        <input name="username" autoCapitalize="none" required />
      </label>
      <label>
        New password
        <input name="password" type="text" autoComplete="off" required />
      </label>
      {state?.error && <p className="error">{state.error}</p>}
      {state?.message && <p className="ok">{state.message}</p>}
      <button type="submit" disabled={pending}>Reset</button>
    </form>
  );
}
