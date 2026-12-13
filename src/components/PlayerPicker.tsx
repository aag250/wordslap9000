"use client";

import { useActionState, useOptimistic, useState, useTransition } from "react";
import { MAX_PLAYERS } from "@/lib/config";
import { addFriendAction, newGameAction, removeFriendAction } from "@/lib/game/actions";

export type PickablePlayer = { id: string; username: string; displayName: string; isFriend: boolean };

/**
 * New game: everyone who has an account, friends first. Search to filter, tick up to MAX_PLAYERS - 1
 * opponents, and star players to make them friends.
 */
export function PlayerPicker({ players }: { players: PickablePlayer[] }) {
  const [state, formAction, pending] = useActionState(newGameAction, undefined);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();
  const [friends, setFriendOptimistic] = useOptimistic(
    new Set(players.filter((p) => p.isFriend).map((p) => p.id)),
    (current: Set<string>, change: { id: string; friend: boolean }) => {
      const next = new Set(current);
      if (change.friend) next.add(change.id);
      else next.delete(change.id);
      return next;
    },
  );

  const maxOpponents = MAX_PLAYERS - 1;
  const q = query.trim().toLowerCase();
  const shown = players
    .filter((p) => !q || p.username.includes(q) || p.displayName.toLowerCase().includes(q))
    .sort(
      (a, b) =>
        Number(friends.has(b.id)) - Number(friends.has(a.id)) ||
        a.displayName.localeCompare(b.displayName, undefined, { sensitivity: "base" }),
    );

  function toggleChosen(id: string) {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else if (next.size < maxOpponents) next.add(id);
    setChosen(next);
  }

  function toggleFriend(id: string) {
    const friend = !friends.has(id);
    startTransition(async () => {
      setFriendOptimistic({ id, friend });
      await (friend ? addFriendAction(id) : removeFriendAction(id));
    });
  }

  return (
    <form action={formAction} className="card stack">
      <h2>New game</h2>
      {players.length === 0 ? (
        <p>Nobody else has signed up yet. Send your friends the link!</p>
      ) : (
        <>
          {players.length > 5 && (
            <input
              type="search"
              placeholder="Search players"
              aria-label="Search players"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoCapitalize="none"
              autoComplete="off"
            />
          )}
          <ul className="player-list">
            {shown.map((p) => {
              const isChosen = chosen.has(p.id);
              const full = !isChosen && chosen.size >= maxOpponents;
              return (
                <li key={p.id} className={isChosen ? "chosen" : ""}>
                  <label className={full ? "check disabled" : "check"}>
                    <input
                      type="checkbox"
                      name="player"
                      value={p.id}
                      checked={isChosen}
                      disabled={full}
                      onChange={() => toggleChosen(p.id)}
                    />
                    <span>
                      {p.displayName} <small>@{p.username}</small>
                    </span>
                  </label>
                  <button
                    type="button"
                    className={friends.has(p.id) ? "star on" : "star"}
                    aria-pressed={friends.has(p.id)}
                    aria-label={friends.has(p.id) ? `Remove ${p.username} from friends` : `Add ${p.username} to friends`}
                    onClick={() => toggleFriend(p.id)}
                  >
                    {friends.has(p.id) ? "★" : "☆"}
                  </button>
                </li>
              );
            })}
            {shown.length === 0 && <li className="hint">No players match “{query}”.</li>}
          </ul>
          <p className="hint">
            Tick up to {maxOpponents} opponents. Star players to keep them at the top.
          </p>
        </>
      )}
      <fieldset className="board-choice">
        <legend>Board</legend>
        <label className="check">
          <input type="radio" name="board" value="standard" defaultChecked /> Standard
        </label>
        <label className="check">
          <input type="radio" name="board" value="random" /> Random
        </label>
      </fieldset>
      {state?.error && <p className="error">{state.error}</p>}
      <button type="submit" disabled={pending || chosen.size === 0}>
        {chosen.size === 0 ? "Start game" : `Start game with ${chosen.size} opponent${chosen.size === 1 ? "" : "s"}`}
      </button>
    </form>
  );
}
