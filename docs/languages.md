# Languages

SuperPlan separates three things, and each can be in a different language:

| what | who writes it | where it lives |
|---|---|---|
| The interface: buttons, labels, the health check's explanations and fix requests | translators | `skills/superplan/locales/<code>/*.json` |
| The map's content: names, summaries, descriptions, flow notes | your agent, per project | `superplan/architecture.json`, `superplan/descriptions/` |
| Script output read by the agent | fixed English | the scripts |

## Choosing the map's language

The agent uses `--lang` if you give it, otherwise the language you are writing in, and records it as `"language"` in `architecture.json`. The map opens in that language; the menu (⋯) switches the interface to any installed language, and the choice is remembered in that browser.

## Language settings

**On the map:** menu (⋯) → *Language settings*. Choose the language of the buttons, the language of the map's own text (any language the map has been written in or translated into), the digits a language offers (Arabic: 123 or ١٢٣), and, when the map is open through its local server, the default language for new maps. Choices other than the last are remembered in that browser.

**For every project on your computer:** a small settings file, changed with `config.mjs` or by asking your agent ("make Arabic my default SuperPlan language").

```bash
node skills/superplan/scripts/config.mjs set language ar
```

| command | effect |
|---|---|
| `config.mjs` | show the settings and where the file is |
| `config.mjs set language ar` | write new maps in Arabic, whatever language you ask in |
| `config.mjs set languages en,fr` | also translate every map into these |
| `config.mjs unset language` | back to the language you write in |

The file is `~/.config/superplan/settings.json` (or under `XDG_CONFIG_HOME`, or `%APPDATA%` on Windows). A language named in a request always wins over the setting.

## Translating a map that already exists

A map written in one language can gain another without being rewritten. Ask your agent ("translate the superplan to Arabic"), or copy the ready request from *Language settings*, which appears whenever the map has no text in the language you chose. Behind it:

```bash
node skills/superplan/scripts/translate.mjs . --to ar
```

writes worksheets of the text still missing; the agent fills them into `superplan/translations/ar/`; the next build lays them over the map and reports how much is covered. The original text is untouched, the reader switches between the two on the map, and after the code changes only new or reworded text needs translating.

## Bilingual maps

Any text field may hold several languages:

```json
{ "id": "web", "label": { "ar": "واجهة المتجر", "en": "Storefront" }, "kind": "ui" }
```

When the reader switches language, the content switches with the interface. A field written as a plain string is shown as it is in every language. `examples/coffee-shop` is a complete Arabic and English map.

## Right-to-left

For a language whose `meta.json` says `"dir": "rtl"`:

- the page, panels and menus are mirrored;
- the diagram itself flows right to left: what uses something sits to its right;
- paths, code, endpoints and identifiers stay left to right, isolated so they never scramble the sentence around them;
- mixed content is handled per element (`dir="auto"`), so an Arabic map read with the English interface still reads correctly;
- numbers, dates and plurals follow the language (`Intl`), including Arabic's six plural forms.

## Adding a language

1. Copy `skills/superplan/locales/en` to `skills/superplan/locales/<code>` (a BCP 47 code: `fr`, `he`, `fa`, `ur`, `tr`).
2. Edit `meta.json`:

   ```json
   { "name": "Français", "englishName": "French", "dir": "ltr", "fonts": "\"Inter\", system-ui, sans-serif" }
   ```

   `fonts` is a CSS font stack. SuperPlan ships no font files, so name fonts the reader's system is likely to have, and end with a generic family.
3. Translate the values in the other files. Keep the keys and the `{placeholders}` exactly as they are.
4. Plurals: a message that counts something has one key per form the language needs, ending in `_zero`, `_one`, `_two`, `_few`, `_many` or `_other` (the CLDR categories). English needs `_one` and `_other`; Arabic uses all six. Provide the forms your language has; `_other` is the fallback.
5. Check it:

   ```bash
   node skills/superplan/scripts/status.mjs --locales
   ```

   ```bash
   npm test
   ```

   The tests fail if a language is missing a message or uses a placeholder the English message does not have.

A message missing from a language is shown in English rather than as a blank, so a partial translation is usable.

## Writing guidance for agents

`skills/superplan/references/writing.md` tells the agent how to write names and descriptions, with a section on Arabic: natural phrasing, a fixed glossary (نقطة وصول، تسجيل الدخول، الخادم…), and how to mix Latin product names into Arabic sentences without breaking their direction. Add a section for your language there if it has its own pitfalls.
