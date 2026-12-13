import { asc } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { ResetPasswordForm } from "@/components/ResetPasswordForm";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";

export default async function AdminPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  if (!me.isAdmin) notFound();

  const all = await db()
    .select({ username: users.username, displayName: users.displayName, createdAt: users.createdAt })
    .from(users)
    .orderBy(asc(users.username));

  return (
    <div className="stack">
      <h1>Admin</h1>
      <ResetPasswordForm />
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
