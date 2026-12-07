"use client";

import { useCart } from "@/lib/cart-context";
import { useCartDrawer } from "@/lib/cart-drawer-context";

/**
 * Ainult ostukorvi nupp on klientkomponent. Tootekaart ise renderdub
 * serveris, mis hoiab suurte nimekirjade (nt /sarjad) hüdratsiooni väiksena.
 */
export function CardAddToCartButton({
  product,
  disabled,
  isArchived,
  isUpcomingNoPreorder,
}: {
  product: {
    slug: string;
    title: string;
    author: string;
    price: number;
    salePrice: number | null;
    coverImage: string | null;
  };
  disabled: boolean;
  isArchived: boolean;
  isUpcomingNoPreorder: boolean;
}) {
  const { addItem } = useCart();
  const { open: openCart } = useCartDrawer();

  function handleAddToCart() {
    if (disabled) return;
    addItem(product);
    openCart();
  }

  return (
    <button
      disabled={disabled}
      className="min-w-[42px] h-[42px] px-3 bg-panel grid place-items-center hover:bg-ink hover:text-white transition-colors disabled:bg-soft disabled:text-muted disabled:cursor-not-allowed"
      onClick={handleAddToCart}
      aria-label={isArchived ? "Läbi müüdud" : isUpcomingNoPreorder ? "Ilmumas" : "Lisa ostukorvi"}
    >
      {isArchived ? (
        <span className="text-xs font-extrabold">Läbi müüdud</span>
      ) : isUpcomingNoPreorder ? (
        <span className="text-xs font-extrabold">Ilmumas</span>
      ) : (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 6h15l-2 8H8L6 3H3" />
          <circle cx="9" cy="20" r="1.6" />
          <circle cx="18" cy="20" r="1.6" />
        </svg>
      )}
    </button>
  );
}
