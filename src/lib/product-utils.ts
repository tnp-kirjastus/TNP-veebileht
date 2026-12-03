import type { Product } from "./data-types";

/** Minimaalne soodushinna kuju, et ka kerged kaardiread saaksid samu reegleid kasutada. */
export interface SaleLike {
  price: number;
  sale_price: number | null;
  sale_start?: string | null;
  sale_end?: string | null;
}

export function getEffectivePrice(p: Product): number {
  // Ainus reegel: soodushind kehtib vaid siis, kui isOnSale on tõene.
  return isOnSale(p) ? p.sale_price! : p.price;
}

export function isOnSale(p: SaleLike): boolean {
  const start = p.sale_start ? new Date(p.sale_start) : null;
  const end = p.sale_end ? new Date(p.sale_end) : null;
  return (
    p.sale_price !== null &&
    p.sale_price < p.price &&
    (!start || (!Number.isNaN(start.getTime()) && start <= new Date())) &&
    (!end || (!Number.isNaN(end.getTime()) && end >= new Date()))
  );
}

export function getSalePercent(p: SaleLike): number {
  if (!isOnSale(p) || !p.sale_price || p.price === 0) return 0;
  return Math.round(((p.price - p.sale_price) / p.price) * 100);
}

export function formatEuro(value: number): string {
  return value.toFixed(2) + " €";
}

export function formatDate(dateStr: string | null): string {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}.${month}.${year}`;
}

export function formatEditions(editions: { type: string; date: string }[]): string {
  return editions
    .map(e => `${formatDate(e.date)} (${e.type})`)
    .join(", ");
}
