import type { SupportMessages } from "../en/support";

export const support: SupportMessages = {
  meta: {
    title: "Hilfe",
    description: "Antworten zu verbundenen Accounts, Planung, Abrechnung und Speicherplatz in Clip Dash, und wie du uns erreichst.",
  },
  signIn: "Einloggen",
  supportBadge: "Hilfe",
  helpCenterBadge: "Hilfe-Center",
  title: "Hilfe",
  subtitleSignedIn: "Lies die häufigen Fragen, sende ein Ticket oder stöbere in den Ratgebern für Creator.",
  subtitleSignedOut: "Lies die häufigen Fragen, stöbere in den Ratgebern für Creator oder schreib uns eine E-Mail.",
  emailPrompt: "Du kannst dich nicht einloggen oder hast vor der Registrierung eine Frage? Schreib an {email}, wir antworten dir dort.",
  tabs: {
    faq: "FAQ",
    contact: "Kontakt",
    submit: "Ticket senden",
    tickets: "Meine Tickets",
    articles: "Artikel",
  },
  signedOut: {
    submit: {
      title: "Schreib uns eine E-Mail",
      text: "Schreib an {email}. Wenn es um einen bestehenden Account geht, nimm die E-Mail-Adresse, mit der du dich registriert hast, oder nenn sie uns.",
      signIn: "Einloggen und Ticket senden",
    },
    tickets: {
      title: "Logg dich ein, um deine Tickets zu sehen",
      text: "Du kommst nicht in deinen Account? Schreib an {email}. Wenn es um einen bestehenden Account geht, nimm die E-Mail-Adresse, mit der du dich registriert hast, oder nenn sie uns.",
      signIn: "Einloggen",
    },
    writeEmail: "E-Mail schreiben",
  },
  form: {
    title: "Hilfe-Ticket senden",
    type: "Art",
    subject: "Betreff",
    subjectPlaceholder: "Dein Anliegen in wenigen Worten",
    description: "Beschreibung",
    descriptionPlaceholder: "Beschreib dein Anliegen genau. Bei einem Fehler: Mit welchen Schritten lässt er sich nachstellen?",
    submit: "Ticket senden",
    submitting: "Wird gesendet…",
    preferEmail: "Lieber per E-Mail? Schreib an {email}.",
    failed: "Ticket konnte nicht gesendet werden",
    failedTryAgain: "Das Ticket konnte nicht gesendet werden. Bitte versuch es noch einmal.",
  },
  submitted: {
    title: "Ticket gesendet",
    text: "Wir melden uns bald bei dir. Eine Bestätigung findest du in deinem E-Mail-Postfach.",
    viewTickets: "Meine Tickets ansehen",
    submitAnother: "Weiteres Ticket senden",
  },
  tickets: {
    emptyTitle: "Noch keine Tickets",
    emptyText: "Sende ein Ticket, wenn du eine Frage hast, einen Fehler gefunden hast oder Hilfe bei der Abrechnung brauchst.",
    submitTicket: "Ticket senden",
    showDetails: "Details anzeigen",
    hideDetails: "Details ausblenden",
    reply: "Antwort vom Hilfe-Team",
  },
  ticketTypes: {
    question: "Frage",
    bug: "Fehlerbericht",
    billing: "Abrechnung",
    feature: "Funktionswunsch",
  },
  ticketStatuses: {
    open: "Offen",
    in_progress: "In Bearbeitung",
    resolved: "Gelöst",
  },
  faq: {
    gettingStarted: {
      category: "Erste Schritte",
      items: {
        connectAccounts: {
          q: "Wie verbinde ich meine Social-Media-Accounts?",
          a: "Geh zu Settings → Connected Accounts (verbundene Accounts) und klick auf die Plattform, die du verbinden willst. Du wirst zu einer OAuth-Anmeldung weitergeleitet und erlaubst Clip Dash dort den Zugriff. Du kannst pro Plattform mehrere Accounts verbinden, zum Beispiel zwei YouTube-Kanäle oder zwei Facebook-Seiten.",
        },
        formats: {
          q: "Welche Videoformate und Dateigrößen werden unterstützt?",
          a: "Clip Dash akzeptiert MP4-, MOV- und WebM-Dateien. Wie viel Speicherplatz du hast, hängt vom Tarif ab: Creator bekommt 25 GB aktiven Speicherplatz, Team bekommt 50 GB. Grenzen pro Plattform: YouTube 256 GB, TikTok 4 GB, Instagram Reels 300 MB (Stories 100 MB), Facebook 10 GB, LinkedIn 5 GB, Bluesky 300 MB, X 512 MB, Pinterest 2 GB. Wir empfehlen MP4 mit H.264, das bietet die beste Kompatibilität.",
        },
        autoPublishing: {
          q: "Wie funktioniert das automatische Veröffentlichen?",
          a: "Auf dem Server läuft jede Minute ein Prozess, der alle Posts abholt, die gerade fällig sind. Er veröffentlicht sie in deinem Namen mit deinen gespeicherten OAuth-Zugangsdaten. Du bekommst eine E-Mail, wenn ein Post geklappt hat oder fehlgeschlagen ist, außer du schaltest diese E-Mails ab. Du musst weder eingeloggt sein noch etwas tun: Alles läuft automatisch.",
        },
        online: {
          q: "Muss ich online sein, wenn meine Posts erscheinen?",
          a: "Nein. Das Veröffentlichen läuft komplett über den Server. Sobald du einen Post geplant hast, kümmert sich Clip Dash um alles. Du kannst die App schließen, offline gehen oder schlafen: Der Server postet zur geplanten Zeit.",
        },
      },
    },
    scheduling: {
      category: "Planung",
      items: {
        queue: {
          q: "Was ist die Queue?",
          a: "Mit der Queue (Warteschlange) legst du unter Settings → Queue feste Zeiten fest, zum Beispiel Montag 9 Uhr und Mittwoch 18 Uhr. Wenn du ein Video hochlädst, kannst du auf „Add to Queue“ (zur Queue hinzufügen) klicken, statt eine Uhrzeit zu wählen. Clip Dash vergibt dann automatisch den nächsten freien Termin.",
        },
        multiplePlatforms: {
          q: "Kann ich auf mehreren Plattformen gleichzeitig posten?",
          a: "Ja. Wähle auf der Upload-Seite so viele Plattformen und Accounts aus, wie du willst. Clip Dash legt für jeden Account einen eigenen geplanten Post an. So erscheinen alle etwa zur selben Zeit, ohne Mehraufwand für dich. X ist die Ausnahme: Dort ist laut den Regeln ein X-Account pro Post erlaubt.",
        },
        failedPost: {
          q: "Was passiert, wenn ein Post fehlschlägt?",
          a: "Der Post bleibt in deiner Liste Scheduled (geplant) mit dem Status „Failed“ (fehlgeschlagen) und zeigt den Grund an. Wir schicken dir auch eine E-Mail, außer du hast das abgeschaltet. Wenn du das Problem behoben hast (zum Beispiel die Plattform neu verbunden), kannst du den Post auf der Seite Scheduled noch einmal versuchen.",
        },
        captions: {
          q: "Kann ich für jede Plattform eine andere Beschreibung planen?",
          a: "Ja. Öffne auf der Upload-Seite die Einstellungen der jeweiligen Plattform. Dort kannst du einen eigenen Titel und eine eigene Beschreibung nur für diese Plattform eingeben. Bei LinkedIn kannst du außerdem die Sichtbarkeit wählen: Public (öffentlich) oder Connections only (nur Kontakte).",
        },
      },
    },
    platforms: {
      category: "Plattformen",
      items: {
        tiktokPosting: {
          q: "Warum funktioniert das Posten auf TikTok nicht?",
          a: "TikTok verlangt für die Berechtigung video.publish eine Freigabe für die Content Posting API. Clip Dash hat diese Freigabe (März 2026). Wenn das Posten fehlschlägt, öffne Settings → Connected Accounts (verbundene Accounts), klick auf „Reconnect“ (neu verbinden) oder auf „+ Add account“ (Account hinzufügen) und logg dich beim selben TikTok-Account ein. Trenne den Account vorher nicht, sonst werden seine geplanten Posts nicht veröffentlicht.",
        },
        multipleAccounts: {
          q: "Kann ich mehr als einen Account pro Plattform verbinden?",
          a: "Ja, das geht bei allen Plattformen. Verbinde jeden Account einzeln unter Settings → Connected Accounts (verbundene Accounts). Auf der Upload-Seite hat jeder verbundene Account sein eigenes Kästchen, so wählst du genau aus, wo du postest. X erlaubt einen Account pro Post.",
        },
        reconnect: {
          q: "Bei meinem Account steht, dass ich ihn neu verbinden soll. Was tun?",
          a: "OAuth-Tokens laufen mit der Zeit ab: Die von Facebook/Instagram/LinkedIn halten etwa 60 Tage, und manche Plattformen machen Tokens ungültig, wenn sich Berechtigungen ändern. Geh zu Settings → Connected Accounts (verbundene Accounts), klick auf Reconnect (neu verbinden) und logg dich beim selben Account ein. Trenne den Account vorher nicht, sonst werden seine geplanten Posts nicht veröffentlicht. Deine geplanten Posts nutzen danach den neuen Login.",
        },
        limits: {
          q: "Wie groß und wie lang dürfen Videos auf jeder Plattform sein?",
          a: "TikTok: 4 GB (die maximale Länge hängt von deinem TikTok-Account ab). Instagram: Reels 300 MB / 15 Min., Stories 100 MB / 60 Sekunden. YouTube: 256 GB / 12 Stunden. Facebook: 10 GB / 4 Stunden. LinkedIn: 5 GB / 15 Min. Bluesky: 300 MB / 10 Minuten. Bei Kurzvideos empfehlen wir, für maximale Reichweite unter 60 Sekunden zu bleiben.",
        },
      },
    },
    billing: {
      category: "Abrechnung",
      items: {
        planDifference: {
          q: "Was ist der Unterschied zwischen Creator und Team?",
          a: "Creator ({creatorPrice}/Monat): 1 Person, 25 GB aktiver Speicherplatz, alle 8 Plattformen. Team ({teamPrice}/Monat): mehrere Personen in einem gemeinsamen Workspace, 50 GB aktiver Speicherplatz, gemeinsame Accounts, damit alle im Team auf denselben Accounts posten können, und AI Clips.",
        },
        storage: {
          q: "Wie funktioniert der Speicherplatz?",
          a: "Es zählen nur aktive Dateien, also Videos, die noch nicht veröffentlicht sind. Sobald alle Posts zu einem Upload veröffentlicht sind, wird die Originaldatei automatisch aus dem Speicher gelöscht. Geprüft wird beim Hochladen: Wenn eine neue Datei das Limit deines Tarifs sprengen würde, siehst du eine Fehlermeldung.",
        },
        cancel: {
          q: "Kann ich jederzeit kündigen?",
          a: "Ja. Geh zu Settings → Subscription (Abo) und klick auf „Manage“ (verwalten), um das Kundenportal von Stripe zu öffnen. Dort kannst du kündigen. Dein Abo läuft bis zum Ende des aktuellen Abrechnungszeitraums weiter.",
        },
        switchPlans: {
          q: "Kann ich zwischen Creator und Team wechseln?",
          a: "Ja, im Stripe-Portal unter Settings → Subscription (Abo). Ein Upgrade gilt sofort und wird anteilig berechnet. Ein Downgrade gilt ab dem nächsten Abrechnungszeitraum. Creator ist ein Tarif für eine Person, du kannst dort niemanden einladen. Entferne deshalb vor dem Downgrade deine Teammitglieder unter Settings → Team.",
        },
      },
    },
    account: {
      category: "Account",
      items: {
        teamMembers: {
          q: "Wie füge ich Teammitglieder hinzu?",
          a: "Teammitglieder gibt es nur im Team-Tarif. Geh zu Settings → Team und gib die E-Mail-Adresse der Person ein, die du einladen willst. Die Einladung bleibt offen, bis die Person sich mit dieser E-Mail-Adresse einloggt und sie annimmt. Neue Leute starten als Member (Mitglied): Damit können sie posten und planen, aber weder Accounts noch Abrechnung verwalten. Danach kannst du sie zu Admin hochstufen, dann können sie auch Accounts verbinden und trennen.",
        },
        deleteAccount: {
          q: "Wie lösche ich meinen Account?",
          a: "Geh zu Settings → Danger Zone (Gefahrenbereich) und klick auf „Delete“ (löschen). Zur Bestätigung musst du „DELETE MY ACCOUNT“ eintippen. Damit werden dein Account, alle Uploads, geplanten Posts, verbundenen Accounts und Teamdaten dauerhaft gelöscht. Das lässt sich nicht rückgängig machen.",
        },
        dataStored: {
          q: "Wo werden meine Daten gespeichert?",
          a: "Videodateien liegen im Supabase Storage, der auf AWS läuft. Die Originaldatei wird automatisch gelöscht, sobald alle geplanten Posts zu diesem Upload veröffentlicht sind. Die Datei eines fehlgeschlagenen Posts kann entfernt werden, wenn seit dem geplanten Zeitpunkt etwa 30 Tage vergangen sind. Account-Metadaten und der Verlauf deiner Posts bleiben in unserer Datenbank, bis du deinen Account löschst.",
        },
      },
    },
  },
  articles: {
    bestTimes: {
      title: "Die besten Zeiten zum Posten auf jeder Plattform (2026)",
      excerpt:
        "Wo du laut zwei Studien von 2026 auf allen acht Plattformen anfangen kannst und wie du deine beste Zeit findest.",
      readTime: "4 Min. Lesezeit",
      content: `Die eine beste Zeit für alle gibt es nicht. Hier sind die Top-Zeiten aus zwei Studien von 2026, von Sprout Social und Buffer. Beide meinen die Ortszeit. Probier sie zuerst aus und schau dann auf deiner Seite Analytics (Statistiken), was bei dir funktioniert:

**TikTok:** Sprout Social nennt Dienstag, 14–18 Uhr, und Mittwoch, 13–20 Uhr. Buffer nennt Sonntag um 9 Uhr, danach Montag um 13 Uhr.

**Instagram:** Sprout Social nennt Dienstag, 13–19 Uhr, und Mittwoch, 12–21 Uhr. Buffer nennt Donnerstag um 9 Uhr.

**YouTube:** Buffer nennt Sonntag um 10 Uhr für lange Videos und Freitag um 16 Uhr für Shorts. YouTube selbst schreibt, dass die Uhrzeit langfristig keinen bekannten Einfluss auf die Leistung eines Videos hat.

**Facebook:** Sprout Social nennt Dienstag und Mittwoch, 12–20 Uhr. Buffer nennt Donnerstag um 9 Uhr.

**LinkedIn:** Sprout Social nennt Dienstag, 11–17 Uhr, und Mittwoch, 11–16 Uhr. Buffer nennt Mittwoch und Freitag um 16 Uhr.

**X:** Sprout Social nennt Dienstag bis Donnerstag, 12–18 Uhr. Buffer nennt Dienstag um 9 Uhr.

**Pinterest:** Sprout Social nennt Dienstag, 10–13 Uhr, und Mittwoch, 8–13 Uhr. Buffer hat Pinterest nicht untersucht.

**Bluesky:** Buffer nennt Samstag um 17 Uhr, danach Samstag um 18 Uhr. Sprout Social hat Bluesky nicht untersucht.

**Warum sie sich widersprechen:** Jede Firma wertet die Beiträge ihrer eigenen Kunden aus und misst auf ihre eigene Art. Das sind Durchschnittswerte, kein Versprechen.

**So findest du deine Zeit:** Such dir pro Plattform eine Uhrzeit aus und bleib ein paar Wochen dabei. Probier dann eine andere und vergleiche ähnliche Videos. Die Queue (Warteschlange) von Clip Dash hält deine Zeiten fest, du musst zum Posten also nicht online sein.

**Quellen (gelesen im Dezember 2026):** sproutsocial.com/insights/best-times-to-post-on-social-media, buffer.com/resources/best-time-to-post-social-media, buffer.com/resources/best-time-to-post-on-bluesky, support.google.com/youtube/answer/141805`,
    },
    repurpose: {
      title: "Ein Video auf 8 Plattformen nutzen, ohne Qualität zu verlieren",
      excerpt:
        "So passt du einen einzigen Dreh mit wenig Schnittaufwand an YouTube, TikTok, Instagram Reels, Facebook, LinkedIn, Bluesky und X an.",
      readTime: "5 Min. Lesezeit",
      content: `Der häufigste Fehler unter Creatorn: dasselbe Video in sechs verschiedenen Versionen neu zu drehen. Es geht auch cleverer.

**Starte im Querformat (16:9) für YouTube.** Dreh deinen Hauptinhalt quer, in 1080p oder 4K. Das wird dein Upload für YouTube.

**Schneide für vertikale Plattformen auf 9:16 zu.** TikTok, Instagram Reels und Facebook Reels wollen Hochformat. Exportiere aus deinem Schnittprogramm einen Ausschnitt in 1080×1920. Die meisten aktuellen Kameras und Handys nehmen so hoch aufgelöst auf, dass auch ein Ausschnitt sauber aussieht.

**Bleib auf Bluesky unter 300 MB und 10 Minuten.** Das ist die Grenze von Bluesky selbst, und die meisten Clips liegen weit darunter.

**Passe die Beschreibung an den Ton der Plattform an.** Auf TikTok funktionieren lockere Texte, die mit einem Hook anfangen. Auf LinkedIn kommt ein professioneller Ton an. Instagram liegt dazwischen. In Clip Dash schreibst du einmal und passt die Beschreibung pro Plattform an, ohne das Video neu hochzuladen.

**Einmal hochladen, in Clip Dash anpassen.** Lade dein Video in Clip Dash hoch, öffne dann die Einstellungen jeder Plattform und füge die passende Beschreibung ein. Ein Upload, sechs maßgeschneiderte Posts, alles geplant.

So wird aus einem Dreh von 2 Stunden Content, der die ganze Woche auf allen acht Plattformen läuft.`,
    },
    batching: {
      title: "Content-Batching: Plane an einem Nachmittag Posts für einen Monat",
      excerpt:
        "Der Leitfaden für Creator: So füllst du deinen Content-Kalender im Voraus und lässt keinen Posting-Tag mehr aus.",
      readTime: "6 Min. Lesezeit",
      content: `Content-Batching heißt: Du produzierst und planst viele Inhalte in einer konzentrierten Session, statt jeden Tag neu anzufangen.

**Der Ablauf:**
1. Halte dir an einem Sonntagnachmittag 3–4 Stunden frei.
2. Dreh 8–12 kurze Clips am Stück. Bau dein Set einmal auf und wechsle zwischen den Takes den Kamerawinkel.
3. Mach einen einfachen Schnitt: Cuts, Untertitel, vielleicht etwas Musik. Halt dich nicht lange damit auf.
4. Lade alle Videos in Clip Dash hoch.
5. Lass die Queue (Warteschlange) jedes Video automatisch auf deine nächsten freien Termine verteilen.
6. Schreib die Beschreibungen für alle Videos in einem Rutsch, solange du im „Schreibmodus“ bist.

**Das Ergebnis:** Content für mehr als 30 Tage auf 8 Plattformen, komplett automatisiert. Du bist regelmäßig online präsent, ohne unter der Woche an Social Media zu denken.

**Tipps für bessere Batching-Sessions:**
- Dreh zwischen den Takes B-Roll, dann hast du ohne Mehraufwand Abwechslung.
- Pack ähnliche Themen zusammen, so bleibst du im Flow.
- Erstell Vorlagen für wiederkehrende Serien (z. B. „Tipp der Woche #X“), dann schreibst du nur noch den Teil, der sich ändert.
- Leg deinen besten Content an den Monatsanfang, solange du viel Energie hast.

Beim Batching musst du nicht mehr jeden Tag entscheiden, was du postest. So fällt es leichter, dranzubleiben.`,
    },
    videoSpecs: {
      title: "Kurzvideo-Formate im Überblick: Das verlangt jede Plattform",
      excerpt:
        "Auflösung, Seitenverhältnis, Dateigröße und maximale Länge für TikTok, Instagram Reels, YouTube Shorts, Facebook Reels, LinkedIn und Bluesky.",
      readTime: "3 Min. Lesezeit",
      content: `Kurzübersicht für jede Plattform, die Clip Dash unterstützt:

| Plattform | Auflösung | Seitenverhältnis | Max. Dateigröße | Max. Länge | Empfohlen |
|----------|------------|--------------|---------------|------------|-------------|
| TikTok | 1080×1920 | 9:16 | 4 GB | Je nach Account | 15–60 Sek. |
| Instagram Reels | 1080×1920 | 9:16 | 300 MB | 15 Min. | 15–30 Sek. |
| YouTube Shorts | 1080×1920 | 9:16 | 256 GB | 3 Min. | Unter 60 Sek. |
| Facebook Reels | 1080×1920 | 9:16 | 10 GB | 90 Sek. | 15–60 Sek. |
| LinkedIn | 1080×1920 oder 1920×1080 | 9:16 oder 16:9 | 5 GB | 15 Min. | Unter 3 Min. |
| Bluesky | 1080×1920 | 9:16 | 300 MB | 10 Min. | Unter 60 Sek. |

**Format:** MP4 mit dem Videocodec H.264 und AAC-Audio funktioniert auf jeder Plattform. Verzichte auf HEVC/H.265, wenn dein Video überall laufen soll.

**Hinweis zu Bluesky:** Bevor ein Account Videos posten kann, muss seine E-Mail-Adresse bestätigt sein. Außerdem begrenzt Bluesky, wie viele Videos ein Account pro Tag posten darf.

**YouTube Shorts:** Vertikale oder quadratische Videos bis 3 Minuten Länge gelten als Shorts.`,
    },
    tiktokViews: {
      title: "Warum deine TikTok-Aufrufe eingebrochen sind (und was hilft)",
      excerpt:
        "Was sich 2026 am TikTok-Algorithmus geändert hat und was die erfolgreichsten Creator anders machen.",
      readTime: "5 Min. Lesezeit",
      content: `Der Algorithmus hinter der „Für dich“-Seite (FYP) von TikTok hat sich deutlich verändert. Darauf kommt es 2026 an, wenn du entdeckt werden willst:

**Completion Rate > Anzahl der Likes.** TikTok gewichtet jetzt stärker, wie viele Leute ein Video bis zum Ende ansehen (Completion Rate) und wie oft sie es noch einmal abspielen. Reine Likes zählen weniger. Ein Video, das 1.000 Leute zweimal ansehen, schlägt eins, das 10.000 Leute nach 2 Sekunden wegwischen.

**Ein Hook in den ersten 2 Sekunden ist Pflicht.** Du hast genau eine Chance, die Leute beim Scrollen zu stoppen. Steig mit Bewegung ein, mit einer Frage, einem starken Bild oder einer Aussage, die nach einer Antwort verlangt. Fang nicht mit einer Titeltafel oder einem langsamen Zoom an.

**Suchbegriffe in der Beschreibung beeinflussen die Verbreitung.** Über die Suche von TikTok werden inzwischen sehr viele Videos entdeckt. Mit passenden Suchbegriffen in der Beschreibung (nicht nur Hashtags) erhöhst du deine Chance, in den Suchergebnissen aufzutauchen.

**Regelmäßigkeit schlägt die Jagd nach dem viralen Hit.** 3–5 Posts pro Woche über drei Monate bringen mehr als hochwertige Posts, die nur ab und zu kommen. Der Algorithmus belohnt Accounts, die für ihn berechenbar sind.

**Poste keine Videos mit Wasserzeichen neu.** Die Systeme von TikTok erkennen Wasserzeichen anderer Plattformen und zeigen solche Videos seltener auf der „Für dich“-Seite. Lade deine Videos immer direkt hoch. Genau das macht Clip Dash: Beim Posten auf TikTok wird die Originaldatei direkt über die Content Posting API hochgeladen, mit sauberen Metadaten.

**Was hilft, wenn deine Aufrufe eingebrochen sind:** Poste 30 Tage lang regelmäßig, konzentrier dich auf Hooks und achte in deinen Statistiken auf die Completion Rate. Optimiere darauf, nicht auf Likes.`,
    },
    burnout: {
      title: "Auf mehreren Plattformen wachsen, ohne auszubrennen",
      excerpt:
        "Eine Strategie, die du durchhältst: mehr Reichweite auf mehreren Plattformen, ohne den ganzen Tag auf Social Media zu verbringen.",
      readTime: "5 Min. Lesezeit",
      content: `**Der Fehler:** Du behandelst jede Plattform wie einen eigenen Vollzeitjob, schreibst überall eigene Inhalte, postest von Hand und wertest alles einzeln aus.

**Die Lösung:** ein zentraler Inhalt, der an alle Plattformen verteilt wird (Hub and Spoke).

**So funktioniert’s:**
1. Erstell pro Woche einen „Pillar“-Inhalt: ein gut produziertes kurzes Video, ein Tutorial, eine Geschichte.
2. Lade ihn einmal in Clip Dash hoch.
3. Lass Clip Dash ihn gleichzeitig auf allen 8 Plattformen verteilen.
4. Nutz deine „Social-Media-Zeit“, um nur auf deinen 1–2 wichtigsten Plattformen mit Leuten zu interagieren.

**Warum das funktioniert:** Dein Publikum entdeckt dich auf jeder Plattform organisch. Du musst nicht von Hand auf TikTok UND Instagram UND YouTube UND LinkedIn posten. Das Verteilen läuft automatisch, deine Energie geht in die Community.

**So findest du deine wichtigsten Plattformen:** Schau nach 30 Tagen auf die Seite Analytics (Statistiken) in Clip Dash. Welche Plattformen bringen echte Interaktion (Kommentare, Wiedergabezeit), und welche nur Aufrufe, die gut aussehen? Konzentrier dich bei der Interaktion auf diese 1–2 Plattformen und lass den Rest auf Autopilot laufen.

**Anzeichen, dass dich dein Content auslaugt:**
- Dir graut vor den Tagen, an denen du hochladen musst
- Du postest unregelmäßig, „weil du keine Zeit hast“
- Du steckst mehr Zeit in die Organisation als in deine Inhalte

Clip Dash wurde genau dafür gebaut, dir diese Organisation abzunehmen. Wenn du immer noch stundenlang von Hand postest, arbeitest du gegen das Tool. Richte deine Queue (Warteschlange) ein, produziere auf Vorrat und hol dir deine kreative Energie zurück.`,
    },
  },
};
