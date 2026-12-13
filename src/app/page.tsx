import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";

export default async function Home() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  return (
    <div className="stack">
      <h1>Hi, {me.displayName}</h1>
      <section className="card">
        <h2>Your games</h2>
        <p>No games yet. (Coming soon.)</p>
      </section>
    </div>
  );
}
