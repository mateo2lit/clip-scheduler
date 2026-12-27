// How text in each language must be written, for the tests of the pages (test-i18n-pages.mjs) and of the
// blog articles (test-blog-content.mjs). Not a test file itself (no `test-` prefix).

/**
 * How each language must not sound: the wrong form of "you", or words of another country. Also "vidéo X"
 * in French and "X-Video" in German, which mean porn: write "vidéo sur X" and "Video auf X".
 */
export const WRONG_VOICE = {
  es: /(^|[^\p{L}])(usted|ustedes|vosotros|vuestr[oa]s?|vos|tenés|podés|querés|vídeos?|ordenador(es)?|móvil(es)?)(?!\p{L})/iu,
  pt: /(^|[^\p{L}])(tu|vós|teus?|tuas?|ficheiros?|telemóve(l|is)|utilizador(es)?|ecrãs?|subscri(?!ption)\p{L}*|partilh\p{L}*|registo)(?!\p{L})/iu,
  fr: /(^|[^\p{L}])(tu|(?<!«\sPour\s)toi|(?<!(au|du|le|un)\s)ton|tes|vidéos? X)(?!\p{L})/iu, // « Pour toi » is TikTok's page, "le ton" is the tone
  de: /(^|[^\p{L}])(Sie|Ihr|Ihre[mnrs]?|Ihnen|X-Videos?)(?!\p{L})/u,
};

/** French puts a space that doesn't break before : ; ! ? and %. This finds a normal space, or none. */
export const FRENCH_SPACE_MISSING = /[\p{L}\d)»}] ?[;!?%](?=\s|$|\*)|[\p{L})»] ?:(?=\s|$|\*)/u;
