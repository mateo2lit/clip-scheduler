import type { HomeMessages } from "../en/home";

export const home: HomeMessages = {
  hero: {
    badge: "Für Video-Creator, nicht für Marken",
    titleLead: "Einmal hochladen.",
    titleAccent: "Überall posten.",
    subtitle:
      "Nie wieder in 8 Apps einloggen, um dasselbe Video zu posten. Lade es einmal hoch oder nimm den Link zu einem Clip von Twitch/Kick, und es erscheint automatisch auf YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X und Pinterest.",
    tryFree: "3 Mal kostenlos posten →",
    howItWorks: "So funktioniert’s",
    platformsLabel: "Unterstützte Plattformen",
    screenshotAlt: "Planungsansicht von Clip Dash: Plattformen, Accounts und Vorschau auf einen Blick",
  },
  workflow: {
    badge: "Workflow",
    titleLead: "Gemacht für",
    titleAccent: "deinen ganzen Workflow",
    subtitle: "Ein Tool für deinen gesamten Content, von Anfang bis Ende.",
    features: {
      publishing: {
        category: "Veröffentlichen",
        title: "8 Plattformen, ein Workflow",
        desc: "Veröffentliche mit einem einzigen Upload automatisch auf YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X und Pinterest.",
      },
      clipImports: {
        category: "Clip-Import",
        title: "Clips von Twitch und Kick per Link importieren",
        desc: "Füge den Link zu einem Clip von Twitch oder Kick ein und plane ihn für mehrere Plattformen, ohne ihn herunterzuladen und neu hochzuladen.",
      },
      accounts: {
        category: "Accounts verwalten",
        title: "Mehrere Accounts pro Plattform",
        desc: "Verbinde mehrere YouTube-Kanäle, TikTok-Accounts oder Instagram-Profile und poste auf allen gleichzeitig (X erlaubt einen Account pro Post).",
      },
      tags: {
        category: "KI-Unterstützung",
        title: "Hashtag-Vorschläge per KI",
        desc: "Du bekommst Hashtags, die zum Inhalt deines Clips passen. Grundlage sind Standbilder aus dem Video und deine eigenen Worte.",
      },
      comments: {
        category: "Community",
        title: "Ein Postfach für alle Kommentare",
        desc: "Lies und beantworte Kommentare von YouTube, Instagram, Facebook und Bluesky an einem Ort, damit dir keiner entgeht.",
      },
      queue: {
        category: "Automatisierung",
        title: "Automatisch planen mit smarter Queue",
        desc: "Leg feste Zeiten für jeden Wochentag fest. Füge einen Upload zur Queue (Warteschlange) hinzu, und Clip Dash plant ihn automatisch für deinen nächsten freien Termin ein.",
      },
    },
  },
  howItWorks: {
    title: "So funktioniert’s",
    subtitle: "Einmal hochladen, Plattformen auswählen, und Clip Dash postet für dich.",
    steps: {
      upload: {
        title: "Hochladen oder importieren",
        desc: "Zieh deine Videodatei hinein oder füge den Link zu einem Clip von Twitch/Kick ein. Titel, Beschreibung, Hashtags und Thumbnail ergänzt du gleich an derselben Stelle.",
      },
      pick: {
        title: "Plattformen und Accounts wählen",
        desc: "Wähle aus, auf welchen Plattformen du posten willst. Hast du mehrere YouTube-Kanäle oder TikTok-Accounts, bestimmst du, auf welchen das Video erscheint, oder du nimmst alle auf einmal.",
      },
      schedule: {
        title: "Planen und zurücklehnen",
        desc: "Uhrzeit wählen, planen, fertig. Kein erneutes Hochladen, kein erneutes Einloggen. Clip Dash postet automatisch, und Kommentare von YouTube, Instagram, Facebook und Bluesky landen in einem Postfach.",
      },
    },
  },
  calendar: {
    titleLine1: "Dein kompletter Content-Kalender",
    titleLine2: "für alle Plattformen.",
    subtitle:
      "Alle geplanten Posts auf YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X und Pinterest, in einer einzigen Ansicht.",
    screenshotAlt: "Content-Kalender von Clip Dash mit einem ganzen Monat geplanter Posts auf allen Plattformen",
  },
  linkInBio: {
    badge: "Kostenlos dabei · Ohne Aufpreis",
    titleLead: "Deine Link-in-Bio-Seite,",
    titleAccent: "in jedem Tarif kostenlos.",
    subtitle:
      "Die meisten Creator zahlen getrennt für ein Link-in-Bio-Tool und ein Planungstool. Bei Clip Dash ist die Link-Seite im Abo kostenlos dabei. Und weil Clip Dash schon weiß, was du veröffentlicht hast, füllt sie sich von selbst.",
    points: {
      handle: "Eine aufgeräumte Seite auf clipdash.org mit deinem eigenen Handle, eingerichtet in etwa einer Minute.",
      latestVideos: "Deine neuesten Videos erscheinen automatisch, direkt aus den Posts, die du schon geplant hast.",
      links: "Bis zu 50 Links, jeder mit eigenem Klickzähler. So siehst du, was dein Publikum antippt.",
      design: "Eigenes Profilbild, eigene Bio und Akzentfarbe, dazu ein helles oder dunkles Design.",
    },
    claimPage: "Sichere dir deine Seite, in jedem Tarif gratis",
    example: {
      handle: "@deinname",
      bio: "Clips, Videos und alles andere",
      links: {
        latestUpload: "Neuestes Video",
        stream: "Twitch-Stream",
        merch: "Merch-Shop",
      },
      recentContent: "Neueste Inhalte",
    },
  },
  timeSavings: {
    badge: "Die Rechnung ist einfach",
    titleLead: "Verschwende keine Zeit mehr",
    titleAccent: "mit dem Verteilen deiner Videos.",
    problem:
      "Einen Clip in acht Apps zu posten heißt: acht Logins, acht Uploads und acht umgeschriebene Beschreibungen. Diese Zeit gehört in deinen Content, nicht in die Verwaltung.",
    solution: "Mit Clip Dash lädst du dein Video einmal hoch, planst es einmal, und es erscheint auf allen Plattformen, die du ausgewählt hast.",
    // `before` and `after` are shown very large in a narrow column: keep them short.
    stats: {
      uploads: { before: "8 Uploads", after: "1 Upload", label: "und dein Video ist auf allen Plattformen", sub: "pro Video" },
      logins: { before: "8 Logins", after: "1 Login", label: "sobald deine Accounts verbunden sind", sub: "jedes Mal" },
      captions: {
        before: "1 Text",
        after: "8 Texte",
        label: "jede Plattform bekommt ihre eigene Beschreibung und eigene Einstellungen",
        sub: "aus demselben Upload",
      },
      platforms: {
        before: "1–2 Plattformen",
        after: "Alle 8",
        label: "Plattformen mit einem Upload erreicht",
        sub: "YouTube, TikTok, IG, FB, LinkedIn, Bluesky, X und Pinterest",
      },
    },
  },
  pricing: {
    badge: "Preise",
    titleLead: "Faire Preise für",
    titleAccent: "Creator",
    subtitle: "Spar ab sofort Zeit mit Clip Dash.",
    monthly: "Monatlich",
    yearly: "Jährlich",
    yearlyDiscount: "Spare {percent} %",
    perks: {
      trial: "7 Tage kostenlos",
      cancel: "Jederzeit kündbar",
      unlimited: "Unbegrenzt planen in beiden Tarifen",
    },
    currencyNote: "Preise in US-Dollar (USD).",
    perMonth: "/Monat",
    billedMonthly: "Monatliche Abrechnung",
    billedYearly: "{price} jährlich abgerechnet · Spare {savings}",
    startMonthly: "7 Tage gratis, dann {price}/Monat",
    startYearly: "7 Tage gratis, dann {price}/Jahr",
    included: "Enthalten",
    bestValue: "Mehr fürs Geld",
    aiClips: "AI Clips",
    plans: {
      creator: {
        audience: "Für Solo-Creator",
        name: "Creator",
        desc: "Ideal, wenn du deine eigenen Videos postest und Planung, Kommentare und Statistiken in einem übersichtlichen Tool haben willst.",
        features: {
          uploads: "Unbegrenzt viele Uploads und geplante Posts",
          storage: "25 GB aktiver Speicherplatz für Videos",
          platforms: "Alle 8 unterstützten Plattformen",
          accounts: "Mehrere Accounts pro Plattform",
          tags: "Hashtag-Vorschläge per KI",
          comments: "Ein Postfach für alle Kommentare",
          analytics: "Dashboard mit Statistiken",
          linkInBio: "Kostenlose Link-in-Bio-Seite",
        },
      },
      team: {
        audience: "Für Cutter, Marken und Teams",
        name: "Team",
        desc: "Für gemeinsames Arbeiten, wenn mehr als eine Person Zugriff auf Uploads, Planung, Kommentare und AI Clips braucht.",
        features: {
          everything: "Alles aus Creator, mit 50 GB aktivem Speicherplatz für Videos",
          aiClips: "{aiClips}: macht aus langen Videos automatisch kurze Clips",
          members: "Bis zu 5 Teammitglieder",
          connections: "Gemeinsam verbundene Accounts und gemeinsame Planung",
          roles: "Rechte nach Rolle (Owner, Admin, Mitglied)",
          library: "Gemeinsame Videobibliothek und gemeinsames Kommentar-Postfach",
          support: "Priorisierter Support per E-Mail",
        },
      },
    },
  },
  supportedPlatforms: {
    title: "Unterstützte Plattformen",
    subtitle: "Poste mit einem einzigen Upload auf allen 8 Plattformen.",
  },
  faq: {
    title: "Häufige Fragen",
    subtitle: "Alles, was du vor dem Start wissen musst.",
    items: {
      whySwitch: {
        q: "Warum von Buffer oder Hootsuite wechseln?",
        a: "Clip Dash ist speziell für Video-Creator gemacht. Du lädst ein Video einmal hoch und legst die Optionen für jede Plattform fest, zum Beispiel die Privatsphäre auf TikTok, Reels oder Stories auf Instagram und die Sichtbarkeit auf YouTube. Dazu bekommst du Hashtag-Vorschläge per KI und wählst pro Plattform zwischen mehreren verbundenen Accounts.",
      },
      platforms: {
        q: "Welche Plattformen unterstützt ihr?",
        a: "YouTube, TikTok, Instagram (Reels und Stories), Facebook, LinkedIn, Bluesky, X (Twitter) und Pinterest (Video-Pins auf jeder deiner Pinnwände). Verbinde pro Plattform so viele Accounts, wie du willst, und poste mit einem Upload auf allen. X ist die Ausnahme: Dort ist laut den Regeln ein X-Account pro Post erlaubt.",
      },
      clipImports: {
        q: "Kann ich Clips von Twitch oder Kick importieren?",
        a: "Ja. Füge auf der Seite Uploads den Link zu einem Clip von Twitch oder Kick ein. Clip Dash importiert ihn in deine Bibliothek, und du kannst ihn auf allen verbundenen Plattformen posten.",
      },
      linkInBio: {
        q: "Ist die Link-in-Bio-Seite wirklich kostenlos?",
        a: "Ja. In jedem Abo von Clip Dash ist sie ohne Aufpreis enthalten, im Creator-Tarif und im Team-Tarif. Du bekommst eine Seite mit deinem eigenen Handle, bis zu 50 Links, einem Klickzähler für jeden Link, eigenem Profilbild, eigener Bio, eigener Akzentfarbe und hellem oder dunklem Design. Der Bereich Recent Content (neueste Inhalte) füllt sich automatisch mit den Videos, die du schon über Clip Dash veröffentlicht hast. So bleibt die Seite aktuell, ohne dass du etwas tun musst.",
      },
      accountsPerPlatform: {
        q: "Wie viele Accounts kann ich pro Plattform verbinden?",
        a: "Unbegrenzt viele. Verbinde mehrere YouTube-Kanäle, TikTok-Accounts, Instagram-Profile und mehr. Beim Planen wählst du, auf welchen Accounts du postest, auch auf allen gleichzeitig mit einem einzigen Upload. X erlaubt einen Account pro Post.",
      },
      contentTypes: {
        q: "Welche Inhalte kann ich posten?",
        a: "Videos: YouTube-Videos und Shorts, TikTok-Videos, Instagram Reels (bis zu 15 Min. / 300 MB) und Stories (bis zu 60 Sekunden), Facebook-Videos, LinkedIn-Videos, Bluesky-Videos (bis zu 10 Min. / 300 MB), Videos auf X und Video-Pins auf Pinterest. Jede Plattform hat eigene Grenzen für Größe und Länge, und deine Dateien zählen auch zum Speicherplatz deines Tarifs. Importierte Clips von Twitch und Kick dürfen bis zu 2 GB groß sein.",
      },
      storage: {
        q: "Wie viel Speicherplatz bekomme ich?",
        a: "25 GB aktiven Speicherplatz bei Creator und 50 GB bei Team. Mit den 3 Gratis-Posts hast du 5 GB. Sobald ein Video auf allen ausgewählten Plattformen gepostet ist, wird es automatisch aus unserem Speicher gelöscht, und der Platz ist wieder frei. Videos aus fehlgeschlagenen Posts können entfernt werden, wenn seit dem geplanten Zeitpunkt etwa 30 Tage vergangen sind. Entwürfe bleiben, bis du sie löschst, und zählen so lange zu deinem Speicherplatz.",
      },
      reach: {
        q: "Bekommen meine Posts über diese App weniger Reichweite?",
        a: "Nein. Clip Dash veröffentlicht über die offizielle API jeder Plattform, genau wie andere Planungstools. Uns ist nicht bekannt, dass so veröffentlichte Posts weniger Reichweite bekommen.",
      },
      passwords: {
        q: "Muss ich meine Social-Media-Passwörter weitergeben?",
        a: "Nie. Du loggst dich direkt bei der jeweiligen Plattform ein (OAuth), und wir bekommen nur ein Zugriffstoken. Bei Bluesky läuft es anders: Dort erstellst du ein App-Passwort (App Password), das wir einmal zum Einloggen verwenden und nicht speichern. Gib nie dein Hauptpasswort von Bluesky ein.",
      },
      postLimit: {
        q: "Wie viele Posts kann ich pro Monat planen?",
        a: "Unbegrenzt viele, in beiden Tarifen. Es gibt keine Obergrenze.",
      },
      multipleAccounts: {
        q: "Kann ich auf mehreren Accounts gleichzeitig posten?",
        a: "Ja. Wenn du zwei YouTube-Kanäle verbunden hast, kannst du beim Planen beide anhaken, und Clip Dash postet dasselbe Video automatisch auf beiden. X ist die Ausnahme, mit einem Account pro Post.",
      },
      trialCard: {
        q: "Brauche ich für die kostenlose Testphase eine Kreditkarte?",
        a: "Pro Arbeitsbereich kannst du 3 Mal gratis posten, ohne Karte. Ein Video oder ein Text auf mehreren Plattformen gleichzeitig zählt einmal. Fehlgeschlagene Posts zählen nicht. Für AI Clips und Links auf X brauchst du ein Abo. Wenn du die Testphase von 7 Tagen startest, wirst du beim Checkout nach einer Karte gefragt. Abgebucht wird erst, wenn die Testphase endet, und bis dahin kannst du kündigen.",
      },
      cancel: {
        q: "Kann ich jederzeit kündigen?",
        a: "Ja. Unter Settings → Subscription (Abo) kannst du jederzeit kündigen. Du behältst den Zugang bis zum Ende deines laufenden Abrechnungszeitraums.",
      },
      refund: {
        q: "Kann ich mein Geld zurückbekommen?",
        a: "Erstattungen sind in Abschnitt 10 unserer Nutzungsbedingungen geregelt (clipdash.org/terms). Wenn dir eine Abbuchung falsch vorkommt, schreib an {email}, und wir sehen uns das an.",
      },
      otherQuestion: {
        q: "Ich habe eine andere Frage",
        a: "Schreib uns an {email}. Wir melden uns innerhalb eines Werktags bei dir.",
      },
    },
  },
  finalCta: {
    title: "Schluss mit Posten von Hand. Zeit zu wachsen.",
    subtitle:
      "Pro Arbeitsbereich kannst du 3 Mal gratis posten, ohne Karte. Für den Start der Testphase brauchst du eine Karte, abgebucht wird erst, wenn sie endet. Jederzeit kündbar.",
    startTrial: "3 Mal kostenlos posten →",
  },
};
