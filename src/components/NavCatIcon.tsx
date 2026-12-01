"use client";

/* eslint-disable @next/next/no-img-element */
import { CatIcon } from "@/components/CatIcon";
import { useNavIcon } from "@/lib/nav-icon-context";

/**
 * Menüü kassi-ikoon: kas admini üleslaaditud pilt või vaikimisi kass.svg.
 * Kõrgus tuleb seadetest, et admin saaks suurust muuta ilma koodi puutumata.
 */
export function NavCatIcon({ className }: { className?: string }) {
  const { url, height } = useNavIcon();

  if (url) {
    return (
      <img
        src={url}
        alt=""
        aria-hidden="true"
        style={{ height, width: "auto" }}
        className={className}
      />
    );
  }

  return <CatIcon size={height} className={className} />;
}
