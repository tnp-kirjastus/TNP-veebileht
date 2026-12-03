import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";

export interface BlogPost {
  id: string;
  slug: string;
  title_et: string;
  excerpt_et: string | null;
  content_et: string | null;
  image_url: string | null;
  published_at: string | null;
  seo_title: string | null;
  seo_description: string | null;
}

const POST_COLUMNS =
  "id,slug,title_et,excerpt_et,content_et,image_url,published_at,seo_title,seo_description";

// Avalikud postitused ei vaja kasutajaküpsist — admin-klient hoiab lehed
// cache'tavate (ja seega hetkeliste navigatsioonidega) ilma cookie-sõltuvuseta.
export async function getPublishedPosts(limit = 50): Promise<BlogPost[]> {
  "use cache";
  cacheTag("blog");
  cacheLife("hours");
  const db = createAdminClient();
  const { data, error } = await db.schema("content").from("posts")
    .select(POST_COLUMNS)
    .eq("is_published", true).lte("published_at", new Date().toISOString())
    .order("published_at", { ascending: false }).limit(limit);
  if (error) throw new Error(`getPublishedPosts: ${error.message}`);
  return data ?? [];
}

export async function getPublishedPost(slug: string): Promise<BlogPost | null> {
  "use cache";
  cacheTag("blog");
  cacheLife("hours");
  const db = createAdminClient();
  const { data } = await db.schema("content").from("posts")
    .select(POST_COLUMNS)
    .eq("slug", slug).eq("is_published", true).lte("published_at", new Date().toISOString()).maybeSingle();
  return data ?? null;
}
