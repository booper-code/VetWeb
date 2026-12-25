// Curated, strictly non-diagnostic veterinary CBC & blood chemistry dictionary.
//
// Each entry supplies neutral organ/system marker context only — never a
// diagnosis, differential list, or treatment suggestion.

export type AnalyteInfo = {
  code: string;
  label: string;
  group: string;
  neutralContext: string;
};

const entry = (code: string, label: string, group: string, neutralContext: string): AnalyteInfo => ({
  code,
  label,
  group,
  neutralContext,
});

export const VET_ANALYTE_DICTIONARY: Record<string, AnalyteInfo> = {
  // CBC — White blood cells
  WBC: entry('WBC', 'White blood cell count', 'CBC', 'white blood cell marker'),
  NEU: entry('NEU', 'Neutrophils', 'CBC', 'white blood cell differential marker'),
  LYM: entry('LYM', 'Lymphocytes', 'CBC', 'white blood cell differential marker'),
  MONO: entry('MONO', 'Monocytes', 'CBC', 'white blood cell differential marker'),
  EOS: entry('EOS', 'Eosinophils', 'CBC', 'white blood cell differential marker'),
  BASO: entry('BASO', 'Basophils', 'CBC', 'white blood cell differential marker'),
  MID: entry('MID', 'Mid-sized white blood cells', 'CBC', 'white blood cell differential marker'),

  // CBC — Red blood cells
  RBC: entry('RBC', 'Red blood cell count', 'CBC', 'red blood cell / oxygen-carrying marker'),
  HGB: entry('HGB', 'Hemoglobin', 'CBC', 'red blood cell oxygen-carrying protein marker'),
  HCT: entry('HCT', 'Hematocrit / PCV', 'CBC', 'red blood cell volume percentage marker'),
  MCV: entry('MCV', 'Mean corpuscular volume', 'CBC', 'average red blood cell size marker'),
  MCH: entry('MCH', 'Mean corpuscular hemoglobin', 'CBC', 'hemoglobin per red blood cell marker'),
  MCHC: entry('MCHC', 'Mean corpuscular hemoglobin concentration', 'CBC', 'red blood cell hemoglobin concentration marker'),
  RDW: entry('RDW', 'Red cell distribution width', 'CBC', 'red blood cell size variation marker'),
  RETIC: entry('RETIC', 'Reticulocytes', 'CBC', 'immature red blood cell marker'),

  // CBC — Platelets
  PLT: entry('PLT', 'Platelets', 'CBC', 'platelet / clotting marker'),
  MPV: entry('MPV', 'Mean platelet volume', 'CBC', 'average platelet size marker'),
  PCT: entry('PCT', 'Plateletcrit', 'CBC', 'platelet volume percentage marker'),
  PDW: entry('PDW', 'Platelet distribution width', 'CBC', 'platelet size variation marker'),

  // Chemistry — Kidney / Renal
  BUN: entry('BUN', 'Blood urea nitrogen', 'Kidney', 'kidney / protein-metabolism marker'),
  CREA: entry('CREA', 'Creatinine', 'Kidney', 'kidney filtration marker'),
  SDMA: entry('SDMA', 'SDMA', 'Kidney', 'kidney filtration marker'),
  PHOS: entry('PHOS', 'Phosphorus', 'Kidney / Mineral', 'kidney / mineral balance marker'),
  'BUN/CREA': entry('BUN/CREA', 'BUN/Creatinine ratio', 'Kidney', 'kidney / hydration ratio marker'),

  // Chemistry — Liver / Biliary
  ALT: entry('ALT', 'Alanine aminotransferase', 'Liver', 'liver enzyme marker'),
  AST: entry('AST', 'Aspartate aminotransferase', 'Liver / Muscle', 'liver / muscle enzyme marker'),
  ALP: entry('ALP', 'Alkaline phosphatase', 'Liver / Bone', 'liver / biliary / bone enzyme marker'),
  GGT: entry('GGT', 'Gamma-glutamyl transferase', 'Liver / Biliary', 'liver / biliary enzyme marker'),
  TBIL: entry('TBIL', 'Total bilirubin', 'Liver / Biliary', 'liver / bile pigment marker'),
  CHOL: entry('CHOL', 'Cholesterol', 'Metabolic', 'lipid / metabolic marker'),
  TRIG: entry('TRIG', 'Triglycerides', 'Metabolic', 'blood lipid marker'),

  // Chemistry — Metabolic & Protein
  GLU: entry('GLU', 'Glucose', 'Metabolic', 'blood sugar marker'),
  TP: entry('TP', 'Total protein', 'Protein', 'protein / hydration marker'),
  ALB: entry('ALB', 'Albumin', 'Protein', 'serum protein / liver / hydration marker'),
  GLOB: entry('GLOB', 'Globulin', 'Protein', 'immune / serum protein marker'),
  'A/G': entry('A/G', 'Albumin/Globulin ratio', 'Protein', 'serum protein ratio marker'),

  // Chemistry — Pancreas & Muscle
  AMY: entry('AMY', 'Amylase', 'Pancreas', 'pancreatic / digestive enzyme marker'),
  LIPA: entry('LIPA', 'Lipase', 'Pancreas', 'pancreatic / digestive enzyme marker'),
  CK: entry('CK', 'Creatine kinase', 'Muscle', 'muscle enzyme marker'),
  LDH: entry('LDH', 'Lactate dehydrogenase', 'Tissue', 'general cellular enzyme marker'),
  LAC: entry('LAC', 'Lactate', 'Metabolic', 'tissue perfusion / metabolic marker'),
  NH3: entry('NH3', 'Ammonia', 'Liver / Metabolic', 'liver / nitrogen metabolism marker'),
  T4: entry('T4', 'Total T4', 'Endocrine', 'thyroid hormone marker'),

  // Chemistry — Electrolytes & Minerals
  CA: entry('CA', 'Calcium', 'Electrolyte / Mineral', 'mineral / calcium balance marker'),
  MG: entry('MG', 'Magnesium', 'Electrolyte / Mineral', 'mineral / electrolyte marker'),
  NA: entry('NA', 'Sodium', 'Electrolyte', 'electrolyte / fluid balance marker'),
  K: entry('K', 'Potassium', 'Electrolyte', 'electrolyte / cellular balance marker'),
  CL: entry('CL', 'Chloride', 'Electrolyte', 'electrolyte / acid-base balance marker'),
  'NA/K': entry('NA/K', 'Sodium/Potassium ratio', 'Electrolyte', 'electrolyte balance ratio marker'),
  HCO3: entry('HCO3', 'Bicarbonate', 'Acid-Base', 'acid-base balance marker'),
  TCO2: entry('TCO2', 'Total CO2', 'Acid-Base', 'acid-base balance marker'),

  // Urinalysis basics (fallback when uploaded)
  USG: entry('USG', 'Urine specific gravity', 'Urinalysis', 'urine concentration marker'),
  PH: entry('PH', 'pH', 'Urinalysis', 'acidity / alkalinity marker'),
  PRO: entry('PRO', 'Urine protein', 'Urinalysis', 'urine protein marker'),
  KET: entry('KET', 'Ketones', 'Urinalysis', 'metabolic ketone marker'),
  BIL: entry('BIL', 'Urine bilirubin', 'Urinalysis', 'urine bile pigment marker'),
  BLD: entry('BLD', 'Urine blood', 'Urinalysis', 'urine blood / pigment marker'),
};

export function lookupAnalyteInfo(canonicalCode: string): AnalyteInfo | null {
  const key = canonicalCode.trim().toUpperCase().replace(/[%#]$/, '');
  return VET_ANALYTE_DICTIONARY[key] ?? null;
}
