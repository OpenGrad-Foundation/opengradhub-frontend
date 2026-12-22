# Interface translations

English text in the code is the key. Hindi and Tamil live in `messages/<locale>/<area>.json`.
Anything untranslated shows in English. Run `node scripts/i18n-check.mjs [path ...]` to check.

## Add a language
1. Add it to `LOCALES` in `core.ts`.
2. Copy `messages/hi/` to `messages/<locale>/` and translate the values.
3. Add its line to `CATALOGUES` in `index.tsx`. If it needs more than two plural forms, extend `t.n`.
4. If its script is not covered by the fonts in `app/layout.tsx`, add one there and in `globals.css`.

## Using it
```tsx
import { useT } from "@/lib/i18n";        // components ("use client")
import { msg } from "@/lib/i18n/core";    // text defined outside components

const t = useT();
t("Save")
t("Question {n} of {total}", { n, total })                          // never concatenate or use `${}`
t.n(count, "{count} student", "{count} students")                   // plurals; {count} is filled in
t.rich("Print at {scale}", { scale: <b>{t("100% scale")}</b> })     // markup inside a sentence
date.toLocaleDateString(t.dateLocale("en-IN"), options)             // pass the locale the code used before
const TABS = [{ id: "a", label: msg("Overview") }];  …  {t(tab.label)}
t("status::Open")                                                    // one English word, two translations; prefixes are listed in core.ts
```

## Rules
- **English output must not change**, not even punctuation or spacing. Existing tests stay as they are.
- Wrap whole sentences. Hindi and Tamil word order differs, so never translate fragments and join them.
- Translate at display time only. Never send, compare, store, sort or key on a translated value:
  API values, enum codes, `value=` attributes, query keys, `localStorage`, regexes on error messages.
- To keep a sentence with values in state, store `[msg("…{name}…"), { name }]` (type `Message`) and show `t(...message)`.
- Errors: keep state in English and translate when shown: `setError(e.message)` … `{t(error)}`, `toast.error(t(message))`.
  Unknown backend messages pass through in English.
- Do not call `t` inside `useEffect`, or add it to an effect's dependencies: switching language must not
  re-run fetches, timers or the quiz flow. Keep English in state and translate in the render.
  In `useMemo`/`useCallback`, adding `t` to the dependencies is fine.
- Pure helpers in `lib/` that build sentences take an optional last parameter `t: Translate = english`.
- Do not translate: names and content from the database, CSV/XLSX headers and template tokens, file names,
  the printed attendance sheet, state and district names, `console`/Sentry text, brand names
  (OpenGrad, OpenGradHub, LMS, PDF, CSV).
- Reuse `common.json` and do not repeat its keys elsewhere. If two areas share a key, the values must match.

## Style
Plain, everyday language that a school student or teacher uses. Polite form: Hindi "आप … करें", Tamil "நீங்கள்" with
"-வும்" in full sentences ("மீண்டும் முயற்சி செய்யவும்"); short Tamil buttons use the plain stem ("சேமி"). Gender-neutral
where possible. Western digits (1, 2, 3). Keep placeholders exactly as they are.

| English | Hindi | Tamil |
|---|---|---|
| student / teacher | विद्यार्थी / शिक्षक | மாணவர் / ஆசிரியர் |
| school in-charge | स्कूल प्रभारी | பள்ளிப் பொறுப்பாளர் |
| zonal manager / program manager | ज़ोनल मैनेजर / प्रोग्राम मैनेजर | மண்டல மேலாளர் / திட்ட மேலாளர் |
| super admin / government / funding partner | सुपर एडमिन / सरकार / फ़ंडिंग पार्टनर | சூப்பர் அட்மின் / அரசு / நிதிப் பங்குதாரர் |
| school / batch / programme | स्कूल / बैच / कार्यक्रम | பள்ளி / பேட்ச் / திட்டம் |
| course / lesson / module / bundle | कोर्स / पाठ / मॉड्यूल / बंडल | பாடநெறி / பாடம் / தொகுதி / தொகுப்பு |
| quiz / question / question bank | क्विज़ / प्रश्न / प्रश्न बैंक | வினாடி வினா / கேள்வி / கேள்வி வங்கி |
| attempt / answer / section | प्रयास / उत्तर / खंड | முயற்சி / பதில் / பிரிவு |
| score, marks / leaderboard | अंक / लीडरबोर्ड | மதிப்பெண் / தரவரிசை |
| assignment / submission / grade | असाइनमेंट / जमा किया गया कार्य / ग्रेड | ஒப்படைப்பு / சமர்ப்பிப்பு / தரம் |
| live class / calendar | लाइव क्लास / कैलेंडर | நேரலை வகுப்பு / நாட்காட்டி |
| doubt / resource | डाउट / अध्ययन सामग्री | சந்தேகம் / கற்றல் வளம் |
| task / task tracker / record | कार्य / टास्क ट्रैकर / रिकॉर्ड | பணி / பணி டிராக்கர் / பதிவு |
| blocked / overdue / pending | अवरुद्ध / समय-सीमा पार / लंबित | தடைபட்டது / காலக்கெடு கடந்தது / நிலுவையில் |
| dashboard / report / analytics | डैशबोर्ड / रिपोर्ट / विश्लेषण | டாஷ்போர்டு / அறிக்கை / பகுப்பாய்வு |
| inbox / announcement / notification | इनबॉक्स / घोषणा / सूचना | இன்பாக்ஸ் / பொது அறிவிப்பு / அறிவிப்பு |
| attendance / present / absent | उपस्थिति / उपस्थित / अनुपस्थित | வருகைப்பதிவு / வந்தார் / வரவில்லை |
| profile / sign in / sign out | प्रोफ़ाइल / साइन इन करें / साइन आउट करें | சுயவிவரம் / உள்நுழை / வெளியேறு |
