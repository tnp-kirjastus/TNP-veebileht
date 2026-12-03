export interface Product {
  id: string; // uuid (Supabase)
  sku: string;
  title_et: string;
  title_en: string | null;
  slug: string;
  description_et: string | null;
  price: number;
  sale_price: number | null;
  sale_start: string | null;
  sale_end: string | null;
  stock: number;
  binding: string | null;
  pages: number | null;
  release_date: string | null;
  origin: "estonian" | "foreign";
  is_upcoming: boolean;
  is_archived: boolean;
  allow_preorder: boolean;
  is_cat_pick?: boolean;
  /** „Viimane eksemplar“ märge (importfaili VIIMANE EKSEMPLAR veerg). */
  is_last_copy?: boolean;
  cover_image: string | null;
  series_name: string | null;
  series_slug: string | null;
  categories: string[];
  /** Kategooria-UUID-d (v_products) — väldib lisapäringut seotud toodete leidmiseks. */
  category_ids?: string[];
  /** Autori-UUID-d (v_products) — väldib lisapäringut sama autori toodete leidmiseks. */
  author_ids?: string[];
  people: Record<string, string[]>;
  editions?: { type: string; date: string }[];
}

export interface Category {
  name: string;
  slug: string;
  parent?: string;
  children?: Category[];
}

export interface Series {
  name: string;
  slug: string;
  description?: string | null;
}

export interface Person {
  name: string;
  slug: string;
}
