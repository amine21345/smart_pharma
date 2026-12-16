"use client"

import { selectPharmacy } from "@/app/actions"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import type { Pharmacy } from "@/lib/auth"

export function PharmacySwitcher({ pharmacies, currentId }: { pharmacies: Pharmacy[]; currentId: string }) {
  if (pharmacies.length === 1) return <span className="text-sm font-medium">{pharmacies[0].name}</span>

  return (
    // key: remount when the server confirms the switch; otherwise React's post-action form
    // reset puts the select back to its old defaultValue.
    <form key={currentId} action={selectPharmacy}>
      <NativeSelect
        name="pharmacyId"
        size="sm"
        aria-label="Current pharmacy"
        defaultValue={currentId}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
      >
        {pharmacies.map((p) => (
          <NativeSelectOption key={p.id} value={p.id}>
            {p.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </form>
  )
}
