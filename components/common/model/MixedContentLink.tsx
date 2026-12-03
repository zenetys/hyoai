"use client";

import { useTranslations } from "next-intl";

import { HTTP_MODELS_URL } from "@/lib/version";

/**
 * Link to the guide section on a plain http model behind an https page, opened in a new tab. It
 * takes the color of the text around it.
 */
export function MixedContentLink() {
    const t = useTranslations("common");

    return (
        <a
            href={HTTP_MODELS_URL}
            target="_blank"
            rel="noreferrer"
            className="whitespace-nowrap underline underline-offset-2"
        >
            {t("learnMore")}
        </a>
    );
}
