import type { JSX } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

export interface SelectFieldOption {
  value: string;
  label: string;
}

/** Radix Select forbids `value=""` on SelectItem; map empty strings to a sentinel. */
export const EMPTY_SELECT_VALUE = "__empty__";

export interface SelectFieldProps {
  value: string;
  onValueChange: (value: string) => void;
  options: SelectFieldOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  "aria-label"?: string;
}

function toRadix(value: string): string {
  return value === "" ? EMPTY_SELECT_VALUE : value;
}

function fromRadix(value: string): string {
  return value === EMPTY_SELECT_VALUE ? "" : value;
}

export function SelectField({
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  className,
  id,
  "aria-label": ariaLabel,
}: SelectFieldProps): JSX.Element {
  return (
    <Select
      value={toRadix(value)}
      onValueChange={(next) => onValueChange(fromRadix(next))}
      disabled={disabled}
    >
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        className={cn("h-7 w-full text-[12px]", className)}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((opt) => (
          <SelectItem key={toRadix(opt.value)} value={toRadix(opt.value)}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
