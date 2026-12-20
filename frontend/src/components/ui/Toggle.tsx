interface ToggleProps {
  checked: boolean;
  onChange: () => void;
  label?: string;
  desc?: string;
}

export default function Toggle({ checked, onChange, label, desc }: ToggleProps) {
  return (
    <div className="flex items-center justify-between gap-6 px-4 py-2.5">
      {(label || desc) && (
        <div className="min-w-0 flex-1">
          {label && <p className="text-[12.5px] font-medium leading-snug text-primary">{label}</p>}
          {desc && <p className="mt-0.5 text-[11.5px] leading-snug text-tertiary">{desc}</p>}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={onChange}
        className="relative h-6 w-10 shrink-0 rounded-full border transition-colors duration-150"
        style={{
          backgroundColor: checked ? "var(--accent)" : "var(--bg-surface-2)",
          borderColor: checked ? "var(--accent)" : "var(--border-strong)",
        }}
      >
        <span
          className="absolute left-1 top-1/2 h-4 w-4 rounded-full border border-subtle-strong bg-white transition-transform duration-150 ease-out"
          style={{
            transform: checked ? "translate(16px, -50%)" : "translate(0, -50%)",
          }}
        />
      </button>
    </div>
  );
}
