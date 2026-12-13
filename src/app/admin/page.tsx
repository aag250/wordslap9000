import { asc } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { ResetPasswordForm } from "@/components/ResetPasswordForm";
import { revokeWordAction } from "@/lib/game/actions";
import { listAllChanges } from "@/lib/game/proposals";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";

export default async function AdminPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  if (!me.isAdmin) notFound();

  const [all, changes] = await Promise.all([
    db()
      .select({ username: users.username, displayName: users.displayName, createdAt: users.createdAt })
      .from(users)
      .orderBy(asc(users.username)),
    listAllChanges(db(), me.id),
  ]);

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
      <section className="card">
        <h2>Users ({all.length})</h2>
        <ul>
          {all.map((u) => (
            <li key={u.username}>
              <strong>{u.username}</strong> ({u.displayName}), joined {u.createdAt.toISOString().slice(0, 10)}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
