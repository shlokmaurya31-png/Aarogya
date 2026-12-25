import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGUAGES, type LanguageCode } from "@/lib/i18nShell";
import { AUTHENTICATOR_TEXT, authenticatorError } from "@/lib/auth/authenticatorText";

let lang: LanguageCode = "en";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));
vi.mock("@/hooks/useDeviceLanguage", () => ({ useDeviceLanguage: () => ({ lang, dir: lang === "ur" ? "rtl" : "ltr", setLanguage: () => undefined }) }));

import EnrolAuthenticatorPage from "@/app/enrol-authenticator/page";
import { ConsoleEnrol } from "@/components/console/ConsoleEnrol";
import { AuthenticatorSetup } from "./AuthenticatorSetup";
import { RecoveryCodes } from "./RecoveryCodes";

const en = AUTHENTICATOR_TEXT.en;
afterEach(() => { lang = "en"; });
const text = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<select.*?<\/select>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'");

describe("the authenticator set-up pages, in the app's 11 languages", () => {
  it("has every text in every language, none left in English", () => {
    for (const { code } of LANGUAGES) for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect(AUTHENTICATOR_TEXT[code][k]?.trim(), `${code} ${k}`).toBeTruthy();
      if (code !== "en") expect(AUTHENTICATOR_TEXT[code][k], `${code} ${k}`).not.toBe(en[k]);
    }
  });
  it("shows each page in the chosen language, with no English sentence left on it", () => {
    for (const { code } of LANGUAGES) {
      lang = code;
      const w = AUTHENTICATOR_TEXT[code];
      const pages = {
        staff: text(createElement(AuthenticatorSetup, { backHref: "/clinic" })), signIn: text(createElement(EnrolAuthenticatorPage)),
        console: text(createElement(ConsoleEnrol, { signedIn: false })), codes: text(createElement(RecoveryCodes, { codes: ["ab12-cd34"], onDone: () => undefined })),
      };
      expect(pages.staff, code).toContain(w.title);
      for (const s of [w.title, w.needed, w.add, w.show]) expect(pages.signIn, code).toContain(s);
      for (const s of [w.title, w.consoleNeeds, w.add, w.show, w.backSignIn]) expect(pages.console, code).toContain(s);
      for (const s of [w.saveTitle, w.saveText, w.saved]) expect(pages.codes, code).toContain(s);
      if (code !== "en") for (const [page, t] of Object.entries(pages)) {
        expect(t.replace(/Google Authenticator|Microsoft Authenticator|1Password|Aarogya|ab12-cd34/g, ""), `${code} ${page}`).not.toMatch(/[A-Za-z]{3,}/);
      }
    }
  });
  it("says what went wrong in the chosen language", () => {
    const w = AUTHENTICATOR_TEXT.hi;
    expect(authenticatorError(w, 400, "INVALID_CODE")).toBe(w.badCode);
    expect(authenticatorError(w, 400, "ALREADY_ENABLED")).toBe(w.on);
    expect(authenticatorError(w, 429)).toBe(w.tooMany);
    expect(authenticatorError(w, 401)).toBe(w.signInAgain);
    expect(authenticatorError(w, 500)).toBe(w.startAgain);
  });
});
