"use client";

import { FormEvent, useState } from "react";
import { Shell } from "../layout/Shell";

const labels = {
  et: {
    heading: "Liitu Tänapäev uudiskirjaga",
    description: "Uued raamatud, ettetellimused ja kampaaniad otse sinu postkasti.",
    placeholder: "Sinu e-posti aadress",
    button: "Liitu",
    sending: "Saadan…",
    disclaimer: "Liitudes nõustud uudiskirja saamisega. Kinnitamiseks saadame sulle e-kirja.",
    success: "Kontrolli oma postkasti ja kinnita liitumine.",
    error: "Liitumine ebaõnnestus. Proovi uuesti.",
  },
  en: {
    heading: "Join the Tänapäev newsletter",
    description: "New books, pre-orders and campaigns straight to your inbox.",
    placeholder: "Your email address",
    button: "Subscribe",
    sending: "Sending…",
    disclaimer: "By subscribing you agree to receive our newsletter. We will send you an email to confirm.",
    success: "Check your inbox and confirm your subscription.",
    error: "Subscription failed. Please try again.",
  },
} as const;

export function NewsletterSection({ locale = "et" }: { locale?: "et" | "en" }) {
  const t = labels[locale];
  const [status, setStatus] = useState<"idle" | "sending" | "success" | "error">("idle");
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("sending");
    const form = event.currentTarget;
    const response = await fetch("/api/newsletter/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    }).catch(() => null);
    const body = await response?.json().catch(() => ({}));
    if (response?.ok) {
      form.reset();
      setStatus("success");
      setMessage(locale === "en" ? t.success : body.message);
    } else {
      setStatus("error");
      setMessage(body?.error ?? t.error);
    }
  }

  return (
    <section className="bg-soft border-y border-line py-12 mt-5">
      <Shell>
        <div className="grid grid-cols-[1fr_1fr] gap-[34px] items-center max-[880px]:grid-cols-1">
          <div>
            <h2 className="font-heading text-[clamp(24px,3vw,38px)] leading-[1.1]">{t.heading}</h2>
            <p className="mt-[10px] text-muted max-w-[400px]">{t.description}</p>
          </div>
          <div>
            <form onSubmit={submit} className="flex max-[640px]:flex-col max-[640px]:gap-2">
              <input type="email" name="email" autoComplete="email" aria-label={t.placeholder}
                placeholder={t.placeholder} required disabled={status === "sending"}
                className="flex-1 min-w-0 h-[50px] border border-ink border-r-0 bg-panel px-4 outline-none max-[640px]:border-r max-[640px]:border-ink" />
              <input type="hidden" name="source" value="footer" />
              <button type="submit" disabled={status === "sending"}
                className="h-[50px] px-6 border border-ink bg-white text-ink font-extrabold whitespace-nowrap hover:bg-ink hover:text-white transition-colors disabled:opacity-60">
                {status === "sending" ? t.sending : t.button}
              </button>
            </form>
            <p className="mt-2 text-xs text-muted">{t.disclaimer}</p>
            {message && <p role="status" className={`mt-2 text-sm ${status === "error" ? "text-red-700" : "text-green-800"}`}>{message}</p>}
          </div>
        </div>
      </Shell>
    </section>
  );
}
