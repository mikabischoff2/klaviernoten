# Klaviernoten

**Öffnen:** https://mikabischoff2.github.io/klaviernoten/

Macht aus einer Aufnahme (Band, Klavier, Gesang) Klaviernoten für zwei Hände. Läuft komplett im Browser: Die Aufnahme wird nicht hochgeladen.

## Benutzen

1. Audio- oder Videodatei (MP3, M4A, WAV, MP4, MOV, WebM) ablegen, mit Strg+V einfügen, auswählen oder direkt aufnehmen.
2. Ausschnitt einstellen, „Noten erkennen“ drücken.
3. Schwierigkeit wählen, anhören, falsche Noten antippen und korrigieren.
4. Als PDF, MusicXML (MuseScore) oder MIDI speichern.

## Starten

Die Seite braucht einen Webserver, ein Doppelklick auf `index.html` reicht nicht. Es gibt keinen Build-Schritt.

```
python -m http.server 8000
```

Danach http://localhost:8000 öffnen. In VS Code geht auch die Erweiterung „Live Server“. Eine Internetverbindung ist nötig, weil VexFlow und TensorFlow.js von einem CDN geladen werden.

**Online über GitHub Pages:** Settings → Pages → Source „Deploy from a branch“ → Branch `main`, Ordner `/ (root)` → Save. Nach jedem Push auf `main` aktualisiert sich die Seite von selbst. Das Mikrofon funktioniert nur über `https` oder `localhost`.

## Aufbau

| Datei | Inhalt |
|---|---|
| `index.html` | Oberfläche, Notenblatt, Klang, Aufnahme |
| `core.js` | Rechenkern ohne Oberfläche |
| `model.json` | Neuronales Netz „Basic Pitch“ für die Tonerkennung |
| `demo.json` | Erkannte Töne des Beispielstücks |

Der Weg von der Aufnahme zu den Noten in `core.js`:

1. `decodeNotes`: Modellausgabe → einzelne Töne mit Anfang, Ende, Höhe, Stärke
2. `onsetCurve`, `findTempo`, `trackBeats`: Tempo und Schläge finden
3. `findKey`, `findChords`: Tonart und Akkorde
4. `analyse`: alles zusammensetzen, Taktanfang bestimmen
5. `arrange`: Satz für rechte und linke Hand, je nach Schwierigkeit (`PRESETS`)
6. `tokens`, `spell`: in schreibbare Notenwerte und richtige Vorzeichen zerlegen
7. `toMusicXML`, `toMidi`, `toPdf`: Dateien schreiben

Zeit wird in Schritten gezählt: 1 Schritt = 1 Sechzehntel.

## Grenzen

- Triolen und 6/8-Takt werden nicht erkannt.
- Lautes Schlagzeug, Verzerrung und mehrere Stimmen machen das Ergebnis ungenauer.

## Verwendete Projekte

- [Basic Pitch](https://github.com/spotify/basic-pitch-ts) von Spotify, Apache 2.0 (Text in `lizenzen/`). `model.json` enthält Netzaufbau und Gewichte, in eine Datei umgepackt.
- [VexFlow](https://github.com/vexflow/vexflow), MIT
- [TensorFlow.js](https://github.com/tensorflow/tfjs), Apache 2.0
