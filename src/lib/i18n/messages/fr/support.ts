import type { SupportMessages } from "../en/support";

export const support: SupportMessages = {
  meta: {
    title: "Aide",
    description: "Des réponses sur la connexion des comptes, la programmation, la facturation et le stockage dans Clip Dash, et comment nous joindre.",
  },
  signIn: "Se connecter",
  supportBadge: "Aide",
  helpCenterBadge: "Centre d’aide",
  title: "Aide",
  subtitleSignedIn: "Parcourez les questions fréquentes, envoyez un ticket ou lisez nos guides pour créer du contenu.",
  subtitleSignedOut: "Parcourez les questions fréquentes, lisez nos guides pour créer du contenu ou envoyez-nous un e-mail.",
  emailPrompt: "Impossible de vous connecter, ou une question avant de vous inscrire ? Écrivez à {email}, nous vous répondrons par e-mail.",
  tabs: {
    faq: "FAQ",
    contact: "Nous contacter",
    submit: "Envoyer un ticket",
    tickets: "Mes tickets",
    articles: "Articles",
  },
  signedOut: {
    submit: {
      title: "Écrivez-nous",
      text: "Écrivez à {email}. S’il s’agit d’un compte que vous avez déjà, utilisez l’adresse e-mail de votre inscription ou indiquez-nous laquelle c’est.",
      signIn: "Se connecter pour envoyer un ticket",
    },
    tickets: {
      title: "Connectez-vous pour voir vos tickets",
      text: "Vous n’avez plus accès à votre compte ? Écrivez à {email}. S’il s’agit d’un compte que vous avez déjà, utilisez l’adresse e-mail de votre inscription ou indiquez-nous laquelle c’est.",
      signIn: "Se connecter",
    },
    writeEmail: "Écrire un e-mail",
  },
  form: {
    title: "Envoyer un ticket à l’assistance",
    type: "Type",
    subject: "Objet",
    subjectPlaceholder: "Votre problème en quelques mots",
    description: "Description",
    descriptionPlaceholder: "Décrivez votre problème en détail. S’il s’agit d’un bug, indiquez les étapes pour le reproduire.",
    submit: "Envoyer le ticket",
    submitting: "Envoi en cours…",
    preferEmail: "Vous préférez l’e-mail ? Écrivez à {email}.",
    failed: "Le ticket n’a pas pu être envoyé",
    failedTryAgain: "Le ticket n’a pas pu être envoyé. Veuillez réessayer.",
  },
  submitted: {
    title: "Ticket envoyé",
    text: "Nous vous répondrons bientôt. Consultez vos e-mails : vous y trouverez une confirmation.",
    viewTickets: "Voir mes tickets",
    submitAnother: "Envoyer un autre ticket",
  },
  tickets: {
    emptyTitle: "Aucun ticket pour l’instant",
    emptyText: "Envoyez un ticket si vous avez une question, si vous avez trouvé un bug ou pour un problème de facturation.",
    submitTicket: "Envoyer un ticket",
    showDetails: "Afficher les détails",
    hideDetails: "Masquer les détails",
    reply: "Réponse de l’assistance",
  },
  ticketTypes: {
    question: "Question",
    bug: "Signaler un bug",
    billing: "Facturation",
    feature: "Suggérer une fonctionnalité",
  },
  ticketStatuses: {
    open: "Ouvert",
    in_progress: "En cours",
    resolved: "Résolu",
  },
  faq: {
    gettingStarted: {
      category: "Pour commencer",
      items: {
        connectAccounts: {
          q: "Comment connecter mes comptes de réseaux sociaux ?",
          a: "Allez dans Settings → Connected Accounts (comptes connectés) et cliquez sur la plateforme à connecter. Vous passez alors par une page d’autorisation OAuth où vous donnez l’accès à Clip Dash. Vous pouvez connecter plusieurs comptes par plateforme, par exemple deux chaînes YouTube ou deux Pages Facebook.",
        },
        formats: {
          q: "Quels formats vidéo et quelles tailles de fichier sont acceptés ?",
          a: "Clip Dash accepte les fichiers MP4, MOV et WebM. Le stockage dépend de votre forfait : 25 Go de stockage actif avec Creator, 50 Go avec Team. Limites par plateforme : YouTube 256 Go, TikTok 4 Go, Reels Instagram 300 Mo (Stories 100 Mo), Facebook 10 Go, LinkedIn 5 Go, Bluesky 300 Mo, X 512 Mo, Pinterest 2 Go. Nous recommandons le MP4 en H.264, le format le plus largement compatible.",
        },
        autoPublishing: {
          q: "Comment fonctionne la publication automatique ?",
          a: "Chaque minute, un programme tourne sur notre serveur et prend en charge les publications prévues à ce moment-là. Il utilise vos autorisations OAuth enregistrées pour publier en votre nom et vous envoie un e-mail quand une publication réussit ou échoue, sauf si vous désactivez ces e-mails. Pas besoin d’être en ligne ni de faire quoi que ce soit : tout est automatique.",
        },
        online: {
          q: "Dois-je être en ligne au moment de la publication ?",
          a: "Non. La publication se fait entièrement sur nos serveurs. Une fois votre publication programmée, Clip Dash s’occupe de tout. Vous pouvez fermer l’appli, vous déconnecter ou dormir : la vidéo part à l’heure prévue.",
        },
      },
    },
    scheduling: {
      category: "Programmation",
      items: {
        queue: {
          q: "À quoi sert la file d’attente (Queue) ?",
          a: "La file d’attente (Queue) vous permet de définir des créneaux fixes dans Settings → Queue (par exemple lundi à 9 h et mercredi à 18 h). Quand vous importez une vidéo, vous pouvez cliquer sur « Add to Queue » (ajouter à la file d’attente) au lieu de choisir une heure précise, et Clip Dash lui attribue automatiquement le prochain créneau libre.",
        },
        multiplePlatforms: {
          q: "Puis-je publier sur plusieurs plateformes en même temps ?",
          a: "Oui. Sur la page d’import, sélectionnez autant de plateformes et de comptes que vous voulez. Clip Dash crée une publication programmée distincte pour chaque compte : elles partent toutes à peu près au même moment, sans travail en plus. X fait exception : ses règles autorisent un seul compte X par publication.",
        },
        failedPost: {
          q: "Que se passe-t-il si une publication échoue ?",
          a: "Elle reste dans votre liste Scheduled (programmées) avec le statut « Failed » (échec) et la raison s’affiche. Nous vous envoyons aussi un e-mail, sauf si vous avez désactivé cette option. Une fois le problème réglé (par exemple en reconnectant la plateforme), vous pouvez relancer la publication depuis la page Scheduled.",
        },
        captions: {
          q: "Puis-je programmer une description différente pour chaque plateforme ?",
          a: "Oui. Sur la page d’import, ouvrez le panneau de réglages de la plateforme voulue. Vous pouvez y saisir un titre et une description réservés à cette plateforme. LinkedIn propose aussi une option de visibilité : Public (tout le monde) ou Connections only (vos relations uniquement).",
        },
      },
    },
    platforms: {
      category: "Plateformes",
      items: {
        tiktokPosting: {
          q: "Pourquoi la publication sur TikTok ne fonctionne-t-elle pas ?",
          a: "TikTok exige une validation de la Content Posting API pour l’autorisation video.publish. Clip Dash l’a obtenue (mars 2026). Si la publication échoue, ouvrez Settings → Connected Accounts (comptes connectés), cliquez sur « Reconnect » (reconnecter) ou sur « + Add account » (ajouter un compte), puis connectez-vous au même compte TikTok. Ne le déconnectez pas avant, sinon ses publications programmées ne partiront pas.",
        },
        multipleAccounts: {
          q: "Puis-je connecter plusieurs comptes par plateforme ?",
          a: "Oui, toutes les plateformes acceptent plusieurs comptes. Connectez chaque compte séparément dans Settings → Connected Accounts (comptes connectés). Sur la page d’import, chaque compte connecté a sa propre case à cocher : vous choisissez exactement où publier. X autorise un seul compte par publication.",
        },
        reconnect: {
          q: "Mon compte affiche un avertissement de reconnexion. Que faire ?",
          a: "Les jetons OAuth expirent avec le temps : ceux de Facebook/Instagram/LinkedIn durent environ 60 jours, et certaines plateformes les révoquent quand les autorisations changent. Allez dans Settings → Connected Accounts (comptes connectés), cliquez sur Reconnect (reconnecter) et connectez-vous au même compte. Ne le déconnectez pas avant, sinon ses publications programmées ne partiront pas. Vos publications programmées utilisent ensuite la nouvelle connexion.",
        },
        limits: {
          q: "Quelles sont les limites de taille et de durée des vidéos sur chaque plateforme ?",
          a: "TikTok : 4 Go (la durée maximale dépend de votre compte TikTok). Instagram : Reels 300 Mo / 15 min, Stories 100 Mo / 60 secondes. YouTube : 256 Go / 12 heures. Facebook : 10 Go / 4 heures. LinkedIn : 5 Go / 15 min. Bluesky : 300 Mo / 10 minutes. Pour les vidéos courtes, nous conseillons de rester sous les 60 secondes pour une portée maximale.",
        },
      },
    },
    billing: {
      category: "Facturation",
      items: {
        planDifference: {
          q: "Quelle est la différence entre les forfaits Creator et Team ?",
          a: "Creator ({creatorPrice}/mois) : 1 utilisateur, 25 Go de stockage actif, les 8 plateformes. Team ({teamPrice}/mois) : plusieurs utilisateurs dans un même espace de travail, 50 Go de stockage actif, des comptes partagés pour que toute l’équipe publie depuis les mêmes comptes, et AI Clips.",
        },
        storage: {
          q: "Comment fonctionne le stockage ?",
          a: "Seuls les fichiers actifs comptent, c’est-à-dire les vidéos qui n’ont pas encore été publiées. Quand toutes les publications d’une vidéo sont en ligne, le fichier source est automatiquement supprimé du stockage. La limite est vérifiée au moment de l’import : si un nouveau fichier dépasse celle de votre forfait, un message d’erreur s’affiche.",
        },
        cancel: {
          q: "Puis-je annuler à tout moment ?",
          a: "Oui. Allez dans Settings → Subscription (abonnement) et cliquez sur « Manage » (gérer) pour ouvrir l’espace client Stripe. C’est là que vous pouvez annuler. Votre abonnement reste actif jusqu’à la fin de la période de facturation en cours.",
        },
        switchPlans: {
          q: "Puis-je passer du forfait Creator au forfait Team, et inversement ?",
          a: "Oui, depuis l’espace client Stripe, dans Settings → Subscription (abonnement). Le passage au forfait supérieur est immédiat (facturé au prorata). Le passage au forfait inférieur prend effet au prochain cycle de facturation. Creator est prévu pour une seule personne et ne permet pas d’inviter qui que ce soit : retirez donc les membres de votre équipe dans Settings → Team (équipe) avant de changer.",
        },
      },
    },
    account: {
      category: "Compte",
      items: {
        teamMembers: {
          q: "Comment ajouter des membres à mon équipe ?",
          a: "Cette option est réservée au forfait Team. Allez dans Settings → Team (équipe) et saisissez l’adresse e-mail de la personne à inviter. L’invitation reste en attente jusqu’à ce que cette personne se connecte avec cette adresse et l’accepte. Elle rejoint l’équipe avec le rôle Member (membre), qui permet de publier et de programmer, mais pas de gérer les comptes ni la facturation. Vous pouvez ensuite lui donner le rôle Admin, qui permet aussi de connecter et de déconnecter des comptes.",
        },
        deleteAccount: {
          q: "Comment supprimer mon compte ?",
          a: "Allez dans Settings → Danger Zone (zone de danger) et cliquez sur « Delete » (supprimer). Pour confirmer, vous devrez saisir « DELETE MY ACCOUNT ». Votre compte, toutes vos vidéos importées, vos publications programmées, vos comptes connectés et les données de l’équipe sont alors supprimés définitivement. Cette action est irréversible.",
        },
        dataStored: {
          q: "Où sont stockées mes données ?",
          a: "Les fichiers vidéo sont stockés dans Supabase Storage, hébergé sur AWS. Les fichiers source sont automatiquement supprimés une fois que toutes les publications programmées de la vidéo sont en ligne. Le fichier d’une publication qui a échoué peut être supprimé environ 30 jours après l’heure prévue. Les informations du compte et l’historique des publications sont conservés dans notre base de données jusqu’à la suppression de votre compte.",
        },
      },
    },
  },
  articles: {
    bestTimes: {
      title: "Les meilleures heures pour publier sur chaque plateforme en 2026",
      excerpt:
        "Par où commencer sur les huit plateformes selon deux études de 2026, et comment trouver votre meilleure heure.",
      readTime: "4 min de lecture",
      content: `Aucune heure ne convient à tout le monde. Voici les meilleurs créneaux de deux études de 2026, celles de Sprout Social et de Buffer. Les deux donnent l’heure locale. Testez-les d’abord, puis regardez vos propres résultats sur votre page Analytics (statistiques) :

**TikTok :** Sprout Social indique le mardi de 14 h à 18 h et le mercredi de 13 h à 20 h. Buffer indique le dimanche à 9 h, puis le lundi à 13 h.

**Instagram :** Sprout Social indique le mardi de 13 h à 19 h et le mercredi de 12 h à 21 h. Buffer indique le jeudi à 9 h.

**YouTube :** Buffer indique le dimanche à 10 h pour les vidéos longues et le vendredi à 16 h pour les Shorts. YouTube précise que l’heure de publication n’a pas d’effet connu sur les résultats d’une vidéo à long terme.

**Facebook :** Sprout Social indique le mardi et le mercredi de 12 h à 20 h. Buffer indique le jeudi à 9 h.

**LinkedIn :** Sprout Social indique le mardi de 11 h à 17 h et le mercredi de 11 h à 16 h. Buffer indique le mercredi et le vendredi à 16 h.

**X :** Sprout Social indique du mardi au jeudi, de 12 h à 18 h. Buffer indique le mardi à 9 h.

**Pinterest :** Sprout Social indique le mardi de 10 h à 13 h et le mercredi de 8 h à 13 h. Buffer n’a pas étudié cette plateforme.

**Bluesky :** Buffer indique le samedi à 17 h, puis le samedi à 18 h. Sprout Social n’a pas étudié cette plateforme.

**Pourquoi ces écarts :** chaque entreprise analyse les publications de ses propres clients et mesure les résultats à sa façon. Ce sont des moyennes, pas une promesse.

**Comment trouver votre heure :** choisissez une heure par plateforme et gardez-la quelques semaines. Essayez-en ensuite une autre et comparez des vidéos similaires. La file d’attente (Queue) de Clip Dash garde vos créneaux fixes : pas besoin d’être en ligne pour publier.

**Sources (consultées en décembre 2026) :** sproutsocial.com/insights/best-times-to-post-on-social-media, buffer.com/resources/best-time-to-post-social-media, buffer.com/resources/best-time-to-post-on-bluesky, support.google.com/youtube/answer/141805`,
    },
    repurpose: {
      title: "Réutiliser une vidéo sur 8 plateformes sans perdre en qualité",
      excerpt:
        "Comment adapter un seul tournage à YouTube, TikTok, Reels Instagram, Facebook, LinkedIn, Bluesky et X avec très peu de montage en plus.",
      readTime: "5 min de lecture",
      content: `L’erreur la plus courante quand on crée du contenu : refilmer six versions différentes de la même vidéo. Il y a plus malin.

**Commencez en paysage (16:9) pour YouTube.** Filmez votre contenu principal à l’horizontale, en 1080p ou en 4K. C’est la vidéo que vous mettrez sur YouTube.

**Recadrez en 9:16 pour les plateformes verticales.** TikTok, les Reels Instagram et les Reels Facebook demandent tous du vertical. Exportez une version recadrée en 1080×1920 avec votre logiciel de montage. La plupart des caméras et téléphones récents filment avec assez de résolution pour que le recadrage reste net.

**Sur Bluesky, restez sous 300 Mo et 10 minutes.** C’est la limite fixée par Bluesky, et la plupart des clips en sont très loin.

**Adaptez la description au ton de chaque plateforme.** Sur TikTok, ce sont les textes décontractés, avec l’accroche en premier, qui marchent. Sur LinkedIn, un angle professionnel. Instagram se situe entre les deux. Avec les descriptions par plateforme de Clip Dash, vous écrivez une fois et vous personnalisez pour chacune, sans réimporter la vidéo.

**Importez une fois, personnalisez dans Clip Dash.** Importez votre vidéo dans Clip Dash, puis ouvrez le panneau de réglages de chaque plateforme pour y coller la description prévue. Un seul import, six publications sur mesure, le tout programmé.

Avec cette méthode, un tournage de 2 heures devient du contenu pour les huit plateformes pendant toute la semaine.`,
    },
    batching: {
      title: "Batching de contenu : programmez un mois de publications en un après-midi",
      excerpt:
        "Le guide pour remplir votre calendrier de contenu à l’avance et ne plus jamais rater un jour de publication.",
      readTime: "6 min de lecture",
      content: `Le batching consiste à créer et à programmer beaucoup de contenu en une seule session de travail, plutôt que de créer au jour le jour.

**La méthode :**
1. Bloquez 3 à 4 heures un dimanche après-midi.
2. Filmez 8 à 12 clips courts en une session. Installez votre décor une seule fois et changez d’angle entre les prises.
3. Faites un montage léger : coupes, sous-titres, éventuellement une musique. Allez vite.
4. Importez toutes les vidéos dans Clip Dash.
5. Utilisez la file d’attente (Queue) pour attribuer automatiquement chaque vidéo à vos prochains créneaux libres.
6. Rédigez les descriptions de toutes les vidéos d’un coup, pendant que vous êtes en mode « écriture ».

**Le résultat :** plus de 30 jours de contenu répartis sur 8 plateformes, entièrement automatisés. Vous gardez une présence régulière en ligne, sans penser aux réseaux sociaux pendant la semaine.

**Quelques conseils pour vos sessions :**
- Filmez des plans de coupe (b-roll) entre les prises pour varier les images sans effort supplémentaire.
- Regroupez les sujets proches : vous restez dans le bain.
- Créez des modèles pour vos séries récurrentes (par exemple « Astuce de la semaine #X ») pour n’avoir à écrire que la partie qui change.
- Placez vos meilleurs contenus en début de mois, quand vous avez le plus d’énergie.

Avec le batching, vous n’avez plus à décider chaque jour quoi publier, et il devient plus facile de garder le rythme.`,
    },
    videoSpecs: {
      title: "Formats des vidéos courtes : l’aide-mémoire pour chaque plateforme",
      excerpt:
        "Résolution, format d’image, taille de fichier et durée maximale pour TikTok, Reels Instagram, YouTube Shorts, Reels Facebook, LinkedIn et Bluesky.",
      readTime: "3 min de lecture",
      content: `L’essentiel pour chaque plateforme prise en charge par Clip Dash :

| Plateforme | Résolution | Format d’image | Taille max. | Durée max. | Recommandé |
|----------|------------|--------------|---------------|------------|-------------|
| TikTok | 1080×1920 | 9:16 | 4 Go | Selon votre compte | 15–60 s |
| Reels Instagram | 1080×1920 | 9:16 | 300 Mo | 15 min | 15–30 s |
| YouTube Shorts | 1080×1920 | 9:16 | 256 Go | 3 min | Moins de 60 s |
| Reels Facebook | 1080×1920 | 9:16 | 10 Go | 90 s | 15–60 s |
| LinkedIn | 1080×1920 ou 1920×1080 | 9:16 ou 16:9 | 5 Go | 15 min | Moins de 3 min |
| Bluesky | 1080×1920 | 9:16 | 300 Mo | 10 min | Moins de 60 s |

**Format :** le MP4 avec codec vidéo H.264 et audio AAC fonctionne sur toutes les plateformes. Évitez le HEVC/H.265 pour une compatibilité maximale.

**À noter pour Bluesky :** le compte doit avoir une adresse e-mail vérifiée pour publier des vidéos, et Bluesky limite le nombre de vidéos par compte et par jour.

**YouTube Shorts :** les vidéos verticales ou carrées de 3 minutes maximum comptent comme des Shorts.`,
    },
    tiktokViews: {
      title: "Pourquoi vos vues TikTok ont chuté (et comment y remédier)",
      excerpt:
        "Comprendre les changements de l’algorithme TikTok en 2026 et ce que les meilleurs comptes font différemment.",
      readTime: "5 min de lecture",
      content: `L’algorithme de la page « Pour toi » (FYP) de TikTok a beaucoup changé. Voici ce qui aide une vidéo à se faire découvrir en 2026 :

**Taux de complétion > nombre de J’aime.** Pour classer les vidéos, TikTok donne désormais plus de poids au taux de complétion (la part de gens qui regardent jusqu’au bout) et aux revisionnages qu’aux simples J’aime. Une vidéo que 1 000 personnes regardent deux fois passe devant une vidéo que 10 000 personnes quittent au bout de 2 secondes.

**L’accroche dans les 2 premières secondes n’est pas négociable.** Vous n’avez qu’une chance d’arrêter le scroll. Commencez par du mouvement, une question, une image forte ou une phrase qui appelle une réaction. Évitez d’ouvrir sur un écran titre ou un zoom lent.

**Les mots-clés dans la description influencent la diffusion.** Le moteur de recherche de TikTok est devenu un canal de découverte majeur. Avec des mots-clés pertinents dans votre description (pas seulement des hashtags), vous avez plus de chances d’apparaître dans les résultats de recherche.

**La régularité bat la course au buzz.** 3 à 5 publications par semaine pendant trois mois font mieux que des publications très soignées mais irrégulières. L’algorithme récompense les comptes prévisibles.

**Évitez de republier des vidéos avec filigrane.** TikTok détecte les filigranes des autres plateformes et met moins ces contenus en avant dans la page « Pour toi ». Importez toujours directement, et c’est exactement ce que fait Clip Dash : pour publier sur TikTok, il envoie le fichier original directement via la Content Posting API, avec des métadonnées propres.

**La solution si vos vues ont chuté :** publiez régulièrement pendant 30 jours, travaillez vos accroches et surveillez le taux de complétion dans vos statistiques. C’est lui qu’il faut améliorer, pas les J’aime.`,
    },
    burnout: {
      title: "Grandir sur plusieurs plateformes sans s’épuiser",
      excerpt:
        "Une stratégie multiplateforme tenable dans la durée, pour gagner en portée sans passer ses journées sur les réseaux sociaux.",
      readTime: "5 min de lecture",
      content: `**L’erreur :** traiter chaque plateforme comme un travail à plein temps, avec du contenu unique à écrire, des publications à la main et un suivi séparé.

**La solution :** un contenu central, diffusé partout (le modèle « hub-and-spoke »).

**Comment ça marche :**
1. Créez un contenu « pilier » par semaine : une vidéo courte bien produite, un tuto, une histoire.
2. Importez-le une fois dans Clip Dash.
3. Laissez Clip Dash le diffuser sur les 8 plateformes en même temps.
4. Consacrez votre « temps social » à échanger avec votre communauté sur vos 1–2 plateformes principales seulement.

**Pourquoi ça marche :** sur chaque plateforme, votre audience vous découvre naturellement. Pas besoin de publier à la main sur TikTok ET Instagram ET YouTube ET LinkedIn. L’automatisation s’occupe de la diffusion, et votre énergie va à la communauté.

**Comment trouver vos plateformes principales :** ouvrez la page Analytics (statistiques) de Clip Dash après 30 jours de publication. Repérez les plateformes qui génèrent un vrai engagement (commentaires, durée de visionnage) et celles qui n’apportent que des vues flatteuses. Misez sur ces 1–2 plateformes pour échanger, et laissez les autres en pilote automatique.

**Les signes que le contenu vous épuise :**
- Vous redoutez les jours de mise en ligne
- Vous publiez irrégulièrement « parce que vous n’avez pas le temps »
- Vous passez plus de temps sur la logistique que sur la création

Clip Dash a justement été créé pour vous débarrasser de la logistique. Si vous passez encore des heures à publier à la main, vous n’exploitez pas l’outil. Configurez votre file d’attente (Queue), préparez vos contenus par lots et retrouvez votre énergie créative.`,
    },
  },
};
