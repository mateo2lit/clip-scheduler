import type { SupportMessages } from "../en/support";

export const support: SupportMessages = {
  meta: {
    title: "Ayuda",
    description: "Respuestas sobre cuentas conectadas, programación, cobros y almacenamiento en Clip Dash, y cómo contactarnos.",
  },
  signIn: "Iniciar sesión",
  supportBadge: "Ayuda",
  helpCenterBadge: "Centro de ayuda",
  title: "Ayuda",
  subtitleSignedIn: "Consulta las preguntas frecuentes, envía un ticket o lee guías para creadores.",
  subtitleSignedOut: "Consulta las preguntas frecuentes, lee guías para creadores o escríbenos un correo.",
  emailPrompt: "¿No puedes iniciar sesión o tienes una pregunta antes de registrarte? Escribe a {email} y te respondemos por ahí.",
  tabs: {
    faq: "Preguntas frecuentes",
    contact: "Contacto",
    submit: "Enviar ticket",
    tickets: "Mis tickets",
    articles: "Artículos",
  },
  signedOut: {
    submit: {
      title: "Escríbenos un correo",
      text: "Escribe a {email}. Si es sobre una cuenta que ya tienes, usa el correo con el que te registraste o dinos cuál es.",
      signIn: "Inicia sesión para enviar un ticket",
    },
    tickets: {
      title: "Inicia sesión para ver tus tickets",
      text: "¿No tienes acceso a tu cuenta? Escribe a {email}. Si es sobre una cuenta que ya tienes, usa el correo con el que te registraste o dinos cuál es.",
      signIn: "Iniciar sesión",
    },
    writeEmail: "Escribir un correo",
  },
  form: {
    title: "Enviar un ticket de ayuda",
    type: "Tipo",
    subject: "Asunto",
    subjectPlaceholder: "Resumen breve del problema",
    description: "Descripción",
    descriptionPlaceholder: "Describe tu problema con detalle. Si es un error, incluye los pasos para reproducirlo.",
    submit: "Enviar ticket",
    submitting: "Enviando…",
    preferEmail: "¿Prefieres el correo? Escribe a {email}.",
    failed: "No se pudo enviar el ticket",
    failedTryAgain: "No se pudo enviar el ticket. Inténtalo de nuevo.",
  },
  submitted: {
    title: "Ticket enviado",
    text: "Te responderemos pronto. Revisa tu correo: te enviamos una confirmación.",
    viewTickets: "Ver mis tickets",
    submitAnother: "Enviar otro",
  },
  tickets: {
    emptyTitle: "Todavía no hay tickets",
    emptyText: "Envía un ticket si tienes una pregunta, encontraste un error o necesitas ayuda con un cobro.",
    submitTicket: "Enviar un ticket",
    showDetails: "Ver detalles",
    hideDetails: "Ocultar detalles",
    reply: "Respuesta del equipo de ayuda",
  },
  ticketTypes: {
    question: "Pregunta",
    bug: "Reporte de error",
    billing: "Facturación",
    feature: "Sugerencia de función",
  },
  ticketStatuses: {
    open: "Abierto",
    in_progress: "En proceso",
    resolved: "Resuelto",
  },
  faq: {
    gettingStarted: {
      category: "Primeros pasos",
      items: {
        connectAccounts: {
          q: "¿Cómo conecto mis cuentas de redes sociales?",
          a: "Ve a Settings → Connected Accounts (cuentas conectadas) y haz clic en la plataforma que quieres conectar. Pasarás por un proceso de OAuth en el que autorizas a Clip Dash. Puedes conectar varias cuentas por plataforma: por ejemplo, dos canales de YouTube o dos páginas de Facebook.",
        },
        formats: {
          q: "¿Qué formatos de video y tamaños de archivo se aceptan?",
          a: "Clip Dash acepta archivos MP4, MOV y WebM. El límite de almacenamiento depende de tu plan: Creator tiene 25 GB de almacenamiento activo y Team tiene 50 GB. Límites por plataforma: YouTube 256 GB, TikTok 4 GB, Reels de Instagram 300 MB (Stories 100 MB), Facebook 10 GB, LinkedIn 5 GB, Bluesky 300 MB, X 512 MB, Pinterest 2 GB. Recomendamos MP4 con H.264, que es lo más compatible.",
        },
        autoPublishing: {
          q: "¿Cómo funciona la publicación automática?",
          a: "Un proceso en el servidor se ejecuta cada minuto y toma las publicaciones programadas para ese momento. Usa las credenciales OAuth que guardamos para publicar en tu nombre, y te avisa por correo si una publicación salió bien o falló, a menos que desactives esos correos. No necesitas tener la sesión abierta ni hacer nada: es totalmente automático.",
        },
        online: {
          q: "¿Tengo que estar en línea cuando salen mis publicaciones?",
          a: "No. Todo se publica desde el servidor. Cuando programas una publicación, Clip Dash se encarga del resto. Puedes cerrar la app, desconectarte o irte a dormir: el servidor publica a la hora programada.",
        },
      },
    },
    scheduling: {
      category: "Programación",
      items: {
        queue: {
          q: "¿Qué es la cola (Queue)?",
          a: "La cola (Queue) te permite definir horarios fijos en Settings → Queue (por ejemplo, lunes a las 9 a.m. y miércoles a las 6 p.m.). Cuando subes un video, puedes hacer clic en \"Add to Queue\" (agregar a la cola) en lugar de elegir una hora, y Clip Dash le asigna automáticamente el próximo horario disponible.",
        },
        multiplePlatforms: {
          q: "¿Puedo publicar en varias plataformas al mismo tiempo?",
          a: "Sí. En la página para subir videos, selecciona todas las plataformas y cuentas que quieras. Clip Dash crea una publicación programada para cada cuenta, así que todas salen más o menos a la misma hora sin trabajo extra. X es la excepción: sus reglas permiten una cuenta de X por publicación.",
        },
        failedPost: {
          q: "¿Qué pasa si una publicación falla?",
          a: "La publicación se queda en tu lista Scheduled (programadas) con el estado \"Failed\" (fallida) y muestra el motivo. También te avisamos por correo, a menos que lo hayas desactivado. Cuando resuelvas el problema (por ejemplo, al volver a conectar la plataforma), puedes reintentar la publicación desde la página Scheduled.",
        },
        captions: {
          q: "¿Puedo programar una descripción distinta para cada plataforma?",
          a: "Sí. En la página para subir videos, abre el panel de opciones de cualquier plataforma. Ahí puedes poner un título y una descripción solo para esa plataforma. LinkedIn también tiene una opción de visibilidad: Public (público) o Connections only (solo contactos).",
        },
      },
    },
    platforms: {
      category: "Plataformas",
      items: {
        tiktokPosting: {
          q: "¿Por qué no puedo publicar en TikTok?",
          a: "TikTok exige una aprobación de la Content Posting API para el permiso video.publish. Clip Dash ya tiene esa aprobación (marzo de 2026). Si la publicación falla, abre Settings → Connected Accounts (cuentas conectadas), haz clic en \"Reconnect\" (volver a conectar) o en \"+ Add account\" (agregar cuenta), e inicia sesión en la misma cuenta de TikTok. No la desconectes antes, o sus publicaciones programadas no saldrán.",
        },
        multipleAccounts: {
          q: "¿Puedo conectar más de una cuenta por plataforma?",
          a: "Sí, todas las plataformas admiten varias cuentas. Conecta cada cuenta por separado en Settings → Connected Accounts (cuentas conectadas). En la página para subir videos, cada cuenta conectada aparece con su propia casilla para que elijas exactamente en cuáles publicar. X permite una cuenta por publicación.",
        },
        reconnect: {
          q: "Mi cuenta muestra un aviso para volver a conectarla. ¿Qué hago?",
          a: "Los tokens de OAuth vencen con el tiempo: los de Facebook/Instagram/LinkedIn duran unos 60 días, y algunas plataformas los anulan cuando cambian los permisos. Ve a Settings → Connected Accounts (cuentas conectadas), haz clic en Reconnect (volver a conectar) e inicia sesión en la misma cuenta. No la desconectes antes, o sus publicaciones programadas no saldrán. Después de eso, tus publicaciones programadas usan el nuevo inicio de sesión.",
        },
        limits: {
          q: "¿Cuáles son los límites de tamaño y duración de video en cada plataforma?",
          a: "TikTok: 4 GB (la duración máxima depende de tu cuenta de TikTok). Instagram: Reels 300 MB / 15 min, Stories 100 MB / 60 segundos. YouTube: 256 GB / 12 horas. Facebook: 10 GB / 4 horas. LinkedIn: 5 GB / 15 min. Bluesky: 300 MB / 10 minutos. Para videos cortos, recomendamos no pasar de 60 segundos para lograr el máximo alcance.",
        },
      },
    },
    billing: {
      category: "Facturación",
      items: {
        planDifference: {
          q: "¿Cuál es la diferencia entre los planes Creator y Team?",
          a: "Creator ({creatorPrice}/mes): 1 usuario, 25 GB de almacenamiento activo, las 8 plataformas. Team ({teamPrice}/mes): varios usuarios en un mismo espacio de trabajo, 50 GB de almacenamiento activo, cuentas compartidas para que todo el equipo publique desde las mismas, y AI Clips.",
        },
        storage: {
          q: "¿Cómo funciona el almacenamiento?",
          a: "Solo cuentan los archivos activos, es decir, los videos que todavía no se han publicado. Cuando salen todas las publicaciones de un video, el archivo original se borra automáticamente del almacenamiento. El límite se revisa al momento de subir: si un archivo nuevo supera el límite de tu plan, verás un error.",
        },
        cancel: {
          q: "¿Puedo cancelar cuando quiera?",
          a: "Sí. Ve a Settings → Subscription (suscripción) y haz clic en \"Manage\" (administrar) para abrir el portal de clientes de Stripe. Ahí puedes cancelar. Tu suscripción sigue activa hasta el final del periodo de facturación actual.",
        },
        switchPlans: {
          q: "¿Puedo cambiar entre los planes Creator y Team?",
          a: "Sí, desde el portal de Stripe en Settings → Subscription (suscripción). Si subes de plan, el cambio es inmediato y se cobra la parte proporcional. Si bajas de plan, el cambio se aplica en el siguiente ciclo de facturación. Creator es un plan para una sola persona y no permite invitar a nadie, así que quita a los miembros de tu equipo en Settings → Team (equipo) antes de bajar de plan.",
        },
      },
    },
    account: {
      category: "Cuenta",
      items: {
        teamMembers: {
          q: "¿Cómo agrego miembros a mi equipo?",
          a: "Los miembros de equipo solo están disponibles en el plan Team. Ve a Settings → Team (equipo) y escribe el correo de la persona que quieres invitar. La invitación queda pendiente hasta que esa persona inicia sesión con ese correo y la acepta. Entra como Member (miembro): puede publicar y programar, pero no administrar cuentas ni cobros. Después puedes pasarla a Admin (administrador), que también puede conectar y desconectar cuentas.",
        },
        deleteAccount: {
          q: "¿Cómo elimino mi cuenta?",
          a: "Ve a Settings → Danger Zone (zona de peligro) y haz clic en \"Delete\" (eliminar). Para confirmar, tendrás que escribir \"DELETE MY ACCOUNT\". Esto elimina para siempre tu cuenta, todos los videos que subiste, las publicaciones programadas, las cuentas conectadas y los datos del equipo. No se puede deshacer.",
        },
        dataStored: {
          q: "¿Dónde se guardan mis datos?",
          a: "Los archivos de video se guardan en Supabase Storage, que funciona sobre AWS. Los archivos originales se borran automáticamente cuando salen todas las publicaciones programadas de ese video. El archivo de una publicación fallida puede eliminarse cuando pasan unos 30 días de su hora programada. Los datos de la cuenta y el historial de publicaciones se conservan en nuestra base de datos hasta que elimines tu cuenta.",
        },
      },
    },
  },
  articles: {
    bestTimes: {
      title: "Las mejores horas para publicar en cada plataforma en 2026",
      excerpt:
        "Por dónde empezar en las ocho plataformas según dos estudios de 2026, y cómo encontrar tu mejor hora.",
      readTime: "4 min de lectura",
      content: `No hay una hora que le funcione a todo el mundo. Estos son los mejores horarios de dos estudios de 2026, de Sprout Social y Buffer. Los dos usan la hora local. Pruébalos primero y luego revisa tus resultados en tu página Analytics (estadísticas):

**TikTok:** Sprout Social dice martes de 2 a 6 p.m. y miércoles de 1 a 8 p.m. Buffer dice domingo a las 9 a.m. y luego lunes a la 1 p.m.

**Instagram:** Sprout Social dice martes de 1 a 7 p.m. y miércoles de 12 a 9 p.m. Buffer dice jueves a las 9 a.m.

**YouTube:** Buffer dice domingo a las 10 a.m. para videos largos y viernes a las 4 p.m. para Shorts. El propio YouTube dice que no se sabe que la hora de publicación influya en cómo le va a un video a largo plazo.

**Facebook:** Sprout Social dice martes y miércoles de 12 a 8 p.m. Buffer dice jueves a las 9 a.m.

**LinkedIn:** Sprout Social dice martes de 11 a.m. a 5 p.m. y miércoles de 11 a.m. a 4 p.m. Buffer dice miércoles y viernes a las 4 p.m.

**X:** Sprout Social dice de martes a jueves, de 12 a 6 p.m. Buffer dice martes a las 9 a.m.

**Pinterest:** Sprout Social dice martes de 10 a.m. a 1 p.m. y miércoles de 8 a.m. a 1 p.m. Buffer no la incluye.

**Bluesky:** Buffer dice sábado a las 5 p.m. y luego sábado a las 6 p.m. Sprout Social no la incluye.

**Por qué no coinciden:** cada empresa analiza las publicaciones de sus propios clientes y mide los resultados a su manera. Son promedios, no una promesa.

**Cómo encontrar tu hora:** elige una hora por plataforma y mantenla unas semanas. Después prueba otra y compara videos parecidos. La cola (Queue) de Clip Dash mantiene fijos los horarios, así que no tienes que estar en línea para publicar.

**Fuentes (consultadas en diciembre de 2026):** sproutsocial.com/insights/best-times-to-post-on-social-media, buffer.com/resources/best-time-to-post-social-media, buffer.com/resources/best-time-to-post-on-bluesky, support.google.com/youtube/answer/141805`,
    },
    repurpose: {
      title: "Cómo reutilizar un video en 8 plataformas sin perder calidad",
      excerpt:
        "Cómo adaptar una sola grabación para YouTube, TikTok, Reels de Instagram, Facebook, LinkedIn, Bluesky y X con muy poca edición extra.",
      readTime: "5 min de lectura",
      content: `El error de la mayoría de los creadores: volver a grabar seis versiones distintas del mismo video. Hay una forma más inteligente de hacerlo.

**Empieza en horizontal (16:9) para YouTube.** Graba tu contenido principal en horizontal, en 1080p o 4K. Ese es el video que subes a YouTube.

**Recorta a 9:16 para las plataformas verticales.** TikTok, los Reels de Instagram y los Reels de Facebook piden video vertical. Exporta un recorte de 1080×1920 con tu programa de edición. La mayoría de las cámaras y los celulares actuales graban con suficiente resolución para que el recorte se vea bien.

**En Bluesky, no pases de 300 MB ni de 10 minutos.** Es el límite de la propia plataforma, y la mayoría de los clips está muy por debajo.

**Adapta la descripción al tono de cada plataforma.** En TikTok funcionan las descripciones informales que enganchan desde la primera línea. En LinkedIn, un enfoque profesional. Instagram queda en un punto medio. Con las descripciones por plataforma de Clip Dash, escribes una vez y personalizas cada una sin volver a subir el video.

**Sube una vez y personaliza en Clip Dash.** Sube tu video a Clip Dash y luego abre el panel de opciones de cada plataforma para pegar la descripción que le toca. Una sola subida, seis publicaciones a la medida, todo programado.

Con este método, una sesión de grabación de 2 horas se convierte en contenido para las ocho plataformas durante toda la semana.`,
    },
    batching: {
      title: "Crear contenido en lote: programa un mes de publicaciones en una tarde",
      excerpt:
        "La guía para creadores que quieren llenar su calendario de contenido por adelantado y no fallar ni un día.",
      readTime: "6 min de lectura",
      content: `Crear contenido en lote (content batching) es producir y programar mucho contenido en una sola sesión de trabajo, en lugar de hacerlo día por día.

**El proceso:**
1. Aparta de 3 a 4 horas un domingo por la tarde.
2. Graba de 8 a 12 clips cortos en una sesión. Prepara el espacio una sola vez y cambia de ángulo entre tomas.
3. Haz una edición ligera: cortes, subtítulos y quizá algo de música. Que sea rápido.
4. Sube todos los videos a Clip Dash.
5. Usa la cola (Queue) para asignar automáticamente cada video a tus próximos horarios disponibles.
6. Escribe las descripciones de todos los videos de una vez, mientras estás en modo "escritura".

**El resultado:** más de 30 días de contenido repartido en 8 plataformas, todo automatizado. Mantienes una presencia constante sin pensar en las redes durante la semana.

**Consejos para aprovechar mejor cada sesión:**
- Graba tomas de apoyo (b-roll) entre toma y toma para tener variedad sin esfuerzo extra.
- Agrupa temas parecidos: así no pierdes la concentración.
- Crea plantillas para tus series fijas (por ejemplo, "Consejo de la semana #X") y así solo escribes la parte que cambia.
- Pon tu mejor contenido al principio del mes, cuando tienes más energía.

Al trabajar en lote ya no tienes que decidir cada día qué publicar, y así es más fácil ser constante.`,
    },
    videoSpecs: {
      title: "Medidas y formatos de video corto: los requisitos de cada plataforma",
      excerpt:
        "Resolución, relación de aspecto, tamaño de archivo y duración máxima para TikTok, Reels de Instagram, YouTube Shorts, Reels de Facebook, LinkedIn y Bluesky.",
      readTime: "3 min de lectura",
      content: `Referencia rápida de todas las plataformas compatibles con Clip Dash:

| Plataforma | Resolución | Relación de aspecto | Tamaño máximo | Duración máxima | Recomendado |
|----------|------------|--------------|---------------|------------|-------------|
| TikTok | 1080×1920 | 9:16 | 4 GB | Depende de tu cuenta | 15–60 s |
| Reels de Instagram | 1080×1920 | 9:16 | 300 MB | 15 min | 15–30 s |
| YouTube Shorts | 1080×1920 | 9:16 | 256 GB | 3 min | Menos de 60 s |
| Reels de Facebook | 1080×1920 | 9:16 | 10 GB | 90 s | 15–60 s |
| LinkedIn | 1080×1920 o 1920×1080 | 9:16 o 16:9 | 5 GB | 15 min | Menos de 3 min |
| Bluesky | 1080×1920 | 9:16 | 300 MB | 10 min | Menos de 60 s |

**Formato:** MP4 con códec de video H.264 y audio AAC funciona en todas las plataformas. Evita HEVC/H.265 para tener la mayor compatibilidad.

**Nota sobre Bluesky:** la cuenta necesita un correo verificado para publicar video, y Bluesky limita cuántos videos puede publicar una cuenta al día.

**YouTube Shorts:** los videos verticales o cuadrados de hasta 3 minutos cuentan como Shorts.`,
    },
    tiktokViews: {
      title: "Por qué bajaron tus vistas en TikTok (y cómo solucionarlo)",
      excerpt:
        "Qué cambió en el algoritmo de TikTok en 2026 y qué hacen distinto los mejores creadores.",
      readTime: "5 min de lectura",
      content: `El algoritmo de la sección "Para ti" (FYP) de TikTok cambió bastante. Esto es lo que hace que te descubran en 2026:

**Que vean el video completo > cantidad de Me gusta.** Para posicionar un video, TikTok ahora le da más peso al porcentaje de gente que lo termina y a las repeticiones que a los Me gusta. Un video que 1,000 personas ven dos veces le gana a uno que 10,000 personas saltan a los 2 segundos.

**El gancho en los primeros 2 segundos no es negociable.** Tienes una sola oportunidad para frenar el scroll. Abre con movimiento, una pregunta, algo que impacte a la vista o una frase que pida respuesta. No empieces con una pantalla de título ni con un zoom lento.

**Las palabras clave en la descripción influyen en la distribución.** El buscador de TikTok ya es una de las principales formas de descubrir contenido. Si incluyes palabras clave relevantes en tu descripción (no solo hashtags), tienes más posibilidades de aparecer en los resultados de búsqueda.

**La constancia le gana al intento de hacerse viral.** De 3 a 5 publicaciones por semana durante tres meses rinden más que publicaciones de mucha calidad de vez en cuando. El algoritmo premia a las cuentas que puede predecir.

**Evita republicar contenido con marcas de agua.** Los sistemas de TikTok detectan las marcas de agua de otras plataformas y le quitan prioridad a ese contenido en la sección "Para ti". Sube siempre el video directamente, que es justo lo que hace Clip Dash: cuando publica en TikTok, sube el archivo original por medio de la Content Posting API, con metadatos limpios.

**La solución si bajaron tus vistas:** publica con constancia durante 30 días, concéntrate en los ganchos y revisa en tus estadísticas cuánta gente termina tus videos. Optimiza para eso, no para los Me gusta.`,
    },
    burnout: {
      title: "Cómo crecer en varias plataformas sin agotarte",
      excerpt:
        "Una estrategia sostenible para creadores que quieren alcance en varias plataformas sin pasar todo el día en redes sociales.",
      readTime: "5 min de lectura",
      content: `**El error:** tratar cada plataforma como un trabajo de tiempo completo aparte: escribir contenido único, publicar a mano y medir cada una por separado.

**La solución:** un contenido central que se reparte a todas las plataformas (hub-and-spoke).

**Cómo funciona:**
1. Crea un contenido "pilar" por semana: un video corto bien producido, un tutorial, una historia.
2. Súbelo a Clip Dash una sola vez.
3. Deja que Clip Dash lo distribuya en las 8 plataformas al mismo tiempo.
4. Dedica tu "tiempo social" a interactuar solo en tus 1–2 plataformas principales.

**Por qué funciona:** el público de cada plataforma te descubre de forma orgánica. No tienes que publicar a mano en TikTok Y en Instagram Y en YouTube Y en LinkedIn. La automatización se encarga de distribuir; tu energía va a la comunidad.

**Cómo saber cuáles son tus plataformas principales:** revisa la página Analytics (estadísticas) de Clip Dash después de 30 días de publicar. Fíjate en qué plataformas generan interacción real (comentarios, tiempo de reproducción) y cuáles solo dan vistas para presumir. Concentra tu interacción en esas 1–2 plataformas y deja las demás en piloto automático.

**Señales de que el contenido te está agotando:**
- Te pesan los días en que toca subir videos
- Publicas sin constancia "porque no tienes tiempo"
- Pasas más tiempo en la logística que creando

Clip Dash se hizo justamente para quitarte la logística de encima. Si todavía pasas horas publicando a mano, no le estás sacando provecho a la herramienta. Configura tu cola (Queue), produce en lote y recupera tu energía creativa.`,
    },
  },
};
