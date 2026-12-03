// Version of this build, set at build time by next.config.ts.
export const APP_VERSION: string = process.env.NEXT_PUBLIC_APP_VERSION ?? "";

// Page listing every published release of the project.
export const RELEASES_URL = "https://github.com/zenetys/hyoai/releases";

// Section of the models guide on a plain http server behind an https page.
export const HTTP_MODELS_URL =
    "https://github.com/zenetys/hyoai/blob/master/docs/models.md#a-plain-http-server-behind-an-https-page";
