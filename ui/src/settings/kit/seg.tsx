interface Option {
  id: string;
  label: string;
}

/** The `.v17st-seg` segment; the chosen item carries `.v17st-sgon`. */
export function Seg({ options, value, onChange }: { options: Option[]; value: string; onChange: (id: string) => void }) {
  return (
    <span class="v17st-seg">
      {options.map((option) => (
        <span
          key={option.id}
          class={"v17st-sgi" + (option.id === value ? " v17st-sgon" : "")}
          onClick={() => {
            if (option.id !== value) onChange(option.id);
          }}
        >
          {option.label}
        </span>
      ))}
    </span>
  );
}
