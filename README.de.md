# Genshin Map Overlay (Fork, Deutsch)

> **Das ist ein Fork von [GenshinMapOverlay](https://github.com/FlavioForci/GenshinMapOverlay) von FlavioForci.**
> Er hat das Overlay gebaut und verdient das Lob. Wenn es dir gefällt, unterstütze ihn bitte dort; in seinem
> README stehen Webseite, Discord und Ko-fi. Dieser Fork hat eigene Änderungen (siehe unten), bitte frag ihn
> deshalb nicht nach Hilfe dazu. Markerdaten und Kartenerkennung lädt der Fork außerdem weiterhin von seinem
> Server.

Alle Marker, direkt auf deiner **Ingame-Karte**. Drück in Genshin Impact auf **M**, und das Overlay legt
Truhen, Oculi, Rätsel und 690 weitere Markerarten auf die Karte, mit einem Foto zu jedem Fundort. Es
folgt, wenn du ziehst und zoomst, und fasst das Spiel nie an.

English: [README.md](README.md)

## Was dieser Fork anders macht

Der Fork baut auf Version 1.1.5 des Originals auf (Snezhnaya-Update) und bringt:

- **Bessere Minimap-Erkennung.** Das ist der [Pull Request #5](https://github.com/FlavioForci/GenshinMapOverlay/pull/5)
  im Original von [w1ldy0uth](https://github.com/w1ldy0uth), der dort zum Zeitpunkt des Schreibens nicht übernommen
  ist. Die Minimap bleibt nach Menüs dran, fängt sich nach einem Kartenverlust wieder, setzt sich in
  Ladebildschirmen zurück und findet dich nach manchen Teleports wieder. Das Lob dafür gehört w1ldy0uth.
- **Unterwasser- und Untergrund-Stockwerke und Zusatzkarten.** Das Overlay deckt jetzt Fontaines
  Tiefen, Dungeons, Bergen und auf den Zusatzkarten Enkanomiya, Der Schlund: Untertagminen, Meer vergangener
  Zeiten, Uralter heiliger Berg, Tempel des Raums und Frostmond. Mehr unter
  [Ebenen und Zusatzkarten](#ebenen-und-zusatzkarten).
- **Eine Korrektur der Alt+E-Bestätigung.** Waren zwei Marker in Reichweite, zeigte die Karte „als gefunden
  markiert“ früher den anderen Marker. Jetzt zeigt sie den, den du gerade markiert hast.
- **Eine Abfrage, wenn du das Spiel schließt.** Ein paar Sekunden nach dem Ende von Genshin fragt ein
  kleines Fenster, ob das Overlay im Tray weiterlaufen oder sich beenden soll. Mit **Auswahl merken** kommt die
  Frage nicht wieder. Nur unter Windows.
- **Ein Windows-Build-Workflow** (`.github/workflows/windows.yml`), der den Installer auf GitHub Actions baut.
- **Gleicher App-Name und gleicher Datenordner wie das Original.** Wer diese Version über das Original
  installiert, behält gefundene Marker und Profile. Zur Sicherheit vorher `%APPDATA%\Genshin Map Overlay`
  kopieren.

Im Spiel geprüft ist bisher, unter Windows mit einem 1440p-Monitor:

- Die Minimap-Erkennung ist deutlich besser als in 1.1.5. Nach einem Teleport in Höhlen hat sie manchmal
  sofort eingerastet und manchmal erst, nachdem die Karte einmal geöffnet und geschlossen wurde.
- Marker erscheinen auf der großen Karte und auf der Minimap in Natlan, in Enkanomiya, Der Schlund, Tempel des
  Raums und Frostmond, auf der oberen Ebene des Uralten heiligen Bergs und in der Fontaine-Höhle F1. Auch
  Abtauchen und Auftauchen in Fontaine funktioniert (das Overlay blinkt beim Wechsel der Ebene kurz).
- Die Alt+E-Korrektur funktioniert, und das Fenster beim Schließen des Spiels erscheint.

Im Spiel noch nicht bestätigt: die untere Ebene des Uralten heiligen Bergs, das Meer vergangener Zeiten und
die übrigen Untergrund-Stockwerke wie Dungeons und Berge. Auf manchen unteren Ebenen erschien zunächst
nichts. Die Ursache ist gefunden: Der Datenimport hatte 44 Stockwerke des Uralten heiligen Bergs, des Tempels
des Raums, von Frostmond und des Meers vergangener Zeiten übersprungen. Sie sind jetzt enthalten, was im Spiel
noch bestätigt werden muss.

## Installieren

Dieser Fork veröffentlicht keine Installer. Zum Ausprobieren baust du ihn selbst (siehe
[Building from source](README.md#building-from-source) im englischen README). Der Installer des Originals
unter [Releases](https://github.com/FlavioForci/GenshinMapOverlay/releases/latest) bringt dir die
Originalversion ohne die Änderungen oben. Die Schritte sind für beide gleich:

1. Den Installer starten. Windows zeigt eventuell **„Der Computer wurde durch Windows geschützt“**, weil die App noch
   nicht digital signiert ist: **Weitere Informationen**, dann **Trotzdem ausführen**.
2. Sprache des Overlays wählen (Deutsch oder Englisch) und installieren. Keine Admin-Rechte nötig.
3. Das Overlay startet und sitzt im Infobereich (Kompass-Symbol neben der Uhr). Beim ersten Start lädt
   es Markerdaten und Kartenerkennung, das dauert ein paar Sekunden.
4. Das Spiel über das Tray-Menü mit **Genshin randlos starten** öffnen.
5. Im Spiel mit **M** die Karte öffnen. Die Marker erscheinen von selbst.

Tipp: Tray-Menü → **Mit Windows starten**, dann ist das Overlay immer bereit.

Wird das Spiel beendet, fragt das Overlay, ob es **im Tray weiterlaufen** oder sich **beenden** soll. Mit
**Auswahl merken** kommt die Frage nicht mehr; ändern kann man das später unter **Wenn Genshin beendet
wird** im Tray-Menü oder in den Panel-Einstellungen.

### Voraussetzungen

- Windows 10 (ab Version 2004) oder Windows 11
- Genshin Impact für PC, randlos oder im Fenster (nicht exklusives Vollbild, siehe unten)
- Vom Autor des Originals getestet mit 1920×1080 und 4K. Dieser Fork wird außerdem auf einem 1440p-Monitor benutzt.
- Für die Minimap: die **feste** Minimap des Spiels, bei der Norden immer oben bleibt. Die drehende Minimap,
  die sich mit deiner Figur mitdreht, wird nicht unterstützt, weil das Overlay die Minimap mit einer Karte
  vergleicht, die Norden oben hat.

### macOS (Apple Silicon, Beta)

Das Original hat eine Mac-Version für Apple Silicon (M1 und neuer). Sie ist noch nicht so ausgiebig
getestet wie die Windows-Version. Die Änderungen dieses Forks werden nur unter Windows gebaut und
getestet, die Schritte unten gelten also für den Mac-Download des Originals.

1. `GenshinMapOverlay-<Version>-mac-arm64.zip` unter
   [Releases](https://github.com/FlavioForci/GenshinMapOverlay/releases/latest) laden, entpacken und
   **Genshin Map Overlay.app** in den Programme-Ordner ziehen.
2. Die App ist nicht mit einem Apple-Entwicklerzertifikat signiert, deshalb blockiert macOS den ersten
   Start. **Systemeinstellungen → Datenschutz & Sicherheit** öffnen, nach unten scrollen und
   **Trotzdem öffnen** klicken. Alternativ im Terminal:
   `xattr -dr com.apple.quarantine "/Applications/Genshin Map Overlay.app"`
3. Bildschirmaufnahme erlauben: **Systemeinstellungen → Datenschutz & Sicherheit → Bildschirmaufnahme**,
   **Genshin Map Overlay** einschalten, dann das Overlay beenden und neu starten.
4. Das Overlay sitzt in der Menüleiste (Kompass-Symbol), es gibt kein Dock-Symbol. Auf Mac-Tastaturen
   brauchen die F-Tasten eventuell **fn**.

„Genshin randlos starten“ und der Tasten-Helfer gibt es nur unter Windows, auf dem Mac braucht man sie nicht.

## Bedienung

| Taste | Funktion |
|---|---|
| **M** (im Spiel) | Karte öffnen, Marker erscheinen automatisch |
| **F7** | Overlay ein/aus (aus = keine Bildschirmaufnahme, keine Rechenlast) |
| **F8** | Marker-Panel auf/zu |
| **F9** | Gefundene Marker ein-/ausblenden |
| **F10** | Deckkraft der Marker wechseln |
| **Alt+E** | Marker in der Nähe als gefunden markieren (nur solange der Hinweis neben der Minimap steht) |

- **Linksklick auf einen Marker:** die Fundort-Karte zeigt Foto oder Video. Klick aufs Foto vergrößert es.
- **Rechtsklick auf einen Marker:** als gefunden markieren (oder wieder offen).
- **Panel:** Klick auf eine Kategorie-Kachel klappt ihre Markerarten auf; anhaken, nach Namen suchen. Unten
  unter **Einstellungen**: Größe, Deckkraft, Minimap-Marker, Screenshots und Tasten. Es geht auch über den
  Reiter **Marker** am rechten Kartenrand auf.
- Klicks neben die Marker gehen ganz normal ans Spiel (ziehen, zoomen, Wegpunkte setzen).
- Außerhalb der Karte hält das Spiel die Maus fest. Dort **Alt** gedrückt halten, um im Panel zu klicken.

Gefundene Marker werden nur auf deinem PC gespeichert (`%APPDATA%\Genshin Map Overlay\found.json`).

### Profile und Sicherungen

- Beim Start fragt das Overlay, mit welchem Profil du spielst. Jedes Profil hat eine eigene Liste
  gefundener Marker, z. B. für einen zweiten Account. Deine bisherige Liste ist **Profil 1**.
- In dem Fenster kannst du Profile hinzufügen, umbenennen und löschen. Wechseln geht später im Panel
  (**Wechseln**) oder im Tray-Menü (**Profil**). Wer nur eins braucht, nimmt den Haken bei
  **Beim Start fragen** raus.
- Vor der ersten Änderung nach jedem Start sichert das Overlay die Liste (die letzten 20 je Profil).
  Ist die Datei beschädigt, lädt es selbst die neueste Sicherung. Gelöschte Profile landen auch dort.
  Tray-Menü → **Erweitert** → **Sicherungsordner öffnen**.

### Minimap

- Standardmäßig aus. Einschalten im Panel unter **Einstellungen** (**Marker auf der Minimap**) oder im
  Tray-Menü.
- Nach dem Start des Overlays oder nach einem Teleport einmal mit **M** die Karte öffnen und wieder
  schließen. Die Karte öffnet sich auf deine Figur zentriert, so weiß das Overlay, wo du bist, und zeigt
  die angehakten Markerarten auch auf der Minimap. Manchmal rastet es nach einem Teleport von selbst ein,
  manchmal braucht es dieses Öffnen und Schließen.
- Die Minimap muss die **feste** des Spiels sein (Norden oben). Die drehende wird nicht unterstützt. Sie
  wurde nicht ausprobiert, und die Marker dürften nicht passen.
- Geh nah an einen Marker heran: Er bekommt einen Ring, und neben der Minimap erscheint ein Hinweis.
  **Alt+E** markiert ihn als gefunden. Die Taste ist nur belegt, solange der Hinweis zu sehen ist.
- Geprüft mit 16:9-Auflösungen im Vollbild oder randlos. Im Fenstermodus oder bei anderen
  Seitenverhältnissen (16:10, 21:9) erscheinen die Minimap-Marker eventuell noch nicht; die Marker auf
  der Karte funktionieren überall.

### Ebenen und Zusatzkarten

- Das Overlay erkennt, welche Karte das Spiel zeigt. Auf einer Zusatzkarte (Enkanomiya, Der Schlund:
  Untertagminen, Meer vergangener Zeiten, Uralter heiliger Berg, Tempel des Raums, Frostmond) zeigt es
  deren Marker, auf einem Unterwasser- oder Untergrund-Stockwerk (zum Beispiel Fontaines Tiefen, Dungeons,
  Berge, auch die unteren Ebenen der Zusatzkarten wie im Uralten heiligen Berg) die Marker dieses
  Stockwerks. An der Oberfläche bleibt alles wie bisher.
- Stockwerke findet das Overlay in der Nähe deiner letzten Position: Öffne an der Oberfläche die Karte
  (**M**) oder lass die Minimap einrasten und tauche dann ab oder geh unter die Erde. Das Overlay behält
  deine Position und wechselt von selbst auf das Stockwerk, auf der großen Karte und auf der Minimap.
  Kommst du wieder hoch, wechselt es zurück.
- Der Installer bringt die Erkennungsdaten für diese Karten mit, sie funktionieren ab dem ersten Start.
  Fehlen sie (selbst gebaute Version), bereitet das Overlay sie einmalig im Hintergrund vor: Die
  Oberflächenkarte läuft sofort, im Panel steht „Zusatzkarten werden vorbereitet … x %“, und Fertiges
  bleibt erhalten, wenn du das Overlay zwischendurch schließt.
- Grenzen: Sehr kleine Stockwerke und Karten mit wenig Details (Frostmond, kleine Höhlen) werden
  eventuell nicht erkannt. In `overlay.log` stehen Zeilen mit `layers:`, die zeigen, was das Overlay
  gesehen hat. Eröffne gern ein Issue in diesem Repository mit diesen Zeilen und einem Screenshot.

## Ist das sicher für meinen Account?

Das Overlay ist ein eigenes, durchsichtiges Fenster. Es

- liest oder ändert **nicht** den Speicher oder die Dateien des Spiels,
- schleust **nichts** ein (keine DLL, kein Grafik-Hook),
- schickt **keine** Tasten oder Klicks ans Spiel.

Um zu wissen, wo die Karte ist, macht es eine normale Bildschirmaufnahme, wie OBS oder Discord beim
Bildschirm-Teilen. HoYoverse gibt für Overlays grundsätzlich keine offizielle Freigabe, deshalb kann
niemand null Risiko versprechen. Ein Fenster, das das Spiel nie anfasst, ist aber der sicherste Weg.

## Wenn etwas nicht klappt

- **Keine Marker:** Genshins exklusives Vollbild verdeckt alle anderen Fenster. Das Spiel über
  **Genshin randlos starten** im Tray-Menü öffnen oder in den Grafikeinstellungen den Fenstermodus
  wählen. Bei mehreren Monitoren im Tray-Menü unter **Bildschirm mit dem Spiel** den richtigen wählen.
- **Tasten gehen im Spiel nicht:** Genshin läuft mit Admin-Rechten, und Windows gibt Tastenkürzel nur an
  Programme mit gleichen Rechten weiter. Das Overlay startet dafür einen kleinen Helfer für F7–F10,
  Windows fragt einmal nach. Falls abgelehnt: Tray-Menü → **Tasten im Spiel aktivieren**. Das Panel geht
  auch über den Reiter an der Karte auf.
- **„Bildschirmaufnahme fehlgeschlagen“:** Das Overlay wurde als Administrator gestartet. Normal starten.
- **Eine Taste ist belegt:** Das Overlay meldet das beim Start. In der Einstellungsdatei ändern.
- **Marker sitzen daneben:** ein Issue in diesem Repository eröffnen, mit einem Screenshot der offenen
  Karte (`Win` + `Druck`).

## Einstellungen

Tray-Menü → **Erweitert** → **Einstellungsdatei öffnen**, danach **Einstellungen neu laden**.

| Schlüssel | Bedeutung |
|---|---|
| `hotkeys` | Tasten, z. B. `"F7"`, `"Alt+M"`, `"Ctrl+Shift+F1"` (einfacher: Panel → **Einstellungen**) |
| `markerSize` | Markergröße in Pixeln bei 1080p (auch in den Panel-Einstellungen) |
| `language` | `"de"` oder `"en"`; leer = aus dem Setup bzw. von Windows |
| `showInCaptures` | `true` = Overlay ist in Screenshots, Aufnahmen und Streams zu sehen (auch in den Panel-Einstellungen) |
| `minimap` | `true` = Marker auf der Minimap, standardmäßig aus (auch in den Panel-Einstellungen und im Tray-Menü) |
| `nearbyRadius` | Wie nah ein Marker für den Alt+E-Hinweis sein muss, in Kartenpixeln (Standard 7) |
| `askProfile` | `false` = beim Start nicht nach dem Profil fragen (auch im Profil-Fenster) |
| `onGameClose` | Was passiert, wenn Genshin beendet wird (Windows): `"ask"` (Standard), `"tray"` = im Tray bleiben, `"quit"` = nach einer Minute beenden (auch in den Panel-Einstellungen und im Tray-Menü) |
| `genshinPath` | Pfad zur `GenshinImpact.exe`, falls sie nicht automatisch gefunden wird |

## Datenschutz

Das Overlay lädt Markerdaten, Fotos und Kartenerkennung von `genshin-map-overlay.pages.dev`, dazu
YouTube-Vorschaubilder bei Fundorten mit Video. Es lädt nichts hoch. Bildschirmaufnahmen bleiben auf
deinem PC und werden nie gespeichert.

## Deinstallieren

Windows-Einstellungen → Apps → **Genshin Map Overlay**. Einstellungen, Cache und gefundene Marker liegen
in `%APPDATA%\Genshin Map Overlay` und können danach gelöscht werden.

## Hinweis

Dies ist ein Fork von [GenshinMapOverlay](https://github.com/FlavioForci/GenshinMapOverlay) von FlavioForci,
der das Overlay geschrieben hat und den Datenserver betreibt, den es nutzt. Die Verbesserungen der
Minimap-Erkennung stammen von [w1ldy0uth](https://github.com/w1ldy0uth). Im Original-Repository gab es beim
Schreiben (Dezember 2026) keine Lizenzdatei, und dieser Fork fügt keine hinzu.

Fanprojekt, nicht mit HoYoverse verbunden und nicht von HoYoverse unterstützt. Genshin Impact und alle
zugehörigen Namen und Bilder sind Marken von HoYoverse. Markerdaten und Fotos stammen von der Community
von [genshin-impact-map.appsample.com](https://genshin-impact-map.appsample.com).
