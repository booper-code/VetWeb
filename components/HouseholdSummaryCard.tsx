"use client";

import React from 'react';
import { PawPrint, Users } from 'lucide-react';
import type { PatientRecord } from '@/types';
import { formatBillingAmount } from '@/lib/billing-values';
import { patientBalanceDisplay } from '@/lib/end-of-day-values';
import { formatPetAge, householdBillingSummary } from '@/lib/patient-helpers';

export function HouseholdSummaryCard({
  patient,
  siblings,
  onSelectPet,
  showBillingTotal = true,
}: {
  patient: PatientRecord;
  siblings: PatientRecord[];
  onSelectPet: (pet: PatientRecord) => void;
  showBillingTotal?: boolean;
}) {
  if (siblings.length === 0) return null;
  const billing = householdBillingSummary(patient, siblings);

  return (
    <section
      aria-label="Same owner household pets"
      className="space-y-3 rounded-xl border border-outline-soft bg-panel p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-sm font-bold text-content-heading">
          <Users className="h-4 w-4 text-brand-text" aria-hidden="true" />
          Household pets ({billing.totalPets} pets under {patient.ownerName || patient.ownerContact || 'same owner'})
        </h4>
        {showBillingTotal && (
          <span className="vc-badge vc-badge-blue">
            Household total: {formatBillingAmount(billing.totalBalanceMinor)}
            {billing.hasUnverified ? ' (incl. unverified)' : ''}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {siblings.map(pet => {
          const age = formatPetAge(pet.birthDate, pet.birthDateEstimated);
          const bal = patientBalanceDisplay(pet);
          return (
            <button
              key={pet.id}
              type="button"
              onClick={() => onSelectPet(pet)}
              className="vc-btn vc-btn-sm flex items-center gap-2 text-left"
            >
              <PawPrint className="h-3.5 w-3.5 shrink-0 text-brand-text" aria-hidden="true" />
              <span className="font-bold">{pet.name}</span>
              <span className="text-xs text-content-secondary">
                {[pet.species, age].filter(Boolean).join(' · ')}
              </span>
              {bal.amount && bal.balance.kind !== 'unknown' && bal.balance.minor > 0 && (
                <span className="rounded bg-warning-wash px-1.5 py-0.5 text-[10px] font-bold text-warning-text-deep">
                  {bal.amount}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
