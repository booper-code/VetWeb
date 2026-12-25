// Strict extraction schema, prompt builder, and parser for machine lab printouts.
//
// Sends only species context and extraction instructions (never client contact
// details). All extracted fields are validated strictly before passing to the
// deterministic local verifier.

export const LAB_PANEL_TYPES = [
  'CBC',
  'Blood Chemistry',
  'Mixed',
  'Urinalysis',
  'Other',
  'Unreadable',
] as const;

export type LabPanelType = typeof LAB_PANEL_TYPES[number];
export type PrintedFlag = 'H' | 'L' | 'N' | null;
export type ExtractionConfidence = 'high' | 'medium' | 'low';

export type ExtractedLabRow = {
  code: string;
  rawLabel?: string;
  valueRaw: string;
  numericValue: number | null;
  unit: string;
  refLow: number | null;
  refHigh: number | null;
  refRaw?: string;
  printedFlag: PrintedFlag;
  confidence: ExtractionConfidence;
  note?: string;
};

export type LabExtractionResult = {
  panelType: LabPanelType;
  suggestedPanelName: string;
  printedDate: string | null;
  rows: ExtractedLabRow[];
  unreadableNotes: string[];
};

export const MAX_EXTRACTED_LAB_ROWS = 60;
const MAX_PAYLOAD_CHARS = 32_000;
const MAX_UNREADABLE_NOTES = 20;

const PANEL_TYPE_SET = new Set<string>(LAB_PANEL_TYPES);
const CONFIDENCE_SET = new Set<string>(['high', 'medium', 'low']);
const PRINTED_FLAG_SET = new Set<string>(['H', 'L', 'N']);

const cleanText = (value: unknown, maxLen: number): string => {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
};

const parseNullableNumber = (value: unknown): { ok: true; value: number | null } | { ok: false } => {
  if (value === null || value === undefined || value === '') return { ok: true, value: null };
  if (typeof value === 'number') {
    return Number.isFinite(value) ? { ok: true, value } : { ok: false };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return { ok: true, value: null };
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? { ok: true, value: parsed } : { ok: false };
  }
  return { ok: false };
};

const parsePrintedFlag = (value: unknown): { ok: true; value: PrintedFlag } | { ok: false } => {
  if (value === null || value === undefined || value === '') return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false };
  const normalized = value.trim().toUpperCase();
  if (!normalized) return { ok: true, value: null };
  if (normalized === 'HIGH' || normalized === 'HI' || normalized === '↑' || normalized === '+') {
    return { ok: true, value: 'H' };
  }
  if (normalized === 'LOW' || normalized === 'LO' || normalized === '↓' || normalized === '-') {
    return { ok: true, value: 'L' };
  }
  if (normalized === 'NORMAL' || normalized === 'NORM') {
    return { ok: true, value: 'N' };
  }
  return PRINTED_FLAG_SET.has(normalized) ? { ok: true, value: normalized as PrintedFlag } : { ok: false };
};

export function buildLabExtractionPrompt(species: string, repairProblem?: string): string {
  const safeSpecies = cleanText(species, 40) || 'Unknown';
  const lines = [
    'You extract structured laboratory printout readings from veterinary analyzer photos (such as CBC and blood chemistry slips).',
    `Patient species context: ${safeSpecies}.`,
    'Return ONE JSON object only — no markdown fences, no prose, no commentary.',
    'Do NOT diagnose, interpret diseases, or recommend treatments. Transcribe only what is visibly printed on the slip.',
    'Never guess blurry, glare-obscured, or cut-off digits. If a row is partially unclear, still transcribe what you see with confidence "low" and explain the issue in unreadableNotes.',
    'Preserve distinct differential rows such as NEU% vs NEU# and LYM% vs LYM# separately.',
    'Required JSON shape:',
    '{"panelType":"CBC|Blood Chemistry|Mixed|Urinalysis|Other|Unreadable","suggestedPanelName":"string","printedDate":"YYYY-MM-DD or MM/DD/YYYY or null","rows":[{"code":"WBC","rawLabel":"WBC","valueRaw":"22.4","numericValue":22.4,"unit":"10^9/L","refLow":6.0,"refHigh":17.0,"refRaw":"6.0-17.0","printedFlag":"H|L|N|null","confidence":"high|medium|low","note":"optional brief note"}],"unreadableNotes":["string"]}',
    `At most ${MAX_EXTRACTED_LAB_ROWS} rows. If the image is unreadable or not a lab report, return panelType "Unreadable", rows: [], and explain why in unreadableNotes.`,
  ];
  if (repairProblem) {
    lines.push(`Repair the previous response because: ${cleanText(repairProblem, 200)}. Return one corrected JSON object matching the exact schema.`);
  }
  return lines.join('\n');
}

export function parseLabExtractionPayload(
  rawText: string,
): { ok: true; value: LabExtractionResult } | { ok: false; problem: string } {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, problem: 'the response was empty' };
  }
  const trimmed = rawText.trim();
  if (trimmed.length > MAX_PAYLOAD_CHARS) {
    return { ok: false, problem: 'the JSON response exceeded the maximum allowed length' };
  }

  const unfenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)?.[1] ?? trimmed;
  let parsed: unknown;
  try {
    parsed = JSON.parse(unfenced);
  } catch {
    return { ok: false, problem: 'the response was not valid JSON' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, problem: 'the top-level response must be a JSON object' };
  }

  const obj = parsed as Record<string, unknown>;
  if (typeof obj.panelType !== 'string' || !PANEL_TYPE_SET.has(obj.panelType)) {
    return { ok: false, problem: `panelType must be one of: ${LAB_PANEL_TYPES.join(', ')}` };
  }
  const panelType = obj.panelType as LabPanelType;

  const suggestedPanelName = cleanText(obj.suggestedPanelName, 100)
    || (panelType === 'CBC' ? 'Complete Blood Count (CBC)' : panelType);

  let printedDate: string | null = null;
  if (obj.printedDate !== null && obj.printedDate !== undefined && obj.printedDate !== '') {
    if (typeof obj.printedDate !== 'string') {
      return { ok: false, problem: 'printedDate must be a string or null' };
    }
    const cleanedDate = cleanText(obj.printedDate, 32);
    printedDate = cleanedDate || null;
  }

  if (!Array.isArray(obj.rows)) {
    return { ok: false, problem: 'rows must be an array' };
  }
  if (obj.rows.length > MAX_EXTRACTED_LAB_ROWS) {
    return { ok: false, problem: `rows must contain at most ${MAX_EXTRACTED_LAB_ROWS} items` };
  }

  const rows: ExtractedLabRow[] = [];
  for (let i = 0; i < obj.rows.length; i++) {
    const rawRow = obj.rows[i];
    if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) {
      return { ok: false, problem: `row ${i + 1} must be an object` };
    }
    const r = rawRow as Record<string, unknown>;
    const code = cleanText(r.code, 40);
    if (!code) {
      return { ok: false, problem: `row ${i + 1} is missing a non-empty code` };
    }
    const valueRaw = cleanText(
      typeof r.valueRaw === 'number' && Number.isFinite(r.valueRaw) ? String(r.valueRaw) : r.valueRaw,
      40,
    );
    const numeric = parseNullableNumber(r.numericValue);
    if (!numeric.ok) {
      return { ok: false, problem: `row ${i + 1} has an invalid numericValue` };
    }
    const refLow = parseNullableNumber(r.refLow);
    const refHigh = parseNullableNumber(r.refHigh);
    if (!refLow.ok || !refHigh.ok) {
      return { ok: false, problem: `row ${i + 1} has an invalid reference bound` };
    }
    const flag = parsePrintedFlag(r.printedFlag);
    if (!flag.ok) {
      return { ok: false, problem: `row ${i + 1} printedFlag must be H, L, N, or null` };
    }
    if (typeof r.confidence !== 'string' || !CONFIDENCE_SET.has(r.confidence)) {
      return { ok: false, problem: `row ${i + 1} confidence must be high, medium, or low` };
    }

    const rawLabel = cleanText(r.rawLabel, 60);
    const unit = cleanText(r.unit, 32);
    const refRaw = cleanText(r.refRaw, 48);
    const note = cleanText(r.note, 140);

    rows.push({
      code,
      ...(rawLabel ? { rawLabel } : {}),
      valueRaw,
      numericValue: numeric.value,
      unit,
      refLow: refLow.value,
      refHigh: refHigh.value,
      ...(refRaw ? { refRaw } : {}),
      printedFlag: flag.value,
      confidence: r.confidence as ExtractionConfidence,
      ...(note ? { note } : {}),
    });
  }

  let unreadableNotes: string[] = [];
  if (obj.unreadableNotes !== undefined) {
    if (!Array.isArray(obj.unreadableNotes)) {
      return { ok: false, problem: 'unreadableNotes must be an array of strings' };
    }
    unreadableNotes = obj.unreadableNotes
      .slice(0, MAX_UNREADABLE_NOTES)
      .map(item => cleanText(item, 180))
      .filter(Boolean);
  }

  return {
    ok: true,
    value: {
      panelType,
      suggestedPanelName,
      printedDate,
      rows,
      unreadableNotes,
    },
  };
}
