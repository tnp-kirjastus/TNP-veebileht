import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LayoutFull, Shell } from "@/components/layout";
import { Breadcrumbs } from "@/components/navigation/Breadcrumbs";
import { ProductGrid } from "@/components/store/ProductGrid";
import { getCampaignBySlug } from "@/lib/db/catalog";
import { getSalePercent, isOnSale } from "@/lib/product-utils";
import type { Product } from "@/lib/data-types";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const campaign = await getCampaignBySlug((await params).slug);
  return { title: campaign ? `${campaign.name} — Soodus` : "Soodus" };
}

function card(product: Product) {
  const sale = isOnSale(product);
  return {
    slug: product.slug,
    title: product.title_et,
    author: product.people.author?.join(", ") || "",
    price: product.price,
    salePrice: product.sale_price,
    effectivePrice: sale ? product.sale_price! : product.price,
    coverImage: product.cover_image,
    isUpcoming: product.is_upcoming,
    allowPreorder: product.allow_preorder,
    isLastCopy: product.is_last_copy,
    isOnSale: sale,
    salePercent: getSalePercent(product),
  };
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("et-EE");
}

function campaignPeriod(startsAt: string | null, endsAt: string | null): string | null {
  // Kuupäevadeta kampaanial perioodi ei kuvata.
  if (!startsAt && !endsAt) return null;
  if (startsAt && endsAt) return `${formatDate(startsAt)} – ${formatDate(endsAt)}`;
  if (startsAt) return `${formatDate(startsAt)} – tähtajatu`;
  return `Kuni ${formatDate(endsAt!)}`;
}

export default async function CampaignPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const campaign = await getCampaignBySlug(slug);
  if (!campaign) notFound();

  return (
    <LayoutFull>
      <Shell>
        <Breadcrumbs
          crumbs={[
            { label: "Esileht", href: "/" },
            { label: "Soodus", href: "/pakkumised" },
            { label: campaign.name },
          ]}
        />
        <section className="py-[48px] border-b border-line">
          {campaignPeriod(campaign.startsAt, campaign.endsAt) && (
            <p className="text-sm text-muted font-bold">{campaignPeriod(campaign.startsAt, campaign.endsAt)}</p>
          )}
          <h1 className="font-heading text-[clamp(42px,7vw,78px)] leading-none">{campaign.name}</h1>
          {campaign.description && (
            <p className="max-w-[720px] mt-4 text-muted whitespace-pre-line">{campaign.description}</p>
          )}
          <p className="max-w-[620px] mt-4 text-muted">{campaign.products.length} raamatut</p>
        </section>
        <div className="mt-8 mb-[22px]">
          <ProductGrid products={campaign.products.map(card)} columns={4} />
        </div>
      </Shell>
    </LayoutFull>
  );
}
