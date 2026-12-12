import { localStorageAdapter } from "@/lib/storage/local";
import { createStore } from "@/lib/store";
import { type Locale, LOCALES } from "@/types/settings";
import { STORAGE_KEYS } from "@/types/storage";

// First declared locale: held until the language is resolved, and the default of the embed.
const FALLBACK_LOCALE: Locale = LOCALES[0].id;

// Language of a browser whose own language is not offered, the one most readers can follow.
const UNSUPPORTED_BROWSER_LOCALE: Locale = "en";

// UI locale, persisted to lc:locale as a raw string by setLocale.
interface LocaleState {
    locale: Locale;
}

export const localeStore = createStore<LocaleState>({ locale: FALLBACK_LOCALE });

/**
 * Narrow an arbitrary string to a supported locale id.
 *
 * @param value - String to check
 * @returns The matching locale id, or null if none matches
 */
function asLocale(value: string | null | undefined): Locale | null {
    return LOCALES.some((entry) => entry.id === value) ? (value as Locale) : null;
}

/**
 * Pick the interface language: the saved choice, else the browser language when it is offered,
 * else English.
 *
 * @param stored - Value saved by the language switcher, if any
 * @param browserLanguage - Language of the browser, such as "de-CH"
 * @returns The locale to show
 */
export function resolveLocale(
    stored: string | null | undefined,
    browserLanguage: string | null | undefined,
): Locale {
    return (
        asLocale(stored) ??
        asLocale((browserLanguage ?? "").slice(0, 2)) ??
        UNSUPPORTED_BROWSER_LOCALE
    );
}

/**
 * Resolve the active locale at mount, see resolveLocale. Updates the store and the document
 * language.
 */
export async function hydrateLocale(): Promise<void> {
    if (typeof document === "undefined") return;

    const locale = resolveLocale(
        await localStorageAdapter.get(STORAGE_KEYS.locale),
        navigator.language,
    );

    localeStore.setState({ locale });
    document.documentElement.lang = locale;
}

/**
 * Change the UI locale, persist it and update the document language.
 *
 * @param locale - Locale to activate
 */
export function setLocale(locale: Locale): void {
    localeStore.setState({ locale });
    if (typeof document !== "undefined") {
        document.documentElement.lang = locale;
    }
    void localStorageAdapter.set(STORAGE_KEYS.locale, locale);
}
