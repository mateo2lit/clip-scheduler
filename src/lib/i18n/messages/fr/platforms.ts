import type { PlatformsMessages } from "../en/platforms";

// "vidéo sur {platform}", never "vidéo {platform}": in French "une vidéo X" is a porn video.
export const platforms: PlatformsMessages = {
  list: {
    meta: {
      title: "Plateformes prises en charge",
      description: "Programmez une vidéo sur YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X et Pinterest en l’important une seule fois.",
    },
    title: "Programmez sur huit plateformes à partir d’une seule vidéo",
    subtitle:
      "Clip Dash publie votre vidéo sur les comptes que vous avez déjà. Importez-la une fois, réglez les options de chaque plateforme et choisissez une heure.",
    learnMore: "En savoir plus",
  },
  detail: {
    meta: {
      title: "Programmer une vidéo sur {platform}",
      description: "Importez une vidéo une fois et programmez-la sur {platform} et sept autres plateformes avec Clip Dash.",
    },
    allPlatforms: "Toutes les plateformes",
    title: "Programmez vos vidéos sur {platform} avec Clip Dash",
    subtitle:
      "Importez une vidéo une fois, choisissez une heure et Clip Dash la publie sur votre compte {platform}. La même vidéo peut aussi partir sur vos autres plateformes.",
    seePricing: "Voir les tarifs",
    separateService:
      "Vous vous inscrivez ici à Clip Dash, un service indépendant qui n’est pas géré par {platform}. Vous y connectez le compte {platform} que vous avez déjà.",
    howItWorks: {
      title: "Comment ça marche",
      steps: {
        connect: "Connectez votre compte {platform} à Clip Dash.",
        upload: "Importez une vidéo ou collez le lien d’un clip Twitch ou Kick.",
        schedule:
          "Réglez les options {platform} ci-dessous, choisissez une heure et programmez. Clip Dash publie pour vous, même quand vous êtes hors ligne.",
      },
    },
    optionsTitle: "Les options {platform} dans Clip Dash",
    noteLabel: "À noter :",
    ready: {
      title: "On programme votre première publication ?",
      text: "Connectez votre compte {platform} dans Settings (paramètres) et commencez à programmer.",
    },
    noAccount: "Pas encore de compte {platform} ? Il se crée directement sur {platform}, pas ici : {link}",
    openPlatform: "ouvrir {platform}",
  },
  items: {
    youtube: {
      name: "YouTube",
      tagline: "Vidéos et Shorts",
      description: "Programmez et publiez automatiquement vidéos et Shorts sur votre chaîne YouTube, en gardant la main sur la confidentialité, les catégories, les commentaires et les miniatures.",
      features: {
        privacy: { label: "Confidentialité", detail: "Choisissez Publique, Non répertoriée ou Privée pour chaque vidéo importée." },
        thumbnail: { label: "Miniature", detail: "Importez une miniature personnalisée (1280×720 recommandé) à la place de l’aperçu généré automatiquement." },
        category: { label: "Catégorie", detail: "Choisissez parmi les 14 catégories YouTube, dont Jeux vidéo, Éducation et Divertissement." },
        notifySubscribers: { label: "Notification aux abonnés", detail: "Décidez si vos abonnés reçoivent une notification à la mise en ligne de la vidéo." },
        comments: { label: "Autoriser les commentaires", detail: "Activez ou désactivez les commentaires sous la vidéo." },
        embedding: { label: "Autoriser l’intégration", detail: "Décidez si d’autres sites peuvent intégrer votre vidéo." },
        madeForKids: { label: "Conçue pour les enfants", detail: "Signalez les vidéos conçues pour les enfants, comme YouTube l’exige au titre de la loi COPPA." },
        statistics: { label: "Statistiques publiques", detail: "Choisissez si les statistiques détaillées de la vidéo sont publiques. YouTube affiche toujours les J’aime et les vues." },
      },
      note: null,
    },
    tiktok: {
      name: "TikTok",
      tagline: "Vidéos courtes",
      description: "Publiez vos vidéos directement sur votre compte TikTok, avec les réglages de confidentialité, d’interactions et de contenu commercial.",
      features: {
        privacy: { label: "Niveau de confidentialité", detail: "Les options sont chargées directement depuis votre compte TikTok : Tout le monde, Amis, Followers ou Moi uniquement (privé)." },
        comments: { label: "Autoriser les commentaires", detail: "Choisissez si l’on peut commenter la publication." },
        duet: { label: "Autoriser les Duos", detail: "Activez ou désactivez la fonction Duo pour cette vidéo." },
        stitch: { label: "Autoriser les Collages (Stitch)", detail: "Activez ou désactivez la fonction Collage pour cette vidéo." },
        disclosure: { label: "Déclaration de contenu commercial", detail: "Exigée par TikTok pour les contenus promotionnels. Deux options : Contenu promotionnel (votre propre marque) et Partenariat rémunéré." },
        aiGenerated: { label: "Contenu généré par IA", detail: "Signalez que la vidéo a été générée par IA, comme les règles de transparence de TikTok l’exigent." },
        music: { label: "Confirmation des droits musicaux", detail: "Confirmez que vous avez le droit d’utiliser la musique présente dans la vidéo, comme l’exige TikTok." },
      },
      note: null,
    },
    instagram: {
      name: "Instagram",
      tagline: "Reels et Stories",
      description: "Publiez des Reels et des Stories sur votre compte Instagram entreprise ou créateur. Clip Dash peut ajouter un premier commentaire sous vos Reels.",
      features: {
        postType: { label: "Type de publication", detail: "Choisissez entre Reel (publication vidéo classique) et Story (disparaît au bout de 24 heures)." },
        firstComment: { label: "Premier commentaire", detail: "Rédigez un premier commentaire (idéal pour les hashtags) et Clip Dash l’ajoute sous votre Reel après sa publication. Non disponible pour les Stories." },
        processing: { label: "Traitement de la vidéo", detail: "Instagram traite d’abord la vidéo. Clip Dash suit l’avancement et la publie dès qu’elle est prête." },
      },
      note: "Seuls les comptes Instagram entreprise et créateur sont pris en charge. Les comptes personnels n’ont pas accès à la Content Publishing API. Vous pouvez changer de type de compte gratuitement dans l’appli Instagram : Paramètres → Compte → Passer à un compte professionnel.",
    },
    facebook: {
      name: "Facebook",
      tagline: "Vidéos sur votre Page",
      description: "Publiez des vidéos sur votre Page Facebook connectée, avec titre, description et miniature.",
      features: {
        page: { label: "Publication sur une Page", detail: "Les vidéos sont publiées sur votre Page Facebook (pas sur votre profil personnel)." },
        titleDescription: { label: "Titre et description", detail: "Le titre et la description généraux deviennent le titre et la description de la vidéo sur Facebook." },
        thumbnail: { label: "Miniature", detail: "Importez une miniature personnalisée, affichée avant la lecture de la vidéo." },
      },
      note: null,
    },
    linkedin: {
      name: "LinkedIn",
      tagline: "Vidéo professionnelle",
      description: "Partagez des vidéos sur votre profil LinkedIn, avec un titre et une description adaptés à un public professionnel.",
      features: {
        videoPost: { label: "Publication vidéo", detail: "Les vidéos sont mises en ligne comme des publications vidéo LinkedIn natives sur votre profil personnel." },
        commentary: { label: "Texte de la publication", detail: "Le titre et la description forment le texte qui accompagne la vidéo." },
        thumbnail: { label: "Miniature", detail: "Vous pouvez importer une miniature personnalisée avec la vidéo." },
      },
      note: null,
    },
    bluesky: {
      name: "Bluesky",
      tagline: "Ouvert et décentralisé",
      description: "Publiez des vidéos sur Bluesky avec leur propre texte. La connexion se fait avec un mot de passe d’application, jamais avec votre mot de passe principal.",
      features: {
        videoPosts: { label: "Publications vidéo", detail: "Les vidéos sont mises en ligne comme des vidéos Bluesky natives via l’API AT Protocol." },
        caption: { label: "Texte", detail: "La description de la publication sert de texte sur Bluesky." },
        appPassword: { label: "Mot de passe d’application", detail: "Bluesky utilise des mots de passe d’application au lieu d’OAuth. Créez-en un sur bsky.app → Settings (paramètres) → App Passwords (mots de passe d’application). Votre mot de passe principal n’est jamais conservé." },
        processing: { label: "Traitement de la vidéo", detail: "Bluesky traite d’abord la vidéo. Clip Dash suit l’avancement et la publie dès qu’elle est prête." },
      },
      note: "Connectez Bluesky avec votre pseudo (par exemple votrepseudo.bsky.social) et un mot de passe d’application (App Password) créé dans vos paramètres Bluesky. Le mot de passe habituel du compte n’est pas accepté.",
    },
    x: {
      name: "X (Twitter)",
      tagline: "Publications vidéo",
      description: "Publiez des vidéos sur X avec leur propre texte et choisissez qui peut répondre.",
      features: {
        videoUpload: { label: "Vidéo jointe", detail: "La vidéo est jointe à votre publication sur X. X autorise un seul compte X par publication." },
        caption: { label: "Texte", detail: "La description de la publication sert de texte sur X (280 caractères maximum)." },
        replies: { label: "Qui peut répondre", detail: "Choisissez qui peut répondre à la publication : tout le monde, ou un groupe plus restreint comme les comptes que vous suivez." },
        signIn: { label: "Connexion sécurisée", detail: "Vous autorisez Clip Dash directement sur X : nous ne voyons jamais votre mot de passe X." },
      },
      note: null,
    },
    pinterest: {
      name: "Pinterest",
      tagline: "Épingles vidéo",
      description: "Publiez des Épingles vidéo sur le tableau Pinterest de votre choix, avec un titre, une description et un lien.",
      features: {
        videoPin: { label: "Épingle vidéo", detail: "Les vidéos sont publiées comme des Épingles vidéo Pinterest natives via l’API Pinterest v5." },
        board: { label: "Choix du tableau", detail: "Choisissez, parmi les tableaux de votre compte connecté, celui où publier chaque Épingle." },
        titleDescription: { label: "Titre et description", detail: "Le titre de la publication devient le titre de l’Épingle, et sa description, celle de l’Épingle." },
        link: { label: "Lien de destination", detail: "Ajoutez un lien pour que l’Épingle amène du trafic vers votre site, votre chaîne ou votre page lien en bio." },
      },
      note: "Pour publier via l’API, Pinterest exige un compte professionnel (la conversion d’un compte personnel est gratuite).",
    },
  },
};
