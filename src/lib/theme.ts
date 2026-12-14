export const THEME_COOKIE = "wordslap_theme";
export type Theme = "light" | "dark";
export const parseTheme = (v: string | undefined): Theme => (v === "dark" ? "dark" : "light");
