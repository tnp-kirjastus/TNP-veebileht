import { Suspense, type ReactNode } from "react";
import { AdminShell } from "@/components/admin/AdminShell";
import { AccentTheme } from "@/components/AccentTheme";
import { requireAdminSession } from "@/lib/admin-auth";

/**
 * Cache Components: seanss loetakse küpsistest, seega peab see olema
 * <Suspense> sees. Piir layout'is katab ka kõik admin-leheküljed, mis ise
 * samuti seanssi kontrollivad.
 */
async function AdminContent({ children }: { children: ReactNode }) {
  const session = await requireAdminSession();
  return (
    <AdminShell role={session.role} email={session.email}>{children}</AdminShell>
  );
}

export default function ProtectedAdminLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <AccentTheme />
      <Suspense fallback={<div className="p-10 text-muted">Laadimine…</div>}>
        <AdminContent>{children}</AdminContent>
      </Suspense>
    </>
  );
}
