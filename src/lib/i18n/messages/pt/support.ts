import type { SupportMessages } from "../en/support";

export const support: SupportMessages = {
  meta: {
    title: "Ajuda",
    description: "Respostas sobre como conectar contas, agendar posts, cobrança e armazenamento no Clip Dash, e como falar com a gente.",
  },
  signIn: "Entrar",
  supportBadge: "Ajuda",
  helpCenterBadge: "Central de Ajuda",
  title: "Ajuda",
  subtitleSignedIn: "Veja as perguntas frequentes, abra um chamado ou leia os guias para criadores.",
  subtitleSignedOut: "Veja as perguntas frequentes, leia os guias para criadores ou mande um e-mail para a gente.",
  emailPrompt: "Não consegue entrar ou tem uma dúvida antes de se cadastrar? Escreva para {email} e respondemos por lá.",
  tabs: {
    faq: "Perguntas",
    contact: "Fale com a gente",
    submit: "Abrir chamado",
    tickets: "Meus chamados",
    articles: "Artigos",
  },
  signedOut: {
    submit: {
      title: "Mande um e-mail",
      text: "Escreva para {email}. Se for sobre uma conta que você já tem, use o e-mail do seu cadastro ou diga qual é.",
      signIn: "Entre para abrir um chamado",
    },
    tickets: {
      title: "Entre para ver seus chamados",
      text: "Sem acesso à sua conta? Escreva para {email}. Se for sobre uma conta que você já tem, use o e-mail do seu cadastro ou diga qual é.",
      signIn: "Entrar",
    },
    writeEmail: "Escrever e-mail",
  },
  form: {
    title: "Abra um chamado",
    type: "Tipo",
    subject: "Assunto",
    subjectPlaceholder: "Resumo curto do problema",
    description: "Descrição",
    descriptionPlaceholder: "Descreva o problema em detalhes. Se for um erro, inclua o passo a passo para reproduzir.",
    submit: "Enviar chamado",
    submitting: "Enviando…",
    preferEmail: "Prefere e-mail? Escreva para {email}.",
    failed: "Não foi possível enviar o chamado",
    failedTryAgain: "Não foi possível enviar o chamado. Tente de novo.",
  },
  submitted: {
    title: "Chamado enviado",
    text: "Vamos responder em breve. Confira seu e-mail para ver a confirmação.",
    viewTickets: "Ver meus chamados",
    submitAnother: "Enviar outro",
  },
  tickets: {
    emptyTitle: "Nenhum chamado ainda",
    emptyText: "Abra um chamado se você tiver uma dúvida, encontrar um erro ou precisar de ajuda com a cobrança.",
    submitTicket: "Abrir um chamado",
    showDetails: "Mostrar detalhes",
    hideDetails: "Ocultar detalhes",
    reply: "Resposta da equipe",
  },
  ticketTypes: {
    question: "Dúvida",
    bug: "Relato de erro",
    billing: "Cobrança",
    feature: "Sugestão de recurso",
  },
  ticketStatuses: {
    open: "Aberto",
    in_progress: "Em andamento",
    resolved: "Resolvido",
  },
  faq: {
    gettingStarted: {
      category: "Primeiros passos",
      items: {
        connectAccounts: {
          q: "Como conecto minhas contas de redes sociais?",
          a: "Vá em Settings → Connected Accounts (contas conectadas) e clique na plataforma que você quer conectar. Você vai passar por um processo de OAuth em que autoriza o Clip Dash. Dá para conectar várias contas por plataforma: por exemplo, dois canais do YouTube ou duas Páginas do Facebook.",
        },
        formats: {
          q: "Quais formatos de vídeo e tamanhos de arquivo são aceitos?",
          a: "O Clip Dash aceita arquivos MP4, MOV e WebM. O limite de armazenamento depende do seu plano: o Creator tem 25 GB de armazenamento ativo e o Team tem 50 GB. Limites por plataforma: YouTube 256 GB, TikTok 4 GB, Reels do Instagram 300 MB (Stories 100 MB), Facebook 10 GB, LinkedIn 5 GB, Bluesky 300 MB, X 512 MB, Pinterest 2 GB. Recomendamos MP4 com H.264, o formato mais compatível.",
        },
        autoPublishing: {
          q: "Como funciona a publicação automática?",
          a: "Um processo no servidor roda a cada minuto e pega os posts agendados para aquele momento. Ele usa suas credenciais OAuth salvas para publicar em seu nome e avisa você por e-mail quando um post dá certo ou falha, a não ser que você desative esses e-mails. Você não precisa estar com a conta aberta nem fazer nada: é tudo automático.",
        },
        online: {
          q: "Preciso estar online quando meus posts são publicados?",
          a: "Não. A publicação acontece toda no servidor. Depois que você agenda um post, o Clip Dash cuida do resto. Pode fechar o app, ficar offline ou ir dormir: o servidor posta no horário agendado.",
        },
      },
    },
    scheduling: {
      category: "Agendamento",
      items: {
        queue: {
          q: "O que é a fila (Queue)?",
          a: "Com a fila (Queue), você define horários fixos em Settings → Queue (por exemplo, segunda às 9h e quarta às 18h). Ao subir um vídeo, você pode clicar em “Add to Queue” (adicionar à fila) em vez de escolher um horário específico, e o Clip Dash usa automaticamente o próximo horário disponível.",
        },
        multiplePlatforms: {
          q: "Posso postar em várias plataformas ao mesmo tempo?",
          a: "Sim. Na página de upload, selecione quantas plataformas e contas quiser. O Clip Dash cria um post agendado separado para cada conta, então todos saem mais ou menos no mesmo horário, sem trabalho extra. O X é a exceção: as regras dele permitem uma conta do X por post.",
        },
        failedPost: {
          q: "O que acontece se um post falhar?",
          a: "O post continua na sua lista Scheduled (agendados) com o status “Failed” (falhou) e mostra o motivo. Também avisamos por e-mail, a não ser que você tenha desativado esse aviso. Depois de resolver o problema (por exemplo, reconectando a plataforma), você pode tentar de novo pela página Scheduled.",
        },
        captions: {
          q: "Posso agendar uma legenda diferente para cada plataforma?",
          a: "Sim. Na página de upload, abra o painel de opções de qualquer plataforma. Ali você pode definir um título e uma descrição só para ela. O LinkedIn também tem uma opção de visibilidade: Public (público) ou Connections only (só conexões).",
        },
      },
    },
    platforms: {
      category: "Plataformas",
      items: {
        tiktokPosting: {
          q: "Por que não consigo postar no TikTok?",
          a: "O TikTok exige uma aprovação da Content Posting API para a permissão video.publish. O Clip Dash já foi aprovado (março de 2026). Se o post falhar, abra Settings → Connected Accounts (contas conectadas), clique em “Reconnect” (reconectar) ou em “+ Add account” (adicionar conta) e entre na mesma conta do TikTok. Não desconecte a conta antes, ou os posts agendados dela não serão publicados.",
        },
        multipleAccounts: {
          q: "Posso conectar mais de uma conta por plataforma?",
          a: "Sim, todas as plataformas aceitam várias contas. Conecte cada uma separadamente em Settings → Connected Accounts (contas conectadas). Na página de upload, cada conta conectada aparece com sua própria caixa de seleção, para você escolher exatamente em quais postar. O X permite uma conta por post.",
        },
        reconnect: {
          q: "Minha conta mostra um aviso para reconectar. O que eu faço?",
          a: "Os tokens de OAuth expiram com o tempo: os do Facebook/Instagram/LinkedIn duram cerca de 60 dias, e algumas plataformas cancelam os tokens quando as permissões mudam. Vá em Settings → Connected Accounts (contas conectadas), clique em Reconnect (reconectar) e entre na mesma conta. Não desconecte a conta antes, ou os posts agendados dela não serão publicados. Depois disso, seus posts agendados passam a usar o novo login.",
        },
        limits: {
          q: "Quais são os limites de tamanho e duração de vídeo em cada plataforma?",
          a: "TikTok: 4 GB (a duração máxima depende da sua conta do TikTok). Instagram: Reels 300 MB / 15 min, Stories 100 MB / 60 segundos. YouTube: 256 GB / 12 horas. Facebook: 10 GB / 4 horas. LinkedIn: 5 GB / 15 min. Bluesky: 300 MB / 10 minutos. Para vídeos curtos, recomendamos ficar abaixo de 60 segundos para ter o máximo de alcance.",
        },
      },
    },
    billing: {
      category: "Cobrança",
      items: {
        planDifference: {
          q: "Qual é a diferença entre os planos Creator e Team?",
          a: "Creator ({creatorPrice}/mês): 1 usuário, 25 GB de armazenamento ativo, todas as 8 plataformas. Team ({teamPrice}/mês): vários usuários no mesmo espaço de trabalho, 50 GB de armazenamento ativo, contas compartilhadas para a equipe toda postar pelas mesmas contas, e AI Clips.",
        },
        storage: {
          q: "Como funciona o armazenamento?",
          a: "Só contam os arquivos ativos, ou seja, os vídeos que ainda não foram publicados. Quando todos os posts de um upload terminam de ser publicados, o arquivo original é apagado automaticamente do armazenamento. O limite é verificado na hora do upload: se um arquivo novo passar do limite do seu plano, aparece um erro.",
        },
        cancel: {
          q: "Posso cancelar quando quiser?",
          a: "Sim. Vá em Settings → Subscription (assinatura) e clique em “Manage” (gerenciar) para abrir o portal do cliente da Stripe. É lá que você cancela. Sua assinatura continua ativa até o fim do período de cobrança atual.",
        },
        switchPlans: {
          q: "Posso trocar entre os planos Creator e Team?",
          a: "Sim, pelo portal da Stripe em Settings → Subscription (assinatura). O upgrade vale na hora, com cobrança proporcional. O downgrade vale a partir do próximo ciclo de cobrança. O Creator é um plano para uma pessoa só e não permite convidar ninguém, então remova os membros da equipe em Settings → Team (equipe) antes de fazer o downgrade.",
        },
      },
    },
    account: {
      category: "Conta",
      items: {
        teamMembers: {
          q: "Como adiciono pessoas à minha equipe?",
          a: "Os membros de equipe só estão disponíveis no plano Team. Vá em Settings → Team (equipe) e digite o e-mail da pessoa que você quer convidar. O convite fica pendente até ela entrar com esse e-mail e aceitar. Ela começa como Member (membro): pode postar e agendar, mas não gerencia contas nem cobranças. Depois, você pode promover a pessoa a Admin (administrador), que também pode conectar e desconectar contas.",
        },
        deleteAccount: {
          q: "Como excluo minha conta?",
          a: "Vá em Settings → Danger Zone (zona de perigo) e clique em “Delete” (excluir). Para confirmar, você vai precisar digitar “DELETE MY ACCOUNT”. Isso remove para sempre sua conta, todos os seus uploads, posts agendados, contas conectadas e dados da equipe. Não dá para desfazer.",
        },
        dataStored: {
          q: "Onde meus dados ficam guardados?",
          a: "Os arquivos de vídeo ficam no Supabase Storage, que roda na AWS. Os arquivos originais são apagados automaticamente depois que todos os posts agendados daquele upload terminam de ser publicados. O arquivo de um post que falhou pode ser removido quando passam cerca de 30 dias do horário agendado. Os dados da conta e o histórico de posts ficam no nosso banco de dados até você excluir sua conta.",
        },
      },
    },
  },
  articles: {
    bestTimes: {
      title: "Melhores horários para postar em cada plataforma em 2026",
      excerpt:
        "Por onde começar nas oito plataformas, segundo dois estudos de 2026, e como achar o seu melhor horário.",
      readTime: "4 min de leitura",
      content: `Nenhum horário funciona para todo mundo. Estes são os melhores horários de dois estudos de 2026, da Sprout Social e da Buffer. Os dois usam o horário local. Teste estes primeiro e depois confira seus resultados na página Analytics (métricas):

**TikTok:** a Sprout Social indica terça, das 14h às 18h, e quarta, das 13h às 20h. A Buffer indica domingo às 9h e, depois, segunda às 13h.

**Instagram:** a Sprout Social indica terça, das 13h às 19h, e quarta, das 12h às 21h. A Buffer indica quinta às 9h.

**YouTube:** a Buffer indica domingo às 10h para vídeos longos e sexta às 16h para Shorts. O próprio YouTube diz que o horário de publicação não tem efeito conhecido no desempenho do vídeo a longo prazo.

**Facebook:** a Sprout Social indica terça e quarta, das 12h às 20h. A Buffer indica quinta às 9h.

**LinkedIn:** a Sprout Social indica terça, das 11h às 17h, e quarta, das 11h às 16h. A Buffer indica quarta e sexta às 16h.

**X:** a Sprout Social indica de terça a quinta, das 12h às 18h. A Buffer indica terça às 9h.

**Pinterest:** a Sprout Social indica terça, das 10h às 13h, e quarta, das 8h às 13h. A Buffer não analisou essa rede.

**Bluesky:** a Buffer indica sábado às 17h e, depois, sábado às 18h. A Sprout Social não analisou essa rede.

**Por que eles discordam:** cada empresa olha os posts dos próprios clientes e mede os resultados do seu jeito. São médias, não uma promessa.

**Como achar o seu horário:** escolha um horário por plataforma e mantenha por algumas semanas. Depois teste outro e compare vídeos parecidos. A fila (Queue) do Clip Dash mantém os horários fixos, então você não precisa estar online para postar.

**Fontes (consultadas em dezembro de 2026):** sproutsocial.com/insights/best-times-to-post-on-social-media, buffer.com/resources/best-time-to-post-social-media, buffer.com/resources/best-time-to-post-on-bluesky, support.google.com/youtube/answer/141805`,
    },
    repurpose: {
      title: "Como reaproveitar um vídeo em 8 plataformas sem perder qualidade",
      excerpt:
        "Como adaptar uma única gravação para YouTube, TikTok, Reels do Instagram, Facebook, LinkedIn, Bluesky e X com o mínimo de edição extra.",
      readTime: "5 min de leitura",
      content: `O erro da maioria dos criadores: regravar seis versões diferentes do mesmo vídeo. Existe um jeito mais inteligente.

**Comece na horizontal (16:9) para o YouTube.** Grave seu conteúdo principal na horizontal, em 1080p ou 4K. Esse é o vídeo que vai para o YouTube.

**Corte para 9:16 nas plataformas verticais.** TikTok, Reels do Instagram e Reels do Facebook pedem vídeo vertical. Use seu editor para exportar um corte em 1080×1920. A maioria das câmeras e dos celulares atuais grava com resolução suficiente para o corte ficar nítido.

**No Bluesky, fique abaixo de 300 MB e 10 minutos.** Esse é o limite do próprio Bluesky, e a maioria dos clipes fica bem abaixo dele.

**Adapte a legenda ao tom de cada plataforma.** No TikTok, funcionam legendas informais, com o gancho logo no começo. No LinkedIn, uma abordagem profissional. O Instagram fica no meio-termo. Com as descrições por plataforma do Clip Dash, você escreve uma vez e personaliza para cada rede, sem subir o vídeo de novo.

**Suba uma vez, personalize no Clip Dash.** Suba seu vídeo no Clip Dash e abra o painel de opções de cada plataforma para colar a legenda certa. Um upload, seis posts sob medida, tudo agendado.

Com esse processo, uma gravação de 2 horas vira conteúdo para todas as oito plataformas durante a semana inteira.`,
    },
    batching: {
      title: "Conteúdo em lote: agende um mês de posts em uma tarde",
      excerpt:
        "O guia para adiantar seu calendário de conteúdo e nunca perder um dia de post.",
      readTime: "6 min de leitura",
      content: `Produzir conteúdo em lote é criar e agendar muita coisa em uma única sessão focada, em vez de criar um pouco por dia.

**O passo a passo:**
1. Reserve 3–4 horas em uma tarde de domingo.
2. Grave 8–12 clipes curtos em uma sessão. Monte o cenário uma vez e mude o ângulo entre as tomadas.
3. Faça uma edição leve: cortes, legendas, talvez uma música. Seja rápido.
4. Suba todos os vídeos no Clip Dash.
5. Use a fila (Queue) para colocar cada vídeo automaticamente nos seus próximos horários livres.
6. Escreva as legendas de todos os vídeos de uma vez, enquanto a cabeça está no modo “escrita”.

**O resultado:** mais de 30 dias de conteúdo distribuído em 8 plataformas, tudo automático. Você mantém a presença online sem pensar em redes sociais durante a semana.

**Dicas para render mais nas gravações em lote:**
- Grave imagens de apoio (b-roll) entre as tomadas para ter variedade sem esforço extra.
- Junte temas parecidos: a cabeça continua no mesmo ritmo.
- Crie modelos para séries recorrentes (por exemplo, “Dica da semana #X”), assim você só escreve a parte que muda.
- Deixe seu melhor conteúdo para o começo do mês, enquanto a energia está alta.

Produzir em lote acaba com a decisão diária sobre o que postar, e assim fica mais fácil manter a constância.`,
    },
    videoSpecs: {
      title: "Tamanhos de vídeos curtos: os requisitos de cada plataforma",
      excerpt:
        "Resolução, proporção, tamanho de arquivo e duração máxima no TikTok, Reels do Instagram, YouTube Shorts, Reels do Facebook, LinkedIn e Bluesky.",
      readTime: "3 min de leitura",
      content: `Consulta rápida para todas as plataformas do Clip Dash:

| Plataforma | Resolução | Proporção | Tamanho máximo | Duração máxima | Recomendado |
|------------|-----------|-----------|----------------|----------------|-------------|
| TikTok | 1080×1920 | 9:16 | 4 GB | Depende da sua conta | 15–60 s |
| Reels do Instagram | 1080×1920 | 9:16 | 300 MB | 15 min | 15–30 s |
| YouTube Shorts | 1080×1920 | 9:16 | 256 GB | 3 min | Menos de 60 s |
| Reels do Facebook | 1080×1920 | 9:16 | 10 GB | 90 s | 15–60 s |
| LinkedIn | 1080×1920 ou 1920×1080 | 9:16 ou 16:9 | 5 GB | 15 min | Menos de 3 min |
| Bluesky | 1080×1920 | 9:16 | 300 MB | 10 min | Menos de 60 s |

**Formato:** MP4 com vídeo em H.264 e áudio em AAC funciona em todas as plataformas. Para ter a maior compatibilidade, evite HEVC/H.265.

**Sobre o Bluesky:** a conta precisa ter o e-mail verificado antes de postar vídeos, e o Bluesky limita quantos vídeos cada conta pode postar por dia.

**YouTube Shorts:** vídeos verticais ou quadrados de até 3 minutos contam como Shorts.`,
    },
    tiktokViews: {
      title: "Por que suas visualizações no TikTok caíram (e como resolver)",
      excerpt:
        "Entenda as mudanças do algoritmo do TikTok em 2026 e o que os maiores criadores estão fazendo diferente.",
      readTime: "5 min de leitura",
      content: `O algoritmo da For You (FYP) do TikTok mudou bastante. Veja o que faz um vídeo ser descoberto em 2026:

**Taxa de conclusão > número de curtidas.** O sistema de ranqueamento do TikTok agora dá mais peso a quem assiste até o fim e a quem assiste de novo do que às curtidas. Um vídeo que 1.000 pessoas assistem duas vezes fica à frente de um vídeo que 10.000 pessoas pulam depois de 2 segundos.

**O gancho nos primeiros 2 segundos é obrigatório.** Você tem uma única chance de parar o dedo de quem está rolando o feed. Comece com movimento, uma pergunta, um impacto visual ou uma frase que peça resposta. Não comece com uma tela de título nem com um zoom lento.

**Legendas com palavras-chave influenciam a distribuição.** A busca do TikTok virou um dos principais canais de descoberta. Usar palavras-chave relevantes na legenda (não só hashtags) aumenta suas chances de aparecer nos resultados.

**Constância ganha de tentativa de viralizar.** 3–5 posts por semana durante três meses rendem mais do que posts caprichados de vez em quando. O algoritmo recompensa contas que ele consegue prever.

**Evite repostar conteúdo com marca d'água.** Os sistemas do TikTok detectam marcas d'água de outras plataformas e reduzem a prioridade desse conteúdo na FYP. Suba sempre o vídeo direto, que é exatamente o que o Clip Dash faz. Quando o Clip Dash posta no TikTok, ele envia o arquivo original diretamente pela Content Posting API, com metadados limpos.

**O que fazer se suas visualizações caíram:** poste com constância por 30 dias, capriche nos ganchos e acompanhe a taxa de conclusão nas suas métricas. Otimize para ela, não para as curtidas.`,
    },
    burnout: {
      title: "Como crescer em várias plataformas sem se esgotar",
      excerpt:
        "Uma estratégia multiplataforma sustentável para quem quer alcance sem passar o dia todo nas redes sociais.",
      readTime: "5 min de leitura",
      content: `**O erro:** tratar cada plataforma como um emprego em tempo integral, com conteúdo exclusivo, posts manuais e métricas separadas.

**A solução:** criar em um lugar só e distribuir para todos os outros.

**Como funciona:**
1. Crie um conteúdo “pilar” por semana: um vídeo curto bem produzido, um tutorial, uma história.
2. Suba no Clip Dash uma vez.
3. Deixe o Clip Dash distribuir para todas as 8 plataformas ao mesmo tempo.
4. Use seu “tempo de rede social” para interagir só nas suas 1–2 plataformas principais.

**Por que funciona:** o público de cada plataforma descobre você de forma orgânica. Você não precisa postar na mão no TikTok E no Instagram E no YouTube E no LinkedIn. A automação cuida da distribuição; sua energia vai para a comunidade.

**Como descobrir suas plataformas principais:** depois de 30 dias postando, abra a página Analytics (métricas) do Clip Dash. Veja quais plataformas trazem engajamento de verdade (comentários, tempo de exibição) e quais só trazem visualizações vazias. Concentre sua interação nessas 1–2 plataformas e deixe as outras no piloto automático.

**Sinais de que você está se esgotando:**
- Desânimo quando chega o dia de subir vídeo
- Posts irregulares “por falta de tempo”
- Mais tempo gasto com logística do que com criação

O Clip Dash foi feito justamente para acabar com a logística. Se você ainda passa horas postando na mão, não está aproveitando a ferramenta. Configure sua fila (Queue), produza em lote e recupere sua energia criativa.`,
    },
  },
};
