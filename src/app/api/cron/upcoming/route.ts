import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Täna Eesti ajavööndis (YYYY-MM-DD). Ilmumiskuupäev on Eesti kalendrikuupäev,
 * seega ei tohi UTC-sse nihkunud kuupäev märki päeva võrra hiljem kaotada.
 */
function todayInTallinn() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Tallinn" }).format(new Date());
}

/**
 * Kui ilmumiskuupäev on käes, ei ole toode enam „ilmumas": märk kaob, hind
 * muutub nähtavaks ja ettetellimine lõpeb (allow_preorder mõjub ainult
 * is_upcoming = true korral). Kuupäeva edasilükkamisel tuleb release_date
 * haldusvahendis enne tähtaega uuendada.
 */
export async function POST(request: Request) {
  if (!isAuthorizedCron(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data, error } = await createAdminClient()
    .schema("commerce")
    .from("products")
    .update({ is_upcoming: false, updated_at: new Date().toISOString() })
    .eq("is_upcoming", true)
    .not("release_date", "is", null)
    .lte("release_date", todayInTallinn())
    .select("id");

  if (error) return NextResponse.json({ error: "Worker failed" }, { status: 500 });

  // Märk, hind ja ilmuvate nimekiri muutusid storefrontis.
  revalidateTag("catalog", "max");
  return NextResponse.json({ activated: data?.length ?? 0 });
}
