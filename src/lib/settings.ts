import "server-only";

import { cache } from "react";
import { cacheLife, cacheTag } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";

interface ShippingRate {
  carrier: string;
  method: string;
  price: number;
  freeFrom: number;
  label_et: string;
  label_en?: string;
}

interface ShippingApi {
  maksekeskusLiveUrl: string;
  maksekeskusTestUrl: string;
  parcelMachineType: string;
  parcelMachineCountryFilter: string;
}

interface EmailStatusTemplate {
  subject: string;
  heading: string;
  bodyHtml: string;
}

export interface ThemeSettings {
  accentColor: string;
  accentColorDark: string;
  /** Menüü kassi-ikooni URL (Supabase Storage); tühi = vaikimisi /kass.svg */
  navIconUrl: string;
  /** Menüü ikooni kõrgus pikslites. */
  navIconHeight: number;
}

interface StoreSettings {
  shipping: { rates: ShippingRate[]; api: ShippingApi };
  email: {
    fromAddress: string;
    orderSubject: string;
    orderBody: string;
    contactEmail: string;
    notifications?: Record<string, boolean>;
    statusTemplates?: Record<string, EmailStatusTemplate>;
  };
  vat: { percent: number };
  company: { name: string; email: string; phone: string; address: string; regCode: string };
  social: { facebook: string; instagram: string };
  theme: ThemeSettings;
}

const DEFAULT_STATUS_TEMPLATES: Record<string, EmailStatusTemplate> = {
  pending: {
    subject: "Tellimus {{orderNumber}} ootab makset",
    heading: "Tellimus ootab makset",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> on registreeritud ja ootab makset. Makse kinnitusel asume seda komplekteerima.</p>",
  },
  payment_pending: {
    subject: "Tellimus {{orderNumber}} ootab makset",
    heading: "Tellimus ootab makset",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> ootab makset. Makse kinnitusel asume seda komplekteerima.</p>",
  },
  paid: {
    subject: "Tellimus {{orderNumber}} makse kinnitatud",
    heading: "Aitäh tellimuse eest!",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Makse on kinnitatud. Saime teie tellimuse kätte ning asume seda komplekteerima. Saadame peatselt teavituse, kui tellimus on teele pandud.</p>",
  },
  processing: {
    subject: "Tellimus {{orderNumber}} on töötlemisel",
    heading: "Tellimus on töötlemisel",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> on töötlemisel. Tegeleme selle komplekteerimisega.</p>",
  },
  shipped: {
    subject: "Tellimus {{orderNumber}} on saadetud",
    heading: "Tellimus on saadetud",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> on üle antud kullerile ja on teel Teieni.</p>",
  },
  delivered: {
    subject: "Tellimus {{orderNumber}} on kohale toimetatud",
    heading: "Tellimus on kohale toimetatud",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> on kohale toimetatud. Täname ostu eest!</p>",
  },
  cancelled: {
    subject: "Tellimus {{orderNumber}} on tühistatud",
    heading: "Tellimus on tühistatud",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> on tühistatud. Küsimuste korral võtke meiega ühendust.</p>",
  },
  payment_failed: {
    subject: "Tellimus {{orderNumber}} makse ebaõnnestus",
    heading: "Makse ebaõnnestus",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Tellimuse <strong>#{{orderNumber}}</strong> makse ebaõnnestus. Palun proovige uuesti.</p>",
  },
  expired: {
    subject: "Tellimus {{orderNumber}} on aegunud",
    heading: "Tellimus on aegunud",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Tellimus <strong>#{{orderNumber}}</strong> on aegunud. Soovi korral saate teha uue tellimuse.</p>",
  },
  manual_review: {
    subject: "Tellimus {{orderNumber}} on ülevaatusel",
    heading: "Tellimus on ülevaatusel",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Tellimus <strong>#{{orderNumber}}</strong> vajab käsitsi ülevaatust. Võtame peatselt ühendust.</p>",
  },
  refunded: {
    subject: "Tellimus {{orderNumber}} on tagastatud",
    heading: "Tellimus on tagastatud",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Tellimuse <strong>#{{orderNumber}}</strong> summa on tagastatud.</p>",
  },
  preorder: {
    subject: "Ettetellimus {{orderNumber}} vastu võetud",
    heading: "Ettetellimus vastu võetud",
    bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie ettetellimus <strong>#{{orderNumber}}</strong> on vastu võetud. Anname teada, kui raamatud on saadaval.</p>",
  },
};

export const SETTINGS_DEFAULTS: StoreSettings = {
  shipping: {
    rates: [
      { carrier: "omniva", method: "parcel_machine", price: 5.0, freeFrom: 40, label_et: "Omniva pakiautomaat" },
      { carrier: "smartpost", method: "parcel_machine", price: 3.5, freeFrom: 40, label_et: "Smartpost pakiautomaat" },
    ],
    api: {
      maksekeskusLiveUrl: "https://api.maksekeskus.ee",
      maksekeskusTestUrl: "https://api.test.maksekeskus.ee",
      parcelMachineType: "APT,PUP",
      parcelMachineCountryFilter: "ee",
    },
  },
  email: {
    fromAddress: "tellimused@tnp.ee",
    orderSubject: "Tellimus {{orderNumber}} kinnitatud",
    orderBody: "Tere {{customerName}}!\n\nSinu tellimus nr {{orderNumber}} summas {{total}} € on kinnitatud.\n\nTellitud raamatud:\n{{itemLines}}\n\nSaadame raamatud esimesel võimalusel. Tarne kohta saadame eraldi teavituse.\n\nKüsimuste korral kirjuta: tellimused@tnp.ee\n\nKirjastus Tänapäev",
    contactEmail: "tellimused@tnp.ee",
    notifications: Object.fromEntries(
      Object.keys(DEFAULT_STATUS_TEMPLATES).map((k) => [`notify_${k}`, true]),
    ),
    statusTemplates: DEFAULT_STATUS_TEMPLATES,
  },
  vat: { percent: 9 },
  company: { name: "Kirjastus Tänapäev", email: "tellimused@tnp.ee", phone: "", address: "", regCode: "" },
  social: { facebook: "", instagram: "" },
  theme: {
    accentColor: "#4a1aa1",
    accentColorDark: "#31106c",
    navIconUrl: "",
    navIconHeight: 60,
  },
};

export async function getStoreSettings(): Promise<StoreSettings> {
  // Püsiv cache (Next Cache Components). Admin salvestab seaded serveri-
  // toimingus, mis kutsub updateTag("settings") — muudatus on kohe nähtav.
  "use cache";
  cacheTag("settings");
  cacheLife("hours");
  try {
    const db = createAdminClient();
    // select("*") — theme veerg võib vanemas andmebaasis puududa; puuduva
    // veeru korral ei tohi kogu seadete lugemine ebaõnnestuda.
    const { data, error } = await db.schema("content").from("settings")
      .select("*")
      .eq("key", "store")
      .maybeSingle();

    if (error || !data) {
      console.warn("getStoreSettings: falling back to defaults", error?.message);
      return SETTINGS_DEFAULTS;
    }

    const row = data as unknown as Record<string, unknown>;
    const shippingRaw = (row.shipping as Record<string, unknown> | null);
    const shippingRates = (shippingRaw?.rates as ShippingRate[] | null) ?? SETTINGS_DEFAULTS.shipping.rates;
    const shippingApiRaw = (shippingRaw?.api as Record<string, unknown> | null);

    const emailRaw = (row.email as Record<string, unknown> | null);
    const statusTemplatesRaw = (emailRaw?.statusTemplates as Record<string, EmailStatusTemplate> | null);
    const themeRaw = (row.theme as Record<string, unknown> | null) ?? {};

    return {
      shipping: {
        rates: shippingRates,
        api: {
          maksekeskusLiveUrl: (shippingApiRaw?.maksekeskusLiveUrl as string) || SETTINGS_DEFAULTS.shipping.api.maksekeskusLiveUrl,
          maksekeskusTestUrl: (shippingApiRaw?.maksekeskusTestUrl as string) || SETTINGS_DEFAULTS.shipping.api.maksekeskusTestUrl,
          parcelMachineType: (shippingApiRaw?.parcelMachineType as string) || SETTINGS_DEFAULTS.shipping.api.parcelMachineType,
          parcelMachineCountryFilter: (shippingApiRaw?.parcelMachineCountryFilter as string) || SETTINGS_DEFAULTS.shipping.api.parcelMachineCountryFilter,
        },
      },
      email: {
        fromAddress: (emailRaw?.fromAddress as string) || SETTINGS_DEFAULTS.email.fromAddress,
        orderSubject: (emailRaw?.orderSubject as string) || SETTINGS_DEFAULTS.email.orderSubject,
        orderBody: (emailRaw?.orderBody as string) || SETTINGS_DEFAULTS.email.orderBody,
        contactEmail: (emailRaw?.contactEmail as string) || SETTINGS_DEFAULTS.email.contactEmail,
        notifications: (emailRaw?.notifications as Record<string, boolean> | null) ?? SETTINGS_DEFAULTS.email.notifications,
        statusTemplates: statusTemplatesRaw ?? SETTINGS_DEFAULTS.email.statusTemplates,
      },
      vat: { percent: (row.vat as Record<string, unknown> | null)?.percent as number ?? SETTINGS_DEFAULTS.vat.percent },
      company: {
        name: ((row.company as Record<string, unknown> | null)?.name as string) || SETTINGS_DEFAULTS.company.name,
        email: ((row.company as Record<string, unknown> | null)?.email as string) || SETTINGS_DEFAULTS.company.email,
        phone: ((row.company as Record<string, unknown> | null)?.phone as string) || SETTINGS_DEFAULTS.company.phone,
        address: ((row.company as Record<string, unknown> | null)?.address as string) || SETTINGS_DEFAULTS.company.address,
        regCode: ((row.company as Record<string, unknown> | null)?.regCode as string) || SETTINGS_DEFAULTS.company.regCode,
      },
      social: {
        facebook: ((row.social as Record<string, unknown> | null)?.facebook as string) || SETTINGS_DEFAULTS.social.facebook,
        instagram: ((row.social as Record<string, unknown> | null)?.instagram as string) || SETTINGS_DEFAULTS.social.instagram,
      },
      theme: {
        accentColor: (themeRaw.accentColor as string) || SETTINGS_DEFAULTS.theme.accentColor,
        accentColorDark: (themeRaw.accentColorDark as string) || SETTINGS_DEFAULTS.theme.accentColorDark,
        navIconUrl: (themeRaw.navIconUrl as string) || "",
        navIconHeight: Number(themeRaw.navIconHeight) > 0
          ? Number(themeRaw.navIconHeight)
          : SETTINGS_DEFAULTS.theme.navIconHeight,
      },
    };
  } catch (err) {
    console.warn("getStoreSettings: error, falling back to defaults", err);
    return SETTINGS_DEFAULTS;
  }
}

/**
 * React cache() dedubleerib seadete päringu ühe renderduse piires (nt layout +
 * leht). Ei ole `unstable_cache` ega jäta vastust päringute vahele — admini
 * muudatused on endiselt kohe live'is.
 */
export const getStoreSettingsCached = cache(getStoreSettings);

export type { StoreSettings, ShippingRate, ShippingApi, EmailStatusTemplate };
