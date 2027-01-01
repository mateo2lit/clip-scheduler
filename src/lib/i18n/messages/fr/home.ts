import type { HomeMessages } from "../en/home";

export const home: HomeMessages = {
  hero: {
    badge: "Pensé pour la création vidéo, pas pour les marques",
    titleLead: "Importez une fois.",
    titleAccent: "Publiez partout.",
    subtitle:
      "Arrêtez de vous connecter à 8 applis pour publier la même vidéo. Importez-la une fois, ou collez le lien d’un clip Twitch/Kick, et elle est publiée automatiquement sur YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X et Pinterest.",
    tryFree: "Publiez 3 fois gratuitement →",
    howItWorks: "Comment ça marche",
    platformsLabel: "Plateformes prises en charge",
    screenshotAlt: "Écran de programmation de Clip Dash : plateformes, comptes et aperçu réunis sur une seule page",
  },
  workflow: {
    badge: "Workflow",
    titleLead: "Conçu pour tout gérer,",
    titleAccent: "du début à la fin",
    subtitle: "Un seul outil pour toute votre production de contenu.",
    features: {
      publishing: {
        category: "Publication",
        title: "8 plateformes, un seul workflow",
        desc: "Publiez automatiquement sur YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X et Pinterest à partir d’une seule vidéo importée.",
      },
      clipImports: {
        category: "Import de clips",
        title: "Importez vos clips Twitch et Kick avec un lien",
        desc: "Collez le lien d’un clip Twitch ou Kick et programmez-le sur plusieurs plateformes, sans avoir à le télécharger ni à le réimporter.",
      },
      accounts: {
        category: "Gestion des comptes",
        title: "Plusieurs comptes par plateforme",
        desc: "Connectez plusieurs chaînes YouTube, comptes TikTok ou profils Instagram et publiez sur tous à la fois (X autorise un seul compte par publication).",
      },
      tags: {
        category: "Assistance IA",
        title: "Suggestions de hashtags par IA",
        desc: "Obtenez des hashtags qui correspondent vraiment au contenu de votre clip, à partir d’images de la vidéo et de vos propres mots.",
      },
      comments: {
        category: "Communauté",
        title: "Tous vos commentaires au même endroit",
        desc: "Lisez les commentaires de YouTube, Instagram, Facebook et Bluesky et répondez-y au même endroit, pour ne plus passer à côté d’un échange.",
      },
      queue: {
        category: "Automatisation",
        title: "File d’attente intelligente",
        desc: "Définissez des créneaux fixes pour chaque jour de la semaine. Ajoutez une vidéo importée à la file d’attente (Queue) et Clip Dash remplit automatiquement votre prochain créneau libre.",
      },
    },
  },
  howItWorks: {
    title: "Comment ça marche",
    subtitle: "Importez une fois, choisissez vos plateformes et Clip Dash publie pour vous.",
    steps: {
      upload: {
        title: "Importez un fichier ou un lien",
        desc: "Déposez votre fichier vidéo ou collez le lien d’un clip Twitch/Kick, puis ajoutez le titre, la description, les hashtags et la miniature au même endroit.",
      },
      pick: {
        title: "Choisissez plateformes et comptes",
        desc: "Sélectionnez les plateformes où publier. Si vous avez plusieurs chaînes YouTube ou comptes TikTok, choisissez lesquels utiliser, ou publiez sur tous à la fois.",
      },
      schedule: {
        title: "Programmez et passez à autre chose",
        desc: "Choisissez une heure, programmez, c’est tout. Rien à réimporter, pas besoin de vous reconnecter. Clip Dash publie automatiquement, et les commentaires de YouTube, Instagram, Facebook et Bluesky arrivent au même endroit.",
      },
    },
  },
  calendar: {
    titleLine1: "Tout votre calendrier de contenu,",
    titleLine2: "sur toutes les plateformes.",
    subtitle:
      "Toutes vos publications programmées sur YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X et Pinterest, visibles d’un seul coup d’œil.",
    screenshotAlt: "Calendrier de contenu de Clip Dash avec un mois complet de publications programmées sur toutes les plateformes",
  },
  linkInBio: {
    badge: "Inclus gratuitement · Sans supplément",
    titleLead: "Votre page lien en bio,",
    titleAccent: "gratuite avec chaque forfait.",
    subtitle:
      "La plupart des créateurs et créatrices paient séparément un outil de lien en bio et un outil de programmation. Avec Clip Dash, la page de liens est offerte avec votre abonnement. Et comme elle sait déjà ce que vous avez publié, elle se remplit toute seule.",
    points: {
      handle: "Une page clipdash.org soignée, à votre pseudo. Comptez environ une minute pour la configurer.",
      latestVideos: "Vos dernières vidéos s’affichent automatiquement, à partir des publications que vous avez déjà programmées.",
      links: "Jusqu’à 50 liens, chacun avec son compteur de clics, pour voir ce qui intéresse votre audience.",
      design: "Photo de profil, bio et couleur d’accent personnalisables, avec un thème clair ou sombre.",
    },
    claimPage: "Réserver ma page, gratuite avec tout forfait",
    example: {
      handle: "@votrepseudo",
      bio: "Clips, vidéos et tout le reste",
      links: {
        latestUpload: "Dernière vidéo",
        stream: "Stream Twitch",
        merch: "Boutique de merch",
      },
      recentContent: "Contenu récent",
    },
  },
  timeSavings: {
    badge: "Le calcul est simple",
    titleLead: "Ne perdez plus votre temps",
    titleAccent: "à diffuser vos vidéos.",
    problem:
      "Publier un clip sur huit applis, c’est huit connexions, huit imports et huit descriptions à réécrire. Ce temps devrait servir à créer du contenu, pas à le gérer.",
    solution: "Avec Clip Dash, vous importez et programmez une seule fois, et la vidéo est publiée sur toutes les plateformes choisies.",
    // `before` and `after` are shown very large in a narrow column: keep them short.
    stats: {
      uploads: { before: "8 imports", after: "1 import", label: "pour publier sur toutes les plateformes", sub: "par vidéo" },
      logins: { before: "8 logins", after: "1 login", label: "une fois vos comptes connectés", sub: "à chaque fois" },
      captions: {
        before: "1 texte",
        after: "8 textes",
        label: "chaque plateforme a sa propre description et ses propres réglages",
        sub: "à partir de la même vidéo",
      },
      platforms: {
        before: "1–2 plateformes",
        after: "Les 8",
        label: "plateformes touchées avec une seule vidéo importée",
        sub: "YouTube, TikTok, IG, FB, LinkedIn, Bluesky, X et Pinterest",
      },
    },
  },
  pricing: {
    badge: "Tarifs",
    titleLead: "Des prix doux pour",
    titleAccent: "les créateurs et créatrices",
    subtitle: "Gagnez du temps dès maintenant avec Clip Dash.",
    monthly: "Mensuel",
    yearly: "Annuel",
    yearlyDiscount: "−{percent} %",
    perks: {
      trial: "7 jours gratuits",
      cancel: "Annulable à tout moment",
      unlimited: "Programmation illimitée avec les deux forfaits",
    },
    currencyNote: "Prix en dollars américains (USD).",
    perMonth: "/mois",
    billedMonthly: "Facturation mensuelle",
    billedYearly: "{price} facturés par an · Économisez {savings}",
    startMonthly: "7 jours gratuits, puis {price}/mois",
    startYearly: "7 jours gratuits, puis {price}/an",
    included: "Inclus",
    bestValue: "Meilleure offre",
    aiClips: "AI Clips",
    plans: {
      creator: {
        audience: "Pour créer en solo",
        name: "Creator",
        desc: "Idéal si vous publiez vos propres vidéos et voulez un seul outil, clair et bien rangé, pour la programmation, les commentaires et les statistiques.",
        features: {
          uploads: "Imports et publications programmées illimités",
          storage: "25 Go de stockage vidéo actif",
          platforms: "Les 8 plateformes prises en charge",
          accounts: "Plusieurs comptes par plateforme",
          tags: "Suggestions de hashtags par IA",
          comments: "Commentaires réunis au même endroit",
          analytics: "Tableau de bord des statistiques",
          linkInBio: "Page lien en bio gratuite",
        },
      },
      team: {
        audience: "Pour les monteurs, marques et équipes",
        name: "Team",
        desc: "Conçu pour travailler à plusieurs, quand plus d’une personne doit accéder aux vidéos, à la programmation, aux commentaires et à AI Clips.",
        features: {
          everything: "Tout le forfait Creator, avec 50 Go de stockage vidéo actif",
          aiClips: "{aiClips} : transformez automatiquement vos longues vidéos en clips courts",
          members: "Jusqu’à 5 membres dans l’équipe",
          connections: "Comptes connectés et programmation partagés",
          roles: "Autorisations par rôle (propriétaire, admin, membre)",
          library: "Vidéos et commentaires partagés avec l’équipe",
          support: "Assistance prioritaire par e-mail",
        },
      },
    },
  },
  supportedPlatforms: {
    title: "Plateformes prises en charge",
    subtitle: "Publiez sur les 8 plateformes à partir d’une seule vidéo importée.",
  },
  faq: {
    title: "Questions fréquentes",
    subtitle: "Tout ce qu’il faut savoir avant de commencer.",
    items: {
      whySwitch: {
        q: "Pourquoi quitter Buffer ou Hootsuite pour Clip Dash ?",
        a: "Clip Dash est conçu spécialement pour la création vidéo. Vous importez une vidéo une fois, vous réglez les options propres à chaque plateforme (comme le niveau de confidentialité sur TikTok, Reels ou Stories sur Instagram et la visibilité sur YouTube), vous recevez des suggestions de hashtags par IA et vous choisissez parmi plusieurs comptes connectés par plateforme.",
      },
      platforms: {
        q: "Sur quelles plateformes puis-je publier ?",
        a: "YouTube, TikTok, Instagram (Reels et Stories), Facebook, LinkedIn, Bluesky, X (Twitter) et Pinterest (Épingles vidéo sur le tableau de votre choix). Connectez autant de comptes que vous voulez par plateforme et publiez sur tous à partir d’une seule vidéo importée. X fait exception : ses règles autorisent un seul compte X par publication.",
      },
      clipImports: {
        q: "Puis-je importer des clips Twitch ou Kick ?",
        a: "Oui. Collez le lien d’un clip Twitch ou Kick sur la page Uploads (vos vidéos) et Clip Dash l’importe dans votre bibliothèque. Vous pouvez ensuite le publier sur toutes vos plateformes connectées.",
      },
      linkInBio: {
        q: "La page lien en bio est-elle vraiment gratuite ?",
        a: "Oui. Elle est incluse dans tous les abonnements Clip Dash, sans supplément, avec le forfait Creator comme avec le forfait Team. Vous avez une page à votre pseudo avec jusqu’à 50 liens, un compteur de clics pour chaque lien, une photo de profil, une bio et une couleur d’accent personnalisables, et un thème clair ou sombre. Sa grille Recent Content (contenu récent) se remplit aussi automatiquement avec les vidéos déjà publiées via Clip Dash : elle reste à jour sans que vous ayez à y toucher.",
      },
      accountsPerPlatform: {
        q: "Combien de comptes puis-je connecter par plateforme ?",
        a: "Autant que vous voulez, sans limite. Connectez plusieurs chaînes YouTube, comptes TikTok, profils Instagram, etc. Au moment de programmer, vous choisissez sur quels comptes publier, y compris sur tous à la fois avec une seule vidéo importée. X autorise un seul compte par publication.",
      },
      contentTypes: {
        q: "Quels types de contenu puis-je publier ?",
        a: "De la vidéo : vidéos YouTube et Shorts, vidéos TikTok, Reels Instagram (jusqu’à 15 min / 300 Mo) et Stories (jusqu’à 60 secondes), vidéos Facebook, vidéos LinkedIn, vidéos Bluesky (jusqu’à 10 min / 300 Mo), vidéos sur X et Épingles vidéo Pinterest. Chaque plateforme fixe ses propres limites de taille et de durée, et vos fichiers comptent aussi dans le stockage de votre forfait. Les clips importés de Twitch et Kick peuvent aller jusqu’à 2 Go.",
      },
      storage: {
        q: "De combien de stockage est-ce que je dispose ?",
        a: "25 Go de stockage actif avec Creator et 50 Go avec Team. Avec les 3 publications gratuites, vous avez 5 Go. Les vidéos sont automatiquement supprimées de notre stockage une fois publiées sur toutes les plateformes choisies, ce qui libère de l’espace. Les vidéos dont la publication a échoué peuvent être supprimées environ 30 jours après l’heure prévue. Les brouillons restent, et comptent dans votre stockage, jusqu’à ce que vous les supprimiez.",
      },
      reach: {
        q: "Mes publications auront-elles moins de portée si j’utilise cette appli ?",
        a: "Non. Clip Dash publie via l’API officielle de chaque plateforme, comme les autres outils de programmation. À notre connaissance, publier de cette façon n’entraîne aucune baisse de portée.",
      },
      passwords: {
        q: "Dois-je communiquer les mots de passe de mes réseaux sociaux ?",
        a: "Jamais. Vous vous connectez directement sur chaque plateforme (OAuth) et nous ne recevons qu’un jeton d’accès. Bluesky fonctionne autrement : vous y créez un mot de passe d’application (App Password), que nous utilisons une seule fois pour la connexion et que nous ne conservons pas. Ne saisissez jamais votre mot de passe Bluesky principal.",
      },
      postLimit: {
        q: "Combien de publications puis-je programmer par mois ?",
        a: "Un nombre illimité avec les deux forfaits. Aucun plafond de publication.",
      },
      multipleAccounts: {
        q: "Puis-je publier sur plusieurs comptes en même temps ?",
        a: "Oui. Si vous avez connecté deux chaînes YouTube, cochez les deux au moment de programmer et Clip Dash publie automatiquement la même vidéo sur chacune. X fait exception, avec un seul compte par publication.",
      },
      trialCard: {
        q: "Faut-il une carte bancaire pour l’essai gratuit ?",
        a: "Vous avez droit à 3 publications gratuites par espace de travail, sans carte. Une même vidéo ou un même texte publié sur plusieurs plateformes à la fois compte pour une publication. Les échecs ne comptent pas. AI Clips et les liens sur X nécessitent un abonnement. Pour activer l’essai de 7 jours, en revanche, une carte vous est demandée à l’étape du paiement. Rien n’est débité avant la fin de l’essai, et vous pouvez annuler avant.",
      },
      cancel: {
        q: "Puis-je annuler à tout moment ?",
        a: "Oui. Annulez quand vous voulez depuis Settings → Subscription (abonnement). Vous gardez votre accès jusqu’à la fin de la période de facturation en cours.",
      },
      refund: {
        q: "Puis-je me faire rembourser ?",
        a: "Les remboursements sont expliqués à la section 10 de nos Conditions d’utilisation (clipdash.org/terms). Si un débit vous semble anormal, écrivez à {email} et nous vérifierons.",
      },
      otherQuestion: {
        q: "J’ai une autre question",
        a: "Écrivez-nous à {email} et nous vous répondrons sous un jour ouvré.",
      },
    },
  },
  finalCta: {
    title: "Arrêtez de publier à la main. Développez votre audience.",
    subtitle:
      "Vous avez droit à 3 publications gratuites par espace de travail, sans carte. Une carte est demandée pour activer l’essai, et rien n’est débité avant la fin. Annulez quand vous voulez.",
    startTrial: "Publiez 3 fois gratuitement →",
  },
};
