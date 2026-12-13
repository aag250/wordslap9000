import { asc, count } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { DeleteUsersForm } from "@/components/DeleteUsersForm";
import { ResetPasswordForm } from "@/components/ResetPasswordForm";
import { isAdmin } from "@/lib/config";
import { revokeWordAction } from "@/lib/game/actions";
import { listAllChanges } from "@/lib/game/proposals";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { gamePlayers, users } from "@/lib/db/schema";

export default async function AdminPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  if (!me.isAdmin) notFound();

  const [all, changes, gameCounts] = await Promise.all([
    db()
      .select({ id: users.id, username: users.username, displayName: users.displayName, createdAt: users.createdAt })
      .from(users)
      .orderBy(asc(users.username)),
    listAllChanges(db(), me.id),
    db().select({ userId: gamePlayers.userId, n: count() }).from(gamePlayers).groupBy(gamePlayers.userId),
  ]);
  const gamesOf = new Map(gameCounts.map((g) => [g.userId, Number(g.n)]));
  const rows = all.map((u) => ({
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    joined: u.createdAt.toISOString().slice(0, 10),
    games: gamesOf.get(u.id) ?? 0,
    isAdmin: isAdmin(u.username),
  }));

  return (
    <div className="stack">
      <h1>Admin</h1>
      <ResetPasswordForm />
      <section className="card">
        <h2>Dictionary changes</h2>
        {changes.length === 0 ? (
          <p className="hint">None yet. Players propose changes from a game&apos;s Moves panel.</p>
        ) : (
          <ul className="proposals">
            {changes.map((c) => (
              <li key={c.id}>
                <span>
                  <strong>{c.word}</strong> {c.action === "add" ? "add" : "remove"} · proposed by {c.proposedBy}{" "}
                  {c.createdAt.toISOString().slice(0, 10)} ·{" "}
                  {c.revokedAt ? "revoked" : c.approvedAt ? "agreed" : `waiting for ${c.waitingFor.join(", ")}`}
                </span>
                {c.approvedAt && !c.revokedAt && (
                  <form action={revokeWordAction.bind(null, c.id)}>
                    <button type="submit" className="secondary">
                      Revoke
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <DeleteUsersForm users={rows} />
    </div>
  );
}
