/**
 * Bounded prescription-text intake.
 *
 * The input is a pasted, fictional or de-identified prescription: one medicine
 * per line, often with a strength and an administration instruction. This
 * parser never guesses a medicine out of prose. It drops letterhead and patient
 * header lines, keeps the dosage instruction for display, and stops at the
 * declared bounds so the pairwise review stays quadratic and small.
 *
 * It is deliberately line-based. A prescription is a list; a paragraph that
 * happens to contain medicine names is not one, and treating it as one would
 * invent lines the prescriber never wrote.
 */

import {
  PRESCRIPTION_LIMITS,
  type PrescriptionIssue,
  type PrescriptionMention,
} from "@repo/contracts";

import { parseNameQuery } from "../kg/name-resolution";

export interface ParsedPrescription {
  readonly ok: boolean;
  readonly mentions: readonly PrescriptionMention[];
  readonly issues: readonly PrescriptionIssue[];
}

/**
 * Letterhead, patient and signature lines. They carry no medicine and often
 * carry identifiers, which the review neither needs nor repeats.
 *
 * Unambiguous words may match as prefixes. The short ones (`dr`, `tel`, `nom`,
 * `age`, `date`) end at a word boundary, so `Dr Martin`, `Tel 0555...` and
 * `Nom F. D.` are headers while `DROTAVERINE`, `TELMISARTAN` and
 * `NOMEGESTROL` stay medicines.
 */
const HEADER_LINE = new RegExp(
  [
    "^(?:ordonnance|prescription|patient(?:e)?|docteur|cabinet|adresse|t[ée]l[ée]phone|signature|diagnostic|indication)\\b",
    "^(?:dr|tel|nom|pr[ée]nom|age|âge|date)\\b",
    "^vu(?:e)?\\b",
    "^le\\s+\\d",
  ].join("|"),
  "iu",
);

/** A duration alone ("5 jours") is not a medicine. */
const DURATION_LINE = /^\d+\s*(?:jours?|semaines?|mois|semaines?|heures?)$/iu;

/** Bullets and numbered list markers. */
const LIST_MARKER = /^\s*(?:[-–—•*·]|\(?\d{1,2}\)?[.)])\s+/u;

/**
 * A dosage instruction: an administration unit, a frequency, or a moment of
 * the day. Used both to cut the line and to keep the instruction.
 */
const DOSAGE_INSTRUCTION =
  /\d+(?:[.,]\d+)?\s*(?:cp|comprim[ée]s?|g[ée]lules?|sachets?|suppositoires?|ampoules?|flacons?|doses?|gouttes?|ml|injections?)\b|\d+\s*(?:x|fois)\s*(?:\/|par)\s*(?:j|jour|24\s*h)\b|(?:matin|midi|soir|au coucher)\b/iu;

/**
 * Where the medicine name ends. A comma or semicolon only cuts when the rest
 * of the line actually reads as an instruction, so `DOLIPRANE, 500 mg` keeps
 * its strength while `DOLIPRANE 500 mg, 1 cp 3x/j` does not.
 */
function instructionStart(line: string): number {
  let cut = line.length;
  const unit = DOSAGE_INSTRUCTION.exec(line);
  if (unit) cut = Math.min(cut, unit.index);
  for (const comma of line.matchAll(/[,;]/gu)) {
    const rest = line.slice(comma.index + 1);
    if (DOSAGE_INSTRUCTION.test(rest)) {
      cut = Math.min(cut, comma.index);
      break;
    }
  }
  return cut;
}

function cleanName(value: string): string {
  return value
    .replace(/\s+/gu, " ")
    .replace(/^[\s.,;:()/+-]+|[\s.,;:()/+-]+$/gu, "")
    .slice(0, PRESCRIPTION_LIMITS.maxNameChars)
    .trim();
}

function hasName(value: string): boolean {
  return /\p{L}{2}/u.test(value);
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/u;
// ASCII digits plus Arabic-Indic (U+0660-0669) and Extended Arabic-Indic
// (U+06F0-06F9) digits, so a phone-like run or date written with those digits
// is rejected exactly like its ASCII form. Name detection is deliberately not
// broadened: a person's name in Arabic script remains a documented residual.
const DATE_RE =
  /(?<![0-9\u0660-\u0669\u06f0-\u06f9])[0-9\u0660-\u0669\u06f0-\u06f9]{1,2}([./-])[0-9\u0660-\u0669\u06f0-\u06f9]{1,2}\1[0-9\u0660-\u0669\u06f0-\u06f9]{2,4}(?![0-9\u0660-\u0669\u06f0-\u06f9])|(?<![0-9\u0660-\u0669\u06f0-\u06f9])[0-9\u0660-\u0669\u06f0-\u06f9]{4}-[0-9\u0660-\u0669\u06f0-\u06f9]{2}-[0-9\u0660-\u0669\u06f0-\u06f9]{2}(?![0-9\u0660-\u0669\u06f0-\u06f9])/u;
const DIGIT_RUN_RE =
  /[0-9\u0660-\u0669\u06f0-\u06f9][0-9\u0660-\u0669\u06f0-\u06f9\s()./-]*[0-9\u0660-\u0669\u06f0-\u06f9]/gu;

/**
 * Obvious identifiers embedded in a medicine line: an email address, a date,
 * or a phone-like run of at least eight digits (separators allowed). Header
 * lines are already dropped before this runs, so a date here belongs to the
 * medicine line itself. Such a line is rejected whole instead of being
 * sanitised token by token: a pasted prescription must not carry real
 * patient identifiers into the review (or onward to the model provider).
 */
function hasObviousIdentifier(line: string): boolean {
  if (EMAIL_RE.test(line) || DATE_RE.test(line)) return true;
  for (const match of line.matchAll(DIGIT_RUN_RE)) {
    const digits = match[0].replace(/[^0-9\u0660-\u0669\u06f0-\u06f9]/gu, "");
    if (digits.length >= 8) return true;
  }
  return false;
}

const DOSAGE_WORD_RE =
  /\d|comprim|g[ée]lule|sachets?|suppositoires?|ampoules?|flacons?|gouttes?|injections?|fois|jours?|matin|midi|soir|coucher|repas/iu;
const DOSAGE_CONNECTORS = new Set([
  "le",
  "la",
  "au",
  "aux",
  "par",
  "et",
  "à",
  "a",
  "the",
  "at",
  "in",
]);

/**
 * The dosage-instruction span of a line tail: from the first dosage
 * instruction token, through following dosage words only. Anything after
 * that span (a pasted note, a trailing remark) never reaches the output.
 */
function dosageSpan(tail: string): string {
  // Token scan rather than DOSAGE_INSTRUCTION.exec: that pattern's trailing
  // `\b` never matches after `comprimé` (é is not an ASCII word character),
  // so an exec-based span would start at `soir`/`3x/jour` and drop the unit.
  const kept: string[] = [];
  let started = false;
  for (const token of tail.split(/\s+/u).filter(Boolean)) {
    const word = token.replace(/^[.,;:()]+|[.,;:()]+$/gu, "");
    if (!word) break;
    if (DOSAGE_WORD_RE.test(word) || DOSAGE_CONNECTORS.has(word.toLowerCase())) {
      kept.push(token);
      started = true;
      continue;
    }
    if (started) break;
  }
  return kept.join(" ").trim().slice(0, 120);
}

/**
 * Read a pasted prescription into bounded mentions.
 *
 * Returns every issue instead of throwing: the agent tool turns a rejection
 * into a request for a shorter list, and a test can assert the exact issue.
 */
export function parsePrescription(text: string): ParsedPrescription {
  const normalized = text.replace(/\r\n?/gu, "\n");
  const lines = normalized.split("\n");
  const issues: PrescriptionIssue[] = [];

  if (normalized.trim().length === 0) {
    issues.push({
      code: "empty",
      message: "The prescription text is empty.",
      limit: null,
    });
  }
  if (normalized.length > PRESCRIPTION_LIMITS.maxTextChars) {
    issues.push({
      code: "too_long",
      message: `The prescription text exceeds ${PRESCRIPTION_LIMITS.maxTextChars} characters.`,
      limit: PRESCRIPTION_LIMITS.maxTextChars,
    });
  }
  if (lines.length > PRESCRIPTION_LIMITS.maxLines) {
    issues.push({
      code: "too_many_lines",
      message: `The prescription text exceeds ${PRESCRIPTION_LIMITS.maxLines} lines.`,
      limit: PRESCRIPTION_LIMITS.maxLines,
    });
  }

  const mentions: PrescriptionMention[] = [];
  for (const [position, rawLine] of lines.entries()) {
    const line = rawLine.replace(LIST_MARKER, "").trim();
    if (line.length === 0) continue;
    if (HEADER_LINE.test(line)) continue;
    if (DURATION_LINE.test(line)) continue;
    if (!/\p{L}/u.test(line)) continue;
    if (hasObviousIdentifier(line)) {
      // The line content is never echoed back: the issue carries only the
      // physical line number, so the identifier cannot leak through it.
      issues.push({
        code: "identifier_in_line",
        message:
          `Line ${position + 1} contains an apparent identifier (email, phone number or date); ` +
          "remove it and paste fictional or de-identified text only.",
        limit: null,
      });
      continue;
    }

    const cut = instructionStart(line);
    const name = cleanName(line.slice(0, cut));
    if (!hasName(name)) continue;

    const tail = line
      .slice(cut)
      .replace(/^[\s.,;:]+/u, "")
      .replace(/\s+/gu, " ")
      .trim();
    const parsed = parseNameQuery(name);
    const dosage = dosageSpan(tail);

    mentions.push({
      index: mentions.length,
      line: position + 1,
      // The contract still carries a `raw` field, but it no longer holds the
      // full pasted line: it is only the truncated dosage-instruction span
      // (empty when the line had none), so nothing beyond the medicine name
      // and its instruction can reach model/tool output through a mention.
      raw: dosage,
      name,
      strength: parsed.strength,
      dosage: dosage.length > 0 ? dosage : null,
    });
  }

  if (mentions.length === 0 && !issues.some((issue) => issue.code === "empty")) {
    issues.push({
      code: "no_medicines",
      message: "No medicine line was recognised in the pasted text.",
      limit: null,
    });
  }
  if (mentions.length > PRESCRIPTION_LIMITS.maxMedicines) {
    issues.push({
      code: "too_many_medicines",
      message: `The prescription lists more than ${PRESCRIPTION_LIMITS.maxMedicines} medicines.`,
      limit: PRESCRIPTION_LIMITS.maxMedicines,
    });
  }

  return { ok: issues.length === 0, mentions, issues };
}
