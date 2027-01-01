import type { HomeMessages } from "../en/home";

export const home: HomeMessages = {
  hero: {
    badge: "Feito para quem cria vídeos, não para marcas",
    titleLead: "Suba uma vez.",
    titleAccent: "Poste em todo lugar.",
    subtitle:
      "Chega de entrar em 8 apps para postar o mesmo vídeo. Suba uma vez, ou use o link de um clipe da Twitch/Kick, e publique automaticamente no YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X e Pinterest.",
    tryFree: "Publique 3 vezes grátis →",
    howItWorks: "Como funciona",
    platformsLabel: "Plataformas disponíveis",
    screenshotAlt: "Tela de agendamento do Clip Dash: plataformas, contas e prévia em um só lugar",
  },
  workflow: {
    badge: "Fluxo de trabalho",
    titleLead: "Feito para dar conta",
    titleAccent: "do processo inteiro",
    subtitle: "Uma só ferramenta para cuidar do seu conteúdo de ponta a ponta.",
    features: {
      publishing: {
        category: "Publicação",
        title: "8 plataformas, um só processo",
        desc: "Publique automaticamente no YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X e Pinterest com um só upload.",
      },
      clipImports: {
        category: "Importação de clipes",
        title: "Importe clipes da Twitch e da Kick pelo link",
        desc: "Cole o link de um clipe da Twitch ou da Kick e agende em várias plataformas, sem precisar baixar e subir tudo de novo.",
      },
      accounts: {
        category: "Gestão de contas",
        title: "Várias contas por plataforma",
        desc: "Conecte vários canais do YouTube, contas do TikTok ou perfis do Instagram e poste em todos de uma vez (o X permite uma conta por post).",
      },
      tags: {
        category: "Ajuda da IA",
        title: "Sugestões de hashtags com IA",
        desc: "Receba hashtags que combinam com o que realmente aparece no seu clipe, com base em imagens do vídeo e nas suas próprias palavras.",
      },
      comments: {
        category: "Comunidade",
        title: "Todos os comentários em uma só caixa",
        desc: "Leia e responda os comentários do YouTube, Instagram, Facebook e Bluesky em um só lugar, sem deixar nenhum passar.",
      },
      queue: {
        category: "Automação",
        title: "Fila inteligente de posts",
        desc: "Defina horários fixos para cada dia da semana. Coloque qualquer upload na fila (Queue) e o Clip Dash preenche automaticamente seu próximo horário livre.",
      },
    },
  },
  howItWorks: {
    title: "Como funciona",
    subtitle: "Suba uma vez, escolha as plataformas e o Clip Dash posta por você.",
    steps: {
      upload: {
        title: "Suba ou importe",
        desc: "Arraste o arquivo de vídeo ou cole o link de um clipe da Twitch/Kick. Depois, adicione título, descrição, hashtags e miniatura em um só lugar.",
      },
      pick: {
        title: "Escolha plataformas e contas",
        desc: "Selecione em quais plataformas postar. Se você tem vários canais do YouTube ou contas do TikTok, escolha em quais postar, ou poste em todos de uma vez.",
      },
      schedule: {
        title: "Agende e relaxe",
        desc: "Escolha o horário, agende e pronto. Nada de subir o vídeo de novo nem de fazer login outra vez. O Clip Dash posta automaticamente, e os comentários do YouTube, Instagram, Facebook e Bluesky chegam em uma só caixa.",
      },
    },
  },
  calendar: {
    titleLine1: "Todo o seu calendário de conteúdo,",
    titleLine2: "em todas as plataformas.",
    subtitle:
      "Todos os posts agendados no YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X e Pinterest, em uma só tela.",
    screenshotAlt: "Calendário de conteúdo do Clip Dash com um mês inteiro de posts agendados em todas as plataformas",
  },
  linkInBio: {
    badge: "Incluso grátis · Sem custo extra",
    titleLead: "Sua página de link na bio,",
    titleAccent: "grátis em todos os planos.",
    subtitle:
      "A maioria dos criadores paga uma ferramenta de link na bio e outra para agendar posts. No Clip Dash, a página de links vem grátis com a assinatura. E, como ele já sabe o que você publicou, a página se preenche sozinha.",
    points: {
      handle: "Uma página limpa no clipdash.org com seu nome de usuário. Você configura em mais ou menos um minuto.",
      latestVideos: "Seus vídeos mais recentes aparecem automaticamente, a partir dos posts que você já agendou.",
      links: "Até 50 links, cada um com sua própria contagem de cliques, para você ver no que seu público toca.",
      design: "Foto de perfil, bio e cor de destaque do seu jeito, com tema claro ou escuro.",
    },
    claimPage: "Garanta sua página, grátis em qualquer plano",
    example: {
      handle: "@seuusuario",
      bio: "Clipes, vídeos e todo o resto",
      links: {
        latestUpload: "Último vídeo",
        stream: "Live na Twitch",
        merch: "Lojinha",
      },
      recentContent: "Conteúdo recente",
    },
  },
  timeSavings: {
    badge: "A conta é simples",
    titleLead: "Pare de gastar seu tempo",
    titleAccent: "distribuindo vídeos.",
    problem:
      "Postar um clipe em oito apps significa oito logins, oito uploads e oito legendas reescritas. Esse tempo deveria ir para criar conteúdo, não para administrar.",
    solution: "Com o Clip Dash, você sobe e agenda uma vez, e o vídeo sai em todas as plataformas que você escolheu.",
    // `before` and `after` are shown very large in a narrow column: keep them short.
    stats: {
      uploads: { before: "8 uploads", after: "1 upload", label: "para publicar em todas as plataformas", sub: "por vídeo" },
      logins: { before: "8 logins", after: "1 login", label: "depois de conectar suas contas", sub: "toda vez" },
      captions: {
        before: "1 legenda",
        after: "8 legendas",
        label: "cada plataforma com sua própria legenda e suas próprias opções",
        sub: "com o mesmo upload",
      },
      platforms: {
        before: "1–2 plataformas",
        after: "Todas as 8",
        label: "plataformas alcançadas com um só upload",
        sub: "YouTube, TikTok, IG, FB, LinkedIn, Bluesky, X e Pinterest",
      },
    },
  },
  pricing: {
    badge: "Preços",
    titleLead: "Preços acessíveis para",
    titleAccent: "quem cria",
    subtitle: "Comece a economizar tempo agora mesmo com o Clip Dash.",
    monthly: "Mensal",
    yearly: "Anual",
    yearlyDiscount: "{percent}% off",
    perks: {
      trial: "7 dias grátis",
      cancel: "Cancele quando quiser",
      unlimited: "Agendamento ilimitado nos dois planos",
    },
    currencyNote: "Preços em dólares americanos (USD).",
    perMonth: "/mês",
    billedMonthly: "Cobrança mensal",
    billedYearly: "Cobrança anual de {price} · Economize {savings}",
    startMonthly: "7 dias grátis, depois {price}/mês",
    startYearly: "7 dias grátis, depois {price}/ano",
    included: "Inclui",
    bestValue: "Mais vantajoso",
    aiClips: "AI Clips",
    plans: {
      creator: {
        audience: "Para criadores solo",
        name: "Creator",
        desc: "Ideal se você posta seus próprios vídeos e quer um sistema só, simples e organizado, para agendar, responder comentários e ver suas métricas.",
        features: {
          uploads: "Uploads e posts agendados ilimitados",
          storage: "25 GB de armazenamento ativo de vídeo",
          platforms: "Todas as 8 plataformas",
          accounts: "Várias contas por plataforma",
          tags: "Sugestões de hashtags com IA",
          comments: "Caixa única de comentários",
          analytics: "Painel de métricas",
          linkInBio: "Página de link na bio grátis",
        },
      },
      team: {
        audience: "Para editores, marcas e equipes",
        name: "Team",
        desc: "Feito para trabalhar em equipe, quando mais de uma pessoa precisa de acesso aos uploads, ao agendamento, aos comentários e ao AI Clips.",
        features: {
          everything: "Tudo do Creator, com 50 GB de armazenamento ativo de vídeo",
          aiClips: "{aiClips}: transforme vídeos longos em cortes curtos automaticamente",
          members: "Até 5 membros na equipe",
          connections: "Contas conectadas e agendamento compartilhados",
          roles: "Permissões por função (proprietário, administrador, membro)",
          library: "Biblioteca de uploads e caixa de comentários compartilhadas",
          support: "Atendimento prioritário por e-mail",
        },
      },
    },
  },
  supportedPlatforms: {
    title: "Plataformas disponíveis",
    subtitle: "Poste em todas as 8 plataformas com um só upload.",
  },
  faq: {
    title: "Perguntas frequentes",
    subtitle: "Tudo o que você precisa saber antes de começar.",
    items: {
      whySwitch: {
        q: "Por que trocar o Buffer ou o Hootsuite pelo Clip Dash?",
        a: "O Clip Dash foi feito especificamente para quem cria vídeos. Você sobe o vídeo uma vez, ajusta as opções de cada plataforma (como os níveis de privacidade do TikTok, Reels ou Stories no Instagram e a visibilidade no YouTube), recebe sugestões de hashtags com IA e escolhe entre várias contas conectadas por plataforma.",
      },
      platforms: {
        q: "Em quais plataformas dá para postar?",
        a: "YouTube, TikTok, Instagram (Reels e Stories), Facebook, LinkedIn, Bluesky, X (Twitter) e Pinterest (Pins de vídeo em qualquer uma das suas pastas). Conecte quantas contas quiser por plataforma e poste em todas com um só upload. O X é a exceção: as regras dele permitem uma conta do X por post.",
      },
      clipImports: {
        q: "Posso importar clipes da Twitch ou da Kick?",
        a: "Sim. Cole o link de um clipe da Twitch ou da Kick na página Uploads (seus vídeos), e o Clip Dash importa o clipe para a sua biblioteca. Aí é só postar nas plataformas que você conectou.",
      },
      linkInBio: {
        q: "A página de link na bio é grátis mesmo?",
        a: "Sim. Ela vem em todas as assinaturas do Clip Dash sem custo extra, tanto no plano Creator quanto no Team. Você ganha uma página com seu nome de usuário, até 50 links, contagem de cliques para cada link, foto de perfil, bio e cor de destaque do seu jeito, e tema claro ou escuro. A seção Recent Content (conteúdo recente) também se preenche automaticamente com os vídeos que você já publicou pelo Clip Dash, então a página fica sempre atualizada sem você precisar mexer.",
      },
      accountsPerPlatform: {
        q: "Quantas contas posso conectar por plataforma?",
        a: "Não há limite. Conecte vários canais do YouTube, contas do TikTok, perfis do Instagram e outras. Na hora de agendar, você escolhe em quais contas postar, inclusive em todas de uma vez com um só upload. O X permite uma conta por post.",
      },
      contentTypes: {
        q: "Que tipo de conteúdo posso postar?",
        a: "Vídeo: vídeos e Shorts do YouTube, vídeos do TikTok, Reels do Instagram (até 15 min / 300 MB) e Stories (até 60 segundos), vídeos do Facebook, vídeos do LinkedIn, vídeos do Bluesky (até 10 min / 300 MB), vídeos do X e Pins de vídeo do Pinterest. Cada plataforma tem seus próprios limites de tamanho e duração, e seus arquivos também contam no armazenamento do seu plano. Clipes importados da Twitch e da Kick podem ter até 2 GB.",
      },
      storage: {
        q: "Quanto armazenamento eu tenho?",
        a: "25 GB de armazenamento ativo no Creator e 50 GB no Team. Com as 3 publicações grátis, você tem 5 GB. Os vídeos são apagados automaticamente do nosso armazenamento depois de postados em todas as plataformas que você escolheu, e o espaço fica livre de novo. Vídeos de posts que falharam podem ser removidos quando passam cerca de 30 dias do horário agendado. Os rascunhos ficam guardados, e contam no seu armazenamento, até você apagar.",
      },
      reach: {
        q: "Meus posts vão ter menos alcance se eu usar este app?",
        a: "Não. O Clip Dash publica pela API oficial de cada plataforma, como outras ferramentas de agendamento. Não conhecemos nenhuma penalidade de alcance para posts publicados dessa forma.",
      },
      passwords: {
        q: "Preciso compartilhar as senhas das minhas redes sociais?",
        a: "Nunca. Você faz login direto em cada plataforma (OAuth), e nós só recebemos um token de acesso. No Bluesky é diferente: você cria lá uma senha de aplicativo (App Password), que usamos uma única vez para fazer login e não guardamos. Nunca digite sua senha principal do Bluesky.",
      },
      postLimit: {
        q: "Quantos posts posso agendar por mês?",
        a: "Quantos quiser, nos dois planos. Não há limite de posts.",
      },
      multipleAccounts: {
        q: "Posso postar em várias contas ao mesmo tempo?",
        a: "Sim. Se você conectou dois canais do YouTube, pode marcar os dois ao agendar, e o Clip Dash posta o mesmo vídeo em ambos automaticamente. O X é a exceção, com uma conta por post.",
      },
      trialCard: {
        q: "Preciso de cartão de crédito para o teste grátis?",
        a: "Cada espaço de trabalho tem 3 publicações grátis sem cartão. Enviar um vídeo ou texto para várias plataformas de uma vez conta como uma publicação. Falhas não contam. AI Clips e links no X exigem um plano. Já para ativar o teste de 7 dias, pedimos um cartão na etapa de pagamento. Nada é cobrado até o teste terminar, e você pode cancelar antes disso.",
      },
      cancel: {
        q: "Posso cancelar quando quiser?",
        a: "Sim. Cancele a qualquer momento em Settings → Subscription (assinatura). Você mantém o acesso até o fim do período de cobrança atual.",
      },
      refund: {
        q: "Posso pedir reembolso?",
        a: "As regras de reembolso estão na seção 10 dos nossos Termos de Serviço (clipdash.org/terms). Se alguma cobrança parecer errada, escreva para {email} e vamos verificar.",
      },
      otherQuestion: {
        q: "Tenho outra pergunta",
        a: "Escreva para {email} e respondemos em até um dia útil.",
      },
    },
  },
  finalCta: {
    title: "Pare de postar na mão. Comece a crescer.",
    subtitle:
      "Cada espaço de trabalho tem 3 publicações grátis sem cartão. É preciso um cartão para ativar o teste, e nada é cobrado até ele terminar. Cancele quando quiser.",
    startTrial: "Publique 3 vezes grátis →",
  },
};
