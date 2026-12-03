"use server";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdminSession } from "@/lib/admin-auth";
import { invalidateSettings } from "@/lib/cache-tags";

const shippingRateSchema = z.object({
  carrier: z.string().min(1),
  method: z.string().min(1),
  price: z.number().min(0),
  freeFrom: z.number().min(0),
  label_et: z.string().min(1),
  label_en: z.string().optional(),
});

const shippingApiSchema = z.object({
  maksekeskusLiveUrl: z.string().min(1),
  maksekeskusTestUrl: z.string().min(1),
  parcelMachineType: z.string().min(1),
  parcelMachineCountryFilter: z.string().min(1),
});

const shippingSchema = z.object({
  rates: z.array(shippingRateSchema),
  api: shippingApiSchema,
});

const notificationsSchema = z.record(z.string(), z.boolean()).optional();

const emailStatusTemplateSchema = z.object({
  subject: z.string().min(1),
  heading: z.string().min(1),
  bodyHtml: z.string().min(1),
});

const statusTemplatesSchema = z.record(z.string(), emailStatusTemplateSchema).optional();

const emailSchema = z.object({
  fromAddress: z.string().min(1),
  orderSubject: z.string().min(1),
  orderBody: z.string().min(1),
  contactEmail: z.string().min(1),
  notifications: notificationsSchema,
  statusTemplates: statusTemplatesSchema,
});


const vatSchema = z.object({
  percent: z.number().min(0).max(100),
});

const companySchema = z.object({
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  address: z.string(),
  regCode: z.string(),
});

const socialSchema = z.object({
  facebook: z.string(),
  instagram: z.string(),
});

const themeSchema = z.object({
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  accentColorDark: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  // Menüü kassi-ikoon (SVG või läbipaistev PNG) ja selle kuvamiskõrgus.
  navIconUrl: z.string().default(""),
  navIconHeight: z.number().min(8).max(160).default(60),
});

const settingsSchema = z.object({
  shipping: shippingSchema,
  email: emailSchema,
  vat: vatSchema,
  company: companySchema,
  social: socialSchema,
  theme: themeSchema,
});

export type StoreSettings = z.infer<typeof settingsSchema>;

const FALLBACK_SHIPPING = {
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
};

function resolveShipping(raw: unknown): StoreSettings["shipping"] {
  const obj = raw as { rates?: unknown[]; api?: Record<string, unknown> } | null;
  if (obj?.rates && Array.isArray(obj.rates) && obj.rates.length > 0) {
    return obj as StoreSettings["shipping"];
  }
  return FALLBACK_SHIPPING;
}

const DEFAULT_STATUS_TEMPLATES: Record<string, { subject: string; heading: string; bodyHtml: string }> = {
  pending: { subject: "Tellimus {{orderNumber}} ootab makset", heading: "Tellimus ootab makset", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> on registreeritud ja ootab makset. Makse kinnitusel asume seda komplekteerima.</p>" },
  payment_pending: { subject: "Tellimus {{orderNumber}} ootab makset", heading: "Tellimus ootab makset", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> ootab makset. Makse kinnitusel asume seda komplekteerima.</p>" },
  paid: { subject: "Tellimus {{orderNumber}} makse kinnitatud", heading: "Aitäh tellimuse eest!", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Makse on kinnitatud. Saime teie tellimuse kätte ning asume seda komplekteerima. Saadame peatselt teavituse, kui tellimus on teele pandud.</p>" },
  processing: { subject: "Tellimus {{orderNumber}} on töötlemisel", heading: "Tellimus on töötlemisel", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> on töötlemisel. Tegeleme selle komplekteerimisega.</p>" },
  shipped: { subject: "Tellimus {{orderNumber}} on saadetud", heading: "Tellimus on saadetud", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> on üle antud kullerile ja on teel Teieni.</p>" },
  delivered: { subject: "Tellimus {{orderNumber}} on kohale toimetatud", heading: "Tellimus on kohale toimetatud", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> on kohale toimetatud. Täname ostu eest!</p>" },
  cancelled: { subject: "Tellimus {{orderNumber}} on tühistatud", heading: "Tellimus on tühistatud", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie tellimus <strong>#{{orderNumber}}</strong> on tühistatud. Küsimuste korral võtke meiega ühendust.</p>" },
  payment_failed: { subject: "Tellimus {{orderNumber}} makse ebaõnnestus", heading: "Makse ebaõnnestus", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Tellimuse <strong>#{{orderNumber}}</strong> makse ebaõnnestus. Palun proovige uuesti.</p>" },
  expired: { subject: "Tellimus {{orderNumber}} on aegunud", heading: "Tellimus on aegunud", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Tellimus <strong>#{{orderNumber}}</strong> on aegunud. Soovi korral saate teha uue tellimuse.</p>" },
  manual_review: { subject: "Tellimus {{orderNumber}} on ülevaatusel", heading: "Tellimus on ülevaatusel", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Tellimus <strong>#{{orderNumber}}</strong> vajab käsitsi ülevaatust. Võtame peatselt ühendust.</p>" },
  refunded: { subject: "Tellimus {{orderNumber}} on tagastatud", heading: "Tellimus on tagastatud", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Tellimuse <strong>#{{orderNumber}}</strong> summa on tagastatud.</p>" },
  preorder: { subject: "Ettetellimus {{orderNumber}} vastu võetud", heading: "Ettetellimus vastu võetud", bodyHtml: "<p>Tere{{#customerName}}, <strong>{{customerName}}</strong>{{/customerName}}! Teie ettetellimus <strong>#{{orderNumber}}</strong> on vastu võetud. Anname teada, kui raamatud on saadaval.</p>" },
};

const FALLBACK_THEME = {
  accentColor: "#4a1aa1",
  accentColorDark: "#31106c",
  navIconUrl: "",
  navIconHeight: 60,
};

function resolveTheme(raw: unknown) {
  const theme = (raw as Record<string, unknown> | null) ?? {};
  return {
    accentColor: (theme.accentColor as string) || FALLBACK_THEME.accentColor,
    accentColorDark: (theme.accentColorDark as string) || FALLBACK_THEME.accentColorDark,
    navIconUrl: (theme.navIconUrl as string) || "",
    navIconHeight: Number(theme.navIconHeight) > 0 ? Number(theme.navIconHeight) : FALLBACK_THEME.navIconHeight,
  };
}

const NAV_ICON_MAX_BYTES = 512 * 1024;
const COVERS_PUBLIC_MARKER = "/storage/v1/object/public/covers/";

/** Laadib menüü ikooni avalikku covers-bucketisse ja tagastab selle URL-i. */
async function uploadNavIcon(
  db: ReturnType<typeof createAdminClient>,
  file: File,
): Promise<{ url: string } | { error: string }> {
  if (file.size > NAV_ICON_MAX_BYTES) return { error: "Ikoon on liiga suur (max 512 KB)." };

  const name = file.name.toLowerCase();
  const isSvg = file.type === "image/svg+xml" || name.endsWith(".svg");
  const isPng = file.type === "image/png" || name.endsWith(".png");
  if (!isSvg && !isPng) return { error: "Ikoon peab olema SVG või PNG." };

  const buffer = Buffer.from(await file.arrayBuffer());
  if (isSvg) {
    if (!/<svg[\s>]/i.test(buffer.toString("utf8"))) {
      return { error: "SVG-fail ei sisalda <svg> elementi." };
    }
  } else if (![0x89, 0x50, 0x4e, 0x47].every((b, i) => buffer[i] === b)) {
    return { error: "PNG-fail on vigane." };
  }

  const ext = isSvg ? "svg" : "png";
  const key = `brand/nav-icon-${Date.now()}.${ext}`;
  const { error } = await db.storage.from("covers").upload(key, buffer, {
    contentType: isSvg ? "image/svg+xml" : "image/png",
    upsert: false,
  });
  if (error) return { error: `Ikooni üleslaadimine ebaõnnestus: ${error.message}` };

  const { data } = db.storage.from("covers").getPublicUrl(key);
  return { url: data.publicUrl };
}

export async function getStoreSettingsAdmin(): Promise<StoreSettings> {
  await requireAdminSession(["editor", "admin"]);

  const db = createAdminClient();
  const { data, error } = await db.schema("content").from("settings")
    .select("*")
    .eq("key", "store")
    .maybeSingle();

  if (error || !data) {
    console.error("getStoreSettingsAdmin error:", error?.message);
    return {
      shipping: FALLBACK_SHIPPING,
      email: {
        fromAddress: "",
        orderSubject: "",
        orderBody: "",
        contactEmail: "",
        notifications: {},
        statusTemplates: DEFAULT_STATUS_TEMPLATES,
      },
      vat: { percent: 9 },
      company: { name: "", email: "", phone: "", address: "", regCode: "" },
      social: { facebook: "", instagram: "" },
      theme: FALLBACK_THEME,
    };
  }

  const row = data as unknown as Record<string, unknown>;
  const emailRaw = (row.email as Record<string, unknown> | null) ?? {};

  return {
    shipping: resolveShipping(row.shipping),
    email: {
      fromAddress: (emailRaw.fromAddress as string) || "",
      orderSubject: (emailRaw.orderSubject as string) || "",
      orderBody: (emailRaw.orderBody as string) || "",
      contactEmail: (emailRaw.contactEmail as string) || "",
      notifications: (emailRaw.notifications as Record<string, boolean>) ?? {},
      statusTemplates: (emailRaw.statusTemplates as Record<string, { subject: string; heading: string; bodyHtml: string }>) ?? DEFAULT_STATUS_TEMPLATES,
    },
    vat: (row.vat ?? { percent: 9 }) as StoreSettings["vat"],
    company: (row.company ?? { name: "", email: "", phone: "", address: "", regCode: "" }) as StoreSettings["company"],
    social: (row.social ?? { facebook: "", instagram: "" }) as StoreSettings["social"],
    theme: resolveTheme(row.theme),
  };
}

export async function saveStoreSettings(
  _state: { error?: string; success?: boolean; navIconUrl?: string } | undefined,
  formData: FormData,
) {
  await requireAdminSession(["admin"]);

  const raw = formData.get("settings");
  if (typeof raw !== "string") {
    return { error: "Puuduvad andmed." };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return { error: "Vigane JSON." };
  }

  const parsed = settingsSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Kontrolli välju." };
  }

  const db = createAdminClient();

  // Menüü ikoon: fail laetakse avalikku covers-bucketisse, URL salvestatakse
  // theme JSON-i. Vana ikooni eemaldame alles pärast õnnestunud salvestust.
  let uploadedNavIconUrl: string | null = null;
  const navIconFile = formData.get("navIconFile");
  if (navIconFile instanceof File && navIconFile.size > 0) {
    const uploaded = await uploadNavIcon(db, navIconFile);
    if ("error" in uploaded) return { error: uploaded.error };
    uploadedNavIconUrl = uploaded.url;
  }

  const theme = {
    ...parsed.data.theme,
    ...(uploadedNavIconUrl ? { navIconUrl: uploadedNavIconUrl } : {}),
  };

  const payload = {
    key: "store",
    shipping: parsed.data.shipping as unknown as Record<string, unknown>,
    email: parsed.data.email as unknown as Record<string, unknown>,
    vat: parsed.data.vat as unknown as Record<string, unknown>,
    company: parsed.data.company as unknown as Record<string, unknown>,
    social: parsed.data.social as unknown as Record<string, unknown>,
    theme: theme as unknown as Record<string, unknown>,
    updated_at: new Date().toISOString(),
  };

  let { error } = await db.schema("content").from("settings")
    .upsert(payload, { onConflict: "key" });

  let themeDropped = false;
  if (error && error.message?.includes("theme")) {
    const { theme: _t, ...rest } = payload;
    const retry = await db.schema("content").from("settings")
      .upsert(rest, { onConflict: "key" });
    error = retry.error;
    themeDropped = true;
  }

  if (error) {
    console.error("saveStoreSettings error:", error);
    return { error: `Salvestamine ebaõnnestus: ${error.message || error.code || "tundmatu viga"}` };
  }

  if (themeDropped && uploadedNavIconUrl) {
    const key = uploadedNavIconUrl.split(COVERS_PUBLIC_MARKER)[1];
    if (key) await db.storage.from("covers").remove([key]);
    return { error: "Ikooni ei saanud salvestada: content.settings.theme veerg puudub (rakenda migratsioon 042)." };
  }

  // Vana ikooni kustutamine (ainult meie enda covers-bucketist).
  if (uploadedNavIconUrl && parsed.data.theme.navIconUrl.includes(COVERS_PUBLIC_MARKER)) {
    const oldKey = parsed.data.theme.navIconUrl.split(COVERS_PUBLIC_MARKER)[1];
    if (oldKey) await db.storage.from("covers").remove([oldKey]);
  }

  // Seaded (teema, tarne, KM) on storefrontis cache'itud eraldi tag'iga.
  invalidateSettings();

  return { success: true, navIconUrl: uploadedNavIconUrl ?? parsed.data.theme.navIconUrl };
}
