function getSupabaseUrl(): string {
  return (process.env.NEXT_PUBLIC_SUPABASE_URL || "https://gqgliwbcazcixvyealsx.supabase.co")
    .replace(/\/rest\/v1\/?$/, "")
    .replace(/\/$/, "");
}

export function getCoverUrl(coverImage: string | null | undefined): string | null {
  if (!coverImage) return null;

  if (coverImage.startsWith("products/")) {
    return `${getSupabaseUrl()}/storage/v1/object/public/covers/${coverImage}`;
  }

  if (coverImage.startsWith("http://") || coverImage.startsWith("https://")) {
    return coverImage;
  }

  return `/covers/${coverImage}`;
}

export function getCoverUrlClient(
  coverImage: string | null | undefined,
): string | null {
  return getCoverUrl(coverImage);
}

const COVER_SRCSET_WIDTHS = [400, 800] as const;
const FULL_WIDTH_DESCRIPTOR = 1200;

/**
 * srcset Storage'is hoitud kaanele (variants <hash>_w400/_w800 genereerib
 * impordi pilditöötlus). Väliste URL-ide ja legacy /covers/ failide korral
 * null — siis renderdatakse ainult src.
 */
export function getCoverSrcSet(coverImage: string | null | undefined): string | null {
  if (!coverImage || !coverImage.startsWith("products/") || !coverImage.endsWith(".webp")) {
    return null;
  }
  const base = `${getSupabaseUrl()}/storage/v1/object/public/covers/`;
  const parts = COVER_SRCSET_WIDTHS.map(
    (w) => `${base}${coverImage.replace(/\.webp$/, `_w${w}.webp`)} ${w}w`,
  );
  parts.push(`${base}${coverImage} ${FULL_WIDTH_DESCRIPTOR}w`);
  return parts.join(", ");
}
