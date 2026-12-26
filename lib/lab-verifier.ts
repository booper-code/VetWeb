// Deterministic local math & plausibility verifier for extracted lab printouts.
//
// Never trusts the LLM's High/Low flag blindly: recomputes flags from numeric
// bounds, normalizes common veterinary analyte aliases, protects % vs #
// differential counts from key collisions, and surfaces anomalies for manual
// review.

import type { ExtractedLabRow, LabExtractionResult } from '@/lib/lab-extraction-schema';

export type VerifiedFlag = 'H' | 'L' | 'N' | 'unknown';

export type VerifiedLabRow = ExtractedLabRow & {
  canonicalCode: string;
  displayKey: string;
  computedFlag: VerifiedFlag;
  effectiveFlag: VerifiedFlag;
  needsReview: boolean;
  reviewReasons: string[];
};

export type VerifiedLabExtraction = Omit<LabExtractionResult, 'rows'> & {
  rows: VerifiedLabRow[];
  flaggedCount: number;
  reviewCount: number;
};

const ALIAS_MAP: Record<string, string> = {
  PCV: 'HCT',
  SGPT: 'ALT',
  SGOT: 'AST',
  ALKP: 'ALP',
  ALKPHOS: 'ALP',
  CRE: 'CREA',
  CREAT: 'CREA',
  CREATININE: 'CREA',
  UREA: 'BUN',
  LEU: 'WBC',
  LEUKOCYTES: 'WBC',
  THR: 'PLT',
  PLATELETS: 'PLT',
  BG: 'GLU',
  GLUCOSE: 'GLU',
  LYMPH: 'LYM',
  LYMPHS: 'LYM',
  NEUT: 'NEU',
  NEUTS: 'NEU',
  GRAN: 'NEU',
  GRA: 'NEU',
  EOSIN: 'EOS',
  MON: 'MONO',
  MONOS: 'MONO',
  BAS: 'BASO',
  BASOS: 'BASO',
  HB: 'HGB',
  TPROT: 'TP',
  TBILI: 'TBIL',
  PHOSPHORUS: 'PHOS',
  AMYL: 'AMY',
  AMYLASE: 'AMY',
  LIPASE: 'LIPA',
  TRIGLYCERIDES: 'TRIG',
  CHOLESTEROL: 'CHOL',
};

const DIFFERENTIAL_CODES = new Set(['NEU', 'LYM', 'MONO', 'EOS', 'BASO', 'MID', 'RETIC']);

const isPercentUnit = (unit?: string): boolean => {
  if (!unit) return false;
  return unit.trim() === '%' || /^pct$/i.test(unit.trim());
};

const isAbsoluteCountUnit = (unit?: string): boolean => {
  if (!unit) return false;
  return /10\^|\/l|\/ul|\/µl|k\/|m\/|g\/l|cells/i.test(unit.trim());
};

export function normalizeAnalyteCode(
  rawCode: string,
  unit?: string,
): { canonicalCode: string; displayKey: string } {
  const trimmed = rawCode.trim().toUpperCase().replace(/\s+/g, '');
  let suffix: '%' | '#' | '' = '';
  let base = trimmed;

  if (base.endsWith('%')) {
    suffix = '%';
    base = base.slice(0, -1);
  } else if (base.endsWith('#')) {
    suffix = '#';
    base = base.slice(0, -1);
  } else if (base.length > 3 && base.endsWith('PCT')) {
    suffix = '%';
    base = base.slice(0, -3);
  } else if (base.length > 3 && base.endsWith('ABS')) {
    suffix = '#';
    base = base.slice(0, -3);
  }

  const cleanBase = base.replace(/[^A-Z0-9/]/g, '');
  const canonicalCode = ALIAS_MAP[cleanBase] ?? (cleanBase || trimmed);

  if (DIFFERENTIAL_CODES.has(canonicalCode) && !suffix) {
    if (isPercentUnit(unit)) suffix = '%';
    else if (isAbsoluteCountUnit(unit)) suffix = '#';
  }

  return { canonicalCode, displayKey: suffix ? `${canonicalCode}${suffix}` : canonicalCode };
}

function computeRangeFlag(value: number | null, refLow: number | null, refHigh: number | null): VerifiedFlag {
  if (value === null || refLow === null || refHigh === null) return 'unknown';
  if (!Number.isFinite(value) || !Number.isFinite(refLow) || !Number.isFinite(refHigh)) return 'unknown';
  if (refLow > refHigh) return 'unknown';
  if (value > refHigh) return 'H';
  if (value < refLow) return 'L';
  return 'N';
}

export function verifyLabExtraction(extracted: LabExtractionResult): VerifiedLabExtraction {
  const verifiedRows: VerifiedLabRow[] = [];
  const keyCounts = new Map<string, number>();
  const firstIndexByKey = new Map<string, number>();

  for (const row of extracted.rows) {
    const { canonicalCode, displayKey: baseKey } = normalizeAnalyteCode(row.code, row.unit);
    const seen = keyCounts.get(baseKey) ?? 0;
    keyCounts.set(baseKey, seen + 1);
    const displayKey = seen === 0 ? baseKey : `${baseKey} #${seen + 1}`;

    const reviewReasons: string[] = [];
    if (seen > 0) {
      reviewReasons.push(`Duplicate parameter ${baseKey} — check photo`);
      const firstIdx = firstIndexByKey.get(baseKey);
      if (firstIdx !== undefined && verifiedRows[firstIdx]) {
        const firstRow = verifiedRows[firstIdx];
        if (!firstRow.reviewReasons.some(reason => reason.includes('Duplicate parameter'))) {
          firstRow.reviewReasons.push(`Duplicate parameter ${baseKey} — check photo`);
          firstRow.needsReview = true;
        }
      }
    } else {
      firstIndexByKey.set(baseKey, verifiedRows.length);
    }

    if (row.confidence !== 'high') {
      reviewReasons.push(`${row.confidence} OCR confidence — check photo`);
    }

    const hasNumeric = row.numericValue !== null && Number.isFinite(row.numericValue);
    const hasBounds = row.refLow !== null && row.refHigh !== null && Number.isFinite(row.refLow) && Number.isFinite(row.refHigh);

    if (!row.valueRaw.trim() && !hasNumeric) {
      reviewReasons.push('Missing value — check photo');
    }

    if (hasBounds && row.refLow! > row.refHigh!) {
      reviewReasons.push('Inverted reference range — check photo');
    }

    const computedFlag = computeRangeFlag(row.numericValue, row.refLow, row.refHigh);

    if (row.printedFlag && computedFlag !== 'unknown' && row.printedFlag !== computedFlag) {
      reviewReasons.push(`Flag mismatch (printed ${row.printedFlag}, math ${computedFlag}) — check photo`);
    }

    if (hasNumeric && hasBounds && row.refLow! <= row.refHigh!) {
      const val = row.numericValue!;
      if (row.refHigh! > 0 && val > row.refHigh! * 10) {
        reviewReasons.push('Possible decimal error (value >10× upper range) — check photo');
      } else if (row.refLow! > 0 && val === 0) {
        reviewReasons.push('Zero value below positive reference range — check photo');
      } else if (row.refLow! > 0 && val > 0 && val < row.refLow! / 10) {
        reviewReasons.push('Possible decimal error (value <0.1× lower range) — check photo');
      } else if (val < 0) {
        reviewReasons.push('Negative lab value — check photo');
      }
    }

    if (row.note) {
      reviewReasons.push(row.note);
    }

    const effectiveFlag: VerifiedFlag = computedFlag !== 'unknown'
      ? computedFlag
      : (row.printedFlag ?? 'unknown');

    verifiedRows.push({
      ...row,
      canonicalCode,
      displayKey,
      computedFlag,
      effectiveFlag,
      needsReview: reviewReasons.length > 0,
      reviewReasons,
    });
  }

  const flaggedCount = verifiedRows.filter(r => r.effectiveFlag === 'H' || r.effectiveFlag === 'L').length;
  const reviewCount = verifiedRows.filter(r => r.needsReview).length;

  return {
    ...extracted,
    rows: verifiedRows,
    flaggedCount,
    reviewCount,
  };
}
