# Changelog

## 3.0.3 – Mitspielen bleibt gleich laut
- **Fix:** Schaltete jemand den Fernseher ein, während der Raum gerade Musik mitspielte, konnte SonosPulse das kurze
  Einblenden des TV-Tons (Lautstärke 0) für einen Dreh am Regler halten. Der Raum spielte danach stumm mit.

## 3.0.2 – Der Fernseher hat Vorrang
- **Läuft in einem Raum der Fernseher, passiert dort nichts:** Er kommt nicht in die Gruppe, der TV-Ton läuft weiter
  und die Lautstärke bleibt gleich. Das gilt beim Dazuschalten, bei „Überall spielen“, „Musik mitnehmen“, Szenen und
  gemeinsamer Lautstärke. In der Raumliste steht dann „Fernseher läuft“ statt +.
- **Sonst spielt der Raum gleich laut mit.** Auch „Überall spielen“ stellt einen Raum des anderen Sonos-Systems (S2)
  jetzt wieder auf die Lautstärke der Gruppe, wenn er vorher leiser oder stumm mitlief.
- **Fernseher aus, aber der TV-Eingang noch gewählt:** Meldet die Soundbar kein Signal mehr, ist der Raum nach
  30 Sekunden frei. Meldet sie nur Stille (Film auf Pause oder Fernseher im Standby), wartet SonosPulse, bis die
  Soundbar selbst umschaltet. Das dauert bis zu 10 Minuten.

## 3.0.1 – Musik mitnehmen landet im richtigen Raum
- **Fix:** Verließen mehrere Räume kurz nacheinander die Gruppe und zuletzt der führende, konnte die Musik in einem
  Raum weiterspielen, der eben erst herausgenommen wurde. Das betraf vor allem „Musik mitnehmen“ aus einer großen
  Gruppe. Jetzt wartet SonosPulse, bis Sonos die Änderung wirklich zeigt.
- **Fix:** Spielen alle Räume zusammen, steht im Raum-Blatt keine leere Überschrift „Andere Räume“ mehr.

## 3.0.0 – Licht im Haus
Die ganze Oberfläche ist neu. Alle Funktionen sind noch da, nur aufgeräumter.
- **Ein Gedanke:** Räume mit Musik sind beleuchtet, stille Räume dunkel. Lampengelb heißt überall nur eines:
  Hier läuft Musik. Sonst bringen die Cover die Farbe mit.
- **Mit dem Daumen:** Unten liegen Musik, Haus und Suche, darüber der laufende Song mit Pause und Raum-Knopf.
  Einstellungen öffnen sich über deinen Buchstaben oben rechts.
- **Ein Ort für „wo“:** Der Raum-Knopf zeigt alle Räume, die zusammen spielen, mit Lautstärke. Darunter die anderen,
  mit + kommen sie dazu.
- **Neu: Musik mitnehmen.** Einen anderen Raum antippen → „Musik hierher mitnehmen“. Sie zieht um, der alte Raum wird still.
- **Neu: Alles pausieren.** Ein Tipp hält alle spielenden Räume an, „Weiterspielen“ holt genau diese zurück.
  Der Fernseher bleibt unberührt.
- **Zurück-Taste und Zurück-Wischen** schließen jetzt immer das, was gerade offen ist.
- **Fix:** Brach ein Song ab oder ließ sich der nächste nicht abspielen, wurde es still – ohne ein Wort. Jetzt sagt
  SonosPulse, welcher Song es war, und spielt den nächsten (nach drei gesperrten hintereinander hört es auf).
- **Fix:** Für einen gesperrten Song mit kurzem Titel konnte ein gleichnamiger Song eines anderen Künstlers spielen.
- **Fix:** Antworteten Spotify und YouTube nicht, behauptete die Suche „Nichts gefunden“. Nach einem Ausfall lädt die
  Seite jetzt von selbst nach.
- Scrollen ruckelt auf langsamen Tablets nicht mehr. Die Schrift ist mitgeliefert.

## 2.29.4 – Kleine Fehler aus dem Wochen-Test
- **Fix:** Im Monats-Rückblick stand eine Gerätenummer („RINCON_…“) als Song in den Top-Songs. Das war der
  Fernseher im Heimkino, gezählt bevor 2.29.1 das behoben hat. Solche alten Einträge zählen jetzt nicht mehr.
- **Fix:** War das Heimkino (S2) schon selbst stumm, als es bei stummer Musik mitspielte, hob SonosPulse die
  Stummschaltung danach wieder auf. Jetzt bleibt es stumm, wie du es eingestellt hast.
- **Fix:** Im hellen Design waren die nicht gewählten Reiter (z. B. „Haus“, „Songtext“, „Räume“) etwas zu blass.
  Jetzt gut lesbar.

## 2.29.3 – YouTube bleibt, auch wenn das Casten ausfällt
- **Fix:** Konnte sich der YouTube-Empfänger nicht mit YouTube verbinden (wie Mitte Dezember), stürzte der ganze
  YouTube-Teil ab – dann ging auch YouTube aus SonosPulse selbst nicht mehr („All connection attempts failed“).
  Jetzt fällt nur das **Casten vom Handy** aus: YouTube und YouTube Music aus SonosPulse spielen weiter, und der
  Empfänger versucht es im Hintergrund von selbst wieder (nach 30 Sekunden, 1, 2 und dann alle 5 Minuten).
- Die Diagnose sagt in dem Fall genau das: „YouTube aus SonosPulse geht · Casten vom Handy gerade gestört“.
- Dabei behoben: Ein fehlgeschlagener Verbindungsversuch hörte nicht auf, YouTube Abmelde-Nachrichten zu schicken
  (Tausende pro Minute). Er räumt jetzt sauber auf.

## 2.29.2 – YouTube geht wieder
- **Fix:** Seit Mitte Dezember 2026 verlangt YouTube beim Verbinden ein zusätzliches „Geheimwort“ für jeden
  Empfänger. Ohne das lehnte YouTube ab, der YouTube-Teil von SonosPulse startete alle 30 Sekunden neu – und
  YouTube-Songs brachen mit „All connection attempts failed“ ab. Jetzt holt SonosPulse das Geheimwort wie ein
  echter Fernseher und schickt es immer mit. YouTube, YouTube Music, Casten vom Handy und der TV-Code gehen wieder.

## 2.29.1 – Fernseher heißt „Fernseher“
- **Fix:** Lief im Heimkino der Fernseher, zeigte SonosPulse als Titel eine Gerätenummer („RINCON_…“) und hätte den
  Fernseher im Monats-Rückblick als Song gezählt. Jetzt steht dort „Fernseher“, und er zählt nicht als Musik.
- Die Diagnose sagt jetzt richtig, dass ein zweites Sonos-System dazugeschaltet über SonosPulse mitspielt.

## 2.29.0 – Heimkino (S2) als eigener Raum, zusammen mit S1
- **Zweites Sonos-System = eigener Raum:** Ein Sonos-System neben der S1-Anlage (z. B. Heimkino mit Playbase und
  One SL auf S2) erscheint jetzt als ganz normaler Raum – mit Spotify, YouTube, Lautstärke, Play/Pause und
  Einstellungen. SonosPulse liest die Gruppen jedes Systems einzeln, Surround und Sub werden erkannt.
- **Trotzdem zusammen spielen:** Sonos selbst gruppiert S1 und S2 nie. „Dazuschalten“ geht in SonosPulse trotzdem –
  der Raum spielt dann **über SonosPulse mit**: gleiche Musik, folgt Lautstärke und Stumm, hört auf, wenn die Musik
  aufhört. Unter „Deine Gruppe“ hat er einen eigenen Regler, ✕ und **Gleichlauf −/+** (50 ms Schritte).
  Geht auch mit „Alle dazuschalten“ und mit Verbünden. Nur SonosPulse-Musik (Spotify, YouTube, YouTube Music,
  Warteschlange) – keine Sonos-Favoriten.
- **Fernseher zuerst:** Solange im Heimkino der Fernseher läuft, schickt SonosPulse dort **nichts** hin – keine
  Musik, kein Stopp, kein Pause/Weiter, keine Lautstärke-Anpassung. Die Karte zeigt „Fernseher läuft – SonosPulse
  schickt hier nichts“. Ist der Fernseher aus, spielt das Heimkino von selbst wieder mit.
- Die Diagnose zeigt das zweite System als Info. Die Mitspieler-Funktion aus 2.28 braucht es dafür nicht mehr.

## 2.28.2 – S2-Sonos im Verbund-Editor nicht mehr „offline“
- **Fix:** Ein Sonos aus dem anderen System (z. B. Heimkino auf S2) stand im Verbund-Editor als „offline“, solange
  er noch kein Mitspieler war – obwohl er im Netz ist. Jetzt steht er dort als bereit.

## 2.28.1 – Räume verschwinden nicht mehr, wenn ein S2-Sonos im Netz ist
- **Fix:** Mit einem zweiten Sonos-System im WLAN (z. B. Heimkino auf S2) waren alle paar Minuten für eine Minute
  nur noch dessen Lautsprecher als Raum zu sehen – die S1-Räume fehlten, Spotify/YouTube-Empfänger starteten neu.
  Grund: Die Sonos-Suche hörte beim ersten Lautsprecher auf, der antwortete, und kannte nur dessen System.
  Jetzt zählen alle Antworten: Jedes Sonos-System wird einzeln abgefragt, und geht eine Antwort verloren, fragt
  SonosPulse die bekannten Lautsprecher direkt. Die S1-Räume bleiben, der S2-Sonos bleibt Mitspieler.

## 2.28.0 – Sonos S2 spielt im Verbund mit
- **Sonos S2 als Mitspieler:** Ein Sonos, der nur mit der neuen Sonos-App läuft (z. B. ein One SL), lässt sich bei Sonos
  nicht mit S1-Räumen gruppieren. Jetzt spielt er trotzdem mit – genau wie der Nest Mini: Im Verbund-Editor unter
  **Mitspieler** anhaken, dann bekommt er dieselbe SonosPulse-Musik, folgt der Lautstärke und Stumm, hat einen
  eigenen Regler und den Hall-Test für den Gleichlauf. Läuft keine SonosPulse-Musik mehr, hört er auf.
  Home Assistant ist dafür nicht nötig.
- Im Haus-Plan und im Editor zeigt ein eigenes Symbol, ob ein Mitspieler ein Google- oder ein Sonos-Lautsprecher ist.

## 2.27.4 – Zweites Sonos-System im Netz stört nicht mehr
- **Sonos S2 neben S1:** Steht im WLAN ein Sonos-Lautsprecher, der zu einem anderen Sonos-System gehört
  (z. B. ein One SL auf S2), konnte SonosPulse zufällig ihn nach den Gruppen fragen – dann wären alle deine
  S1-Räume plötzlich ohne Gruppe gewesen. Jetzt arbeitet SonosPulse nur mit dem System, das die meisten
  Lautsprecher hat. Der andere Lautsprecher wird kein eigener Raum und steht nur in der Diagnose.

## 2.27.3 – Kein endloser stiller Stream nach einem Update
- **Stiller Stream nach Neustart:** War die Musik pausiert, als SonosPulse neu startete (z. B. bei jedem Update),
  spielte der Raum danach endlos einen stillen Stream weiter – niemand fühlte sich mehr dafür zuständig.
  Ein Nest Mini im Verbund spielte die Stille ebenfalls mit. Jetzt stoppt SonosPulse so einen herrenlosen
  Stream nach 2 Minuten. Deine eigene pausierte Musik bleibt wie bisher bis zur eingestellten Leerlauf-Zeit bereit.

## 2.27.2 – Kein stiller Stream im neu gewählten Raum
- **Raum wechseln bei Pause:** War die Musik pausiert und du hast einen anderen Raum gewählt, startete SonosPulse
  dort trotzdem einen stillen Stream. Im Verbund „Bedroom Nate“ spielte dann der Nest Mini die Stille endlos mit.
  Jetzt merkt sich SonosPulse nur den neuen Raum – erst bei ▶ startet die Musik dort.

## 2.27.1 – Verbund kommt vollständig dazu
- **Verbund dazuschalten:** Kamen mehrere Lautsprecher gleichzeitig in eine Gruppe (z. B. der Verbund „Küche“),
  antworteten die Sonos-Lautsprecher manchmal zu langsam – und einer blieb draußen (beim Test: Kitchen 3).
  Jetzt schaut SonosPulse danach nach und holt fehlende Lautsprecher einzeln nach.

## 2.27.0 – ✕ und + für Gruppen
- **✕ in „Deine Gruppe“:** Jeder Raum hat rechts ein ✕ und ist damit mit einem Tipp aus der Gruppe
  (auch der Chef – dann führt ein anderer Raum weiter, die Musik läuft dort weiter). Das ⋯ bleibt für
  „Zum Chef machen“ und die Einstellungen.
- **✕ und + im Raum-Menü oben:** Räume in einer Gruppe haben ein ✕ zum Herausnehmen. Räume, die nicht in
  deiner Gruppe sind, haben ein +, das sie dazuschaltet (eine andere Gruppe als Ganzes). Tippst du auf den
  Namen statt aufs +, wählst du den Raum wie bisher nur aus. Das Menü bleibt dabei offen.

## 2.26.3 – Chef herausnehmen ohne Fehlermeldung
- **Chef aus der Gruppe nehmen:** Braucht der alte Chef etwas länger, um die Gruppe abzugeben, kam eine
  Fehlermeldung, obwohl die Musik in den anderen Räumen weiterlief – und Schlaf-Timer oder Mehrraum-Player
  blieben beim alten Chef hängen. Jetzt wartet SonosPulse kurz ab und zieht alles zum neuen Chef mit.

## 2.26.2 – Chef-Wechsel mit Sonos-Playlist geht wieder
- **2.26.1 zurückgenommen:** Die Änderung aus 2.26.1 hat Sonos nicht angenommen – der Chef-Wechsel bei einer
  laufenden Sonos-Playlist brach ab (der alte Chef blieb). Jetzt zieht die Musik wieder mit um wie in 2.26.0.
  Fehlende Songtitel bei YouTube Music über Sonos kommen von Sonos selbst: Sie fehlen auch, wenn man den Favoriten
  ganz normal startet.

## 2.26.1 – Songtitel bleiben beim Chef-Wechsel
- **Chef wechseln mit einer Sonos-Playlist:** Nach dem Wechsel lief die Musik zwar weiter, aber ohne Songtitel und
  ohne Länge (bei Songs von Musikdiensten wie YouTube Music über Sonos). Jetzt nimmt der neue Chef die Songs samt
  Musikdienst-Konto mit – Titel, Cover und Länge bleiben da.

## 2.26.0 – Chef wechseln, Hall-Test ohne Musik, „Als Nächstes“ wartet
- **👑 Chef wechseln:** In „Deine Gruppe“ hat jeder Raum ein ⋯-Menü: „Zum Chef machen“, „Aus der Gruppe nehmen“,
  Einstellungen. Beim Chef-Wechsel zieht die Musik mit um – gleicher Song, gleiche Sekunde, auch eine
  Sonos-Warteschlange. Jeder Raum ist dabei etwa eine Sekunde still. Auch im Haus-Plan: Raum antippen → „Zum Chef“.
- **Chef herausnehmen:** Auch der Chef selbst lässt sich jetzt aus der Gruppe nehmen. Die Musik läuft in den anderen
  Räumen weiter, einer von ihnen wird Chef. Schlaf-Timer und Mehrraum-Player ziehen mit.
- **Hall-Test ohne Musik:** Der Hall-Test geht jetzt auch, wenn gerade nichts läuft – SonosPulse spielt dann nur die
  Ticks und lädt danach wieder, was vorher da war (pausiert). Mit Countdown und „Stopp“. Läuft gerade ein
  Sonos-Favorit, sagt SonosPulse, dass du ihn kurz pausieren sollst, statt ihn abzuschneiden.
- **„Als Nächstes“ unterbricht nichts mehr:** Läuft im Raum gerade etwas anderes (Sonos-Favorit, Spotify-App, Handy),
  startet der Song nicht mehr sofort, sondern wartet, bis das Lied zu Ende ist. Die Warteschlange zeigt „Startet als
  Nächstes“; ⏭ oder „Jetzt starten“ startet sofort.
- **Aufgeräumt:** Warteschlange öffnet beim laufenden Song, Lautstärke-Regler im großen Player, keine
  Scroll-Balken mehr unter den Reihen am Handy, Raum-Namen im Haus-Plan überdecken sich nicht mehr, kleine graue
  Texte besser lesbar.

## 2.25.0 – Nest Mini im Haus-Plan
- **Haus bearbeiten:** Google-Lautsprecher wie der Nest Mini stehen jetzt unter „Noch nicht platziert“ und lassen
  sich ins Zimmer ziehen.
- Lässt du ihn neben einem Sonos fallen, fragt SonosPulse, ob er dort mitspielen soll – in den Verbund dieses Sonos
  (oder es legt einen neuen an). Spielt er schon woanders mit, wird er dort herausgenommen.
- Im Haus-Plan hat er ein eigenes Symbol mit gestrichelter Linie zu seinem Sonos; es leuchtet, wenn er mitspielt.
  Antippen = sein Verbund.

## 2.24.3 – Gleichlauf auch während die Musik läuft
- Spielt der Verbund mit dem Nest Mini gerade (und ist dein Raum), waren Nest-Regler und Hall-Test nicht mehr
  erreichbar. Jetzt stehen sie oben in „Dein Raum“ unter „Nest Mini · Lautstärke & Gleichlauf“.

## 2.24.2 – Nest Mini hört bei Pause auf
- Nach Pause oder Stopp bleibt der Nest Mini nicht mehr bis zu 15 Minuten „verbunden“: Nach 30 Sekunden Ruhe hört er
  auf und ist wieder frei. Geht die Musik weiter, spielt er nach ein paar Sekunden wieder mit.

## 2.24.1 – Nest Mini: leise bleibt leise
- Steht der Regler des Nest Mini auf 0, bleibt er jetzt wirklich still (vorher spielte er dann so laut wie der Sonos).
- Ist der Verbund stumm geschaltet, startet der Nest Mini gleich stumm – kein kurzer lauter Moment mehr beim Start.

## 2.24.0 – Nest Mini spielt im Verbund mit
- **Google-Lautsprecher im Verbund:** Ein Nest Mini (oder ein anderer Google-Cast-Lautsprecher aus Home Assistant)
  lässt sich jetzt wie ein Sonos in einen Verbund aufnehmen – z. B. „Bedroom Nate“ = Play:5 + Nest Mini.
  Verbund bearbeiten → unter „Google-Lautsprecher“ anhaken.
- Läuft im Verbund SonosPulse-Musik (Spotify, YouTube, YouTube Music, Warteschlange), spielt der Nest mit;
  hört die Musik auf, hört er auch auf. Sonos-Favoriten und Sonos-Radio bleiben auf den Sonos.
- **Lautstärke wie ein Sonos:** Verbund-Regler, Stumm, Schlaf-Timer und Home Assistant wirken auf beide; der Nest
  behält sein Lautstärke-Verhältnis. Eigener Regler unter „Lautsprecher & Gleichlauf“.
- **Gleichlauf ohne Hall:** Hall-Test (ein Tick pro Sekunde) und Knöpfe −100 / −10 / +10 / +100 ms, bis beide
  genau gleichzeitig spielen. Der Wert wird gespeichert.
- Lässt jemand bewusst etwas anderes auf dem Nest laufen, bleibt es dort, bis im Verbund neue Musik startet.

## 2.23.3 – Dein YouTube-Verlauf wie in der App
- **Verlauf im YouTube-Reiter:** zeigt jetzt deinen echten YouTube-Verlauf – alles, was du in der YouTube-App oder
  am PC angeschaut hast, nach Tagen sortiert („Heute“, „Gestern“ …) mit dem roten Balken, wie weit du gekommen bist.
  Umschalter „YouTube“ / „In SonosPulse“ (was hier auf den Sonos lief).
- **Weiter, wo die App aufgehört hat:** Ein Video aus dem YouTube-Verlauf startet an der Stelle, bis zu der du es
  in der App geschaut hast (außer SonosPulse kennt schon eine eigene Stelle).
- Braucht das verknüpfte YouTube-Music-Profil der Person (gleiches Google-Konto) – jeder sieht nur seinen eigenen Verlauf.

## 2.23.2 – „Läuft gerade“ räumt sich auf
- Ein **pausiertes** YouTube-Video steht nur noch ein paar Stunden unter „Läuft gerade“ – vorher blieb es dort,
  bis im Raum etwas anderes lief, auch Tage später.
- Nach **„Hier weiterhören“** steht das Video nur noch einmal da (nicht zusätzlich pausiert im alten Raum).
- Aus dem Verlauf entfernte oder fertig gehörte Videos erscheinen nicht mehr unter „Läuft gerade“.

## 2.23.1 – YouTube: Bibliothek, Verlauf und „Hier weiterhören“
- **Die YouTube-Seite ist nie mehr leer:** großes Suchfeld direkt auf der Seite und Themen zum Antippen
  (Hörbücher, Hörspiele, Gute-Nacht-Geschichten, Krimi-Hörspiele, Märchen, Podcasts). Beim ersten Besuch stehen
  dort gleich Hörbuch-Playlists und Vorschläge.
- **Deine YouTube-Playlists:** Die Playlists aus deinem eigenen YouTube-Konto erscheinen in deiner Bibliothek
  (über das verknüpfte YouTube-Music-Profil – YouTube und YouTube Music teilen sich die Playlists). Auch private
  Playlists lassen sich öffnen und abspielen. Antippen → „Alle abspielen“, die Stelle wird wie immer gemerkt.
- **Verlauf:** alles, was du gehört hast, neueste zuerst – auch fertig Gehörtes. „Weiterhören“ zeigt nur noch,
  was noch nicht zu Ende ist.
- **Läuft gerade + „Hier weiterhören“:** Läuft dein Video in einem anderen Raum, steht es oben. Ein Tipp auf
  „Hier weiterhören“ pausiert es dort und spielt es in deinem Raum an genau derselben Stelle weiter.
- **Suche findet jetzt auch Playlists** (ganze Hörbücher stehen oft als Playlist auf YouTube).

## 2.23.0 – Normales YouTube zum Zuhören
- **Neuer Reiter „YouTube“** unter Musik (neben YouTube Music): Geschichten, Hörspiele, Podcasts, Vorträge –
  jedes normale YouTube-Video spielt als Ton auf deinen Sonos. Suche oben findet Videos und Kanäle.
- **Weiterhören genau an der Stelle:** SonosPulse merkt sich, wo du in einem Video aufgehört hast, und macht beim
  nächsten Mal dort weiter – auch nach Pausen, Raumwechsel oder Neustart. Die Karte zeigt, wie viel noch fehlt
  („noch 13 Min“) oder „Gehört“. Im ⋯-Menü: „Von vorn abspielen“ und „Aus Weiterhören entfernen“.
- **Kanäle und Playlists:** Kanal öffnen (neueste Videos + Playlists), „Neueste abspielen“, Kanäle und Playlists
  **merken** – sie stehen dann unter „Deine Kanäle“ bzw. „Gemerkt“.
- **Jede Person hat ihr eigenes YouTube:** Auf einem Gerät mit Besitzer (⚙ → Dieses Gerät) siehst du nur deine
  eigene Liste. Auf einem gemeinsamen Gerät (Tablet) fragt der Reiter „Wer hört zu?“. Videos erscheinen nie im
  gemeinsamen „Weiterhören“ der Startseite.
- Lässt sich unter ⚙ → Funktionen → „YouTube (Videos)“ ausschalten. Keine Anmeldung nötig.

## 2.22.0 – Schönere Startseite
- **Räume neu:** Räume, in denen Musik läuft oder pausiert, stehen jetzt groß mit Cover, Titel und Künstler oben.
  Freie Räume sind kleine Kacheln darunter – das ganze Haus passt auf einen Blick, ohne seitlich zu wischen.
  Oben steht kurz, wie viele Räume spielen und wie viele frei sind.
- **Neu laden:** Am Seitenanfang nach unten ziehen (Handy/Tablet) oder ↻ neben der Begrüßung tippen – Weiterhören,
  deine Mixes und Playlists werden neu geladen. „Neue Vorschläge“ bei deinen YouTube-Mixes holt frische Vorschläge.
- **Wenn YouTube mal nicht antwortet,** steht dort jetzt ein Hinweis mit „Nochmal“ statt einer leeren Stelle.
- **Begrüßung:** Darunter steht, was gerade wo läuft (z. B. „Bad: Bohemian Rhapsody“) oder dass es still im Haus ist.

## 2.21.4 – „Für dich“ wieder da
- **Startseite ohne YouTube-Vorschläge:** Schickte YouTube in einer Reihe einen leeren Platz mit, brach der Server ab.
  Dann fehlten „Für dich“, deine Lieblingssongs und deine Playlists komplett. Leere Plätze werden jetzt übersprungen.

## 2.21.3 – Wochen-Bugtest: drei Fehler behoben
Wöchentlicher Test am echten System (alles stumm, danach genau wiederhergestellt).
- **Dazuschalten nahm die alte Musik nicht mit raus:** Hatte ein Raum eigene Musik und wurde zu einem anderen Raum
  dazugeschaltet, lief seine alte Musik unsichtbar weiter. Nach dem Entfernen zeigte der Raum „läuft“, obwohl er
  still war, und es zählte als Hören. Jetzt endet die eigene Musik des Raums beim Dazuschalten.
- **⏭ beim letzten Song der Warteschlange:** Der Song lief weiter, die Warteschlange galt aber als beendet – danach
  kam bei ⏮ eine Technik-Fehlermeldung. Jetzt stoppt ⏭ am Ende (wie beim natürlichen Ende), und ⏮ holt den Song
  zurück. Gibt es wirklich keinen Song davor/danach, kommt „Kein vorheriger Song“ bzw. „Kein weiterer Song“.
- **Kontrast im hellen Modus:** Bei kräftig roten Covern war die Akzentfarbe zu hell (Text und Knöpfe nur 3,4–3,7 : 1).
  Jetzt wird sie richtig berechnet und erreicht immer mindestens 4,5 : 1.

## 2.21.2 – Großer Live-Test: Fehler behoben
Alles einmal am echten System durchgetestet (alle Lautsprecher stumm, danach genau wiederhergestellt).
- **Spotify-Gerät „Sonos“ war weg:** Spotify hatte die gespeicherte Anmeldung nicht mehr angenommen, der Dienst stürzte
  alle 30 Sekunden ab. Jetzt wird eine abgelehnte Anmeldung vergessen – **einmal in der Spotify-App „Sonos“ als Gerät
  wählen**, dann ist es wieder verbunden. Gilt auch für die Raum-Geräte.
- **„Zone beenden“ stoppt jetzt wirklich:** Vorher lief die Musik ein paar Sekunden später weiter, ein Verbund
  gruppierte sich sogar neu.
- **Monatsrückblick:** Musik, die stumm oder auf Lautstärke 0 läuft, zählt nicht mehr. Der Hinweis „Dein … ist da“
  erscheint nur für einen fertigen Monat. Die Testsongs des Live-Tests werden einmalig aus „Weiterhören“ und dem
  Dezember entfernt.
- **Suchen & Abspielen (Home Assistant):** Findet die Suche nichts Passendes, kommt „Nichts gefunden“ statt
  irgendeines Songs.
- **Party:** Schaltest du „Wünsche erst freigeben“ aus, kommen die wartenden Wünsche sofort in die Liste.
- **Weiter/Zurück bei Radio:** verständliche Meldung statt „UPnP Error 711“.
- **Startseite:** Stumme Räume zeigen ein rotes Stumm-Symbol – antippen schaltet den Ton wieder an.

## 2.21.1 – Geglättet: Party und Räume
Nach dem Update meldet Home Assistant „Integration bereit“ → **Home Assistant einmal neu starten**.
- **Behoben: Musik nahm fremde Räume mit.** Eine gestoppte Gruppe behielt die alte Adresse eines Raum-Players
  (Sonos löscht sie nie). SonosPulse hielt diese Gruppe dann für „Teil“ des Players – Musik, die du in einem Raum
  gestartet oder dazugeschaltet hast, ging an die falschen Räume. Jetzt zählt nur eine Gruppe, die wirklich spielt.
- **Party tritt der laufenden Musik bei:** Statt einer Liste einzelner Lautsprecher siehst du, wo die Party läuft –
  die Gruppe, die gerade auf deinem Gerät spielt (mit Verbund-Namen wie „Wohnzimmer + Küche“). „Andere Gruppe wählen“
  zeigt die Gruppen, keine einzelnen Lautsprecher mehr.
- **Wünsche kommen schneller dran:** Ein Gäste-Wunsch läuft direkt nach dem aktuellen Song (mehrere der Reihe nach) –
  nicht mehr erst nach einem ganzen Album.
- Gäste-Seite, Startseite und der Home-Assistant-Schalter zeigen den Raum mit Verbund-Namen. Integration jetzt 2.3.1.

## 2.21.0 – Alles auf einmal: Party, Monatsrückblick, schönere Optik, mehr Home Assistant, Handy-App
Nach dem Update meldet Home Assistant „Integration bereit“ → **Home Assistant einmal neu starten**.
- **Cover wischen = Lautstärke:** Im großen Player auf dem Cover hoch/runter wischen ändert die Lautstärke (große Zahl,
  leichtes Vibrieren), seitlich wischen wechselt den Song.
- **Weichere Übergänge:** Bei neuem Song fliegt das Cover von der Seite herein, die Hintergrundfarbe gleitet langsam um.
- **Klangwellen im Grundriss:** Räume mit Musik senden Wellen in der Farbe ihres Covers – lauter = größer und schneller.
- **Monatsrückblick „Dein November“:** Stunden, Top-Songs, Top-Künstler, Lieblingsraum, Hörzeiten – fürs ganze Haus oder
  pro Person, als Bild teilbar. In der ersten Woche des Monats auf der Startseite, sonst unter ⚙ Einstellungen.
  Gezählt wird ab 30 Sekunden pro Song. Ausschaltbar (⚙ → Funktionen) – dann wird nichts gespeichert.
- **Party-Modus:** ⚙ Einstellungen → Party-Modus → Raum wählen → QR-Code. Gäste (im WLAN) suchen und wünschen sich Songs,
  ohne Lautstärke, Räume oder Einstellungen. Wünsche kommen ans Ende der Liste; auf Wunsch erst nach deinem ✓.
  Höchstzahl Wünsche pro Gast einstellbar. „Party beenden“ macht den Link ungültig.
- **Home Assistant:** Medienbibliothek (Sonos-Favoriten, Spotify-Playlists, YouTube-Mixes, Zuletzt gestartet),
  neue Aktion `sonospulse.play_search` („spiel Mein Heroin im Bad“), Ereignis `sonospulse_song_changed` bei jedem neuen
  Song, Schalter „Party-Modus“ (mit Gast-Link und wartenden Wünschen). Integration jetzt Version 2.3.0.
- **Android-App:** Lautstärketasten steuern deinen Raum (2 % pro Druck), Steuerung in der Benachrichtigung und auf dem
  Sperrbildschirm, solange in deinem Raum Musik läuft, und zwei Widgets (4×2 und 2×2) mit Cover, Pause/Weiter und −/+.

## 2.20.1 – Einstellungen aufgeräumt
- Oben rechts ist jetzt ein **Zahnrad ⚙** statt ⓘ – das Menü heißt **Einstellungen**. Der grüne Live-Punkt bleibt am Zahnrad.
- Alles steckt in **aufklappbaren Bereichen**: Dieses Gerät · Funktionen · Musikdienste · Geräte für Spotify & YouTube ·
  App aufs Handy · System & Diagnose. Rechts daneben steht kurz der Stand (z. B. „4 von 4 an“, „Alles läuft“),
  ohne aufzuklappen. Beim nächsten Öffnen ist wieder alles zugeklappt.
- „Updates“ bleibt immer oben sichtbar.
- Hinweise in der App (z. B. „Spotify bremst … Dauerhaft lösen“) zeigen den neuen Weg über ⚙ Einstellungen.

## 2.20.0 – Home Assistant: viel mehr steuerbar
Nach dem Update meldet Home Assistant „Integration bereit“ → **Home Assistant einmal neu starten**, dann ist alles da.
- **Jeder Sonos-Favorit ist ein Knopf** (z. B. „Favorit Hey You“) – spielt dort, wo SonosPulse gerade spielt.
  Für einen festen Raum weiter die Aktion `sonospulse.play_favorite`.
- **Zufall und Wiederholen** an jedem Raum-Player – bei Musik aus SonosPulse (Spotify/YouTube-Warteschlange) und
  bei Sonos-Playlists/Alben aus den Favoriten. Bei Radio gibt es beides nicht (dann kommt eine klare Meldung).
- **Klang pro Raum:** Bass, Höhen, Loudness – bei Soundbars auch Nachtmodus und Sprachverbesserung, mit Subwoofer
  auch Subwoofer an/aus und -Pegel. Steht unter „Konfiguration“ beim SonosPulse-Gerät.
- **Schlaf-Timer als Zahl pro Raum:** zeigt die Restminuten, eine Zahl eintragen startet ihn (3 Minuten leiser werden),
  **0** schaltet ihn aus.
- **„YouTube Music … angemeldet“** pro Profil (Ein/Aus). Damit geht z. B. eine Automation „Handy-Nachricht, wenn die
  YouTube-Anmeldung abläuft“.
- **Funktions-Schalter** aus ⓘ → Funktionen (Spotify, YouTube Music, Songtexte, Schlaf-Timer) auch als Schalter in HA.
- Integration jetzt Version 2.2.0.

## 2.19.0 – Neue Suche
- **Top-Treffer:** Der beste Treffer steht groß oben mit Play-Knopf – bei „Danger Dan“ der Künstler, bei einem Songtitel
  der Song. Uploads von irgendwem („Cover“, Mitschnitte) landen nicht mehr ganz oben.
- **Nach Art statt nach Dienst:** Songs, Künstler, Alben, Playlists und Sonos-Favoriten statt drei Blöcken „Spotify / YouTube /
  Favoriten“. Woher ein Treffer kommt, zeigt ein kleines Logo. **Derselbe Song bei Spotify und YouTube steht nur einmal da.**
- **Filter** unter dem Suchfeld (Alle · Songs · Künstler · Alben · Playlists), Künstler und Alben als Kacheln zum Wischen.
- **Vorschläge beim Tippen** und **letzte Suchen**, wenn das Feld leer ist.
- **Schneller:** Ergebnisse erscheinen, sobald der erste Dienst antwortet. Beim Weitertippen bleiben die alten Treffer
  sichtbar, statt dass die Seite leer blinkt. Laden zeigt Platzhalter statt Text.
- **Künstler-Seite:** großes Bild, beliebte Songs, Alben, Singles, **Mix starten** und **Alle abspielen**.
  „Zurück“ springt an die Stelle, an der man war.
- **Handy:** Zeile **nach rechts wischen = als Nächstes**. Jede Zeile hat **⋯** für das Menü.
- YouTube-Bilder in der Suche in schärferer Auflösung.
- **Behoben:** Der Cast-Empfänger des Verbunds „Küche“ startete nicht („noch nicht bereit“), weil er zufällig den Port 8123
  von Home Assistant bekommen hatte. SonosPulse lässt belegte Ports jetzt aus und vergibt bei Bedarf einen neuen.

## 2.18.0 – Beliebig viele Benutzer + Funktions-Schalter
- **Beliebig viele Benutzer:** Oben steht weiter „Guten Abend, Nate“. Rechts daneben gibt es jetzt den Knopf
  **+ Benutzer**. Ein **Name reicht**, ein YouTube-Music-Profil kann man dazu verknüpfen (dann erscheinen die eigenen Mixes).
- **Auf den Namen tippen** öffnet die Liste „Wer nutzt dieses Gerät?“: antippen = dieses Handy begrüßt ab jetzt diese
  Person. Daneben **Bearbeiten** (Name ändern, YouTube-Profil verknüpfen, entfernen) und **Niemand** für das Wohnzimmer-Tablet.
- **Nichts geht verloren:** Die bisherigen YouTube-Profile werden beim ersten Start automatisch zu Benutzern
  (mit ihrem Begrüßungsnamen, z. B. „Oliver“). Handys, die schon „Nate“ oder „Dad“ gehörten, bleiben so.
  Ein neues YouTube-Profil im Reiter „YouTube Music“ wird wie bisher auch gleich ein Benutzer.
- **Funktionen ein- und ausschalten:** ⓘ-Menü → **Funktionen**. Spotify, YouTube Music, Songtexte und Schlaf-Timer lassen sich
  einzeln abschalten – dann verschwinden Reiter, Knöpfe und Suchergebnisse dazu ganz. Gilt für alle Geräte im Haushalt,
  sofort und ohne Neuladen. Neue Extras bekommen ab jetzt gleich einen eigenen Schalter.
- Die Einstellung „Begrüßung auf der Startseite“ im YouTube-Reiter ist weg – der Name kommt jetzt vom Benutzer.

## 2.17.1 – Verbund bearbeiten erreichbar
- Spielt ein Verbund (z. B. „Wohnzimmer“) allein als dein Raum, fehlte der Weg zum Verbund-Editor – man kam nicht an den
  neuen Schalter „Im Grundriss nur … zeigen“. Jetzt hat die Karte „Dein Raum“ unten den Knopf **Verbund bearbeiten**
  (bei einem einzelnen Raum: **Einstellungen**).

## 2.17.0 – Räume-Liste neu + Verbund nur mit Namen im Grundriss
- **„Deine Gruppe“ zeigt ihre Räume direkt:** Oben unter **Haus** stehen jetzt alle Räume deiner Gruppe in einer Karte –
  der Chef mit 👑, jeder Raum mit eigenem Lautstärke-Regler und **×** zum Rausnehmen (ein Verbund zählt als ein Raum).
  Darunter stehen nur noch die Räume, die du **dazuschalten** kannst. Vorher tauchten die Räume der Gruppe unten ein
  zweites Mal als „Dabei“-Karten auf.
- **Kompakter:** „Alle dazuschalten / Alle trennen“ sind kleine Knöpfe in der Gruppen-Karte, und solange es keine Szenen
  gibt, ist die Szenen-Karte nur eine schmale Zeile.
- **Verbund im Grundriss nur mit Namen:** Im Verbund-Editor gibt es den Schalter **„Im Grundriss nur „Wohnzimmer“ zeigen“**.
  Dann steht im Grundriss statt Living Room, Living Room 2, 3, 4 und Blue nur noch **ein** Name; die Lautsprecher sind kleine
  Punkte. Antippen und Gedrückthalten wirken auf den ganzen Verbund (Lautstärke, dazuschalten, rausnehmen).
  „2 Räume spielen“ zählt einen Verbund als einen Raum.
- **Grundriss am Handy größer:** Die Stockwerk-Knöpfe stehen am Handy über dem Plan statt daneben – der Plan bekommt die
  volle Breite.

## 2.16.1 – Gruppen-Linien im Grundriss, keine Sortierung nach Nutzung
- **Sortierung nach Nutzung wieder entfernt:** Räume stehen wieder von A–Z, nur Räume mit laufender Musik
  stehen weiterhin vorne. SonosPulse zählt auch nicht mehr, wie lange in welchem Raum Musik läuft.
- **Linien auch zwischen gezeichneten Räumen:** Schaltest du z. B. den Dining Room zum Wohnzimmer dazu, verbindet
  jetzt eine Linie die beiden – auch wenn beide als Fläche gezeichnet sind. Vorher gab es dann nur einen
  gestrichelten Rand, und man sah nicht, welche Räume zusammen spielen.
- **Verbund-Status korrigiert:** Spielt ein Verbund in einer anderen Gruppe mit, stand dort eine lange Liste von
  Lautsprechern („mit Living Room, Dining Room, Living Room 2 …“). Jetzt steht nur „Spielt mit in „Wohnzimmer + 3““,
  und der führende Verbund nennt die anderen Räume mit Namen („Dein Raum · mit Bad, Dining Room, Küche“).

## 2.16.0 – Meistgenutzte Räume zuerst + Verbund-Anzeige repariert
- **Räume nach Nutzung sortiert:** Auf der Startseite (Reihe „Räume“), in der Räume-Liste unter **Haus** und in der
  Raum-Auswahl oben stehen Räume, in denen gerade Musik läuft, ganz vorne. Danach kommen die Räume, die du am meisten
  nutzt. SonosPulse zählt dafür, wie lange in jedem Raum Musik läuft (auch über die Spotify- oder Sonos-App).
  Alte Gewohnheiten verblassen: nach zwei Wochen zählt eine Minute nur noch halb.
- **Verbünde heißen überall wie ein Raum:** Statt „Living Room + 5“ steht jetzt „Wohnzimmer“ – auf der Startseite,
  in der Raum-Auswahl, im Player und in der Räume-Liste. Spielt ein einzelner Raum eines anderen Verbunds mit,
  heißt es z. B. „Wohnzimmer + Kitchen 3“ (vorher fälschlich „Wohnzimmer + Küche“).
- **Ein Verbund = eine Karte:** Räume eines Verbunds, die gerade allein und still sind, erscheinen auf der Startseite
  nicht mehr als eigene Karte – sie verbinden sich beim Abspielen. Der Schieberegler einer Verbund-Karte regelt
  alle Räume des Verbunds.
- **Grundriss:** Die 👑 steht nur noch am Chef-Gerät der Gruppe (vorher an jedem Raum des Verbunds), und Raumnamen
  am Rand werden nicht mehr abgeschnitten.
- **Klarere Texte in der Räume-Liste:** „Dein Raum“ statt „Chef-Gerät der Gruppe“, wenn ein Raum allein spielt;
  „Hier steuern“ bei einzelnen Räumen; ein Verbund zeigt „verbinden sich beim Abspielen“ statt „Nicht vollständig
  verbunden“ und nennt Räume, die gerade woanders mitspielen. Der Status wird nicht mehr abgeschnitten.
- Verbünde stehen auf der Startseite nicht mehr doppelt (als Raum und als Szenen-Knopf).

## 2.15.0 – Räume am PC + Verbund-Vorschläge
- **Räume-Liste jetzt auch am PC:** Unter **Haus** steht rechts neben dem Grundriss die Räume-Liste mit
  Gruppen-Lautstärke, **Dazuschalten / Dabei**, Szenen und Verbünden – bisher gab es die nur am Handy.
  Beim Zeichnen des Grundrisses verschwindet sie, damit der Zeichner Platz hat.
- **Räume nach Stockwerken:** Die Räume-Liste (PC und Handy) ist nach den Stockwerken aus deinem Grundriss
  gegliedert, Verbünde stehen beim Stockwerk ihres Chef-Geräts. Räume ohne Platz im Grundriss unter „Weitere Räume“.
- **SonosPulse schlägt Verbünde vor:** Heißen Räume ähnlich (z. B. „Living Room“, „Living Room 2“, „Living Room Blue“)
  oder liegen sie im gezeichneten Grundriss im selben Raum, erscheint ein Vorschlag: **Anlegen** (ein Tipp),
  **Anpassen** (Name, Räume und Chef-Gerät vorher ändern) oder **Nein danke** (auf diesem Gerät ausgeblendet).
  Passt ein Raum zu einem bestehenden Verbund, schlägt SonosPulse vor, ihn **dazuzunehmen**.
  Chef-Gerät im Vorschlag: der gleichnamige Raum, sonst der mit Stereopaar/Sub.

## 2.14.0 – Einfach installieren
- **Schneller installieren und aktualisieren:** SonosPulse kommt jetzt als fertiges Paket. Home Assistant lädt
  es nur noch herunter, statt es mehrere Minuten lang selbst zu bauen. Auch Updates gehen dadurch viel schneller.
- **Läuft jetzt auch auf dem Raspberry Pi 4/5, Home Assistant Green und Yellow** (ARM), nicht mehr nur auf normalen PCs.
- **Einrichtungs-Assistent:** Beim ersten Öffnen zeigt SonosPulse in vier kurzen Schritten, welche Räume gefunden
  wurden, wie Spotify und YouTube sofort funktionieren, wie es aufs Handy kommt und macht am Ende einen Selbsttest.
  Bestehende Installationen sehen ihn nicht von selbst – ⓘ → **Einrichtung erneut zeigen**.
- **App aufs Handy per QR-Code:** ⓘ → **App aufs Handy** zeigt QR-Codes für den Browser (iPhone & Android) und für die
  Android-App. Keine Adresse mehr abtippen.
- **Android-App findet SonosPulse selbst:** Beim ersten Start sucht die App im WLAN nach SonosPulse. Auch über das
  Menü der Zurück-Taste: **Im WLAN suchen**. Deine gespeicherte Adresse bleibt, wie sie ist.
- **YouTube-Music-Profil per Datei:** Statt mit F12 den Cookie zu kopieren, reicht jetzt eine `cookies.txt`-Datei
  (Firefox-Add-on „cookies.txt“). Der alte Weg geht weiter.
- **Home Assistant findet die Integration selbst:** Nach dem einmaligen Neustart steht unter Geräte & Dienste
  „Neu entdeckt: SonosPulse“ – nur noch **Hinzufügen** tippen.
- Aufgeräumt: Die von YouTube gesperrte Google-Anmeldung (2.9) wird nur noch angezeigt, wenn sie schon eingerichtet war.
  Spotify sagt jetzt klar, dass eine eigene Verbindung nur bei „Limit erreicht“ nötig ist.

## 2.13.0 – Grundriss selbst zeichnen
- **Haus zeichnen am PC:** Unter Haus → Bearbeiten gibt es jetzt Werkzeuge für **Wände** (auch schräg),
  **Räume als Rechteck** und **Räume als Vieleck** (schräge Wände, L-Formen). Mit Raster zum Einrasten,
  Strg+Z zum Zurücknehmen und Tasten-Kürzeln (V, W, R, P, G).
- **Format pro Stockwerk wählbar:** 16:9, 4:3, 3:2, 1:1, Hochformat oder frei (Ecke ziehen) – nicht mehr fest 16:9.
- **Räume als Flächen:** Eine gezeichnete Fläche gehört zu einem Sonos-Raum (links wählen oder den Raum
  hineinziehen). Spielt dort Musik, **leuchtet der ganze Raum** in der Cover-Farbe, je lauter, desto kräftiger.
  Fläche antippen = Raum wählen, gedrückt halten = zur Gruppe dazu/weg. Flächen ohne Sonos (z. B. Flur) bekommen einen Namen.
- **Bild als Vorlage:** Ein hochgeladener Plan kann nur zum Nachzeichnen dienen und im Haus ausgeblendet werden.
- **Stockwerk kopieren:** übernimmt Wände und Flächen auf ein neues Stockwerk.
- Am Handy wird der Plan angezeigt, gezeichnet wird am PC. Bisherige Punkte und Bilder bleiben wie sie sind.

## 2.12.2 – Chef „nur hier“ schneller
- **Schnellere Chef-Übergabe:** Verlässt der Chef mit „nur hier“ seine Gruppe, hat SonosPulse zuerst einen
  Befehl probiert, den S1-Lautsprecher nicht kennen – sie haben 4 Sekunden lang nicht geantwortet. Jetzt geht
  der Chef direkt raus, Sonos wählt den neuen Chef selbst und die anderen Räume spielen ohne Pause weiter
  (live auf S1 getestet). Deine neue Musik startet dadurch etwa 4–5 Sekunden früher.
- **Richtiger neuer Chef:** SonosPulse liest jetzt nach, welchen Raum Sonos zum neuen Chef gemacht hat
  (vorher nur geraten). Geht ein ganzer Verbund raus und Sonos wählt einen Raum daraus, geht der auch
  gleich mit, damit ein Raum Chef wird, der wirklich bleibt.

## 2.12.1 – Chef allein, App immer aktuell
- **Chef „nur hier“ 👑:** Im Raum-Menü hat der Chef einer Gruppe jetzt zwei Knöpfe: **ganze Gruppe**
  (wie bisher) oder **nur hier**. Mit „nur hier“ verlässt der Chef beim nächsten Lied die Gruppe und
  spielt allein, die anderen Räume hören ihre Musik weiter (einer von ihnen wird der neue Chef). Hörst du
  auf, geht der Raum zurück in die Gruppe. Oben steht dann z. B. „Nur Bad“.
- **App lädt nach Updates selbst neu:** Die Android-App hat nach einem Update manchmal noch die alte
  Oberfläche gezeigt (sie bleibt im Hintergrund offen). Jetzt merkt die Seite, dass der Server eine neue
  Version hat, und lädt sich einmal neu. Das gilt ab dem nächsten Update, dieses eine Mal die App bitte
  noch ganz schließen und neu öffnen.

## 2.12.0 – Jedes Gerät hat seinen eigenen Raum
- **Verschiedene Musik direkt in SonosPulse:** Am Laptop im Bad hören, gleichzeitig am Handy im
  Wohnzimmer etwas anderes starten – ohne Spotify-App oder Cast. Jeder Raum hat dafür seinen eigenen
  Player und seine eigene Warteschlange.
- **Raum wählen verschiebt keine Musik mehr:** Oben den Raum wählen (oder im Haus antippen) gilt nur
  für dieses Gerät. Die Musik in deinem alten Raum läuft einfach weiter. Das Gerät merkt sich den Raum.
- **Chef-Regel für Gruppen 👑:** Im Raum-Menü stehen die Räume einer Gruppe eingerückt darunter, der
  Chef mit Krone. Neue Musik am Chef läuft in der ganzen Gruppe. Neue Musik in einem Raum, der nur
  mitspielt, nimmt nur diesen Raum aus der Gruppe – der Rest spielt weiter. Hörst du dort auf (oder
  10 Minuten Pause), geht der Raum automatisch zurück in die Gruppe. Ein Verbund zählt als ein Raum.
- **Haus:** Raum antippen = dein Raum auf diesem Gerät (farbiger Rahmen), Krone am Chef, im Raum-Balken
  steht, ob neue Musik die ganze Gruppe oder nur diesen Raum betrifft.
- **Szenen fragen nach:** Spielt in einem Raum der Szene gerade andere Musik (jemand hört dort), fragt
  SonosPulse vorher, statt ihn einfach mitzunehmen. Eine Szene zieht die Musik eines anderen Raums nicht mehr mit.
- **Sonos-Favoriten** starten nur in deinem Raum und stoppen die Musik in anderen Räumen nicht mehr.
- **Spotify im zweiten Raum:** Der Raum muss einmal in der Spotify-App ausgewählt worden sein – sonst
  sagt SonosPulse genau das. YouTube Music geht sofort.
- Heller Modus: Das Raum-Menü ist jetzt ganz deckend.

## 2.11.0 – Neue Leisten in Cover-Farbe
- **Oben aufgeräumt (Handy):** nur noch zwei schlanke Zeilen – links der Raum, rechts 🔍 und ⓘ
  (der grüne Live-Punkt sitzt jetzt am ⓘ), darunter die Pillen „Für dich · Spotify · YouTube Music“.
  Logo und Vollbild fallen auf dem Handy weg (Tablet/PC behalten Vollbild).
- **Suche auf Knopfdruck:** 🔍 antippen – die Kopfzeile wird zum Suchfeld, „Abbrechen“ schließt es wieder.
  Am PC stehen Suchfeld und Pillen jetzt in einer Zeile.
- **Unten eine Insel:** Player und der Umschalter „Musik | Haus“ sitzen in derselben schwebenden Glaskarte.
  „Start“ gibt es nicht mehr doppelt: unten heißt es „Musik“, oben „Für dich“.
- **Farbe vom Cover:** Das Glas oben und unten, die Menüs, die Play-Knöpfe und die aktive Pille nehmen
  die Farbe des laufenden Covers an – beim Songwechsel gleitet sie weich in die neue Farbe. Hell und dunkel,
  Kontrast weiterhin mindestens 4,5 : 1.

## 2.10.5 – Kopfleiste schwebt
- **Oben wie unten:** Logo, Raumwahl, Suche und Tabs sitzen jetzt in einer runden Glaskarte mit Abstand
  zum Rand – genau wie der Player unten. Handy und PC, hell und dunkel.
- **Mehr Platz beim Stöbern:** Beim Runterscrollen gleitet die Kopfleiste weg, beim Hochscrollen ist sie
  sofort wieder da (ganz oben und beim Tippen in der Suche bleibt sie immer sichtbar).
- **Behoben:** Das Menü der Raumwahl („Bad ▾“) war zu durchsichtig – Suche und Tabs schienen durch.

## 2.10.4 – Inhalt läuft unter Glas durch
- **Handy und PC:** Kopfzeile, Suche und Tabs schweben oben als mattes Glas, der Player unten frei
  darüber. Die Seite scrollt über die ganze Höhe und läuft sichtbar verschwommen darunter durch –
  mehr Platz für Musik, kein harter Rand mehr. Hell und dunkel.
- Beim Wechsel von Tab, Suche oder Playlist startet die Liste wieder oben.

## 2.10.3 – YouTube-Cookie hält länger
- **SonosPulse erneuert den YouTube-Music-Cookie nicht mehr selbst.** Das Erneuern alle ~10 Minuten
  (seit 2.5) hat die Anmeldung eher beendet: YouTube meldet eine Sitzung ab, wenn sie zu oft oder an
  zwei Stellen erneuert wird. Ein Cookie, der unverändert bleibt, hält dagegen Wochen.
  (Music Assistant hat genau das im November 2026 ebenfalls festgestellt und ausgebaut.)
- SonosPulse prüft jetzt nur noch alle 30 Minuten, ob ein Profil angemeldet ist („Seit wann abgemeldet?“
  in der Diagnose bleibt). Ist YouTube gerade nicht erreichbar, gilt das nicht mehr als „abgemeldet“.
- **Bereits angemeldete Profile müssen nichts tun.** Abgemeldete Profile einmal neu anmelden
  (Firefox, privates Fenster, danach sofort schließen und nie wieder öffnen).

## 2.10.2
- **„YouTube Music über Sonos“ entfernt.** Der Test aus 2.10 funktioniert nicht: Google erlaubt diesen
  Zugang nur echten Sonos-Lautsprechern und der Sonos-App (Antwort „HTTP 403 – Permission denied“).
- **So geht es stattdessen ohne Anmeldung:** Mixes und Playlists in der Sonos-App als Favorit speichern –
  sie erscheinen in SonosPulse unter den Favoriten und spielen direkt auf dem Sonos.
- Die lesbaren Fehlermeldungen aus 2.10.1 bleiben.

## 2.10.1
- „YouTube Music über Sonos“: Statt „HTTP 500“ steht jetzt der genaue Grund in der Meldung (z. B. was
  Google oder Sonos antwortet). Für die Verbindung wird ein Haupt-Lautsprecher genutzt (Subs und
  Stereo-Partner antworten nicht immer).
- Allgemein: Unerwartete Fehler zeigen in der App ihren Grund statt nur „HTTP 500“.

## 2.10.0 – YouTube Music über Sonos (Test)
- **Neu (Test):** ⓘ-Menü → „YouTube Music über Sonos“. SonosPulse verknüpft sich mit YouTube Music so wie
  die Sonos-App – ohne Cookie und ohne eigene Google-App. Danach zeigt es deine YouTube-Music-Startseite mit
  Mixes und Playlists, und ein Tipp auf ▶ spielt sie direkt auf dem Sonos im aktiven Raum.
- **Google-Anmeldung (2.9):** YouTube Music sperrt seit 2025 Anmeldungen über eigene Google-Apps
  (Fehler „HTTP 400“). Die Meldung sagt das jetzt klar, statt nach der „YouTube Data API v3“ zu fragen.
  Bis der Sonos-Weg fertig ist: „Mit Cookie“ über Firefox anmelden.

## 2.9.0 – YouTube-Anmeldung mit Google
- **Anmelden per Code statt Cookie:** Mit einer eigenen, kostenlosen Google-App (einmalig einrichten,
  Assistent im ⓘ-Menü → „YouTube-Anmeldung“) meldet sich jedes Profil mit einem Code auf
  google.com/device an – wie beim Fernseher, auch vom Handy aus. Die Anmeldung erneuert sich selbst und
  läuft nicht mehr nach Stunden ab (Chrome-Bindung, Abmelden im Browser spielen keine Rolle).
- Im Profil-Fenster gibt es dafür „Mit Google (empfohlen)“ und weiterhin „Mit Cookie“.
- Steht die Google-App noch auf „Testen“ (Anmeldung endet nach 7 Tagen), warnt SonosPulse direkt nach der
  Anmeldung und in der Diagnose.

## 2.8.0 – Feinschliff der Optik
- **Neue Glas-Optik:** Schwebende Teile (Mini-Player, Kopfzeile, Navigation, Menüs, Raum-Wahl) haben
  jetzt mattes Glas mit feiner Lichtkante oben, weichem Schatten und satteren Farben dahinter – in
  Dunkel und Hell.
- **Ruhigere Karten:** Karten auf der Seite (ⓘ-Menü, Räume, Szenen, Haus-Ansicht, Player-Seitenleiste)
  haben denselben Look ohne Live-Weichzeichner. Das sieht gleich aus, scrollt flüssiger und spart Akku
  und Rechenleistung, vor allem im Reiter „Haus“ am Handy.
- **Menüs** gleiten von unten herein (am Tablet/PC sanft eingeblendet), haben einen Griff und lassen
  sich nach unten wegziehen. Esc schließt nur das oberste Menü.
- **Mini-Player** aus einem Guss: Fortschritt mit Leuchtspur, Cover und Play-Knopf mit Schatten.
- **Umschalter** (Start | Haus, Reiter, Hell/Dunkel) einheitlich mit abgesenkter Spur und angehobenem
  Knopf. Die Handy-Navigation zeigt den aktiven Reiter als Pille.
- **Startseite:** Datum über der Begrüßung, Kacheln mit weichem Schatten, Raum-Karten mit Verlauf
  über dem Cover (Text besser lesbar).
- **Laden** schimmert sanft statt zu blinken.
- **Warteschlange:** Der laufende Song ist fett und zeigt den Equalizer auf dem Cover (vorher farbige
  Schrift, die auf manchen Covern schwer lesbar war).
- **Lesbarkeit:** Akzentfarbe etwas kräftiger (dunkel) bzw. dunkler (hell), Spotify-/YouTube-Farben im
  hellen Modus dunkler; alle geprüften Texte erreichen jetzt mindestens 4,5:1 Kontrast.
- Der große Player wird nach dem Schließen ganz ausgeblendet (keine unsichtbare Weichzeichner-Ebene,
  per Tab-Taste nicht mehr erreichbar). Tastatur-Fokus ist sichtbar.
- Aufgeräumt: alter, nicht mehr genutzter Favoriten- und Musik-Seitenbereich entfernt.
- **Fehler behoben:** Ein YouTube-Song, den YouTube für dieses Konto sperrt (nur Premium, z. B.
  „Mein Heroin“), brach beim Antippen mit „Internal Server Error“ ab, weil YouTube dafür keinen
  Radio-Mix liefert. Jetzt spielt der Song (in der freien Version), danach der Radio-Mix dieser
  Version – gibt es keinen, läuft der Song allein. Die HTTP-Schnittstelle
  `/api/music/youtube/play` nutzt jetzt denselben Weg (Warteschlange, freie Version).
- **YouTube-Anmeldung:** Die Anleitung empfiehlt jetzt **Firefox** (privates Fenster). Chrome bindet
  Google-Anmeldungen seit 2026 an den Computer, ein von dort kopierter Cookie läuft oft schon nach
  Stunden ab. Die Diagnose zeigt pro Profil „nicht angemeldet seit … (zuletzt angemeldet …)“.
  Ein abgemeldetes Profil wird nur noch etwa stündlich geprüft statt alle 10 Minuten.
- Cookie-Erneuerung sicherer: Löscht Google einen Cookie-Wert, wird er auch hier gelöscht (statt als
  Wert gespeichert), und Cookies von google.com überschreiben nie die von YouTube.

## 2.7.1 – Korrekturen aus dem Gesamttest
- Raum-Karten: Nur die Gruppe, in der SonosPulse gerade wirklich spielt, zeigt Song und Cover –
  andere Gruppen mit einem alten „SonosPulse“ stehen korrekt auf „frei“.
- Hell/Dunkel umschalten: Alle Farben wechseln sofort (vorher blieben manche Knöpfe bis zum Neuladen
  in der alten Farbe).
- YouTube-Premium-Ausweich: Es wird nur noch eine Version **desselben** Songs gespielt (Titel muss
  passen; keine Covers/Live/Remixe) – vorher konnte ein anderer Song des Künstlers kommen.

## 2.7.0 – Eigene Spotify-Verbindung
- **Nie mehr „Spotify bremst“ (429):** Optional eine eigene, kostenlose Spotify-App (Client-ID) verbinden.
  Bibliothek, Suche und Playlists laufen dann über eigene Limits statt über die weltweit geteilte
  Kennung. Einrichtung mit Assistent: ⓘ-Menü → Spotify → „Einrichten“ (oder Banner im Reiter Spotify).
  Anmeldung per PKCE ohne Geheimnis, die Verbindung erneuert sich selbst.
- Abspielen bleibt unverändert über „Sonos“ als Spotify-Gerät.

## 2.6.4
- **Gruppieren gleicht die Lautstärke an:** „Alle gruppieren“ setzt alle Räume auf die Lautstärke des
  Chefs (Koordinator), „Dazuschalten“ den neuen Raum ebenso – danach frei einstellbar.
- **Lautstärke-Regler am Handy:** Ziehen am Knopf, Tippen auf die Leiste springt dorthin; wer über
  einen Regler scrollt, verstellt die Lautstärke nicht mehr.
- **YouTube-Songs nur für Premium** (oder in deinem Land gesperrt): SonosPulse spielt automatisch die
  frei verfügbare Version (offizielles Musikvideo bzw. passende Version aus der Suche).
- **Spotify-Limit (429):** SonosPulse hält sich an die Wartezeit von Spotify, merkt sich Bibliothek und
  Suchergebnisse 10 Minuten und zeigt eine klare Meldung statt des Rohfehlers.

## 2.6.3
- ⓘ-Menü: **„Nach Updates suchen“** ganz oben. Zeigt die laufende SonosPulse-Version (und die
  App-Version), prüft auf GitHub, ob es eine neuere gibt, und sagt, wo man aktualisiert. In der
  Android-App startet der Knopf zusätzlich die App-Update-Suche (ab diesem App-Update).

## 2.6.2
- Räume zeigen den echten Zustand: Spielt SonosPulse (Spotify/YouTube) und ist pausiert, zeigt die
  Karte „Pausiert“ mit Song und Cover statt „SonosPulse“ und einem falschen „läuft“.
- Raum-Karten: Cover rechts, dazu verschwommen als Hintergrund der ganzen Kachel.
- Android-App: sucht alle 3 Stunden nach Updates (statt 12) und ruht im Hintergrund komplett
  (keine Rechenarbeit, schont den Akku). Das Dashboard rechnet in verdeckten Tabs nicht mehr mit.

## 2.6.1
- Heller Modus: graue Nebentexte (z. B. „frei“, Künstler) besser lesbar; Menüs heben sich mit
  leichtem Schatten und abgedunkeltem Hintergrund klar ab.
- Selbsttest prüft die YouTube-Profile gleichzeitig und wartet höchstens 12 s – er hängt nicht mehr.

## 2.6.0 – Heller Modus
- **Darstellung Automatisch / Hell / Dunkel** im ⓘ-Menü, pro Gerät. „Automatisch“ folgt dem Handy
  bzw. Computer. Hell: weiße, milchige Flächen, dunkle Schrift, das Cover färbt den Hintergrund
  sanft ein; Akzentfarben werden für hellen Hintergrund abgedunkelt, damit sie lesbar bleiben.
- Der Bilderrahmen (Tablet-Modus) bleibt immer dunkel.
- Android-App: Statusleiste passt sich an; mit dem App-Update folgt „Automatisch“ auch in der App
  dem Hell-/Dunkel-Modus des Handys (die App fragt nach dem Update automatisch).

## 2.5.3
- Startseite: Karten werden auch am linken Rand nicht mehr abgeschnitten (Handy und Tablet).

## 2.5.2
- **„Dieses Gerät gehört“** (ⓘ-Menü): Nates Handy begrüßt immer Nate, das von Dad immer
  „Oliver“ – mit den eigenen Mixes, auch wenn man zwischendurch ein anderes Profil anschaut.
  „niemand“ für das Wohnzimmer-Tablet (neutrale Begrüßung).
- Startseite: Karten in den Reihen (z. B. Räume) werden nicht mehr oben und am Rand abgeschnitten.

## 2.5.1
- Cookie-Erhalt für YouTube Music: erneuert jetzt über **accounts.youtube.com** (der Cookie stammt
  von YouTube, nicht von google.com) und fällt auf Google zurück. Wird das Erneuern abgelehnt,
  sagt der Selbsttest das ehrlich, statt fälschlich „Sitzung beendet“ zu melden.

## 2.5.0 – Haus-Ansicht und YouTube-Anmeldung, die hält
- **YouTube-Music-Anmeldung bleibt bestehen:** Google tauscht einen Teil des Login-Cookies
  regelmäßig aus. Bisher lief die Anmeldung darum nach einiger Zeit ab („nicht angemeldet“).
  SonosPulse erneuert den Cookie jetzt wie ein offener Browser-Tab alle ~10 Minuten selbst.
  Der Selbsttest zeigt pro Profil „Cookie-Erhalt: erneuert (vor x min)“.
- **Haus-Ansicht** (Tablet: oben „Start | Haus“, Handy: Reiter „Haus“): ein Bild pro Stockwerk,
  deine Räume als Punkte darauf. Spielende Räume zeigen ihr Cover mit pulsierendem Ring,
  gruppierte Räume sind durch eine leuchtende Linie verbunden. Rechts Stockwerk wechseln
  (oder hoch/runter wischen), Raum antippen = ⏯, Lautstärke, „zu Gruppe“, „Hier steuern“;
  gedrückt halten = zur aktiven Gruppe dazu/weg.
- **Bearbeiten:** Stockwerke anlegen, umbenennen, sortieren; Bild hochladen (PNG/JPG/WebP);
  Räume aus der Liste aufs Bild ziehen, zum Entfernen wieder wegziehen.
- **Bilderrahmen** (Tablet-Modus): optional das Haus mit den spielenden Räumen statt des Covers.

## 2.4.1
- YouTube-Music-Profile haben einen eigenen **Begrüßungsnamen**: Das Profil heißt z. B. „Dad“,
  die Startseite sagt aber „Hallo, Oli“. Ändern im Reiter YouTube Music → „Begrüßung … Ändern“.

## 2.4.0 – Startseite und Mini-Player
- **Neue Startseite** statt des Reiters „Favoriten“: Begrüßung nach Tageszeit mit passender Szene,
  **Weiterhören** (was zuletzt über SonosPulse lief), **Räume** als Karten mit Cover, ⏯ und
  Lautstärke, deine **YouTube-Music-Mixes**, **Spotify-Playlists** und die **Sonos-Favoriten**.
- **Mini-Player** unten wie bei YouTube Music: immer sichtbar, Fortschritt, ⏮ ⏯ ⏭, Lautstärke.
  Tippen oder nach oben wischen öffnet den **großen Player** (Tablet/PC mit „Als Nächstes“,
  „Songtext“ und „Räume“ daneben).
- **Wischgesten:** Mini-Player oder Cover nach links/rechts = nächster/voriger Song,
  großen Player nach unten wischen = schließen.
- **Lange drücken** (am PC: Rechtsklick) auf eine Kachel: Jetzt abspielen, Öffnen, Als Nächstes,
  Zur Warteschlange und **In anderem Raum spielen**.
- Alles färbt sich nach dem aktuellen Cover, tanzende Equalizer-Balken zeigen, was gerade läuft,
  graue Platzhalter beim Laden.
- Ordner-Favoriten (z. B. Künstler-Seiten) sind als „Ordner“ markiert, mit klarem Hinweis statt
  „UPnP Error 804“.
- Vorbereitet (noch ohne Oberfläche): Speicher für die geplante Haus-Ansicht mit Stockwerken.

## 2.3.2
- Sonos-Favoriten, die nur auf einen Ordner beim Musikdienst zeigen (z. B. Apple-Music-Künstler,
  YouTube-Music-Alben), starten jetzt wie in der Sonos-App über die Container-Adresse.
- Ein neues Album/eine neue Playlist ersetzt die alte, nicht mehr laufende Warteschlange, statt
  hinten angehängt zu werden.
- Selbsttest zeigt die richtige SonosPulse-Version.

## 2.3.1
- **YouTube-Music-Profile prüfen jetzt echt, ob YouTube angemeldet ist.** Vorher lud auch ohne
  gültige Anmeldung die allgemeine Startseite – das sah aus wie „klappt“, zeigte aber fremde
  Vorschläge statt deiner Musik. Jetzt: Anzeige „Angemeldet als …“, sonst ein klarer Hinweis mit
  „Neu anmelden“. Auch der Selbsttest prüft jedes Profil.
- Anleitung: Cookie in einem **Inkognito-Fenster** holen und das Fenster danach nur schließen –
  so macht Google den Cookie nicht ungültig.
- Warteschlange: Ein neu gewählter Song übernimmt sofort, auch wenn der vorige noch lädt.
- YouTube-Start darf bis zu 60 s dauern (langsame Hosts) – vorher brach die Warteschlange nach 15 s ab.

## 2.3.0 – Playlists öffnen
- **Playlists, Alben und Künstler öffnen:** Ein Tipp zeigt alle Songs. Oben **Alle abspielen** und
  **Zufällig**; ein Tipp auf einen Song spielt ab dort weiter (wie in der App). Bei jedem Song
  ⤵ als Nächstes und ＋ zur Warteschlange. Funktioniert bei Suche, Spotify-Bibliothek und
  YouTube-Music-Startseite. Direkt abspielen ohne Öffnen: der ▶-Knopf neben der Playlist.

## 2.2.3
- YouTube Music aus dem Dashboard: Pause/Stopp funktioniert wieder zuverlässig, am Ende der
  Warteschlange hält die Musik an (keine Endlosschleife der letzten Sekunde mehr), ein neu
  gewählter Song wird sofort übernommen statt zum alten zurückzuspringen.
- Eigene YouTube-Music-Playlists (z. B. „Musik, die ich mag“) spielen mit dem Profil-Login.
- Sonos-Favoriten ohne eigene Adresse starten über ihren Inhalt (Fehler „list index out of range“).
- Lässt sich ein Song nicht abspielen, nennt die Meldung den Grund (z. B. altersbeschränkt).
- Warteschlange: der laufende Song kann nicht mehr entfernt werden (mit ⏭ überspringen).

## 2.2.2
- YouTube-Music-Profil: Anmeldung mit dem Cookie klappt jetzt (Fehler „oauth JSON provided …“ behoben).

## 2.2.1
- YouTube-Music-Profil anlegen: Es reicht jetzt, **nur den Cookie-Wert** einzufügen. Auch das neue
  Kopierformat von Chrome (Name und Wert in getrennten Zeilen) wird erkannt.
- Fehler beim Anlegen erscheinen direkt im Fenster (vorher waren sie dahinter versteckt).

## 2.2.0 – Suche, Warteschlange, Songtexte
- **Eine Suche für alles** (Knopf „Musik“): durchsucht Spotify, YouTube Music und deine
  Sonos-Favoriten gleichzeitig. Bei jedem Treffer: ▶ jetzt spielen, ⤵ als Nächstes, ＋ zur Warteschlange.
- **Eigene Warteschlange** (Listen-Symbol links neben ⏮): Spotify- und YouTube-Songs gemischt.
  Reihenfolge ändern, entfernen, zu einem Song springen, leeren, Zufall und Wiederholen (aus/alle/Song).
  ⏮/⏭ laufen durch die Warteschlange.
- **YouTube-Music-Profile** (z. B. „Nate“ und „Dad“): Startseite wie in der App – Schnellauswahl,
  Mixes, Lieblingssongs, Playlists. Einrichtung im Reiter YouTube Music → „+ Profil“.
- **Songtexte** (LRCLIB): Knopf „Songtext“ mit mitlaufender Zeile; im Tablet-Modus erscheinen die
  aktuellen Zeilen unter dem Titel.
- **Diagnose** im ⓘ-Menü: Selbsttest, Protokoll und „Bericht kopieren“ für schnelle Hilfe.

## 2.1.0 – Musik & Tablet
- **Musik direkt im Dashboard** (Knopf „Musik“): Spotify – deine Playlists, Lieblingssongs, zuletzt
  gehört und Suche; YouTube Music – Suche nach Songs, Alben, Playlists (ein Song startet einen Mix).
  Spielt in der oben gewählten Gruppe, ganz ohne Handy. Spotify braucht keine Entwickler-App: „Sonos“
  muss nur einmal in der Spotify-App ausgewählt worden sein.
- Apple Music: über Sonos-Favoriten (in der S1-App speichern), Hinweis im Reiter Favoriten.
- **Tablet-Modus** (ⓘ-Menü): nach 3 Min. ohne Berührung Bilderrahmen mit Cover und Uhr; in der
  Android-App bleibt das Display an.

## 2.0.1
- Sonos-Favoriten starten zuverlässiger: SonosPulse probiert wie die Sonos-App mehrere Wege
  (Stream, Song, Playlist/Album). Klappt keiner, erscheint eine verständliche Meldung mit dem Grund.

## 2.0.0 – Mehrraum
- **Verschiedene Musik in verschiedenen Räumen gleichzeitig.** Jeder Raum, jeder Verbund und jede
  Szene erscheint als eigenes Gerät in Spotify und im YouTube-Cast-Menü (z. B. „Bad“, „Party“).
- Wählt jemand einen Raum, der gerade in einer anderen Gruppe spielt, wird er **ausgeliehen** –
  die Musik in den übrigen Räumen läuft weiter. Ist die Wiedergabe vorbei (getrennt oder 10 Min.
  Pause), geht der Raum **automatisch zurück** in seine alte Gruppe.
- Jede Person nutzt ihr eigenes Spotify-/Google-Konto am eigenen Handy.
- Neu im ⓘ-Menü: **Geräte für Spotify & YouTube** an-/ausschalten, laufende Zonen beenden.
- Dashboard, Gruppen-Auswahl und Home Assistant zeigen pro Gruppe, was dort gerade läuft.
- **App-Icon** auf dem Startbildschirm (Android/iPhone) als echtes PNG.
- Neue Option `multiroom` (an), um nur das bisherige eine Gerät anzubieten.

## 1.2.1
- Die Home-Assistant-Integration zeigt jetzt das SonosPulse-Icon statt „icon not available“
  (Home Assistant danach einmal neu starten).

## 1.2.0
- **Sleep-Timer** (Mond-Symbol): 10–90 Minuten, am Ende langsam leiser, dann Pause; die Lautstärke
  wird danach wiederhergestellt. Countdown im Dashboard.
- **Steuerung aus Home Assistant:** Das Add-on installiert die SonosPulse-Integration automatisch.
  Medien-Geräte pro Raum und Verbund, Knöpfe pro Szene, Aktionen *Sleep-Timer*, *Favorit abspielen*,
  *Szene anwenden*. Vorlage „Einschlafen mit Musik“ in der Dokumentation.
- Befehle lassen sich gezielt an einen Raum schicken; Favoriten und Szenen auch per Name.

## 1.1.4
- Raum-Einstellungen (⚙) und Verbund-Editor wurden auf dem Laptop abgeschnitten – Fenster öffnen sich
  jetzt immer vollständig in der Bildschirmmitte.

## 1.1.3
- **Spotify Connect startet jetzt:** go-librespot bekam einen falschen Startparameter (`-config_dir`
  statt `--config_dir`) und beendete sich sofort. Behoben.
- Neue automatische Gesamtprüfung: das komplette Add-on wird gebaut, gestartet und geprüft, ob
  Spotify, YouTube, Audio-Stream und Oberfläche wirklich laufen.
- Abgelaufene Cover-Links (z. B. alte YouTube-Vorschaubilder in Sonos-Favoriten) zeigen ein Symbol
  statt eines kaputten Bildes.

## 1.1.2
- Neues Icon und Logo, Info-Seite mit Screenshots, ausführliche Anleitung im Reiter „Dokumentation“.
- Systemeinstellung „Bewegungen reduzieren“ wird beachtet (keine Einblend-Animationen).

## 1.1.1
- Leuchtende Ränder aktiver Raum-Karten werden nicht mehr abgeschnitten; weiches Ausblenden beim Scrollen.
- Hinweistext unter „Nichts läuft gerade“ wird vollständig angezeigt.
- Verbund-Name wird auf dem Handy nicht mehr abgekürzt.

## 1.1.0
- **Verbund:** mehrere Sonos-Räume (z. B. 2 Stereopaare + 2 Amps) als ein fester Raum mit einem
  Lautstärkeregler, wählbarem Chef-Gerät, automatischem Zusammenbauen beim Abspielen und
  automatischem Zurückholen herausgefallener Geräte.
- **Szenen:** aktuelle Gruppe speichern (inkl. Lautstärken), später mit einem Tipp wiederherstellen.
- **Raum-Einstellungen** (Zahnrad): Raum umbenennen (direkt im Sonos-System), Bass, Höhen, Loudness,
  Sub an/aus und Sub-Pegel, Nachtmodus und Sprachverbesserung bei Soundbars.
- Raum-Karten zeigen gekoppelte Geräte: „Stereopaar“, „+ Sub“, „Surround“.
- Automatische Prüfung (GitHub Actions) vor jedem Update.

## 1.0.2
- UI/API port changed from 8095 to **8077** (8095 is used by Music Assistant).
  Tablet URL: `http://<HA-IP>:8077`

## 1.0.1
- Fix build on Home Assistant: runtime image pinned to Debian (node:22-bookworm-slim).

## 1.0.0
- First release.
