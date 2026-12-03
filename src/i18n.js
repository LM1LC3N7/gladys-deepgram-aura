// -----------------------------------------------------------------------------
// Every text shown to the user, in English and French. `{name}` placeholders
// are filled by `t`. No text carries a key, a secret or the spoken text.
// -----------------------------------------------------------------------------

export const ALL_TEXTS = {
  // Status (Configuration screen).
  not_configured: {
    en: 'Enter the API key of your Deepgram project.',
    fr: 'Saisissez la clé d’API de votre projet Deepgram.',
  },
  key_invalid: {
    en: 'The API key is not valid (16 to 256 letters, digits, “-” or “_”, no space).',
    fr: 'La clé d’API n’est pas valide (16 à 256 lettres, chiffres, « - » ou « _ », sans espace).',
  },
  voice_invalid: {
    en: 'Unknown voice: choose one in the list again.',
    fr: 'Voix inconnue : choisissez-en une à nouveau dans la liste.',
  },
  language_invalid: { en: 'Unknown default language.', fr: 'Langue par défaut inconnue.' },
  limit_invalid: {
    en: 'The daily limit must be a whole number between 200 and 5,000,000 characters.',
    fr: 'La limite quotidienne doit être un nombre entier de 200 à 5 000 000 caractères.',
  },
  max_text_invalid: {
    en: 'The maximum length of a text must be a whole number between 100 and 2,000 characters.',
    fr: 'La longueur maximale d’un texte doit être un nombre entier de 100 à 2 000 caractères.',
  },
  config_unread: {
    en: 'The configuration could not be read from Gladys yet; trying again.',
    fr: 'La configuration n’a pas encore pu être lue depuis Gladys ; nouvel essai en cours.',
  },
  ready: {
    en: 'Ready. The key is checked by Deepgram at the first announcement or with the Test button.',
    fr: 'Prêt. La clé est vérifiée par Deepgram à la première annonce ou avec le bouton Tester.',
  },
  not_persisted: {
    en: 'Ready, but the daily counter is not saved (/data unread, read-only or slow): only a reserve budget of {limit} characters in 24 hours is allowed until it is.',
    fr: 'Prêt, mais le compteur quotidien n’est pas enregistré (/data non lu, en lecture seule ou lent) : seul un budget de secours de {limit} caractères sur 24 heures est permis tant qu’il ne l’est pas.',
  },
  limit_fallback: {
    en: 'The reserve budget of {limit} characters is reached ({used} counted over the last 24 hours) while /data is unread or cannot be written: nothing more is sent until it works again, or until characters counted 24 hours ago free up.',
    fr: 'Le budget de secours de {limit} caractères est atteint ({used} comptés sur les dernières 24 heures) alors que /data est illisible ou non inscriptible : plus rien n’est envoyé tant qu’il ne refonctionne pas, ou avant que des caractères comptés il y a 24 heures se libèrent.',
  },
  working: {
    en: 'Deepgram answered; {used} characters counted over the last 24 hours.',
    fr: 'Deepgram a répondu ; {used} caractères comptés sur les dernières 24 heures.',
  },
  refused: {
    en: 'Deepgram refused this API key (HTTP 401: wrong, deleted or expired key, or a key without the right to use text to speech). Nothing is sent with it until the key changes or the Test button succeeds.',
    fr: 'Deepgram a refusé cette clé d’API (HTTP 401 : clé erronée, supprimée ou expirée, ou clé sans le droit d’utiliser la synthèse vocale). Plus rien n’est envoyé avec elle tant que la clé ne change pas ou que le bouton Tester ne réussit pas.',
  },
  denied: {
    en: 'Deepgram says the project has no access to this voice (HTTP 403). The key itself is not taken as refused.',
    fr: 'Deepgram indique que le projet n’a pas accès à cette voix (HTTP 403). La clé elle-même n’est pas tenue pour refusée.',
  },
  no_credit: {
    en: 'Deepgram says the project has not enough credit (HTTP 402): add credit on console.deepgram.com. No request before {time} (UTC).',
    fr: 'Deepgram indique que le projet n’a plus assez de crédit (HTTP 402) : ajoutez du crédit sur console.deepgram.com. Aucune requête avant {time} (UTC).',
  },
  paused: {
    en: 'Deepgram asked to slow down or failed: no request before {time} (UTC).',
    fr: 'Deepgram a demandé de ralentir ou a échoué : aucune requête avant {time} (UTC).',
  },
  invalid: {
    en: 'Deepgram refused the request ({detail}).',
    fr: 'Deepgram a refusé la requête ({detail}).',
  },
  timeout: {
    en: 'Deepgram did not answer in time.',
    fr: 'Deepgram n’a pas répondu à temps.',
  },
  network: {
    en: 'Deepgram could not be reached, or the connection was cut (network).',
    fr: 'Deepgram est injoignable, ou la connexion a été coupée (réseau).',
  },
  bad_answer: {
    en: 'Deepgram sent an answer that is not an MP3 clip.',
    fr: 'Deepgram a envoyé une réponse qui n’est pas un clip MP3.',
  },
  too_large: {
    en: 'The clip is larger than the 5 MB Gladys accepts.',
    fr: 'Le clip dépasse les 5 Mo acceptés par Gladys.',
  },
  limit_reached: {
    en: 'The daily limit of {limit} characters is reached ({used} counted over the last 24 hours): nothing more is sent until characters counted 24 hours ago free up, or a higher limit.',
    fr: 'La limite quotidienne de {limit} caractères est atteinte ({used} comptés sur les dernières 24 heures) : plus rien n’est envoyé avant que des caractères comptés il y a 24 heures se libèrent, ou une limite plus haute.',
  },
  busy: {
    en: 'Too many announcements at once: this one was not sent.',
    fr: 'Trop d’annonces à la fois : celle-ci n’a pas été envoyée.',
  },
  empty_text: {
    en: 'Nothing to say: the text is empty.',
    fr: 'Rien à dire : le texte est vide.',
  },
  stopped: {
    en: 'The integration is stopping.',
    fr: 'L’intégration s’arrête.',
  },
  // The Test button.
  test_ok: {
    en: 'Deepgram answered: voice {voice}, {chars} characters counted, {size} KB of MP3 in {ms} ms. Nothing is played here: try a “Play a notification” scene action.',
    fr: 'Deepgram a répondu : voix {voice}, {chars} caractères comptés, {size} Ko de MP3 en {ms} ms. Rien n’est joué ici : essayez l’action de scène « Jouer une notification ».',
  },
  test_sentence_en: {
    en: 'Hello, this is Deepgram speaking for Gladys.',
    fr: 'Hello, this is Deepgram speaking for Gladys.',
  },
  test_sentence_fr: {
    en: 'Bonjour, ici Deepgram qui parle pour Gladys.',
    fr: 'Bonjour, ici Deepgram qui parle pour Gladys.',
  },
  test_sentence_de: {
    en: 'Hallo, hier spricht Deepgram für Gladys.',
    fr: 'Hallo, hier spricht Deepgram für Gladys.',
  },
};

/** The text of `key` in `lang` ('fr' or English), placeholders filled. */
export function t(key, lang = 'en', vars = {}) {
  const entry = ALL_TEXTS[key] ?? ALL_TEXTS.network;
  const text = lang === 'fr' ? entry.fr : entry.en;
  return text.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m));
}

/** Both languages, for setConnectionStatus and the action results. */
export function both(key, vars = {}) {
  return { en: t(key, 'en', vars), fr: t(key, 'fr', vars) };
}
