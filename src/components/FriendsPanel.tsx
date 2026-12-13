"use client";

import { useActionState } from "react";
import { addFriendAction, removeFriendAction } from "@/lib/game/actions";

type Friend = { id: string; username: string; displayName: string };

export function FriendsPanel({ friends }: { friends: Friend[] }) {
  const [state, formAction, pending] = useActionState(addFriendAction, undefined);
  return (
    <section className="card stack">
      <h2>Friends</h2>
      {friends.length === 0 && <p>No friends yet. Add someone by username.</p>}
      <ul className="friend-list">
        {friends.map((f) => (
          <li key={f.id}>
            <span>
              {f.displayName} <small>@{f.username}</small>
            </span>
            <button type="button" className="link" onClick={() => removeFriendAction(f.id)}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form action={formAction} className="row">
        <input name="username" placeholder="username" autoCapitalize="none" autoComplete="off" required />
        <button type="submit" disabled={pending}>Add</button>
      </form>
      {state?.error && <p className="error">{state.error}</p>}
      {state?.message && <p className="ok">{state.message}</p>}
    </section>
  );
}
