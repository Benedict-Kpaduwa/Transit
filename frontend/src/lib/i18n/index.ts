import { FRENCH } from "./fr";

/**
 * The app's words in the reader's language.
 *
 * English text is its own key: t("Leave by {time}", { time }) looks the
 * sentence up and falls back to the English. Always pass whole sentences, as
 * languages order their words differently. To add a language, add its list and
 * a line in LANGUAGES; e2e/logic.spec.ts fails if any sentence is missing.
 * What the server says is translated there, in backend/services/language.py.
 */

export type Language = "en" | "fr";

interface Details {
  /** In the language itself, for whoever is looking for it. */
  name: string;
  /** For dates, times and numbers. */
  locale: string;
  words: Record<string, string>;
}

export const LANGUAGES: Record<Language, Details> = {
  en: { name: "English", locale: "en-CA", words: {} },
  fr: { name: "Français", locale: "fr-CA", words: FRENCH },
};

const KEY = "language";
const known = (code: string | null | undefined): code is Language => !!code && code in LANGUAGES;

/** What they chose, or else the first language of their browser we have. */
function preferred(): Language {
  try {
    const chosen = localStorage.getItem(KEY);
    if (known(chosen)) return chosen;
  } catch {
    // No storage: private browsing, or a test.
  }
  if (typeof navigator === "undefined") return "en";
  return (navigator.languages ?? []).map((l) => l.slice(0, 2).toLowerCase()).find(known) ?? "en";
}

export const language: Language = preferred();
export const locale = LANGUAGES[language].locale;

/** Everything is worded once, as the page loads, so changing means loading it again. */
export function setLanguage(next: Language): void {
  localStorage.setItem(KEY, next);
  window.location.reload();
}

export type Values = Record<string, string | number>;

const fill = (text: string, values?: Values) =>
  values ? text.replace(/\{(\w+)\}/g, (blank, name) => String(values[name] ?? blank)) : text;

/** For tests, which want a language other than the browser's. */
export const translate = (to: Language, text: string, values?: Values) =>
  fill(LANGUAGES[to].words[text] ?? text, values);

export const t = (text: string, values?: Values) => translate(language, text, values);

/** "1 stop", "2 stops". French counts zero as one; English doesn't. */
export function plural(n: number, one: string, many: string, values?: Values): string {
  const single = language === "fr" ? Math.abs(n) < 2 : n === 1;
  return t(single ? one : many, { n, ...values });
}
