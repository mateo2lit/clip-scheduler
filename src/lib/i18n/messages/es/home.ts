import type { HomeMessages } from "../en/home";

export const home: HomeMessages = {
  hero: {
    badge: "Hecho para creadores de video, no para marcas",
    titleLead: "Sube una vez.",
    titleAccent: "Publica en todas partes.",
    subtitle:
      "Deja de entrar a 8 apps para publicar el mismo video. Súbelo una vez, o usa el link de un clip de Twitch/Kick, y se publica automáticamente en YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X y Pinterest.",
    tryFree: "Publica 3 veces gratis →",
    howItWorks: "Cómo funciona",
    platformsLabel: "Plataformas compatibles",
    screenshotAlt: "Pantalla de programación de Clip Dash: plataformas, cuentas y vista previa en un solo lugar",
  },
  workflow: {
    badge: "Flujo de trabajo",
    titleLead: "Hecho para manejar",
    titleAccent: "todo el proceso",
    subtitle: "Una sola herramienta para todo tu contenido, de principio a fin.",
    features: {
      publishing: {
        category: "Publicación",
        title: "8 plataformas, un solo proceso",
        desc: "Publica automáticamente en YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X y Pinterest con una sola subida.",
      },
      clipImports: {
        category: "Importar clips",
        title: "Importa clips de Twitch y Kick con su link",
        desc: "Pega el link de un clip de Twitch o Kick y prográmalo en varias plataformas, sin descargarlo ni volver a subirlo.",
      },
      accounts: {
        category: "Manejo de cuentas",
        title: "Varias cuentas por plataforma",
        desc: "Conecta varios canales de YouTube, cuentas de TikTok o perfiles de Instagram y publica en todos a la vez (X permite una cuenta por publicación).",
      },
      tags: {
        category: "Ayuda con IA",
        title: "Sugerencias de hashtags con IA",
        desc: "Recibe hashtags que van con lo que de verdad aparece en tu clip, a partir de imágenes del video y de tus propias palabras.",
      },
      comments: {
        category: "Comunidad",
        title: "Todos los comentarios en una sola bandeja",
        desc: "Lee y responde los comentarios de YouTube, Instagram, Facebook y Bluesky en un solo lugar, para que no se te escape ninguno.",
      },
      queue: {
        category: "Automatización",
        title: "Cola de publicación inteligente",
        desc: "Define horarios fijos para cada día de la semana. Agrega a la cola (Queue) cualquier video que subas y Clip Dash le asigna automáticamente tu próximo horario libre.",
      },
    },
  },
  howItWorks: {
    title: "Cómo funciona",
    subtitle: "Sube una vez, elige tus plataformas y Clip Dash publica por ti.",
    steps: {
      upload: {
        title: "Sube o importa",
        desc: "Arrastra tu archivo de video o pega el link de un clip de Twitch/Kick. Luego agrega el título, la descripción, los hashtags y la miniatura en un solo lugar.",
      },
      pick: {
        title: "Elige plataformas y cuentas",
        desc: "Selecciona en qué plataformas quieres publicar. Si tienes varios canales de YouTube o cuentas de TikTok, elige en cuáles, o publica en todas a la vez.",
      },
      schedule: {
        title: "Programa y olvídate",
        desc: "Elige la hora, programa y listo. No tienes que volver a subir nada ni a iniciar sesión. Clip Dash publica automáticamente, y los comentarios de YouTube, Instagram, Facebook y Bluesky llegan a una sola bandeja.",
      },
    },
  },
  calendar: {
    titleLine1: "Todo tu calendario de contenido,",
    titleLine2: "en todas las plataformas.",
    subtitle:
      "Cada publicación programada en YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X y Pinterest, en una sola vista.",
    screenshotAlt: "Calendario de contenido de Clip Dash con un mes completo de publicaciones programadas en todas las plataformas",
  },
  linkInBio: {
    badge: "Incluido gratis · Sin costo extra",
    titleLead: "Tu página de link en la bio,",
    titleAccent: "gratis con cualquier plan.",
    subtitle:
      "La mayoría de los creadores paga por separado una herramienta de link en la bio y otra para programar. Con Clip Dash, la página de links viene gratis con tu suscripción. Y como ya sabe qué publicaste, se llena sola.",
    points: {
      handle: "Una página limpia en clipdash.org con tu propio nombre de usuario. La configuras en más o menos un minuto.",
      latestVideos: "Tus videos más recientes aparecen automáticamente, a partir de las publicaciones que ya programaste.",
      links: "Agrega hasta 50 links, cada uno con su propio contador de clics, para que veas qué toca tu público.",
      design: "Foto de perfil, bio y color de acento a tu gusto, con tema claro u oscuro.",
    },
    claimPage: "Reserva tu página, gratis con cualquier plan",
    example: {
      handle: "@tuusuario",
      bio: "Clips, videos y todo lo demás",
      links: {
        latestUpload: "Último video",
        stream: "Stream en Twitch",
        merch: "Tienda de merch",
      },
      recentContent: "Contenido reciente",
    },
  },
  timeSavings: {
    badge: "Es matemática simple",
    titleLead: "Deja de gastar tu tiempo",
    titleAccent: "en distribuir videos.",
    problem:
      "Publicar un clip en ocho apps significa iniciar sesión ocho veces, subirlo ocho veces y reescribir ocho descripciones. Ese tiempo debería ser para crear contenido, no para administrarlo.",
    solution: "Con Clip Dash subes y programas una sola vez, y el video se publica en todas las plataformas que elegiste.",
    // `before` and `after` are shown very large in a narrow column: keep them short.
    stats: {
      uploads: { before: "8 subidas", after: "1 subida", label: "para publicar en todas las plataformas", sub: "por video" },
      logins: { before: "8 accesos", after: "1 acceso", label: "una vez que conectas tus cuentas", sub: "siempre" },
      captions: {
        before: "1 texto",
        after: "8 textos",
        label: "cada plataforma lleva su propia descripción y sus propias opciones",
        sub: "con la misma subida",
      },
      platforms: {
        before: "1–2 plataformas",
        after: "Las 8",
        label: "plataformas a las que llegas con una sola subida",
        sub: "YouTube, TikTok, IG, FB, LinkedIn, Bluesky, X y Pinterest",
      },
    },
  },
  pricing: {
    badge: "Precios",
    titleLead: "Precios accesibles para",
    titleAccent: "creadores",
    subtitle: "Empieza a ahorrar tiempo de inmediato con Clip Dash.",
    monthly: "Mensual",
    yearly: "Anual",
    yearlyDiscount: "Ahorra {percent}%",
    perks: {
      trial: "7 días gratis",
      cancel: "Cancela cuando quieras",
      unlimited: "Programación ilimitada en los dos planes",
    },
    currencyNote: "Precios en dólares estadounidenses (USD).",
    perMonth: "/mes",
    billedMonthly: "Cobro mensual",
    billedYearly: "{price} en un cobro anual · Ahorra {savings}",
    startMonthly: "7 días gratis, luego {price}/mes",
    startYearly: "7 días gratis, luego {price}/año",
    included: "Incluye",
    bestValue: "Mejor valor",
    aiClips: "AI Clips",
    plans: {
      creator: {
        audience: "Para creadores independientes",
        name: "Creator",
        desc: "Ideal si publicas tus propios videos y quieres un solo sistema, claro y ordenado, para programar, responder comentarios y ver tus estadísticas.",
        features: {
          uploads: "Subidas y publicaciones programadas ilimitadas",
          storage: "25 GB de almacenamiento activo de video",
          platforms: "Las 8 plataformas compatibles",
          accounts: "Varias cuentas por plataforma",
          tags: "Sugerencias de hashtags con IA",
          comments: "Una sola bandeja de comentarios",
          analytics: "Panel de estadísticas",
          linkInBio: "Página de link en la bio gratis",
        },
      },
      team: {
        audience: "Para editores, marcas y equipos",
        name: "Team",
        desc: "Hecho para trabajar en equipo, cuando más de una persona necesita acceso a los videos, la programación, los comentarios y AI Clips.",
        features: {
          everything: "Todo lo de Creator, con 50 GB de almacenamiento activo de video",
          aiClips: "{aiClips}: convierte videos largos en clips cortos automáticamente",
          members: "Hasta 5 miembros en el equipo",
          connections: "Cuentas conectadas y programación compartidas",
          roles: "Permisos por rol (propietario, administrador, miembro)",
          library: "Biblioteca de videos y bandeja de comentarios compartidas",
          support: "Ayuda prioritaria por correo",
        },
      },
    },
  },
  supportedPlatforms: {
    title: "Plataformas compatibles",
    subtitle: "Publica en las 8 plataformas con una sola subida.",
  },
  faq: {
    title: "Preguntas frecuentes",
    subtitle: "Todo lo que necesitas saber antes de empezar.",
    items: {
      whySwitch: {
        q: "¿Por qué cambiar Buffer o Hootsuite por Clip Dash?",
        a: "Clip Dash está hecho específicamente para creadores de video. Subes un video una vez, ajustas las opciones de cada plataforma (como los niveles de privacidad de TikTok, Reels o Stories en Instagram y la visibilidad en YouTube), recibes sugerencias de hashtags con IA y eliges entre varias cuentas conectadas por plataforma.",
      },
      platforms: {
        q: "¿En qué plataformas puedo publicar?",
        a: "YouTube, TikTok, Instagram (Reels y Stories), Facebook, LinkedIn, Bluesky, X (Twitter) y Pinterest (Pines de video en cualquiera de tus tableros). Conecta todas las cuentas que quieras por plataforma y publica en todas con una sola subida. X es la excepción: sus reglas permiten una cuenta de X por publicación.",
      },
      clipImports: {
        q: "¿Puedo importar clips de Twitch o Kick?",
        a: "Sí. Pega el link de un clip de Twitch o Kick en la página Uploads (tus videos) y Clip Dash lo importa a tu biblioteca para que lo publiques en todas las plataformas que conectaste.",
      },
      linkInBio: {
        q: "¿La página de link en la bio es gratis de verdad?",
        a: "Sí. Viene incluida en todas las suscripciones de Clip Dash sin costo extra, tanto en el plan Creator como en el plan Team. Tienes una página con tu propio nombre de usuario, hasta 50 links, un contador de clics para cada link, foto de perfil, bio y color de acento a tu gusto, y tema claro u oscuro. Además, la sección Recent Content (contenido reciente) se llena automáticamente con los videos que ya publicaste con Clip Dash, así que siempre está al día sin que tengas que tocarla.",
      },
      accountsPerPlatform: {
        q: "¿Cuántas cuentas puedo conectar por plataforma?",
        a: "Ilimitadas. Conecta varios canales de YouTube, cuentas de TikTok, perfiles de Instagram y más. Al programar, eliges en qué cuentas publicar, incluso en todas a la vez con una sola subida. X permite una cuenta por publicación.",
      },
      contentTypes: {
        q: "¿Qué tipo de contenido puedo publicar?",
        a: "Video: videos y Shorts de YouTube, videos de TikTok, Reels de Instagram (hasta 15 min / 300 MB) y Stories (hasta 60 segundos), videos de Facebook, videos de LinkedIn, videos de Bluesky (hasta 10 min / 300 MB), videos de X y Pines de video de Pinterest. Cada plataforma tiene sus propios límites de tamaño y duración, y tus archivos también cuentan para el almacenamiento de tu plan. Los clips importados de Twitch y Kick pueden pesar hasta 2 GB.",
      },
      storage: {
        q: "¿Cuánto almacenamiento tengo?",
        a: "25 GB de almacenamiento activo en Creator y 50 GB en Team. Con las 3 publicaciones gratis tienes 5 GB. Los videos se borran automáticamente de nuestro almacenamiento cuando ya se publicaron en todas las plataformas que elegiste, y así se libera el espacio. Los videos de publicaciones fallidas pueden eliminarse cuando pasan unos 30 días de la hora programada. Los borradores se quedan, y cuentan para tu almacenamiento, hasta que los borres.",
      },
      reach: {
        q: "¿Mis publicaciones tendrán menos alcance si uso esta app?",
        a: "No. Clip Dash publica con la API oficial de cada plataforma, igual que otras herramientas para programar. No sabemos de ninguna penalización de alcance por publicar de esta forma.",
      },
      passwords: {
        q: "¿Tengo que compartir las contraseñas de mis redes sociales?",
        a: "Nunca. Inicias sesión directamente en cada plataforma (OAuth) y nosotros solo recibimos un token de acceso. Bluesky es distinto: ahí creas una contraseña de aplicación (App Password), que usamos una sola vez para iniciar sesión y no guardamos. Nunca escribas tu contraseña principal de Bluesky.",
      },
      postLimit: {
        q: "¿Cuántas publicaciones puedo programar al mes?",
        a: "Ilimitadas en los dos planes. No hay tope de publicaciones.",
      },
      multipleAccounts: {
        q: "¿Puedo publicar en varias cuentas al mismo tiempo?",
        a: "Sí. Si conectaste dos canales de YouTube, puedes marcar los dos al programar y Clip Dash publica el mismo video en ambos automáticamente. X es la excepción, con una cuenta por publicación.",
      },
      trialCard: {
        q: "¿Necesito una tarjeta de crédito para la prueba gratis?",
        a: "Cada espacio de trabajo tiene 3 publicaciones gratis sin tarjeta. Si envías el mismo video o texto a varias plataformas a la vez, cuenta como una publicación. Los fallos no cuentan. AI Clips y los enlaces en X requieren un plan. Para activar la prueba de 7 días sí se pide una al momento del pago. No se te cobra nada hasta que termine la prueba, y puedes cancelar antes.",
      },
      cancel: {
        q: "¿Puedo cancelar cuando quiera?",
        a: "Sí. Cancela en cualquier momento desde Settings → Subscription (suscripción). Conservas el acceso hasta el final del periodo que ya pagaste.",
      },
      refund: {
        q: "¿Puedo pedir un reembolso?",
        a: "Los reembolsos se explican en la sección 10 de nuestros Términos del servicio (clipdash.org/terms). Si un cobro no te parece correcto, escribe a {email} y lo revisamos.",
      },
      otherQuestion: {
        q: "Tengo otra pregunta",
        a: "Escríbenos a {email} y te respondemos en un plazo de un día hábil.",
      },
    },
  },
  finalCta: {
    title: "Deja de publicar a mano. Empieza a crecer.",
    subtitle:
      "Cada espacio de trabajo tiene 3 publicaciones gratis sin tarjeta. Se pide una tarjeta al activar la prueba y no se te cobra nada hasta que termine. Cancela cuando quieras.",
    startTrial: "Publica 3 veces gratis →",
  },
};
