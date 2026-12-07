/* English version of /kirjastus — standalone page, no i18n framework. */
/* eslint-disable @next/next/no-img-element */
import type { Metadata } from "next";
import { LayoutFull, Shell } from "@/components/layout";
import { NewsletterSection } from "@/components/store/NewsletterSection";

const staff = [
  { name: "Tauno Vahter", role: "Editor-in-Chief", phone: "+372 6691 894", email: "tauno@tnp.ee" },
  { name: "Mihkel Mõisnik", role: "Editor", phone: "+372 6691 892", email: "mihkel@tnp.ee" },
  { name: "Mari Karlson", role: "Editor", phone: "+372 6691 896", email: "mari@tnp.ee" },
  { name: "Priit Põhjala", role: "Editor", phone: "+372 6691 895", email: "priit@tnp.ee" },
  { name: "Sash Veelma", role: "Editor", phone: "+372 6691 893", email: "sash@tnp.ee" },
  { name: "Kristi Martin", role: "Sales and Marketing Manager", phone: "+372 6691 890", email: "kristi@tnp.ee" },
];

const retailers = [
  { name: "Rahva Raamat", href: "https://www.rahvaraamat.ee", address: "Telliskivi 60/2 (I-hoone), 15073 Tallinn" },
  { name: "Apollo Raamatud", href: "https://www.apollo.ee", address: "Tartu mnt 80d, 10112 Tallinn" },
  { name: "Raamatukoi", href: "https://www.raamatukoi.ee", address: "Harju 1, 10146 Tallinn" },
];

const paragraphs = [
  "Kirjastus Tänapäev began operating on 1 September 1999. Our main areas are fiction, history and reference literature, biographies, children's and young adult literature, health books and humour.",
  "In 2000 Tänapäev published 45 books, 60 in 2001, 92 in 2005 and 125 in 2011. Over twenty years of activity, more than 2,200 books have appeared from the publishing house.",
  "Translated fiction appears in our largest series, “Punane raamat” (Red Book), which brings together acclaimed writers such as Kurt Vonnegut, Albert Camus, Franz Kafka, Paul Auster, Günter Grass, Ian McEwan, John Irving, Mikhail Bulgakov, Mario Vargas Llosa, Lyudmila Ulitskaya and Sergei Dovlatov. Alongside new translations, we also publish new printings of popular classics.",
  "Tänapäev publishes several crime novel series. In non-fiction, the emphasis is on high-quality history and reference books covering both recent history and more distant periods.",
  "Tänapäev is a general publisher: we publish books on almost every subject, but we do not produce textbooks. Over the years we have had bestsellers on a very wide range of topics.",
  "We are one of the largest publishers of original Estonian children's literature. Together with the Estonian Children's Literature Centre, we run competitions for children's and young adult novels as well as the Tänapäev novel competition.",
  "Tänapäev is known as a publisher of photo albums compiled from old photographs and postcards, biographies of creative figures and memoirs.",
  "About two thirds of our books are translations. We translate most from English, followed by Russian, German, Swedish, Finnish, French and Norwegian.",
];

export const metadata: Metadata = {
  title: "Publisher",
  description: "Get to know us — our people, contact details and story.",
  alternates: { canonical: "/en/publisher", languages: { et: "/kirjastus", en: "/en/publisher" } },
};

export default function PublisherPageEn() {
  return <LayoutFull>
    <section className="py-[28px]"><Shell>
      <h1 className="font-heading text-[clamp(42px,7vw,78px)] leading-none">Publisher</h1>
    </Shell></section>

    <Shell><div className="grid grid-cols-[1fr_1.2fr] gap-12 py-12 max-[900px]:grid-cols-1">
      <div className="grid gap-8 content-start">
        <section><h2 className="text-[22px] pb-[10px] mb-4 border-b border-line">Editorial team</h2>
          <div className="grid gap-[14px]">{staff.map((person) => <article key={person.email} className="py-[10px]">
            <h3 className="text-[17px]">{person.name}</h3>
            <p className="inline-block mt-[3px] text-[13px] font-bold text-accent uppercase tracking-[.04em]">{person.role}</p>
            <p className="mt-[6px] text-sm text-muted">{person.phone} · <a href={`mailto:${person.email}`} className="text-accent font-bold hover:text-accent-dark">{person.email}</a></p>
          </article>)}</div>
        </section>

        <section><h2 className="text-[22px] pb-[10px] mb-4 border-b border-line">AS Tänapäev</h2>
          <div className="text-sm text-muted leading-[1.7]"><p>Pärnu mnt 20, Tallinn 10141, Estonia</p><p>Tel: +372 6691 890</p><p>Fax: +372 6691 891</p><p>Email: <a href="mailto:tnp@tnp.ee" className="text-accent font-bold">tnp@tnp.ee</a></p></div>
          <div className="mt-4 border border-line overflow-hidden"><iframe src="https://www.google.com/maps?q=P%C3%A4rnu%20mnt%2020%2C%20Tallinn&output=embed" loading="lazy" referrerPolicy="no-referrer-when-downgrade" title="Tänapäev location" className="block w-full h-[340px] border-0" /></div>
        </section>

        <section><h2 className="text-[22px] pb-[10px] mb-4 border-b border-line">Wholesale and retailers</h2>
          <div className="grid gap-4">{retailers.map((retailer) => <article key={retailer.name} className="py-[10px]"><h3 className="text-base"><a href={retailer.href} target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent-dark">{retailer.name}</a></h3><p className="mt-1 whitespace-pre-line text-[13px] leading-[1.6] text-muted">{retailer.address}</p></article>)}</div>
        </section>
      </div>

      <section><h2 className="text-[28px] pb-[10px] mb-5 border-b border-line">About the publisher</h2>
        <div className="text-[15px] leading-[1.75] text-[#3d444a] space-y-4">{paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}<p>If you would like to submit a manuscript to us, please send the complete manuscript in a single file if possible, together with a short summary, to our general email. <a href="mailto:tnp@tnp.ee" className="text-accent font-bold">tnp@tnp.ee</a>.</p></div>
        <div className="mt-8 grid grid-cols-[1fr_auto] gap-6 p-6 bg-soft border border-line text-[13px] text-muted leading-[1.7] items-start max-[560px]:grid-cols-1">
          <div><h3 className="text-[15px] text-ink mb-[6px]">About the Tänapäev logo</h3><p>The Tänapäev logo is a detail from a bowl found in Samarra, in present-day Iraq. It probably dates from around 5000 BC and depicts a scorpion goddess. The logo was designed by Tõnu Kaalep, who found the image in Vojtech Zamarovsky’s book “At the Beginning There Was Sumer”.</p></div>
          <div className="grid gap-[14px] max-[560px]:grid-cols-2"><img src="/logo-round.jpg" alt="Tänapäev logo" className="w-[120px] border border-line" /><img src="/tibi-tallerk.jpg" alt="Tibi plate" className="w-[120px] border border-line" /></div>
        </div>
      </section>
    </div></Shell>
    <NewsletterSection locale="en" />
  </LayoutFull>;
}
