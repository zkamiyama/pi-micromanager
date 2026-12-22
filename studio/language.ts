import { create } from "zustand";

type Language = "en" | "ja";
const languageKey = "studio-tip-language";

// Use the same explicit preference as the workspace. A browser's language
// and the language of a goal are independent of the interface.
function savedLanguage(): Language {
  try {
    if (localStorage.getItem(languageKey) === "ja") return "ja";
  } catch {
    // File previews and private browsing can deny access to storage.
  }
  return "en";
}

const useLanguage = create<Language>(() => savedLanguage());
document.documentElement.lang = useLanguage.getState();
export function setLanguage(value: string) {
  const language = value === "ja" ? "ja" : "en";
  document.documentElement.lang = language;
  useLanguage.setState(language);
  try {
    localStorage.setItem(languageKey, language);
  } catch {
    // Changing the current view still works without persistence.
  }
}

const en = (english: string, _japanese: string) => english;
const ja = (_english: string, japanese: string) => japanese;
export function useCopy() {
  return useLanguage() === "ja" ? ja : en;
}
export function ui(english: string, japanese: string) {
  return useLanguage.getState() === "ja" ? japanese : english;
}
