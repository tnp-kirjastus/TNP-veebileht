"use client";

/* Book-cover source aspect ratios vary; native img preserves imported dimensions. */
/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import { getCoverUrlClient } from "@/lib/media-url";

interface GalleryEntry {
  key: string;
  srcSet?: string | null;
}

export function ProductGallery({
  coverImage,
  coverSrcSet,
  images,
  title,
}: {
  coverImage: string | null;
  coverSrcSet?: string | null;
  images: string[];
  title: string;
}) {
  const entries: GalleryEntry[] = [
    ...(coverImage ? [{ key: coverImage, srcSet: coverSrcSet }] : []),
    ...images.map((key) => ({ key })),
  ].filter((entry, index, all) => all.findIndex((item) => item.key === entry.key) === index);

  const [active, setActive] = useState(0);
  const current = entries[active] ?? entries[0];
  const currentUrl = getCoverUrlClient(current?.key);

  if (!currentUrl) {
    return (
      <div className="aspect-[3/4] w-[75%] bg-muted/10 flex items-center justify-center text-muted text-center p-4">
        {title}
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col items-center gap-5">
      <img
        src={currentUrl}
        srcSet={current?.srcSet ?? undefined}
        sizes="(max-width: 900px) 90vw, 480px"
        alt={title}
        className="max-h-[800px] w-auto max-w-[90%] filter drop-shadow-[_-18px_24px_28px_rgba(36,26,16,0.28)] max-[900px]:max-h-[600px] max-[600px]:max-h-[450px]"
        loading="eager"
      />
      {entries.length > 1 && (
        <div className="flex max-w-full flex-wrap justify-center gap-2" role="group" aria-label="Raamatu galerii">
          {entries.map((entry, index) => {
            const url = getCoverUrlClient(entry.key);
            if (!url) return null;
            return (
              <button
                key={entry.key}
                type="button"
                onClick={() => setActive(index)}
                aria-label={`${title} – pilt ${index + 1}`}
                aria-pressed={index === active}
                className={`border-2 bg-paper p-0.5 transition-colors ${index === active ? "border-accent" : "border-transparent hover:border-line"}`}
              >
                <img src={url} alt="" className="h-14 w-14 object-cover" loading="lazy" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
