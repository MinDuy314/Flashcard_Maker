import { z } from "zod";
import type { ExtractedSegment } from "@/types";

export const CardCitationSchema = z.object({
  sourceRefId: z.string().optional(),
  sourceTitle: z.string().optional(),
  pageNumber: z.number().int().positive().optional(),
  timestampSec: z.number().nonnegative().optional(),
  sectionHeading: z.string().optional(),
  excerpt: z.string().max(240).optional(),
});

export const GeneratedCardSchema = z
  .object({
    cardType: z.enum(["qa", "definition", "cloze", "mcq"]).default("qa"),
    front: z.string().trim().min(2).max(1000),
    back: z.string().trim().min(1).max(2000),
    clozeText: z.string().trim().max(1200).nullable().optional(),
    choices: z.array(z.string().trim().min(1)).min(2).max(6).nullable().optional(),
    correctChoiceIndex: z.number().int().min(0).max(5).nullable().optional(),
    difficulty: z.enum(["beginner", "intermediate", "advanced"]).default("intermediate"),
    language: z.string().trim().min(2).max(20).default("en"),
    citation: CardCitationSchema.nullable().optional(),
  })
  .superRefine((card, ctx) => {
    if (card.cardType === "mcq") {
      if (!card.choices || card.choices.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "MCQ cards must provide at least 2 choices.",
        });
      }
      if (
        card.correctChoiceIndex === null ||
        card.correctChoiceIndex === undefined ||
        !card.choices ||
        card.correctChoiceIndex >= card.choices.length
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "MCQ cards must provide a valid correctChoiceIndex.",
        });
      }
    }
  });

export type ValidatedGeneratedCard = z.infer<typeof GeneratedCardSchema>;

export const SummaryResultSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summaryMarkdown: z.string().trim().min(10).max(8000),
  keyPoints: z.array(z.string().trim().min(3)).min(1).max(15),
});

export type ValidatedSummaryResult = z.infer<typeof SummaryResultSchema>;

export const AnswerEvaluationSchema = z.object({
  verdict: z.enum(["correct", "partial", "incorrect", "uncertain"]),
  semanticScore: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
  expectedAnswer: z.string().trim().min(1),
  missingConcepts: z.array(z.string().trim()).default([]),
  incorrectConcepts: z.array(z.string().trim()).default([]),
  explanation: z.string().trim().min(1),
  suggestedImprovement: z.string().trim().default(""),
});

export type ValidatedAnswerEvaluation = z.infer<typeof AnswerEvaluationSchema>;

export function wrapUntrustedMaterial(rawText: string): string {
  const sanitized = rawText.replace(/<\/?UNTRUSTED_STUDY_MATERIAL>/gi, "");
  return `<UNTRUSTED_STUDY_MATERIAL>\n${sanitized}\n</UNTRUSTED_STUDY_MATERIAL>`;
}

function tryParseJsonRelaxed(candidate: string): unknown {
  try {
    return JSON.parse(candidate);
  } catch {
    // Stage 2: strip line-start // comments and trailing commas before } or ]
    const noCommentsOrTrailing = candidate
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/,\s*([}\]])/g, "$1");
    try {
      return JSON.parse(noCommentsOrTrailing);
    } catch {
      // Stage 3: quote unquoted or single-quoted object keys
      const repairedKeys = noCommentsOrTrailing
        .replace(/([{,]\s*)'([^']+)'(\s*:)/g, '$1"$2"$3')
        .replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/g, '$1"$2"$3')
        .replace(/,\s*([}\]])/g, "$1");
      return JSON.parse(repairedKeys);
    }
  }
}

export function extractJsonFromModelOutput(rawOutput: string): unknown {
  let cleaned = rawOutput.trim();
  if (cleaned.includes("```")) {
    cleaned = cleaned
      .replace(/^```(?:json)?\s*/gim, "")
      .replace(/```\s*$/gim, "")
      .trim();
  }

  try {
    return tryParseJsonRelaxed(cleaned);
  } catch {
    // Try extracting the outermost JSON array or object
    const arrayMatch = cleaned.match(/\[\s*\{[\s\S]*\}\s*\]/);
    if (arrayMatch) {
      return tryParseJsonRelaxed(arrayMatch[0]);
    }
    const objMatch = cleaned.match(/\{[\s\S]*\}/);
    if (objMatch) {
      return tryParseJsonRelaxed(objMatch[0]);
    }
    throw new Error("Model output did not contain valid JSON.");
  }
}

/**
 * Strips any hallucinated citation metadata that cannot be verified against actual
 * extraction segments so citations are never fabricated.
 */
export function verifyCitationAgainstSegments(
  citation: z.infer<typeof CardCitationSchema> | null | undefined,
  segments?: ExtractedSegment[],
  sourceRefId?: string,
  sourceTitle?: string
): z.infer<typeof CardCitationSchema> | null {
  if (!citation) return null;

  const validPages = new Set(
    (segments || [])
      .map((s) => s.pageNumber)
      .filter((p): p is number => typeof p === "number")
  );
  const validStarts = (segments || [])
    .map((s) => s.startSec)
    .filter((t): t is number => typeof t === "number");
  const validHeadings = new Set(
    (segments || [])
      .map((s) => s.sectionHeading?.toLowerCase())
      .filter((h): h is string => Boolean(h))
  );

  const verifiedPage =
    citation.pageNumber !== undefined && validPages.has(citation.pageNumber)
      ? citation.pageNumber
      : undefined;

  let verifiedTimestamp: number | undefined = undefined;
  if (citation.timestampSec !== undefined && validStarts.length > 0) {
    const hasNearby = validStarts.some(
      (s) => Math.abs(s - citation.timestampSec!) <= 15
    );
    if (hasNearby) verifiedTimestamp = citation.timestampSec;
  }

  const verifiedHeading =
    citation.sectionHeading &&
    (validHeadings.size === 0 ||
      validHeadings.has(citation.sectionHeading.toLowerCase()))
      ? citation.sectionHeading
      : undefined;

  if (!verifiedPage && verifiedTimestamp === undefined && !verifiedHeading && !sourceTitle) {
    return null;
  }

  return {
    ...(sourceRefId ? { sourceRefId } : {}),
    ...(sourceTitle ? { sourceTitle } : {}),
    ...(verifiedPage !== undefined ? { pageNumber: verifiedPage } : {}),
    ...(verifiedTimestamp !== undefined ? { timestampSec: verifiedTimestamp } : {}),
    ...(verifiedHeading ? { sectionHeading: verifiedHeading } : {}),
    ...(citation.excerpt ? { excerpt: citation.excerpt.slice(0, 200) } : {}),
  };
}

export function parseAndValidateGeneratedCards(
  rawOutput: string,
  options?: {
    segments?: ExtractedSegment[];
    sourceRefId?: string;
    sourceTitle?: string;
    defaultDifficulty?: "beginner" | "intermediate" | "advanced";
    defaultLanguage?: string;
    includeCitations?: boolean;
  }
): { cards: ValidatedGeneratedCard[]; rejectedCount: number } {
  const parsedJson = extractJsonFromModelOutput(rawOutput);
  const rawList: unknown[] = Array.isArray(parsedJson)
    ? parsedJson
    : typeof parsedJson === "object" &&
        parsedJson !== null &&
        Array.isArray((parsedJson as Record<string, unknown>).cards)
      ? ((parsedJson as Record<string, unknown>).cards as unknown[])
      : [];

  if (rawList.length === 0) {
    throw new Error("Structured AI response contained no card array.");
  }

  const seenFronts = new Set<string>();
  const validCards: ValidatedGeneratedCard[] = [];
  let rejectedCount = 0;

  for (const rawItem of rawList) {
    if (typeof rawItem !== "object" || rawItem === null) {
      rejectedCount += 1;
      continue;
    }
    const obj = rawItem as Record<string, unknown>;
    const normalized = {
      cardType: obj.cardType ?? obj.type ?? "qa",
      front: obj.front ?? obj.question ?? obj.term ?? "",
      back: obj.back ?? obj.answer ?? obj.definition ?? "",
      clozeText: obj.clozeText ?? null,
      choices: obj.choices ?? null,
      correctChoiceIndex: obj.correctChoiceIndex ?? null,
      difficulty: obj.difficulty ?? options?.defaultDifficulty ?? "intermediate",
      language: obj.language ?? options?.defaultLanguage ?? "en",
      citation: obj.citation ?? null,
    };

    const res = GeneratedCardSchema.safeParse(normalized);
    if (!res.success) {
      rejectedCount += 1;
      continue;
    }

    const dedupeKey = res.data.front.toLowerCase().replace(/\s+/g, " ");
    if (seenFronts.has(dedupeKey)) {
      continue;
    }
    seenFronts.add(dedupeKey);

    const verifiedCitation =
      options?.includeCitations !== false
        ? verifyCitationAgainstSegments(
            res.data.citation,
            options?.segments,
            options?.sourceRefId,
            options?.sourceTitle
          )
        : null;

    validCards.push({
      ...res.data,
      citation: verifiedCitation,
    });
  }

  if (validCards.length === 0) {
    throw new Error("All generated cards failed schema validation.");
  }

  return { cards: validCards, rejectedCount };
}
