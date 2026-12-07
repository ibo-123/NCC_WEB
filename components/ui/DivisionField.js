"use client";

import { Field } from "@/components/ui/Field.js";
import { DIVISIONS, DIVISION_LABELS } from "@/lib/domain/division.js";

/** Admin form select for campus Division 1 / Division 2. */
export function DivisionField({ value, onChange, disabled = false, hint }) {
  return (
    <Field
      label="Division"
      as="select"
      value={value}
      disabled={disabled}
      hint={hint}
      onChange={(e) => onChange(e.target.value)}
    >
      {DIVISIONS.map((d) => (
        <option key={d} value={d}>
          {DIVISION_LABELS[d]}
        </option>
      ))}
    </Field>
  );
}
