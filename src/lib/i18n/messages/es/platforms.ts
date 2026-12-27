import type { PlatformsMessages } from "../en/platforms";

export const platforms: PlatformsMessages = {
  list: {
    meta: {
      title: "Plataformas compatibles",
      description: "Programa un video en YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X y Pinterest con una sola subida.",
    },
    title: "Programa en ocho plataformas con una sola subida",
    subtitle:
      "Clip Dash publica tu video en las cuentas que ya tienes. Súbelo una vez, ajusta las opciones de cada plataforma y elige la hora.",
    learnMore: "Más información",
  },
  detail: {
    meta: {
      title: "Programar videos en {platform}",
      description: "Sube un video una vez y prográmalo en {platform} y en otras siete plataformas con Clip Dash.",
    },
    allPlatforms: "Todas las plataformas",
    title: "Programa videos en {platform} con Clip Dash",
    subtitle:
      "Sube un video una vez, elige la hora y Clip Dash lo publica en tu cuenta de {platform}. Con la misma subida también puedes publicarlo en tus otras plataformas.",
    seePricing: "Ver precios",
    separateService:
      "Aquí te registras en Clip Dash, un servicio independiente que no es operado por {platform}. Solo conectas la cuenta de {platform} que ya tienes.",
    howItWorks: {
      title: "Cómo funciona",
      steps: {
        connect: "Conecta tu cuenta de {platform} a Clip Dash.",
        upload: "Sube un video o pega el link de un clip de Twitch o Kick.",
        schedule:
          "Ajusta las opciones de {platform} que ves abajo, elige la hora y programa. Clip Dash publica por ti, aunque no tengas conexión.",
      },
    },
    optionsTitle: "Opciones de {platform} en Clip Dash",
    noteLabel: "Nota:",
    ready: {
      title: "¿Todo listo para programar tu primera publicación?",
      text: "Conecta tu cuenta de {platform} en Settings (configuración) y empieza a programar.",
    },
    noAccount: "¿Todavía no tienes cuenta de {platform}? Se crea directamente en {platform}, no aquí: {link}",
    openPlatform: "abrir {platform}",
  },
  items: {
    youtube: {
      name: "YouTube",
      tagline: "Videos y Shorts",
      description: "Programa y publica automáticamente videos y Shorts en tu canal de YouTube, con control total de la privacidad, las categorías, los comentarios y las miniaturas.",
      features: {
        privacy: { label: "Privacidad", detail: "Elige Público, No listado o Privado para cada video que subas." },
        thumbnail: { label: "Miniatura", detail: "Sube una miniatura personalizada (se recomienda 1280×720) para reemplazar la que se genera automáticamente." },
        category: { label: "Categoría", detail: "Elige entre las 14 categorías de YouTube, como Videojuegos, Educación, Entretenimiento y más." },
        notifySubscribers: { label: "Notificar a los suscriptores", detail: "Decide si tus suscriptores reciben una notificación cuando se publica el video." },
        comments: { label: "Permitir comentarios", detail: "Activa o desactiva la sección de comentarios del video." },
        embedding: { label: "Permitir inserción", detail: "Decide si otros sitios pueden insertar tu video." },
        madeForKids: { label: "Contenido para niños", detail: "Marca los videos creados para niños, como pide YouTube por la ley COPPA." },
        statistics: { label: "Estadísticas públicas", detail: "Elige si las estadísticas ampliadas del video son públicas. YouTube sigue mostrando los Me gusta y las vistas." },
      },
      note: null,
    },
    tiktok: {
      name: "TikTok",
      tagline: "Video corto",
      description: "Publica videos directamente en tu cuenta de TikTok, con opciones de privacidad, control de interacciones y divulgación de contenido comercial.",
      features: {
        privacy: { label: "Nivel de privacidad", detail: "Las opciones se cargan directamente de tu cuenta de creador de TikTok: Público, Amigos, Seguidores o Privado (solo tú)." },
        comments: { label: "Permitir comentarios", detail: "Decide si se puede comentar en la publicación." },
        duet: { label: "Permitir Duet (Dúo)", detail: "Activa o desactiva la función Duet para este video." },
        stitch: { label: "Permitir Stitch (Pegar)", detail: "Activa o desactiva la función Stitch para este video." },
        disclosure: { label: "Divulgación de contenido comercial", detail: "TikTok la exige para el contenido promocional. Incluye las opciones Contenido promocional (tu propia marca) y Colaboración pagada." },
        aiGenerated: { label: "Contenido generado con IA", detail: "Marca el video como generado con IA, según las reglas de divulgación de TikTok." },
        music: { label: "Confirmación de uso de música", detail: "Confirma que tienes los derechos de la música que usas en el video, como exige TikTok." },
      },
      note: null,
    },
    instagram: {
      name: "Instagram",
      tagline: "Reels y Stories",
      description: "Publica Reels y Stories en tu cuenta de empresa o de creador de Instagram. Clip Dash puede agregar el primer comentario en tus Reels.",
      features: {
        postType: { label: "Tipo de publicación", detail: "Elige entre Reel (publicación de video normal) o Story (desaparece después de 24 horas)." },
        firstComment: { label: "Primer comentario", detail: "Escribe un primer comentario (ideal para hashtags) y Clip Dash lo agrega a tu Reel después de publicarlo. No está disponible para Stories." },
        processing: { label: "Procesamiento del video", detail: "Instagram procesa el video primero. Clip Dash revisa cómo va y lo publica cuando está listo." },
      },
      note: "Solo funciona con cuentas de empresa y de creador de Instagram. Las cuentas personales no pueden usar la Content Publishing API. Puedes cambiar tu tipo de cuenta gratis en la app de Instagram, en Configuración → Cuenta → Cambiar a cuenta profesional.",
    },
    facebook: {
      name: "Facebook",
      tagline: "Videos en páginas",
      description: "Publica videos en la página de Facebook que conectaste, con título, descripción y miniatura.",
      features: {
        page: { label: "Publicación en páginas", detail: "Los videos se publican en tu página de Facebook (no en tu perfil personal)." },
        titleDescription: { label: "Título y descripción", detail: "El título y la descripción generales se usan como título y descripción del video en Facebook." },
        thumbnail: { label: "Miniatura", detail: "Sube una miniatura personalizada que se muestra antes de reproducir el video." },
      },
      note: null,
    },
    linkedin: {
      name: "LinkedIn",
      tagline: "Video profesional",
      description: "Comparte videos en tu perfil de LinkedIn, con un título y una descripción pensados para un público profesional.",
      features: {
        videoPost: { label: "Publicación de video", detail: "Los videos se suben como publicaciones de video nativas de LinkedIn en tu perfil personal." },
        commentary: { label: "Texto de la publicación", detail: "El título y la descripción se envían como el texto que acompaña al video." },
        thumbnail: { label: "Miniatura", detail: "Puedes subir una miniatura personalizada junto con el video." },
      },
      note: null,
    },
    bluesky: {
      name: "Bluesky",
      tagline: "Abierta y descentralizada",
      description: "Publica videos en Bluesky con su propio texto. Te conectas con una contraseña de aplicación, nunca con la principal.",
      features: {
        videoPosts: { label: "Publicaciones de video", detail: "Los videos se suben como videos nativos de Bluesky con la API de AT Protocol." },
        caption: { label: "Texto", detail: "La descripción de la publicación se usa como texto en Bluesky." },
        appPassword: { label: "Contraseña de aplicación", detail: "Bluesky usa contraseñas de aplicación en lugar de OAuth. Crea una en bsky.app → Settings (configuración) → App Passwords (contraseñas de aplicación). Tu contraseña principal nunca se guarda." },
        processing: { label: "Procesamiento del video", detail: "Bluesky procesa el video primero. Clip Dash revisa cómo va y lo publica cuando está listo." },
      },
      note: "Conecta Bluesky con tu nombre de usuario (por ejemplo, tunombre.bsky.social) y una contraseña de aplicación (App Password) creada en la configuración de Bluesky. No se acepta la contraseña normal de la cuenta.",
    },
    x: {
      name: "X (Twitter)",
      tagline: "Publicaciones de video",
      description: "Publica videos en X con su propio texto y elige quién puede responder.",
      features: {
        videoUpload: { label: "Video adjunto", detail: "El video se adjunta a tu publicación en X. X permite una cuenta de X por publicación." },
        caption: { label: "Texto", detail: "La descripción de la publicación se usa como texto en X (máximo 280 caracteres)." },
        replies: { label: "Quién puede responder", detail: "Elige quién puede responder a la publicación: todo el mundo o un grupo más pequeño, como las cuentas que sigues." },
        signIn: { label: "Inicio de sesión seguro", detail: "Autorizas a Clip Dash en el propio sitio de X, así que nunca vemos tu contraseña de X." },
      },
      note: null,
    },
    pinterest: {
      name: "Pinterest",
      tagline: "Pines de video",
      description: "Publica Pines de video en el tablero de Pinterest que elijas, con título, descripción y link.",
      features: {
        videoPin: { label: "Pin de video", detail: "Los videos se publican como Pines de video nativos con la API v5 de Pinterest." },
        board: { label: "Elección de tablero", detail: "Elige en qué tablero de tu cuenta conectada se publica cada Pin." },
        titleDescription: { label: "Título y descripción", detail: "El título de la publicación pasa a ser el título del Pin, y la descripción, su descripción." },
        link: { label: "Link de destino", detail: "Agrega un link para que el Pin lleve tráfico a tu sitio, tu canal o tu página de link en la bio." },
      },
      note: "Para publicar con la API, Pinterest pide una cuenta de empresa (puedes convertir tu cuenta personal gratis).",
    },
  },
};
