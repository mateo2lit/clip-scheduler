import type { PlatformsMessages } from "../en/platforms";

export const platforms: PlatformsMessages = {
  list: {
    meta: {
      title: "Plataformas disponíveis",
      description: "Agende um vídeo no YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X e Pinterest com um só upload.",
    },
    title: "Agende em oito plataformas com um só upload",
    subtitle:
      "O Clip Dash posta seu vídeo nas contas que você já tem. Suba uma vez, ajuste as opções de cada plataforma e escolha o horário.",
    learnMore: "Saiba mais",
  },
  detail: {
    meta: {
      title: "Agendar vídeos no {platform}",
      description: "Suba um vídeo uma vez e agende no {platform} e em outras sete plataformas com o Clip Dash.",
    },
    allPlatforms: "Todas as plataformas",
    title: "Agende vídeos no {platform} com o Clip Dash",
    subtitle:
      "Suba um vídeo uma vez, escolha o horário e o Clip Dash posta na sua conta do {platform}. O mesmo upload também pode ir para suas outras plataformas.",
    seePricing: "Ver preços",
    separateService:
      "Aqui você se cadastra no Clip Dash, um serviço independente que não é operado pelo {platform}. Você só conecta a conta do {platform} que já tem.",
    howItWorks: {
      title: "Como funciona",
      steps: {
        connect: "Conecte sua conta do {platform} ao Clip Dash.",
        upload: "Suba um vídeo ou cole o link de um clipe da Twitch ou da Kick.",
        schedule:
          "Ajuste as opções do {platform} listadas abaixo, escolha o horário e agende. O Clip Dash posta por você, mesmo quando você está offline.",
      },
    },
    optionsTitle: "Opções do {platform} no Clip Dash",
    noteLabel: "Observação:",
    ready: {
      title: "Tudo pronto para agendar seu primeiro post?",
      text: "Conecte sua conta do {platform} em Settings (configurações) e comece a agendar.",
    },
    noAccount: "Ainda não tem conta no {platform}? Ela é criada no próprio {platform}, não aqui: {link}",
    openPlatform: "abrir o {platform}",
  },
  items: {
    youtube: {
      name: "YouTube",
      tagline: "Vídeos e Shorts",
      description: "Agende e publique automaticamente vídeos e Shorts no seu canal do YouTube, com controle total de privacidade, categorias, comentários e miniaturas.",
      features: {
        privacy: { label: "Privacidade", detail: "Escolha Público, Não listado ou Privado para cada upload." },
        thumbnail: { label: "Miniatura", detail: "Suba uma miniatura personalizada (recomendamos 1280×720) para substituir a que é gerada automaticamente." },
        category: { label: "Categoria", detail: "Escolha entre todas as 14 categorias do YouTube, como Jogos, Educação, Entretenimento e outras." },
        notifySubscribers: { label: "Notificar inscritos", detail: "Defina se os inscritos recebem uma notificação quando o vídeo vai ao ar." },
        comments: { label: "Permitir comentários", detail: "Ative ou desative a seção de comentários do vídeo." },
        embedding: { label: "Permitir incorporação", detail: "Defina se outros sites podem incorporar seu vídeo." },
        madeForKids: { label: "Conteúdo para crianças", detail: "Marque os vídeos feitos para crianças, como o YouTube exige por causa da lei COPPA." },
        statistics: { label: "Estatísticas públicas", detail: "Escolha se as estatísticas detalhadas do vídeo ficam públicas. O YouTube continua mostrando as curtidas e as visualizações." },
      },
      note: null,
    },
    tiktok: {
      name: "TikTok",
      tagline: "Vídeo curto",
      description: "Publique vídeos direto na sua conta do TikTok, com opções de privacidade, controle de interações e divulgação de conteúdo comercial.",
      features: {
        privacy: { label: "Nível de privacidade", detail: "As opções vêm direto dos dados da sua conta do TikTok: Público, Amigos, Seguidores ou Privado (só você)." },
        comments: { label: "Permitir comentários", detail: "Defina se as pessoas podem comentar no post." },
        duet: { label: "Permitir Dueto", detail: "Ative ou desative o recurso Dueto neste vídeo." },
        stitch: { label: "Permitir Costurar", detail: "Ative ou desative o recurso Costurar (Stitch) neste vídeo." },
        disclosure: { label: "Divulgação de conteúdo comercial", detail: "Exigida pelo TikTok para conteúdo promocional. Inclui as opções Conteúdo promocional (sua própria marca) e Parceria paga." },
        aiGenerated: { label: "Conteúdo gerado por IA", detail: "Sinalize que o vídeo foi gerado por IA, conforme as regras de divulgação do TikTok." },
        music: { label: "Confirmação de uso de música", detail: "Confirme que você tem os direitos de uso das músicas do vídeo, como o TikTok exige." },
      },
      note: null,
    },
    instagram: {
      name: "Instagram",
      tagline: "Reels e Stories",
      description: "Poste Reels e Stories na sua conta comercial ou de criador de conteúdo do Instagram. O Clip Dash pode adicionar o primeiro comentário nos seus Reels.",
      features: {
        postType: { label: "Tipo de post", detail: "Escolha entre Reel (post de vídeo normal) ou Story (some depois de 24 horas)." },
        firstComment: { label: "Primeiro comentário", detail: "Escreva o primeiro comentário (ótimo para hashtags) e o Clip Dash adiciona ao seu Reel depois da publicação. Não disponível para Stories." },
        processing: { label: "Processamento do vídeo", detail: "Primeiro, o Instagram processa o vídeo. O Clip Dash acompanha e publica o post quando está tudo pronto." },
      },
      note: "Só funciona com contas comerciais e de criador de conteúdo do Instagram. Contas pessoais não podem usar a Content Publishing API. Você pode mudar o tipo de conta de graça no app do Instagram, em Configurações → Conta → Mudar para conta profissional.",
    },
    facebook: {
      name: "Facebook",
      tagline: "Vídeos em Páginas",
      description: "Poste vídeos na Página do Facebook que você conectou, com título, descrição e miniatura.",
      features: {
        page: { label: "Publicação em Páginas", detail: "Os vídeos são postados na sua Página do Facebook (não no seu perfil pessoal)." },
        titleDescription: { label: "Título e descrição", detail: "O título e a descrição gerais são usados como título e descrição do vídeo no Facebook." },
        thumbnail: { label: "Miniatura", detail: "Suba uma miniatura personalizada, que aparece antes de o vídeo começar." },
      },
      note: null,
    },
    linkedin: {
      name: "LinkedIn",
      tagline: "Vídeo profissional",
      description: "Compartilhe vídeos no seu perfil do LinkedIn, com título e descrição pensados para um público profissional.",
      features: {
        videoPost: { label: "Post de vídeo", detail: "Os vídeos entram como posts de vídeo nativos do LinkedIn no seu perfil pessoal." },
        commentary: { label: "Texto do post", detail: "O título e a descrição são enviados como o texto que acompanha o vídeo." },
        thumbnail: { label: "Miniatura", detail: "Você pode subir uma miniatura personalizada junto com o vídeo." },
      },
      note: null,
    },
    bluesky: {
      name: "Bluesky",
      tagline: "Aberto e descentralizado",
      description: "Poste vídeos no Bluesky com texto próprio. Você se conecta com uma senha de aplicativo, nunca com a principal.",
      features: {
        videoPosts: { label: "Posts de vídeo", detail: "Os vídeos entram como vídeos nativos do Bluesky, pela API do AT Protocol." },
        caption: { label: "Legenda", detail: "A descrição do post é usada como texto no Bluesky." },
        appPassword: { label: "Senha de aplicativo", detail: "O Bluesky usa senhas de aplicativo em vez de OAuth. Crie uma em bsky.app → Settings (configurações) → App Passwords (senhas de aplicativo). Sua senha principal nunca é guardada." },
        processing: { label: "Processamento do vídeo", detail: "Primeiro, o Bluesky processa o vídeo. O Clip Dash acompanha e publica o post quando está tudo pronto." },
      },
      note: "Conecte o Bluesky com seu nome de usuário (por exemplo, seunome.bsky.social) e uma senha de aplicativo (App Password) criada nas configurações do Bluesky. A senha normal da conta não é aceita.",
    },
    x: {
      name: "X (Twitter)",
      tagline: "Posts de vídeo",
      description: "Poste vídeos no X com texto próprio e escolha quem pode responder.",
      features: {
        videoUpload: { label: "Upload de vídeo", detail: "O vídeo é anexado ao seu post no X. O X permite uma conta do X por post." },
        caption: { label: "Legenda", detail: "A descrição do post é usada como texto no X (máximo de 280 caracteres)." },
        replies: { label: "Quem pode responder", detail: "Escolha quem pode responder ao post: todo mundo ou um grupo menor, como as contas que você segue." },
        signIn: { label: "Login seguro", detail: "Você autoriza o Clip Dash no próprio X, então nunca vemos sua senha do X." },
      },
      note: null,
    },
    pinterest: {
      name: "Pinterest",
      tagline: "Pins de vídeo",
      description: "Publique Pins de vídeo na pasta do Pinterest que você escolher, com título, descrição e link.",
      features: {
        videoPin: { label: "Pin de vídeo", detail: "Os vídeos são publicados como Pins de vídeo nativos, pela API v5 do Pinterest." },
        board: { label: "Escolha da pasta", detail: "Escolha em qual pasta da sua conta conectada cada Pin é publicado." },
        titleDescription: { label: "Título e descrição", detail: "O título do post vira o título do Pin, e a descrição vira a descrição do Pin." },
        link: { label: "Link de destino", detail: "Adicione um link para o Pin levar tráfego ao seu site, canal ou página de link na bio." },
      },
      note: "Para publicar pela API, o Pinterest exige uma conta business (dá para converter sua conta pessoal de graça).",
    },
  },
};
