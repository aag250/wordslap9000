"use client";

import { startTransition, useActionState, useState } from "react";
import { adminDeleteUsers } from "@/lib/auth/actions";

export type AdminUserRow = { id: string; username: string; displayName: string; joined: string; games: number; isAdmin: boolean };

/** Admin: the list of users, with checkboxes to delete some (together with their games). */
export function DeleteUsersForm({ users }: { users: AdminUserRow[] }) {
  const [state, formAction, pending] = useActionState(adminDeleteUsers, undefined);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  // Only users still listed count (deleted ones disappear from the list after a delete).
  const names = users.filter((u) => chosen.has(u.id)).map((u) => u.username);

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        // Submitted by hand rather than with the action prop, so a refused delete keeps the ticks.
        e.preventDefault();
        if (!confirm(`Delete ${names.join(", ")} and all their games? This can't be undone.`)) return;
        const data = new FormData(e.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      <h2>Users ({users.length})</h2>
      <ul className="player-list admin-users">
        {users.map((u) => (
          <li key={u.id}>
            <label className={u.isAdmin ? "check disabled" : "check"}>
              <input
                type="checkbox"
                name="user"
                value={u.id}
                disabled={u.isAdmin}
                checked={chosen.has(u.id)}
                onChange={() => {
                  const next = new Set(chosen);
                  if (next.has(u.id)) next.delete(u.id);
                  else next.add(u.id);
                  setChosen(next);
                }}
              />
              <span>
                <strong>{u.username}</strong> {u.displayName !== u.username && `(${u.displayName})`}
                <small>
                  {" "}
                  · joined {u.joined} · {u.games} game{u.games === 1 ? "" : "s"}
                  {u.isAdmin ? " · admin" : ""}
                </small>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="hint">
        Deleting removes the account and every game it played. Players who played anyone else can&apos;t be deleted
        (it would change other people&apos;s history); delete players who only played each other together.
      </p>
      {state?.error && <p className="error">{state.error}</p>}
      {state?.message && <p className="ok">{state.message}</p>}
      <button type="submit" className="danger-button" disabled={pending || names.length === 0}>
        {names.length === 0 ? "Delete" : `Delete ${names.length} user${names.length === 1 ? "" : "s"}`}
      </button>
    </form>
  );
}
