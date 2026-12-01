import "server-only";

import { getStoreSettings } from "@/lib/settings";

type AccentThemeSettings = { accentColor: string; accentColorDark: string };

export async function AccentTheme({ theme }: { theme?: AccentThemeSettings } = {}) {
  // Juurastmes antakse teema juba laetud seadetest ette; haldusvaates
  // (eraldi layout) laetakse see vajadusel ise.
  const resolved = theme ?? (await getStoreSettings()).theme;
  const { accentColor, accentColorDark } = resolved;

  return (
    <style href="tnp-accent" precedence="high">{`
      :root {
        --color-accent: ${accentColor};
        --color-accent-dark: ${accentColorDark};
      }
    `}</style>
  );
}
