"use client";

import { Suspense } from "react";
import Link from "next/link";
import { isPublicNavActive, PUBLIC_NAV_ITEMS } from "@/lib/navigation";
import { usePathname } from "next/navigation";
import { NavCatIcon } from "@/components/NavCatIcon";

export function MobileNav({ open, onClose }: { open: boolean; onClose: () => void }) {
  // Suletud menüüd ei renderdata kunagi — nii ei kutsuta usePathname'i
  // prerenderduse ajal (Cache Components nõuab sellele <Suspense> piiri).
  if (!open) return null;
  return (
    <Suspense fallback={<MobileNavPanel open onClose={onClose} pathname={null} />}>
      <MobileNavWithPathname onClose={onClose} />
    </Suspense>
  );
}

function MobileNavWithPathname({ onClose }: { onClose: () => void }) {
  const pathname = usePathname();
  return <MobileNavPanel open onClose={onClose} pathname={pathname} />;
}

function MobileNavPanel({ open, onClose, pathname }: { open: boolean; onClose: () => void; pathname: string | null }) {
  return (
    <>
      <div className="fixed inset-0 z-30 bg-[rgba(21,23,24,.42)]" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-label="Põhimenüü" className="fixed inset-y-0 left-0 z-42 w-[min(360px,88vw)] bg-panel border-r border-ink p-[22px] transform -translate-x-[104%] data-[open]:translate-x-0 transition-transform duration-[280ms]" data-open={open ? "" : undefined} style={open ? { transform: "translateX(0)" } : undefined}>
        <button onClick={onClose} className="w-[44px] h-[44px] border border-line bg-panel grid place-items-center mb-7" aria-label="Sulge menüü">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
        <nav className="grid gap-2 text-[22px] font-extrabold">
          {PUBLIC_NAV_ITEMS.map((item) => {
            const active = isPublicNavActive(item.key, item.href, pathname ?? "");
            return (
            <div key={item.key}>
              <Link href={item.href} onClick={onClose}
                aria-current={active ? "page" : undefined}
                className={`block py-3 border-b border-line ${active ? "text-accent" : ""}`}>{item.label}</Link>
              {"children" in item && item.children.map((child) => (
                <Link key={child.key} href={child.href} onClick={onClose}
                  className={`block py-2 pl-5 text-[16px] font-bold border-b border-line ${pathname === child.href ? "text-accent" : "text-muted"}`}>{child.label}</Link>
              ))}
            </div>
          )})}
          <Link href="/raamatud?kass=true" onClick={onClose}
            className="py-3 border-b border-line flex items-center gap-2">Kass <NavCatIcon /></Link>
        </nav>
      </aside>
    </>
  );
}
