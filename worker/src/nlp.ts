/**
 * Expense NLP Parser & Classifier for Cloudflare Workers
 * - Regex amount extraction matching utils/nlp_parser.py
 * - Gemini AI REST classification with HTTP 429 quota fallback
 * - Exact TF-IDF + LogisticRegression inference from exported model_weights.json
 */

import modelWeights from './model_weights.json' with { type: 'json' };

interface ModelWeights {
  classes: string[];
  sublinear_tf: boolean;
  ngram_range: number[];
  terms: string[];
  idf: number[];
  intercept: number[];
  coef: number[][];
}

const weights = modelWeights as ModelWeights;
const vocabIndex = new Map<string, number>();
for (let i = 0; i < weights.terms.length; i++) {
  vocabIndex.set(weights.terms[i], i);
}

const ALLOWED_CATEGORIES = [
  'Food',
  'Travel',
  'Shopping',
  'Bills',
  'Entertainment',
  'Health',
  'Education',
  'Other',
] as const;

const STATIC_CATEGORY_ID_MAP: Record<string, number> = {
  food: 1,
  travel: 2,
  shopping: 3,
  bills: 4,
  entertainment: 5,
  health: 6,
  education: 7,
  other: 8,
};

const GEMINI_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-flash-latest'];

export interface ParsedExpenseResult {
  raw_input: string;
  amount: number | null;
  description: string;
  category_name: string;
  predicted_category: string;
  category_id: number;
  confidence: number;
  is_low_confidence: boolean;
  model_source: 'gemini_ai' | 'offline_nlp';
  quota_exceeded: boolean;
  warning_notice: string | null;
  expense_date: string;
}

function cleanResidualText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\b(?:₹|rs\.?|rupees?|inr)\b/gi, ' ')
    .replace(/[₹]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractAmount(text: string): { amount: number | null; description: string } {
  if (!text) return { amount: null, description: '' };
  const raw = text.trim();

  // Pattern 1: Currency prefix e.g. "₹ 250", "rs 45.50"
  const prefixMatch = raw.match(/(?:₹|rs\.?|inr)\s*(\d+(?:\.\d{1,2})?)\b/i);
  if (prefixMatch && prefixMatch.index !== undefined) {
    const amountVal = Number.parseFloat(prefixMatch[1]);
    const residual = (
      raw.slice(0, prefixMatch.index) +
      ' ' +
      raw.slice(prefixMatch.index + prefixMatch[0].length)
    ).trim();
    return { amount: amountVal, description: cleanResidualText(residual) };
  }

  // Pattern 2: Currency suffix e.g. "250 rs", "45.50 rupees"
  const suffixMatch = raw.match(/\b(\d+(?:\.\d{1,2})?)\s*(?:₹|rs\.?|rupees?|inr)\b/i);
  if (suffixMatch && suffixMatch.index !== undefined) {
    const amountVal = Number.parseFloat(suffixMatch[1]);
    const residual = (
      raw.slice(0, suffixMatch.index) +
      ' ' +
      raw.slice(suffixMatch.index + suffixMatch[0].length)
    ).trim();
    return { amount: amountVal, description: cleanResidualText(residual) };
  }

  // Pattern 3: Number at the very end e.g. "Swiggy 250"
  const endMatch = raw.match(/\b(\d+(?:\.\d{1,2})?)\s*$/);
  if (endMatch && endMatch.index !== undefined) {
    const amountVal = Number.parseFloat(endMatch[1]);
    const residual = raw.slice(0, endMatch.index).trim();
    return { amount: amountVal, description: cleanResidualText(residual) };
  }

  // Pattern 4: Any standalone number
  const standaloneMatch = raw.match(/\b(\d+(?:\.\d{1,2})?)\b/);
  if (standaloneMatch && standaloneMatch.index !== undefined) {
    const amountVal = Number.parseFloat(standaloneMatch[1]);
    const residual = (
      raw.slice(0, standaloneMatch.index) +
      ' ' +
      raw.slice(standaloneMatch.index + standaloneMatch[0].length)
    ).trim();
    return { amount: amountVal, description: cleanResidualText(residual) };
  }

  return { amount: null, description: cleanResidualText(raw) };
}

export function cleanClassifierText(text: string): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .replace(/[\d₹]+/g, ' ')
    .replace(/[^\p{L}\p{N}_\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function predictCategoryOffline(
  text: string,
  confidenceThreshold = 0.5,
): {
  category: string;
  predicted_category: string;
  confidence: number;
  is_low_confidence: boolean;
} {
  const cleaned = cleanClassifierText(text);
  if (!cleaned) {
    return {
      category: 'Other',
      predicted_category: 'Other',
      confidence: 0.0,
      is_low_confidence: true,
    };
  }

  // Match scikit-learn strip_accents='unicode' + token_pattern=r"(?u)\b\w\w+\b"
  const normalized = cleaned.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const tokens = normalized.match(/[\p{L}\p{N}_]{2,}/gu) ?? [];

  const ngrams: string[] = [...tokens];
  for (let i = 0; i < tokens.length - 1; i++) {
    ngrams.push(`${tokens[i]} ${tokens[i + 1]}`);
  }

  const tfCounts = new Map<number, number>();
  for (const gram of ngrams) {
    const idx = vocabIndex.get(gram);
    if (idx !== undefined) {
      tfCounts.set(idx, (tfCounts.get(idx) ?? 0) + 1);
    }
  }

  // When no vocabulary tokens match, weighted is empty so logits = intercept_ (matches sklearn)

  // Compute sublinear TF-IDF and L2 norm
  const weighted = new Map<number, number>();
  let normSq = 0;
  for (const [idx, count] of tfCounts.entries()) {
    const tf = weights.sublinear_tf ? 1 + Math.log(count) : count;
    const val = tf * weights.idf[idx];
    weighted.set(idx, val);
    normSq += val * val;
  }

  const norm = Math.sqrt(normSq) || 1;
  const logits: number[] = new Array(weights.classes.length);

  for (let c = 0; c < weights.classes.length; c++) {
    let score = weights.intercept[c];
    const row = weights.coef[c];
    for (const [idx, val] of weighted.entries()) {
      score += (val / norm) * row[idx];
    }
    logits[c] = score;
  }

  // Softmax
  const maxLogit = Math.max(...logits);
  let sumExp = 0;
  const probs = logits.map((z) => {
    const e = Math.exp(z - maxLogit);
    sumExp += e;
    return e;
  });

  let bestIdx = 0;
  let bestProb = 0;
  for (let c = 0; c < probs.length; c++) {
    const p = probs[c] / sumExp;
    if (p > bestProb) {
      bestProb = p;
      bestIdx = c;
    }
  }

  const predictedLabel = weights.classes[bestIdx] ?? 'Other';
  const confidence = Math.round(bestProb * 100) / 100;
  const isLowConf = confidence < confidenceThreshold;
  const effectiveCategory = isLowConf ? 'Other' : predictedLabel;

  return {
    category: effectiveCategory,
    predicted_category: predictedLabel,
    confidence,
    is_low_confidence: isLowConf,
  };
}

interface GeminiClassification {
  amount: number | null;
  category: string;
  description: string;
  confidence: number;
}

async function classifyWithGemini(
  sentence: string,
  apiKey: string,
): Promise<{ result: GeminiClassification | null; quotaExceeded: boolean }> {
  const key = apiKey.trim();
  if (!key || !sentence.trim()) {
    return { result: null, quotaExceeded: false };
  }

  const prompt = `You are a financial classification assistant for an Expense Tracker app.
Categorize this user expense entry into exactly one of these categories:
[Food, Travel, Shopping, Bills, Entertainment, Health, Education, Other]

Allowed categories ONLY: Food, Travel, Shopping, Bills, Entertainment, Health, Education, Other.

Input entry: "${sentence}"

Task:
1. Extract numeric amount if mentioned (e.g. 250, 45.50). If no amount, return null.
2. Select the single most accurate category based on world knowledge (e.g., 'Biriyani' -> Food, 'Rapido' -> Travel, 'Dolo 650' -> Health, 'Netflix' -> Entertainment, 'Bescom' -> Bills).
3. Return a clean short title description.

Return ONLY a valid JSON object without markdown or code fences:
{"amount": 250.0, "category": "Food", "description": "Biriyani"}`;

  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      response_mime_type: 'application/json',
      temperature: 0.1,
    },
  });

  let quotaExceeded = false;

  for (const model of GEMINI_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(5000),
      });

      if (resp.status === 429) {
        quotaExceeded = true;
        console.warn(JSON.stringify({ message: 'Gemini quota exceeded', status: 429, model }));
        break;
      }
      if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
        console.warn(JSON.stringify({ message: 'Gemini auth/key error', status: resp.status, model }));
        break;
      }
      if (!resp.ok) {
        continue;
      }

      const data = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const textContent = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!textContent) continue;

      const parsed = JSON.parse(textContent) as {
        amount?: unknown;
        category?: string;
        description?: string;
      };
      const rawCat = String(parsed.category ?? '').trim();
      const matched = ALLOWED_CATEGORIES.find((c) => c.toLowerCase() === rawCat.toLowerCase()) ?? 'Other';

      let amount: number | null = null;
      if (parsed.amount !== null && parsed.amount !== undefined) {
        const num = Number(parsed.amount);
        if (Number.isFinite(num)) amount = num;
      }

      const desc = String(parsed.description || sentence).trim();
      return {
        result: {
          amount,
          category: matched,
          description: desc,
          confidence: 0.95,
        },
        quotaExceeded: false,
      };
    } catch {
      continue;
    }
  }

  return { result: null, quotaExceeded };
}

export async function parseExpenseSentence(
  sentence: string,
  geminiApiKey?: string,
  preferGemini = true,
  categoryIdByName?: Map<string, number>,
): Promise<ParsedExpenseResult> {
  const trimmed = (sentence || '').trim();
  const { amount: extractedAmt, description: extractedDesc } = extractAmount(trimmed);
  let amount = extractedAmt;
  const textToClassify = extractedDesc || trimmed;
  let displayDescription = extractedDesc || trimmed;

  let categoryName = 'Other';
  let predictedCategory = 'Other';
  let confidence = 0.5;
  let isLowConfidence = false;
  let modelSource: 'gemini_ai' | 'offline_nlp' = 'offline_nlp';
  let quotaExceeded = false;
  let warningNotice: string | null = null;
  let geminiUsed = false;

  if (preferGemini && geminiApiKey && geminiApiKey.trim()) {
    const { result, quotaExceeded: quotaHit } = await classifyWithGemini(trimmed, geminiApiKey);
    if (quotaHit) {
      quotaExceeded = true;
      warningNotice = 'Gemini model limit is over — answer derived from offline trained model.';
      const pred = predictCategoryOffline(textToClassify);
      categoryName = pred.category;
      predictedCategory = pred.predicted_category;
      confidence = pred.confidence;
      isLowConfidence = pred.is_low_confidence;
      modelSource = 'offline_nlp';
      geminiUsed = true;
    } else if (result && result.category) {
      categoryName = result.category;
      predictedCategory = result.category;
      confidence = result.confidence;
      isLowConfidence = false;
      modelSource = 'gemini_ai';
      if (amount === null && result.amount !== null) {
        amount = result.amount;
      }
      if (result.description) {
        displayDescription = result.description;
      }
      geminiUsed = true;
    }
  }

  if (!geminiUsed) {
    const pred = predictCategoryOffline(textToClassify);
    categoryName = pred.category;
    predictedCategory = pred.predicted_category;
    confidence = pred.confidence;
    isLowConfidence = pred.is_low_confidence;
    modelSource = 'offline_nlp';
  }

  const normalizedKey = categoryName.toLowerCase();
  const categoryId =
    categoryIdByName?.get(normalizedKey) ?? STATIC_CATEGORY_ID_MAP[normalizedKey] ?? 8;

  return {
    raw_input: trimmed,
    amount,
    description: displayDescription,
    category_name: categoryName,
    predicted_category: predictedCategory,
    category_id: categoryId,
    confidence,
    is_low_confidence: isLowConfidence,
    model_source: modelSource,
    quota_exceeded: quotaExceeded,
    warning_notice: warningNotice,
    expense_date: new Date().toISOString().slice(0, 10),
  };
}
