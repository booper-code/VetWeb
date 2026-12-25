"use client";

import React, { useState } from 'react';
import { AlertTriangle, PlusCircle, Trash2 } from 'lucide-react';
import type { ClinicalAlert, ClinicalAlertCategory } from '@/types';
import {
  CLINICAL_ALERT_PRESETS,
  alertCategoryLabel,
  estimateBirthDateFromAge,
  formatPetAge,
} from '@/lib/patient-helpers';

export function ClinicalAlertBanner({ alerts }: { alerts?: ClinicalAlert[] }) {
  if (!alerts || alerts.length === 0) return null;
  return (
    <div
      role="region"
      aria-label="Clinical safety alerts"
      className="shrink-0 border-b border-danger-stroke bg-danger-wash px-3 py-2.5 sm:px-6"
    >
      <div className="flex flex-wrap items-start gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-danger-text-deep">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          Clinical Alerts
        </span>
        <div className="flex flex-1 flex-wrap gap-1.5">
          {alerts.map(alert => (
            <span
              key={alert.id}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-bold ${
                alert.category === 'allergy'
                  ? 'border-danger-stroke bg-panel text-danger-text-deep'
                  : alert.category === 'temperament'
                    ? 'border-warning-stroke bg-warning-wash text-warning-text-deep'
                    : 'border-danger-stroke bg-panel text-content-heading'
              }`}
            >
              <span className="text-[10px] uppercase opacity-75">{alertCategoryLabel(alert.category)}:</span>
              <span>{alert.text}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ClinicalAlertEditor({
  alerts,
  onChange,
  disabled = false,
}: {
  alerts: ClinicalAlert[];
  onChange: (next: ClinicalAlert[]) => void;
  disabled?: boolean;
}) {
  const [category, setCategory] = useState<ClinicalAlertCategory>('allergy');
  const [text, setText] = useState('');

  const addAlert = (nextCategory: ClinicalAlertCategory, nextText: string) => {
    const clean = nextText.trim().slice(0, 120);
    if (!clean || alerts.length >= 10) return;
    onChange([...alerts, { id: `alert-${crypto.randomUUID()}`, category: nextCategory, text: clean }]);
    setText('');
  };

  const removeAlert = (id: string) => {
    onChange(alerts.filter(item => item.id !== id));
  };

  return (
    <div className="space-y-3 rounded-2xl border border-danger-stroke/60 bg-panel p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-danger-text-deep">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          Clinical Safety Alerts ({alerts.length}/10)
        </h4>
        <span className="text-[11px] text-content-hint">Pinned at top of dossier &amp; patient directory</span>
      </div>

      {/* Quick presets */}
      <div className="flex flex-wrap gap-1.5">
        {CLINICAL_ALERT_PRESETS.map(preset => (
          <button
            key={preset.label}
            type="button"
            disabled={disabled || alerts.length >= 10}
            onClick={() => {
              if (preset.text.endsWith(': ')) {
                setCategory(preset.category);
                setText(preset.text);
              } else {
                addAlert(preset.category, preset.text);
              }
            }}
            className="vc-btn vc-btn-sm"
          >
            + {preset.label}
          </button>
        ))}
      </div>

      {/* Custom input */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[150px_1fr_auto]">
        <select
          aria-label="Alert category"
          disabled={disabled}
          value={category}
          onChange={e => setCategory(e.target.value as ClinicalAlertCategory)}
          className="vc-input"
        >
          <option value="allergy">Allergy</option>
          <option value="temperament">Temperament</option>
          <option value="medical">Medical alert</option>
        </select>
        <input
          type="text"
          aria-label="Clinical alert note"
          maxLength={120}
          disabled={disabled}
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addAlert(category, text);
            }
          }}
          placeholder="e.g. Allergic to Penicillin, Biter — needs muzzle"
          className="vc-input"
        />
        <button
          type="button"
          disabled={disabled || !text.trim() || alerts.length >= 10}
          onClick={() => addAlert(category, text)}
          className="vc-btn vc-btn-primary"
        >
          <PlusCircle className="h-4 w-4" aria-hidden="true" />
          Add
        </button>
      </div>

      {/* Current alerts */}
      {alerts.length > 0 && (
        <ul className="space-y-1.5">
          {alerts.map(alert => (
            <li key={alert.id} className="flex items-center justify-between gap-2 rounded-lg border border-danger-stroke/60 bg-danger-wash/60 px-3 py-2 text-xs">
              <div className="min-w-0">
                <span className="mr-1.5 font-black uppercase text-danger-text-deep">{alertCategoryLabel(alert.category)}:</span>
                <span className="font-semibold text-content-heading">{alert.text}</span>
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() => removeAlert(alert.id)}
                aria-label={`Remove alert ${alert.text}`}
                className="vc-btn vc-btn-sm shrink-0 text-danger-text"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BirthDateField({
  id,
  birthDate,
  estimated,
  onChange,
  disabled = false,
  errorProps = {},
}: {
  id: string;
  birthDate: string;
  estimated: boolean;
  onChange: (nextDate: string, nextEstimated: boolean) => void;
  disabled?: boolean;
  errorProps?: Record<string, unknown>;
}) {
  const [estAmount, setEstAmount] = useState('');
  const [estUnit, setEstUnit] = useState<'days' | 'weeks' | 'months' | 'years'>('years');
  const computedAge = formatPetAge(birthDate, estimated);

  const applyEstimate = () => {
    const num = Number(estAmount);
    if (!Number.isFinite(num) || num <= 0) return;
    const approx = estimateBirthDateFromAge(num, estUnit);
    onChange(approx, true);
    setEstAmount('');
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <label htmlFor={id} className="text-xs font-bold text-content-copy">
          Birth Date (optional)
        </label>
        {computedAge && (
          <span className="text-xs font-bold text-brand-text">
            Age: {computedAge}{estimated ? ' (est.)' : ''}
          </span>
        )}
      </div>
      <input
        id={id}
        type="date"
        disabled={disabled}
        value={birthDate}
        {...errorProps}
        onChange={e => onChange(e.target.value, false)}
        className="vc-input"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold text-content-hint">Or estimate:</span>
        <input
          type="number"
          min="1"
          max="365"
          disabled={disabled}
          aria-label="Estimated age amount"
          placeholder="e.g. 2"
          value={estAmount}
          onChange={e => setEstAmount(e.target.value)}
          className="vc-input w-20"
        />
        <select
          aria-label="Estimated age unit"
          disabled={disabled}
          value={estUnit}
          onChange={e => setEstUnit(e.target.value as 'days' | 'weeks' | 'months' | 'years')}
          className="vc-input w-28"
        >
          <option value="years">years</option>
          <option value="months">months</option>
          <option value="weeks">weeks</option>
          <option value="days">days</option>
        </select>
        <button
          type="button"
          disabled={disabled || !estAmount || Number(estAmount) <= 0}
          onClick={applyEstimate}
          className="vc-btn vc-btn-sm"
        >
          Set est. DOB
        </button>
      </div>
    </div>
  );
}
