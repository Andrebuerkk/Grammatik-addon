# Rechtschreibung

Persönliche Chrome-Erweiterung für Schweizer Rechtschreibkorrektur mit GPT-5.6 Luna (OpenAI) oder Claude Haiku 5.5 (Anthropic). Markierter Text kann über das Kontextmenü korrigiert oder moderat umgeschrieben werden. Während der Bearbeitung leuchtet der Bildschirmrand in warmen Claude-Farben, die Markierung erhält einen rotierenden Verlaufsrahmen mit Lichtstreifen und aufsteigenden Funken, und eine Statuskarte zeigt Live-Stoppuhr und wechselnde Statustexte. Danach wird der neue Text mit einem Wisch-Reveal enthüllt, die tatsächlich geänderten Wörter werden kurz markiert, und die Karte meldet die Anzahl Korrekturen mit einem **Rückgängig**-Button. `Strg+Z` stellt die vorherige Fassung wieder her.

## Installation

1. In Chrome `chrome://extensions` öffnen.
2. Oben rechts den **Entwicklermodus** aktivieren.
3. **Entpackte Erweiterung laden** wählen.
4. Diesen Projektordner auswählen: `H:\Projekte\Rechtsschreibung Addon`.
5. Das Erweiterungssymbol anklicken und **Einstellungen** öffnen.
6. Modell und Denkaufwand wählen, den passenden API-Key (OpenAI oder Anthropic) eintragen, speichern und optional die Verbindung testen.

Nach einer Aktualisierung im Projektordner auf `chrome://extensions` bei der Erweiterung auf **Neu laden** klicken. Bereits geöffnete Webseiten danach einmal neu laden; alternativ injiziert Version 1.3.0 das Seitenskript beim ersten Kontextmenü-Klick automatisch nach.

## Verwendung

1. Text in einem normalen Eingabefeld, einer Textarea oder einem `contenteditable`-Editor markieren.
2. Rechtsklick und **Rechtschreibung korrigieren** oder **Umschreiben + korrigieren** wählen.
3. Nach dem Ersetzen bei Bedarf `Strg+Z` drücken.

In nicht editierbarem Seitentext wird das korrigierte Ergebnis in die Zwischenablage kopiert. Eingebettete Editoren in Frames werden framegenau angesprochen.

Modell und Denkaufwand lassen sich im Popup und in den Einstellungen umstellen. Der Aufwand wird mit einem Slider gewählt (Zurücksetzen-Symbol oben rechts stellt den Standard wieder her) und pro Modell gemerkt:

| Modell | ID | Denkaufwand (Standard fett) |
| --- | --- | --- |
| GPT-5.6 Luna | `gpt-5.6-luna` | **Aus**, Niedrig, Mittel, Hoch, Sehr hoch |
| Claude Haiku 5.5 | `claude-haiku-5-5` | **Niedrig**, Mittel, Hoch, Sehr hoch, Maximal |

Bei höherem Aufwand wird das Token-Limit der Anfrage entsprechend erhöht. Wird eine Antwort trotzdem abgeschnitten, bleibt der Originaltext unverändert und es erscheint ein Hinweis.

## Datenschutz und Grenzen

Die API-Keys liegen lokal in `chrome.storage.local` und sind nicht verschlüsselt. Markierter Text wird nur bei einer gestarteten Korrektur an die API des gewählten Modells gesendet (OpenAI Responses API bzw. Anthropic Messages API).

Chrome-interne Seiten wie `chrome://extensions` erlauben keine Content Scripts. Stark angepasste Editoren, die keinen normalen DOM-Text verwenden, können das direkte Ersetzen blockieren.

## Lokale Pruefung

Die JavaScript-Dateien lassen sich mit `node --check` prüfen. `scripts/verify-ui.cjs` testet mit Playwright Popup, responsive Einstellungen, Animation, Textarea, `contenteditable`, Kopier-Fallback und Undo. `scripts/verify-background.cjs` testet die framegenaue Nachinjektion. `scripts/verify-extension.cjs` lädt die Erweiterung real in Chromium und prüft Zustellung, Animation, API-Rückweg, Ersetzung und Undo. Screenshots landen unter `output/playwright/`.
