import { asc, eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FriendsPanel } from "@/components/FriendsPanel";
import { NewGameForm } from "@/components/NewGameForm";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { friendships, users } from "@/lib/db/schema";
import { AutoRefresh } from "@/components/AutoRefresh";
import { homeVersion, listGames } from "@/lib/game/store";

export default async function Home() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");

  const [games, version, friends] = await Promise.all([
    listGames(db(), me.id),
    homeVersion(db(), me.id),
    db()
      .select({ id: users.id, username: users.username, displayName: users.displayName })
      .from(friendships)
      .innerJoin(users, eq(users.id, friendships.friendId))
      .where(eq(friendships.userId, me.id))
      .orderBy(asc(users.username)),
  ]);
  const active = games.filter((g) => g.status === "active");
  const finished = games.filter((g) => g.status === "finished").slice(0, 10);

  return (
    <div className="stack">
      <AutoRefresh endpoint="/api/home/version" version={version} intervalMs={8000} />
      <h1>Hi, {me.displayName}</h1>

      <section className="card stack">
        <h2>Your games</h2>
        {active.length === 0 && <p>No games going. Start one below.</p>}
        <ul className="game-list">
          {active.map((g) => (
            <li key={g.id}>
              <Link href={`/game/${g.id}`} className={g.isMyTurn ? "game-link my-turn" : "game-link"}>
                <span>
                  {g.players
                    .filter((p) => p.userId !== me.id)
                    .map((p) => p.displayName)
                    .join(", ")}
                </span>
                <span className="game-meta">
                  {g.isMyTurn ? "Your turn" : `${g.players.find((p) => p.isTurn)?.displayName ?? "?"}'s turn`} ·{" "}
                  {g.players.map((p) => p.score).join("–")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {finished.length > 0 && (
          <details>
            <summary>Finished games</summary>
            <ul className="game-list">
              {finished.map((g) => {
                const mine = g.players.find((p) => p.userId === me.id);
                return (
                  <li key={g.id}>
                    <Link href={`/game/${g.id}`} className="game-link">
                      <span>
                        {g.players
                          .filter((p) => p.userId !== me.id)
                          .map((p) => p.displayName)
                          .join(", ")}
                      </span>
                      <span className="game-meta">
                        {mine?.placing !== 1 ? "Lost" : g.players.filter((p) => p.placing === 1).length > 1 ? "Tied" : "Won"} · {g.players.map((p) => p.score).join("–")}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </section>

      <NewGameForm friends={friends} />
      <FriendsPanel friends={friends} />
    </div>
  );
}
