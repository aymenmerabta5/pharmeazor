/**
 * The public share viewer's pure model, mirroring the web share feature.
 *
 * Parsing and state derivation live here, free of React and networking, so
 * they are tested by `bun test` without a device. The snapshot carries no
 * session or owner identity; the source session id never leaves the server.
 */
export interface SharedConversationEntry {
  readonly role: "user" | "assistant";
  readonly text: string;
  /** Server-derived verdict: when true the entry renders as the withheld placeholder, never its stored text. */
  readonly blocked?: boolean;
}

export interface SharedConversation {
  readonly token: string;
  readonly title: string;
  readonly createdAt: string;
  readonly transcript: readonly SharedConversationEntry[];
}

/** The token shape the server mints: 32-64 URL-safe characters. */
const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;

/** True when a token could name a share at all; malformed tokens never fetch. */
export function isWellFormedShareToken(token: string): boolean {
  return SHARE_TOKEN_PATTERN.test(token);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validate the share route response.
 *
 * The envelope is `{ conversation }` (see the web route serving the same
 * snapshot the share page renders). Entries outside the text-only contract
 * are dropped individually; a response whose identity fields are missing is
 * not a conversation and parses to null rather than rendering half a page.
 */
export function parseSharedConversation(payload: unknown): SharedConversation | null {
  if (!isRecord(payload)) return null;
  const conversation = isRecord(payload.conversation) ? payload.conversation : payload;
  const token = typeof conversation.token === "string" ? conversation.token : null;
  const title = typeof conversation.title === "string" ? conversation.title : null;
  const createdAt = typeof conversation.createdAt === "string" ? conversation.createdAt : null;
  if (!token || title === null || !createdAt || !Array.isArray(conversation.transcript)) {
    return null;
  }
  const transcript = conversation.transcript.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const role: SharedConversationEntry["role"] | null =
      entry.role === "user" || entry.role === "assistant" ? entry.role : null;
    const text = typeof entry.text === "string" ? entry.text : null;
    const blocked = typeof entry.blocked === "boolean" ? entry.blocked : undefined;
    return role && text ? [{ role, text, ...(blocked !== undefined ? { blocked } : {}) }] : [];
  });
  return { token, title, createdAt, transcript };
}

/** Which continuation the visitor is offered, mirroring the web share page. */
export type ShareAccessState = "composer" | "signIn" | "verify" | "plan";

export function shareAccessState(input: {
  readonly signedIn: boolean;
  readonly verificationRequired: boolean;
  readonly canContinue: boolean;
}): ShareAccessState {
  if (!input.signedIn) return "signIn";
  if (input.verificationRequired) return "verify";
  return input.canContinue ? "composer" : "plan";
}

/**
 * Whether the session user is explicitly unverified.
 *
 * The flag lives on the Better Auth session user and is absent on some
 * payloads; only an explicit `false` blocks, and the fork route repeats the
 * check server-side before creating anything.
 */
export function principalEmailVerified(user: unknown): boolean | null {
  if (typeof user !== "object" || user === null || !("emailVerified" in user)) return null;
  const value = Reflect.get(user, "emailVerified");
  return typeof value === "boolean" ? value : null;
}

/** Why a fork did not start, as the server reported it. Mirrors the web feature. */
export type ShareForkFailure =
  | "auth"
  | "awaiting_verification"
  | "plan"
  | "quota"
  | "rate"
  | "missing"
  | "unavailable"
  | "failed";

export type ShareForkCopyKey = "signIn" | "plan" | "quota" | "rate" | "missing" | "forkFailed";

/** The visitor-facing copy for one fork failure. */
export function forkFailureCopyKey(reason: ShareForkFailure): ShareForkCopyKey {
  switch (reason) {
    case "auth":
    case "awaiting_verification":
      return "signIn";
    case "plan":
      return "plan";
    case "quota":
      return "quota";
    case "rate":
      return "rate";
    case "missing":
      return "missing";
    case "unavailable":
    case "failed":
      return "forkFailed";
  }
}

/**
 * Copy the generated mobile catalog does not carry yet.
 *
 * Every string is the web share page's own catalog wording for the same key,
 * kept in the same EN/FR/AR table the agent viewer uses, until the catalogs
 * are regenerated with them.
 */
export interface ShareCopy {
  readonly sharedConversation: string;
  readonly readOnly: string;
  readonly continueTitle: string;
  readonly continueDescription: string;
  readonly signIn: string;
  readonly verify: string;
  readonly plan: string;
  readonly missing: string;
  readonly askPlaceholder: string;
  readonly forkFailed: string;
  readonly quota: string;
  readonly rate: string;
  readonly back: string;
  readonly disclaimer: string;
  readonly forking: string;
}

const COPY: Readonly<Record<"en" | "fr" | "ar", ShareCopy>> = {
  en: {
    sharedConversation: "Shared conversation",
    readOnly: "Read-only transcript",
    continueTitle: "Continue this conversation",
    continueDescription: "Sign in to make a private copy you can keep asking questions in.",
    signIn: "Sign in to continue",
    verify: "Verify your email to continue",
    plan: "Choose a plan to continue",
    missing: "This shared conversation is unavailable.",
    askPlaceholder: "Ask a follow-up question…",
    forkFailed: "The conversation copy could not be started.",
    quota: "The assistant limit for your plan was reached.",
    rate: "Too many requests. Try again shortly.",
    back: "Open Pharmeazor",
    disclaimer:
      "This is a shared transcript. Verify clinical information against an official source.",
    forking: "Starting your copy…",
  },
  fr: {
    sharedConversation: "Conversation partagée",
    readOnly: "Transcription en lecture seule",
    continueTitle: "Poursuivre cette conversation",
    continueDescription:
      "Connectez-vous pour créer une copie privée dans laquelle vous pouvez continuer à poser des questions.",
    signIn: "Se connecter pour continuer",
    verify: "Vérifiez votre adresse e-mail pour continuer",
    plan: "Choisir une offre pour continuer",
    missing: "Cette conversation partagée est indisponible.",
    askPlaceholder: "Posez une question de suivi…",
    forkFailed: "La copie de la conversation n’a pas pu démarrer.",
    quota: "La limite de l’assistant pour votre offre est atteinte.",
    rate: "Trop de requêtes. Réessayez dans un instant.",
    back: "Ouvrir Pharmeazor",
    disclaimer:
      "Il s’agit d’une transcription partagée. Vérifiez les informations cliniques auprès d’une source officielle.",
    forking: "Préparation de votre copie…",
  },
  ar: {
    sharedConversation: "محادثة مشتركة",
    readOnly: "نسخة نصية للقراءة فقط",
    continueTitle: "متابعة هذه المحادثة",
    continueDescription: "سجّل الدخول لإنشاء نسخة خاصة يمكنك مواصلة طرح الأسئلة فيها.",
    signIn: "سجّل الدخول للمتابعة",
    verify: "تحقّق من بريدك الإلكتروني للمتابعة",
    plan: "اختر خطة للمتابعة",
    missing: "هذه المحادثة المشتركة غير متاحة.",
    askPlaceholder: "اطرح سؤالاً متابِعاً…",
    forkFailed: "تعذّر بدء نسخة المحادثة.",
    quota: "تم بلوغ حد المساعد في خطتك.",
    rate: "طلبات كثيرة جداً. حاول بعد قليل.",
    back: "افتح Pharmeazor",
    disclaimer: "هذه نسخة محادثة مشتركة. تحقق من المعلومات السريرية من مصدر رسمي.",
    forking: "جارٍ تجهيز نسختك…",
  },
};

/** The copy for a locale such as `fr`, `fr-FR` or `ar-EG`; English is the fallback. */
export function shareCopy(locale: string): ShareCopy {
  const language = locale.slice(0, 2).toLowerCase();
  return language === "fr" || language === "ar" ? COPY[language] : COPY.en;
}
