"use client";

import { Code, Download, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { CopyButton } from "@/components/common/CopyButton";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { toImageSvg } from "@/lib/ui/svg";

/**
 * Inline SVG drawing with the same frame as CodeBlock: a header with the language
 * label, the copy and download buttons, and the drawing itself.
 *
 * The drawing is loaded as an image, never injected into the page. In that mode the
 * browser runs no script, follows no link and fetches no external resource, so a
 * model (or a tool result steering it) cannot use an SVG to leak data or run code.
 * It sits on a white sheet because models draw for a light page whatever the theme.
 * Nothing is drawn until the reader asks for it with the header button, which also
 * switches back to the source. Until the fence is complete and valid, only the source
 * is offered. The source is shown highlighted when the highlighted code element of the
 * fence is given, and as plain text otherwise.
 *
 * @param source - SVG source extracted from the code fence
 * @param code - The highlighted code element produced by react-markdown
 */
export function SvgBlock({ source, code }: { source: string; code?: React.ReactNode }) {
    const t = useTranslations("common");
    const [shown, setShown] = useState(false);
    const svg = useMemo(() => toImageSvg(source), [source]);
    const url = useMemo(
        () => (svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : null),
        [svg],
    );

    const handleDownload = () => {
        if (!svg) return;

        const file = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        const anchor = document.createElement("a");

        anchor.href = file;
        anchor.download = "image.svg";
        anchor.click();
        URL.revokeObjectURL(file);
    };

    return (
        <div className="overflow-hidden rounded-lg border border-border bg-muted/50">
            <div className="flex items-center justify-between border-b border-border px-3 py-1">
                <span className="font-mono text-xs text-muted-foreground">svg</span>
                <div className="flex items-center gap-1">
                    {url && (
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setShown((value) => !value)}
                        >
                            {shown ? <Code aria-hidden="true" /> : <Play aria-hidden="true" />}
                            {shown ? t("showSvgCode") : t("showSvgImage")}
                        </Button>
                    )}
                    {url && (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={t("downloadSvg")}
                                    onClick={handleDownload}
                                >
                                    <Download aria-hidden="true" />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t("downloadSvg")}</TooltipContent>
                        </Tooltip>
                    )}
                    <CopyButton text={source} label={t("copy")} copiedLabel={t("copied")} />
                </div>
            </div>
            {url && shown ? (
                <div className="flex justify-center overflow-x-auto bg-white p-3">
                    <img src={url} alt="" className="h-auto max-h-96 max-w-full" />
                </div>
            ) : (
                <pre className="overflow-x-auto p-3">{code ?? source}</pre>
            )}
        </div>
    );
}
