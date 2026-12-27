import type { PlatformsMessages } from "../en/platforms";

export const platforms: PlatformsMessages = {
  list: {
    meta: {
      title: "Unterstützte Plattformen",
      description: "Plane ein Video mit einem einzigen Upload für YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X und Pinterest.",
    },
    title: "Mit einem Upload Videos für acht Plattformen planen",
    subtitle:
      "Clip Dash postet dein Video auf den Accounts, die du schon hast. Einmal hochladen, Optionen für jede Plattform einstellen, Uhrzeit wählen.",
    learnMore: "Mehr erfahren",
  },
  detail: {
    meta: {
      title: "Videos auf {platform} planen",
      description: "Lade ein Video einmal hoch und plane es mit Clip Dash für {platform} und sieben weitere Plattformen.",
    },
    allPlatforms: "Alle Plattformen",
    title: "Videos auf {platform} planen mit Clip Dash",
    subtitle:
      "Lade ein Video einmal hoch, wähle eine Uhrzeit, und Clip Dash postet es auf deinem Account bei {platform}. Derselbe Upload kann auch auf deinen anderen Plattformen erscheinen.",
    seePricing: "Preise ansehen",
    separateService:
      "Du registrierst dich hier bei Clip Dash, einem eigenständigen Dienst, der nicht von {platform} betrieben wird. Du verbindest den Account bei {platform}, den du schon hast.",
    howItWorks: {
      title: "So funktioniert’s",
      steps: {
        connect: "Verbinde deinen Account bei {platform} mit Clip Dash.",
        upload: "Lade ein Video hoch oder füge den Link zu einem Clip von Twitch oder Kick ein.",
        schedule:
          "Stell die Optionen für {platform} ein (siehe unten), wähle eine Uhrzeit und plane den Post. Clip Dash postet für dich, auch wenn du offline bist.",
      },
    },
    optionsTitle: "Optionen für {platform} in Clip Dash",
    noteLabel: "Hinweis:",
    ready: {
      title: "Bereit, deinen ersten Post zu planen?",
      text: "Verbinde deinen Account bei {platform} in den Settings (Einstellungen) und leg mit dem Planen los.",
    },
    noAccount: "Noch keinen Account bei {platform}? Den erstellst du direkt bei {platform}, nicht hier: {link}",
    openPlatform: "{platform} öffnen",
  },
  items: {
    youtube: {
      name: "YouTube",
      tagline: "Videos und Shorts",
      description: "Plane Videos und Shorts für deinen YouTube-Kanal und veröffentliche sie automatisch. Sichtbarkeit, Kategorie, Kommentare und Thumbnail bestimmst du selbst.",
      features: {
        privacy: { label: "Sichtbarkeit", detail: "Wähle für jeden Upload Öffentlich, Nicht gelistet oder Privat." },
        thumbnail: { label: "Thumbnail", detail: "Lade ein eigenes Thumbnail hoch (1280×720 empfohlen), das die automatisch erstellte Vorschau ersetzt." },
        category: { label: "Kategorie", detail: "Wähle aus allen 14 YouTube-Kategorien, darunter Gaming, Bildung, Unterhaltung und mehr." },
        notifySubscribers: { label: "Abonnenten benachrichtigen", detail: "Bestimme, ob deine Abonnenten eine Benachrichtigung bekommen, wenn das Video online geht." },
        comments: { label: "Kommentare zulassen", detail: "Schalte die Kommentare unter dem Video ein oder aus." },
        embedding: { label: "Einbetten zulassen", detail: "Bestimme, ob andere Websites dein Video einbetten dürfen." },
        madeForKids: { label: "Speziell für Kinder", detail: "Kennzeichne Videos für Kinder nach den COPPA-Vorgaben von YouTube." },
        statistics: { label: "Öffentliche Statistiken", detail: "Wähle, ob die erweiterten Statistiken des Videos öffentlich sind. Likes und Aufrufe zeigt YouTube trotzdem an." },
      },
      note: null,
    },
    tiktok: {
      name: "TikTok",
      tagline: "Kurzvideos",
      description: "Veröffentliche Videos direkt auf deinem TikTok-Account, mit Optionen für Privatsphäre, Interaktionen und Werbekennzeichnung.",
      features: {
        privacy: { label: "Privatsphäre", detail: "Die Auswahl kommt direkt aus deinen Creator-Daten bei TikTok: Öffentlich, Freunde, Follower oder Privat (nur du)." },
        comments: { label: "Kommentare erlauben", detail: "Bestimme, ob der Post kommentiert werden darf." },
        duet: { label: "Duett erlauben", detail: "Schalte die Duett-Funktion für dieses Video ein oder aus." },
        stitch: { label: "Stitch erlauben", detail: "Schalte die Stitch-Funktion für dieses Video ein oder aus." },
        disclosure: { label: "Werbung kennzeichnen", detail: "Von TikTok bei Werbeinhalten vorgeschrieben. Zur Auswahl stehen Werbeinhalt (deine eigene Marke) und bezahlte Partnerschaft." },
        aiGenerated: { label: "KI-generierte Inhalte", detail: "Kennzeichne das Video als KI-generiert, wie es die Regeln von TikTok verlangen." },
        music: { label: "Bestätigung der Musiknutzung", detail: "Bestätige, dass du die Rechte an der Musik im Video hast. TikTok verlangt das." },
      },
      note: null,
    },
    instagram: {
      name: "Instagram",
      tagline: "Reels und Stories",
      description: "Poste Reels und Stories auf deinem Business- oder Creator-Account bei Instagram. Clip Dash kann unter deinen Reels den ersten Kommentar schreiben.",
      features: {
        postType: { label: "Art des Posts", detail: "Wähle zwischen Reel (normaler Videopost) und Story (verschwindet nach 24 Stunden)." },
        firstComment: { label: "Erster Kommentar", detail: "Schreib einen ersten Kommentar (ideal für Hashtags), und Clip Dash setzt ihn nach der Veröffentlichung unter dein Reel. Für Stories nicht verfügbar." },
        processing: { label: "Videoverarbeitung", detail: "Instagram verarbeitet das Video zuerst. Clip Dash prüft den Stand und veröffentlicht den Post, sobald alles bereit ist." },
      },
      note: "Unterstützt werden nur Business- und Creator-Accounts bei Instagram. Persönliche Accounts können die Content Publishing API nicht nutzen. Du kannst die Art deines Accounts in der Instagram-App kostenlos ändern: Einstellungen → Konto → Zu professionellem Konto wechseln.",
    },
    facebook: {
      name: "Facebook",
      tagline: "Videos auf Seiten",
      description: "Poste Videos auf deiner verbundenen Facebook-Seite, mit Titel, Beschreibung und Thumbnail.",
      features: {
        page: { label: "Posten auf Seiten", detail: "Videos erscheinen auf deiner Facebook-Seite (nicht auf deinem persönlichen Profil)." },
        titleDescription: { label: "Titel und Beschreibung", detail: "Der allgemeine Titel und die allgemeine Beschreibung werden auf Facebook als Titel und Beschreibung des Videos übernommen." },
        thumbnail: { label: "Thumbnail", detail: "Lade ein eigenes Thumbnail hoch, das vor dem Abspielen zu sehen ist." },
      },
      note: null,
    },
    linkedin: {
      name: "LinkedIn",
      tagline: "Business-Videos",
      description: "Teile Videos auf deinem LinkedIn-Profil, mit Titel und Beschreibung als Begleittext für ein berufliches Publikum.",
      features: {
        videoPost: { label: "Videopost", detail: "Videos werden als native LinkedIn-Videoposts auf deinem persönlichen Profil hochgeladen." },
        commentary: { label: "Begleittext", detail: "Titel und Beschreibung des Posts erscheinen als Text zum Video." },
        thumbnail: { label: "Thumbnail", detail: "Zum Video kannst du ein eigenes Thumbnail hochladen." },
      },
      note: null,
    },
    bluesky: {
      name: "Bluesky",
      tagline: "Offen und dezentral",
      description: "Poste Videos mit eigenem Text auf Bluesky. Du verbindest dich mit einem App-Passwort, nie mit deinem Hauptpasswort.",
      features: {
        videoPosts: { label: "Videoposts", detail: "Videos werden über die API des AT Protocol als native Bluesky-Videos hochgeladen." },
        caption: { label: "Text", detail: "Die Beschreibung des Posts wird als Text auf Bluesky verwendet." },
        appPassword: { label: "App-Passwort", detail: "Bluesky nutzt App-Passwörter statt OAuth. Erstelle eins unter bsky.app → Settings (Einstellungen) → App Passwords (App-Passwörter). Dein Hauptpasswort wird nie gespeichert." },
        processing: { label: "Videoverarbeitung", detail: "Bluesky verarbeitet das Video zuerst. Clip Dash prüft den Stand und veröffentlicht den Post, sobald alles bereit ist." },
      },
      note: "Verbinde Bluesky mit deinem Handle (z. B. deinname.bsky.social) und einem App-Passwort (App Password), das du in den Einstellungen von Bluesky erstellst. Das normale Passwort deines Accounts wird nicht akzeptiert.",
    },
    x: {
      name: "X (Twitter)",
      tagline: "Videoposts",
      description: "Poste Videos mit eigenem Text auf X und bestimme, wer antworten darf.",
      features: {
        videoUpload: { label: "Video-Upload", detail: "Das Video wird an deinen Post auf X angehängt. X erlaubt einen X-Account pro Post." },
        caption: { label: "Text", detail: "Die Beschreibung des Posts wird als Text auf X verwendet (max. 280 Zeichen)." },
        replies: { label: "Wer antworten darf", detail: "Bestimme, wer auf den Post antworten darf: alle oder eine kleinere Gruppe, zum Beispiel die Accounts, denen du folgst." },
        signIn: { label: "Sicherer Login", detail: "Du erlaubst Clip Dash den Zugriff direkt bei X. Dein X-Passwort bekommen wir also nie zu sehen." },
      },
      note: null,
    },
    pinterest: {
      name: "Pinterest",
      tagline: "Video-Pins",
      description: "Veröffentliche Video-Pins auf der Pinterest-Pinnwand deiner Wahl, mit Titel, Beschreibung und Link.",
      features: {
        videoPin: { label: "Video-Pin", detail: "Videos werden über die Pinterest API v5 als native Video-Pins veröffentlicht." },
        board: { label: "Pinnwand auswählen", detail: "Wähle für jeden Pin eine Pinnwand aus deinem verbundenen Account." },
        titleDescription: { label: "Titel und Beschreibung", detail: "Der Titel des Posts wird zum Titel des Pins, die Beschreibung zur Beschreibung des Pins." },
        link: { label: "Ziel-Link", detail: "Füge einen Link hinzu, damit der Pin Besucher auf deine Website, deinen Kanal oder deine Link-in-Bio-Seite bringt." },
      },
      note: "Zum Veröffentlichen über die API verlangt Pinterest ein Unternehmenskonto (ein persönliches Konto kannst du kostenlos umwandeln).",
    },
  },
};
