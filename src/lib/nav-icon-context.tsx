"use client";

import { createContext, useContext } from "react";

export interface NavIconSettings {
  /** Administraatoris üles laaditud ikooni URL; tühi = vaikimisi kass.svg */
  url: string;
  /** Ikooni kõrgus pikslites (administraatoris muudetav). */
  height: number;
}

const NavIconContext = createContext<NavIconSettings>({ url: "", height: 60 });

export function NavIconProvider({
  value,
  children,
}: {
  value: NavIconSettings;
  children: React.ReactNode;
}) {
  return <NavIconContext.Provider value={value}>{children}</NavIconContext.Provider>;
}

export function useNavIcon(): NavIconSettings {
  return useContext(NavIconContext);
}
