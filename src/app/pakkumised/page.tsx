import type { Metadata } from "next";
import Link from "next/link";
import { LayoutFull, Shell } from "@/components/layout";
// Breadcrumbs removed per client request (task 17)
import { ProductGrid } from "@/components/store/ProductGrid";
import { NewsletterSection } from "@/components/store/NewsletterSection";
import { getCampaigns, getSaleProducts, isCampaignLive } from "@/lib/db/catalog";
import { getSalePercent, isOnSale } from "@/lib/product-utils";
import type { Product } from "@/lib/data-types";

// Kataloog loeb otse andmebaasist — admini muudatused peegelduvad kohe.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Soodus" };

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

export default async function CampaignsPage() {
  const [saleProducts, campaigns] = await Promise.all([getSaleProducts(), getCampaigns()]);
  const sortedSaleProducts = saleProducts.sort(
    (a, b) => getSalePercent(b) - getSalePercent(a) || a.title_et.localeCompare(b.title_et, "et")
  );

  // Kampaania sektsioonid: praegu avatud aknaga kampaaniad, millel on vähemalt
  // üks toode. Kampaania on kureeritud nimekiri (silt), mitte ainult soodushind
  // — seetõttu ei nõua tootelt kehtivat soodushinda.
  const campaignSections = campaigns
    .filter((campaign) => isCampaignLive(campaign) && campaign.products.length > 0);

  const taggedProductIds = new Set(campaignSections.flatMap((campaign) => campaign.products.map((p) => p.id)));
  // Varuplokk: soodustooted, mis ei kuulu ühtegi kuvatavasse kampaamiasse.
  const untaggedSaleProducts = sortedSaleProducts.filter((product) => !taggedProductIds.has(product.id));

  const hasAnyOffer = campaignSections.length > 0 || untaggedSaleProducts.length > 0;

  return (
    <LayoutFull>
      <section className="py-[28px]">
        <Shell>
          <h1 className="font-heading text-[clamp(42px,7vw,78px)] leading-none">Soodus</h1>
        </Shell>
      </section>

      {campaignSections.map((campaign, index) => (
        <section key={campaign.id} className={`my-[34px] py-[34px] ${index % 2 ? "bg-[#f7f7f7]" : "bg-[#fffbf6]"}`}>
          <Shell>
            <div className="flex justify-between items-end gap-4 mb-6 max-sm:items-start max-sm:flex-col">
              <div>
                {campaignPeriod(campaign.startsAt, campaign.endsAt) && (
                  <p className="text-sm text-muted font-bold">{campaignPeriod(campaign.startsAt, campaign.endsAt)}</p>
                )}
                <h2 className="font-heading text-[32px] max-sm:text-[26px]">{campaign.name}</h2>
                {campaign.description && <p className="text-muted mt-2 max-w-[640px]">{campaign.description}</p>}
              </div>
              <Link href={`/pakkumised/${campaign.slug}`} className="font-extrabold text-accent">
                Vaata kõiki →
              </Link>
            </div>
            <ProductGrid products={campaign.products.slice(0, 5).map(card)} columns={5} />
          </Shell>
        </section>
      ))}

      {untaggedSaleProducts.length > 0 && (
        <section className="my-[34px] py-[34px] bg-[#fffbf6]">
          <Shell>
            <div className="flex justify-between items-end gap-4 mb-6 max-sm:items-start max-sm:flex-col">
              <div>
                <p className="text-sm text-muted font-bold">Püsiv pakkumine</p>
                <h2 className="font-heading text-[32px] max-sm:text-[26px]">Püsivalt soodsad</h2>
              </div>
              <Link href="/raamatud?sale=true&sale_start=always&sale_end=open" className="font-extrabold text-accent">
                Vaata kõiki →
              </Link>
            </div>
            <ProductGrid products={untaggedSaleProducts.slice(0, 5).map(card)} columns={5} />
          </Shell>
        </section>
      )}

      {!hasAnyOffer && (
        <Shell>
          <div className="my-12 border border-dashed border-line p-12 text-center text-muted">
            Aktiivseid pakkumisi hetkel ei ole.
          </div>
        </Shell>
      )}

      <NewsletterSection />
    </LayoutFull>
  );
}
