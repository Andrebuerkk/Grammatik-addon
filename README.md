# Rechtschreibung

Browser-Erweiterung (Chrome & Firefox) für Schweizer Rechtschreibkorrektur (`ss` statt `ß`) und natürliches Umschreiben direkt im Textfeld.

## Funktionen

- **Rechtschreibung korrigieren:** Korrigiert Rechtschreibung, Grammatik und Zeichensetzung ohne Stiländerung.
- **Umschreiben + korrigieren:** Verbessert Klarheit und entfernt typische KI-Floskeln (Humanizer, basierend auf [blader/humanizer](https://github.com/blader/humanizer), MIT).
- **Zeilengetreu & reversibel:** Zeilenumbrüche bleiben erhalten; `Strg+Z` oder **Rückgängig** stellt das Original wieder her. In nicht editierbarem Text wird das Ergebnis kopiert.
- **Update-Check:** Prüft alle 12 Stunden automatisch GitHub Releases (Fallback: `main/manifest.json`) und bietet neue Versionen als ZIP an.

## Installation

- **Chrome:** `chrome://extensions` → **Entwicklermodus** → **Entpackte Erweiterung laden** → Projektordner wählen.
- **Firefox (temporär):** `about:debugging#/runtime/this-firefox` → **Temporäres Add-on laden** → `manifest.json` wählen.
- **Firefox (dauerhaft):** Als `.zip` über Mozilla AMO signieren lassen (auch privat als „Unlisted“) oder in Developer Edition / Nightly `xpinstall.signatures.required` auf `false` setzen.
- **Einrichten:** Erweiterungssymbol → **Einstellungen** → Modell wählen und API-Key (oder ChatGPT-Abo) hinterlegen.

## Verwendung

Text markieren → Rechtsklick → **Rechtschreibung korrigieren** oder **Umschreiben + korrigieren**.

## Modelle

| Modell | Anbieter | ID | Preis (In / Out pro 1M) |
| --- | --- | --- | --- |
| GPT-6 Luna | OpenAI | `gpt-6-luna` | $0.10 / $0.50 |
| GPT-5 Nano | OpenAI | `gpt-5-nano` | $0.05 / $0.40 |
| Claude Haiku 5.5 | Anthropic | `claude-haiku-5-5` | $0.10 / $0.50 |
| DeepSeek V4.1 Flash | OpenCode Zen | `deepseek-v4.1-flash-free` | Gratis |

## Datenschutz

API-Keys und optionale ChatGPT-Token liegen nur lokal in `chrome.storage.local`. Markierter Text wird ausschliesslich beim Starten einer Korrektur an die gewählte API gesendet.
