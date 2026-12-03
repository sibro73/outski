# Phase 0 – Bestandsaufnahme Video-Pipeline

Stand: 2026-12-03, Commit `7963313`, `rules.json` Version 20. Noch keine Code-Änderungen.
Messungen mit `docs/video-pipeline/phase0-probe.mjs` (Chrome 158, Windows, 20 Threads).

## Kurzfassung

| Frage | Antwort |
|---|---|
| Physik deterministisch? | **Ja, in Chrome – auch Windows vs. Linux gleich.** Fester Schritt 1/60 s, Map aus Seed, gleiche Eingaben ergeben bit-genau denselben Lauf (4 von 4 Läufen getestet, auch mit anderer Chunk-Lade-Kadenz). |
| Spur als Eingaben oder Positionen? | **Positionen** (wie im Plan vorgesehen). Gründe: Spieler nutzen auch Safari/Firefox (andere `Math.sin`-Rundung), Revive per Werbung teleportiert, und mit Positionen kann man die Spur gegen die gemeldete Zeit prüfen. |
| Ghost heute | Nur lokal (localStorage), nur Daily, nur der eigene beste Lauf, Positionen mit 20 Hz. Nichts davon geht ans Backend. |
| Fake-Fahrer | **Nur im Client** (`main.js`, `mockRoster`). Der Server kennt sie nicht. |
| Endless-Seed | Zufällig pro Lauf, **wird nirgends gespeichert**. Muss in Phase 1 mitgeschickt werden. |
| Map ohne UI | Gelände, Spuren, Abschnitte, Highlights: ja, reines JS (`world.js`). Hindernisse (Bäume, Häuser, Autos, Tiere): nur zusammen mit three.js-Meshes in `chunks.js`, das beim Import einen WebGL-Renderer anlegt → braucht Headless-Chrome. |
| Kamera wiederverwendbar | Ja: Verfolgerkamera, Drohnenflug (Startbildschirm), Intro-Kamerafahrt mit Lawine, Sturz-Zeitlupe. |
| Renderzeit in CI | Gemessen auf dem echten Runner (2 Kerne, keine GPU): **~2.0 s pro Frame bei 1080×1920, ~1.3 s bei 720×1280**. Ein 16-s-Video braucht ~10 min (720p) bzw. ~16 min (1080p). Alle Videos in einem Job würden die 30 min sprengen → **ein Job pro Video**, 720p rendern und hochskalieren. |

---

## 1. Aufbau des Repos

- `game/` – Spiel (Three.js 0.187, Vanilla JS, ES-Module). `build.mjs` bündelt `src/main.js` mit **esbuild** (IIFE, minified) und ersetzt `/*BUNDLE*/` in `src/template.html` → **eine Datei** `dist/index.html` (~730 KB). Build-Flags per `define`: `__DEBUG__` (`DEBUG=1`, schaltet `window.__dd` frei, aktiv nur mit `#debug` in der URL), `__ADS_CLIENT__`, `__ADS_TEST__`.
  - `main.js` (1370 Zeilen): Skier, Physik (`step`), Lawine, Ghost, Mock-Rangliste, Menü, Shop, Tutorial, Frame-Loop. Viel Modul-State, Loop startet beim Laden selbst mit `requestAnimationFrame`.
  - `world.js`: Map aus Seed (Gelände, Themen, Abschnitte, Highlights, Zonen, Spuren, Lifte). Ohne three.js.
  - `chunks.js`: baut 60-m-Chunks (Meshes **und** Hindernis-/Münz-/Tier-Daten in einem).
  - `render.js`: Renderer, Szene, Kamera, Paletten, Materialien. `util.js`: RNG, Datum (`TODAY`, `WEEK`, `DAYNUM` werden **beim Laden** aus `new Date()` berechnet).
  - `api.js`: REST-Backend oder localStorage-Fallback.
- `backend/` – Spring Boot 3, Java 21, JPA + Flyway, Postgres (prod, Neon) / H2 (lokal). Liefert auch das Spiel aus (`static/`).
- `rules.json` – von Spiel und Server geteilt (Version, Streckenlänge 950 m, Max-Speed 29 m/s).
- **CI** (`.github/workflows/ci.yml`, auf Push nach `main` und PRs): `backend` (`./mvnw verify`), `game` (`npm test` = 40 Gameplay-Tests in `game/tests/run.mjs`, Playwright-core + vorinstalliertes Chrome mit SwiftShader), `docker` (Image bauen).
- **Deploy:** Render-Blueprint (`render.yaml`), ein Docker-Image (Spiel + Backend), Free-Plan (schläft nach ~15 min, Aufwachen ~1 min). Push auf `main` geht live.
- Backend-Tests: `ApiTest` (12 Tests), `RateLimitFilterTest`.

## 2. Ghost

- `main.js` ~Z. 768–811. Speicher: **localStorage**, Schlüssel `dd2:ghost:v{version}:{YYYY-MM-DD}`, alte Tage werden gelöscht.
- Format: `{ ms: finishMs, r: [x, d, yOff, yaw, x, d, yOff, yaw, …] }` – **Positionen**, 20 Hz (alle 3 Physikschritte), auf 2 Nachkommastellen gerundet. `d` = Distanz hangabwärts, `x` = seitlich, `yOff` = Höhe über Schnee, `yaw = th + spin − swY`. Keine Ereignisse (Sprung, Trick, Sturz), kein Pitch/Roll.
- Aufgezeichnet in `step()` in `st.rec`, nur bis zur Ziellinie. Gespeichert nur, wenn Daily beendet und schneller als der alte Ghost. Endless hat keinen Ghost.
- Abspielen: lineare Interpolation, Höhe aus `height(x, d) + yOff`.
- → Für Phase 1 ist `st.rec` ein guter Startpunkt; es fehlen Pitch/Roll/Flip, Ereignisse und der Teil nach einem Revive ist zwar drin, aber ohne Markierung.

## 3. Determinismus

**Aufbau der Physik:** `step(STEP, input)` mit festem `STEP = 1/60`. Der Frame-Loop sammelt die echte Zeit im Akkumulator und ruft `step` 0–6× pro Frame (bei >6 wird verworfen → Spielzeit läuft langsamer, bleibt aber schrittgenau). Eingaben werden pro Schritt gelesen (`readInput`). Map, Hindernisse, Münzen, Autos (`carX(cr, st.t)`), Tiere und NPC-Skifahrer hängen nur von Seed, Chunk-Index und `st.t`/`st.d` ab. `Math.random` wird nur für Partikel, Kamerawackeln, Lawinenstaub und die Sturz-Animation (nach dem Lauf-Ende) verwendet – nicht in der Physik.

**Test** (`phase0-probe.mjs`): Frame-Loop angehalten, Lauf exakt am Ende des Intros gestartet, ein Bot fährt eine sichere Spur (mit zufälligen Hops, Tieren ausweichen), alle Eingaben pro Schritt werden aufgezeichnet. Dann zweimal neu gestartet und die Eingaben blind abgespielt (einmal mit anderer Chunk-Lade-Kadenz, alle 7 statt 30 Schritte).

| Seed | Schritte | Ende | Replay gleich | Replay andere Kadenz |
|---|---|---|---|---|
| `2026-12-03/2` Spur 0 | 1225 | Crash bei 326 m | ✅ bit-genau | ✅ |
| `2026-12-03/2` Spur 1 | 1207 | Crash bei 325 m | ✅ | ✅ |
| `2026-12-01/2` Spur 0 | 2843 | **Ziel, 47.37 s** | ✅ | ✅ |
| `probe-x` Spur 1 | 1151 | Crash bei 298 m | ✅ | ✅ |

Verglichen: x, d, yOff, v, t, Heading, Zielzeit, Münzen, Stürze, Bonus und ein Hash über die ganze Ghost-Spur.

**Auch zwischen Betriebssystemen gleich:** Derselbe Test lief auf dem GitHub-Runner (Linux, Chrome) – alle 4 Läufe ergeben **dieselben Schrittzahlen und Spur-Hashes** wie lokal unter Windows (`575837886`, `85805301`, `647299135`, `462898670`).

**Einschränkungen:**
- Getestet nur in Chrome (V8), Windows und Linux. Firefox/Safari rechnen `Math.sin/cos/atan2/hypot` teils anders in der letzten Stelle; über ~3000 Schritte kann das auseinanderlaufen (Stürze sind Schwellwerte). Echte Spieler-Eingaben in CI-Chrome nachzuspielen ist daher **nicht** sicher.
- Revive (Werbung) setzt den Fahrer auf eine Spur zurück – ein Ereignis ausserhalb der Eingaben.
- Physik hängt an Modul-State in `main.js` (`st`, `mode`, `phase`, `GOD`, `MOVERS`) und an geladenen Chunks.

**Fazit:** Spur als **Positionen** speichern (Plan Phase 1 bleibt so). Für die **Bot-Simulation (Phase 2)** ist der Determinismus aber sehr nützlich: der Bot kann in Headless-Chrome mit der echten Physik fahren (`__dd.drive`), und dasselbe Ergebnis kommt bei jedem Lauf wieder.

Nebenbefund: Ein einfacher Spur-folgender Bot mit bewegten Hindernissen crasht auf der heutigen Map bei ~325 m (beide Spuren). Die Garantie «Spuren sind frei» gilt nur für statische Hindernisse (Tests schalten `movers` aus). Der Bot in Phase 2 muss Autos, Tieren, Schlitten und NPC-Skifahrern ausweichen oder hüpfen.

## 4. Resultat einreichen

1. `POST /api/runs/start` `{mode, key, version}` mit Header `X-Player-Token` → `{runId}`. Prüft: Version = `rules.json`, Daily-Key = heute oder gestern (UTC), Endless-Key = diese oder letzte ISO-Woche. Legt `run_sessions` an (Startzeit).
2. `POST /api/runs/daily` bzw. `/endless` `{runId, value, distance, coins, durationMs}` (`value` = ms bzw. Punkte, `null` = DNF).
   Prüfungen (`RunService`): Session gehört zum Spieler und passt zum Modus, nur einmal einreichbar (auch abgelehnte verbrauchen die Session), max. 2 h alt, `durationMs ≤ Serverzeit seit Start + 3 s`, `distance ≤ Dauer × 29 m/s × 1.2 + 50`, Münzen ≤ `distance/3 + 20`. Daily: Zeit zwischen `950/29 s − 2 s` und 15 min, `durationMs + 1 s ≥ Zeit`, `distance ≥ 945`. Endless: `distance ≤ score ≤ distance × 301 + 20 000`.
3. Gespeichert wird nur die **Bestleistung pro Spieler und Tag/Woche** (`daily_best`, `endless_best`), keine einzelnen Läufe. Sessions werden nach 2 h gelöscht.
4. `GET /api/leaderboard/{daily|endless}?key=…` (öffentlich) → Top 100 `{playerId, name, value}`, **nur echte Spieler**.
- Rate-Limit-Filter (pro IP) liegt davor.
- → Für Phase 1: Spur gehört zur Bestleistung, also beim Verbessern der `daily_best`/`endless_best`-Zeile ersetzen. Spur-Upload passt in den bestehenden `POST /api/runs/{mode}` (optional, damit alte Clients weiter gehen).

## 5. Fake-Fahrer

- `main.js` Z. 642–740, **nur im Browser**, der Server speichert sie nicht.
- Pro Tag 60 (Endless: 50 pro Woche), RNG-Seed `mock:{daily|endless}:{TODAY|WEEK}`. Gleich für alle Spieler.
- Name: `mockName()` aus Wortlisten und 30 Mustern (kein Wort doppelt, jedes Muster max. 3× pro Tag).
- Zeit: Daily `final = (cleanRunTime × (0.92 + 0.24 × q^2.2) + jitter × 0.2) s`, wobei `cleanRunTime` = Fahrt der heutigen Map immer am Tempolimit ohne Boost (Simulation auf `world.js`). Der schnellste Fake ist also **8 % schneller als eine saubere Fahrt** – nur mit Boosts/Tricks erreichbar. Endless: `26000 × (1−q)^1.3 + 3000 + jitter × 600` Punkte.
- Auftauchen: `arrive` ∈ [0, 1] Anteil des Tages/der Woche (jeder 12. früh), danach verbessern sie sich während `grow` (0.15–0.45 des Tages) von +6 % (Endless −40 %) auf ihre Endzeit. Am Tagesende gilt `value = final`.
- Mischen (`withMocks`): Jedes echte Resultat entfernt den ersten Fake, den es schlägt; Namen, die real vorkommen, fallen weg; dann Top 100.
- → Für die Pipeline: Die Endrangliste von gestern lässt sich exakt nachrechnen, **aber nur mit dem Spielcode**. Empfehlung: Mock-Code in ein eigenes Modul `mocks.js` mit Datum als Parameter auslagern (ohne Verhaltensänderung), das Pipeline (Node) und Spiel importieren. `world.js` braucht dafür kein three.js. Der Server muss Fakes dann nicht kennen; `/api/video/...` liefert nur echte Fahrer + Spuren, die Pipeline mischt.
- `ridersToday()` (Startbildschirm) ist ebenfalls erfunden (2 500–10 000) → passt zur Regel, solche Zahlen nie im Video zu nennen.

## 6. Map aus Seed

- Daily-Seed: `MAP_SEED = `${TODAY}/2``. Der Suffix `/2` wird laut Kommentar geändert, um einen neuen Berg zu würfeln – dann ändern sich **auch alle vergangenen Tage** im Code. Endless: `'endless-' + random(1e9)` pro Lauf.
- `makeWorld(seed, finite)` in `world.js`: Thema (Licht/Wetter) aus dem Seed, alles andere lazy und **immer in derselben Reihenfolge** generiert (Abschnitte, Zonen, Highlights, Lifte; pro 60-m-Zelle Buckelpiste, See, Bach, Gletscherspalten, Kicker). Unabhängig von der Abfragereihenfolge.
- Ohne UI: `world.js` ist reines JS (nur `util.js` + `rules.json`) → in Node lauffähig (Höhe, Oberfläche, Spuren, Highlights `piecesIn`). Hindernisse (Bäume, Felsen, Häuser, Autos, Tiere, Münzen) entstehen in `chunks.js buildChunk(i)` (Seed `{seed}:c{i}`) **zusammen mit den Meshes**; `chunks.js` importiert `render.js`, das sofort einen `WebGLRenderer` anlegt → nur im Browser. Für Phase 2/3 reicht Headless-Chrome (wie die Tests).
- **Zwei sichere Spuren:** `laneX(k, d)` mit `k = 0|1`, Halbbreite `laneHalf(d)` (3.2 m → 2.4 m), `inLane(x, d, m)`. Hindernisse halten sie frei (bewegte Hindernisse ausgenommen, s. o.).
- Highlights für Kamera-Schnitte: `piecesIn(d0, d1)` → `Jump line`, `Road jump`, `Roof chain`, `Ice canyon`, `Hollow way`, `Slalom`, `Fork` mit Position. Abschnitte: `sectionAt(d)` (Steep, Rollers, Cliff, Gully …). Gut für automatische Highlight-Wahl und für die LLM-Fakten.
- → Für Phase 1: **Seed und `rules.json`-Version mit der Spur speichern**, sonst passt eine alte Spur nach einer Physik-/Map-Änderung nicht mehr.

## 7. Vorhandene Kamera-Logik

- `tpTarget()` – Verfolgerkamera hinter dem Fahrer (auch rückwärts fahren, hohe Sprünge), weich nachgeführt (`lerp` mit `exp(-dt·8)`), FOV wächst mit Tempo und Boost.
- `updateFlight()` – **Drohnenflug** des Startbildschirms: 15 m/s über Spur 0, 12 m hoch, pendelt seitlich, schaut 42 m voraus. Direkt nutzbar für Teaser und `drone`-Shots.
- `startRun()/updateIntro()` – Kamerafahrt per `CatmullRomCurve3`: schaut am Fahrer vorbei hoch zur Lawine, die losbricht (Krachen, Wachsen), schwenkt dann hinter den Fahrer. Passt zum Hook «Massenstart, Lawine bricht los».
- `updateFall()` + Kamera – Sturz in Zeitlupe von der Seite.
- Lawine (`updateAvalanche`) folgt dem *einen* Spieler seitlich (`avaX → st.x`); für 100 Fahrer muss sie an einem Fahrer oder der Mitte festgemacht werden.
- Einschränkung: Alles hängt an einem globalen `st` und einem Skier-Objekt. Der Ghost ist ein `skier.clone()` (~60 Meshes) → 100 Klone wären ~6000 Draw Calls; für Rang 4–100 also wie geplant eine zusammengefasste Geometrie als `InstancedMesh`.

## 8. Renderzeit pro Frame (Headless-Chrome)

Gemessen: einen Frame des Spiels rendern und holen – per CDP `Page.captureScreenshot` (PNG/JPEG) oder roh per `gl.readPixels` in der Seite (Daily, `2026-12-03/2`, je 20 Frames, Mittelwert). Lokal zwei Durchläufe (Werte schwanken stark), CI ein Durchlauf mit dem temporären Workflow `video-probe.yml` (Run `47125045309`).

| Auflösung | Lokal SwiftShader PNG | Lokal SwiftShader JPEG | Lokal GPU JPEG | **CI** PNG | **CI** JPEG | **CI** readPixels |
|---|---|---|---|---|---|---|
| 1080×1920 | 660–1115 ms | 535–820 ms | 82 ms | 2373 ms | **2043 ms** | 2047 ms |
| 720×1280 | 420–820 ms | 300–325 ms | 66 ms | 1456 ms | **1262 ms** | 1258 ms |

- **CI-Runner:** `ubuntu-latest` mit **2 Kernen**, 7.7 GB RAM (privates Repo), keine GPU.
- Der JavaScript-Teil eines Frames ist klein (~8 ms). Fast die ganze Zeit ist Software-Rasterung: `readPixels` wartet auf sie und kostet genau so viel wie ein Screenshot. Ein schnellerer Weg, die Frames zu holen, bringt also **nichts**. Weniger Pixel und eine einfachere Szene helfen.
- Hochrechnung in CI (nur Rendern, ohne Setup/TTS/ffmpeg):

| Video | Frames | 720×1280 | 1080×1920 |
|---|---|---|---|
| Daily-Resultat 16 s | 480 | ~10 min | ~16 min |
| Daily-Teaser 12 s | 360 | ~7.5 min | ~12 min |
| Endless-Woche 18 s | 540 | ~11 min | ~18.5 min |
| **Alle in einem Job (Montag)** | 1380 | ~29 min | ~47 min |

- **Folgerung:** Alle Videos nacheinander in einem Job sprengen die 30 min. Mit **einem Job pro Video** (Matrix, parallel) passt jedes Video, auch in 1080×1920 (max. ~19 min + ~3 min Setup). Empfehlung: Matrix-Jobs, in **720×1280 rendern und in ffmpeg auf 1080×1920 hochskalieren** (genug Reserve). 1080 nativ bleibt als Option, wenn die Qualität nicht reicht. Im Render-Modus zusätzlich Schatten-Map und Partikel prüfen.

## Folgerungen für die nächsten Phasen

1. **Phase 1:** Spur als Positionen (+ Pitch/Roll/Flip, Ereignisse inkl. Revive) aufzeichnen; mit **Seed** (Endless: bisher nirgends gespeichert!) und **Version** an `POST /api/runs/{mode}` hängen; Spur ersetzt sich mit der Bestleistung.
2. **Fake-Fahrer:** Mock-Code als reines Modul auslagern, damit die Pipeline dieselbe Rangliste rechnet wie die Spieler sie sehen.
3. **Phase 2:** Bot in Headless-Chrome mit der echten Physik; er muss bewegten Hindernissen ausweichen. Top-Fakes sind 8 % schneller als eine saubere Fahrt → der Plan «Geschwindigkeitsfaktor anpassen» ist nötig (die Physik allein erreicht die Zeiten ohne Tricks nicht).
4. **Phase 3:** `TODAY`/`MAP_SEED` werden beim Laden fest berechnet → Replay-Modus braucht einen Datums-/Seed-Override. Frame-Loop startet automatisch → Render-Modus muss ihn abschalten (der Probe-Trick mit gedrosseltem `requestAnimationFrame` funktioniert).
5. **Phase 5:** Ein Job pro Video (Matrix), Rendern in 720×1280 + Hochskalieren. Damit bleibt jeder Job deutlich unter 30 min.

## Entscheide von Silvan (2026-12-03)

- Spur als Positionen speichern, mit Seed und Version: **ja**.
- Mock-Code ohne Verhaltensänderung in ein eigenes Modul auslagern (Phase 1): **ja**.
- Echte Namen der Top 3 in öffentlichen Videos: **in Ordnung**.
- CI-Messung mit temporärem Workflow: **ja** (erledigt, Workflow vor dem Merge wieder entfernt).

## Entscheide von Silvan (2026-12-03)

- Spur als Positionen speichern, mit Seed und Version: **ja**.
- Mock-Code ohne Verhaltensänderung in ein eigenes Modul auslagern (Phase 1): **ja**.
- Echte Namen der Top 3 in öffentlichen Videos: **in Ordnung**.
- CI-Messung mit temporärem Workflow: **ja** (erledigt, Workflow vor dem Merge wieder entfernt).
