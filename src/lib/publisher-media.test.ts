import { describe, expect, it } from "vitest";
import {
  coverCandidateNames,
  galleryCandidateNames,
  isbn13To10,
  mediaIsbnVariants,
  normalizeMediaIsbn,
} from "@/lib/publisher-media";

describe("publisher-media", () => {
  it("normaliseerib ISBN-i (sidekriipsud, tühikud, X)", () => {
    expect(normalizeMediaIsbn("978-9916-17-853-9")).toBe("9789916178539");
    expect(normalizeMediaIsbn(" 9985 62016 x ")).toBe("998562016X");
  });

  it("teeb ISBN-13 → ISBN-10 ainult 978-prefiksi korral", () => {
    expect(isbn13To10("9789916178539")).toBe("9916178534");
    expect(isbn13To10("9799916178539")).toBeNull();
    expect(isbn13To10("9916178534")).toBeNull();
  });

  it("annab ISBN-10 ja ISBN-13 kujud", () => {
    expect(mediaIsbnVariants("9789916178539")).toEqual(["9789916178539", "9916178534"]);
    expect(mediaIsbnVariants("9916178534")).toEqual(["9916178534", "9789916178539"]);
    expect(mediaIsbnVariants("")).toEqual([]);
  });

  it("proovib kaanefaili mõlemat laiendi suurtähte", () => {
    const names = coverCandidateNames("9789916178102");
    expect(names[0]).toBe("9789916178102.jpg");
    expect(names).toContain("9789916178102.JPG");
  });

  it("proovib galeriifaili mõlemat laiendi suurtähte", () => {
    const names = galleryCandidateNames("9789916178539", 2);
    expect(names[0]).toBe("9789916178539_2.jpg");
    expect(names).toContain("9789916178539_2.JPG");
  });
});
