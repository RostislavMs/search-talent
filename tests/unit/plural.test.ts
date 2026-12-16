import { describe, expect, it } from "vitest";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { formatCount, formatScore } from "@/lib/plural";

describe("formatScore", () => {
  const uk = dictionaries.uk.common;
  const en = dictionaries.en.common;

  // One word for the score everywhere: «рейтинг», never «бали».
  it("reads «Рейтинг N» in Ukrainian whatever the number", () => {
    expect(formatScore(1, uk)).toBe("Рейтинг 1");
    expect(formatScore(31, uk)).toBe("Рейтинг 31");
    expect(formatScore(34, uk)).toBe("Рейтинг 34");
    expect(formatScore(25, uk)).toBe("Рейтинг 25");
    expect(formatScore(0, uk)).toBe("Рейтинг 0");
  });

  it("reads «Rating N» in English", () => {
    expect(formatScore(1, en)).toBe("Rating 1");
    expect(formatScore(34, en)).toBe("Rating 34");
  });

  it("formats a fractional score in the locale", () => {
    expect(formatScore(1.5, uk)).toBe(`Рейтинг ${new Intl.NumberFormat("uk-UA").format(1.5)}`);
  });
});

describe("project count", () => {
  it("declines «проєкт» by the number", () => {
    const { projectCount, pluralLocale } = dictionaries.uk.common;
    expect(formatCount(1, projectCount, pluralLocale)).toBe("1 проєкт");
    expect(formatCount(21, projectCount, pluralLocale)).toBe("21 проєкт");
    expect(formatCount(3, projectCount, pluralLocale)).toBe("3 проєкти");
    expect(formatCount(8, projectCount, pluralLocale)).toBe("8 проєктів");
  });

  it("uses project / projects in English", () => {
    const { projectCount, pluralLocale } = dictionaries.en.common;
    expect(formatCount(1, projectCount, pluralLocale)).toBe("1 project");
    expect(formatCount(21, projectCount, pluralLocale)).toBe("21 projects");
  });
});

describe("formatCount", () => {
  it("is still exported from vacancies for older callers", async () => {
    const vacancies = await import("@/lib/vacancies");
    expect(vacancies.formatCount).toBe(formatCount);
  });
});
