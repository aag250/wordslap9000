"use client";

import { useActionState } from "react";
import { newGameAction } from "@/lib/game/actions";

type Friend = { id: string; username: string; displayName: string };

export function NewGameForm({ friends }: { friends: Friend[] }) {
  const [state, formAction, pending] = useActionState(newGameAction, undefined);
  return (
    <form action={formAction} className="card stack">
      <h2>New game</h2>
      {friends.length > 0 && (
        <fieldset className="friend-picks">
          <legend>Friends</legend>
          {friends.map((f) => (
            <label key={f.id} className="check">
              <input type="checkbox" name="friend" value={f.id} /> {f.displayName} <small>@{f.username}</small>
            </label>
          ))}
        </fieldset>
      )}
      <label>
        {friends.length > 0 ? "Or usernames" : "Opponent usernames"} <small>(comma-separated, up to 3)</small>
        <input name="usernames" autoCapitalize="none" autoComplete="off" />
      </label>
      {state?.error && <p className="error">{state.error}</p>}
      <button type="submit" disabled={pending}>Start game</button>
    </form>
  );
}
