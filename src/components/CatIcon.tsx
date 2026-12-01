/* eslint-disable @next/next/no-img-element */
// Vaikimisi menüü ikoon: kass (public/kass.svg). Admin saab selle asendada
// halduspaneelis (Seaded → Kujundus) SVG või läbipaistva PNG-ga.
export const CAT_ASPECT = 1366.212 / 1108.139;

export function CatIcon({ size = 60, className }: { size?: number; className?: string }) {
  return (
    <img
      src="/kass.svg"
      alt=""
      aria-hidden="true"
      width={Math.round(size * CAT_ASPECT)}
      height={size}
      className={className}
    />
  );
}
