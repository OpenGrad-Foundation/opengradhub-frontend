import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import LanguageSwitcher from "@/components/language-switcher";
import { I18nProvider, useT } from "@/lib/i18n";
import { createTranslate, isLocale, LOCALES } from "@/lib/i18n/core";

const messages = {
  Save: "सहेजें",
  "{count} item": "{count} वस्तु",
  "{count} items": "{count} वस्तुएँ",
  "Question {n} of {m}": "{m} में से प्रश्न {n}",
};

describe("translate", () => {
  const t = createTranslate("hi", messages);

  it("translates, reorders placeholders and falls back to English", () => {
    expect(t("Save")).toBe("सहेजें");
    expect(t("Question {n} of {m}", { n: 2, m: 9 })).toBe("9 में से प्रश्न 2");
    expect(t("Not in the catalogue")).toBe("Not in the catalogue");
    expect(t("constructor")).toBe("constructor");
    expect(t(undefined as unknown as string)).toBe("");
  });

  it("picks plurals and hides the meaning prefix", () => {
    expect(t.n(1, "{count} item", "{count} items")).toBe("1 वस्तु");
    expect(t.n(5, "{count} item", "{count} items")).toBe("5 वस्तुएँ");
    expect(t("status::Open")).toBe("Open");
  });

  it("changes the date language only outside English", () => {
    expect(t.dateLocale("en-GB")).toBe("hi-IN");
    expect(createTranslate("en", {}).dateLocale("en-GB")).toBe("en-GB");
  });

  it("rejects unknown cookie values", () => {
    expect(isLocale("ta")).toBe(true);
    expect(isLocale("toString")).toBe(false);
  });

  it("uses the plural for zero, and keeps unknown prefixes", () => {
    expect(t.n(0, "{count} item", "{count} items")).toBe("0 वस्तुएँ");
    expect(t("error::Invalid credentials")).toBe("error::Invalid credentials");
  });

  it("renders English without a provider, with markup inside the sentence", () => {
    const View = () => <p>{useT().rich("Question {n} of {m}", { n: <b>2</b>, m: 9 })}</p>;
    expect(render(<View />).container.innerHTML).toBe("<p>Question <b>2</b> of 9</p>");
  });

  it("switches language in place, keeping what the user typed", async () => {
    const Form = () => (
      <>
        <LanguageSwitcher />
        <input aria-label="answer" />
        <p>{useT()("Save")}</p>
      </>
    );
    render(<I18nProvider locale="en"><Form /></I18nProvider>);
    fireEvent.change(screen.getByLabelText("answer"), { target: { value: "42" } });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "ta" } });
    expect(await screen.findByText("சேமி")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("answer").value).toBe("42");
    expect(document.documentElement.lang).toBe("ta");
    expect(document.cookie).toContain("og_locale=ta");
  });
});

describe("catalogues", () => {
  const root = path.resolve(__dirname, "..");

  it("cover every t() text, with matching placeholders", () => {
    // Throws with the checker's report when something is missing.
    execFileSync(process.execPath, [path.join(root, "scripts/i18n-check.mjs")], { encoding: "utf8" });
  }, 60_000);

  it("load every file on disk", () => {
    for (const locale of Object.keys(LOCALES).filter((l) => l !== "en")) {
      const dir = path.join(root, "lib/i18n/messages", locale);
      const index = fs.readFileSync(path.join(dir, "index.ts"), "utf8");
      for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) expect(index).toContain(`"./${file}"`);
    }
  });
});
