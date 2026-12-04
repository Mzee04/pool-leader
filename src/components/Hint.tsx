import { Tip } from "@/components/Tip";

/** Column label with an on-screen explanation (hover, focus or tap) and a dotted underline that signals it. */
export function Hint({ label, text }: { label: string; text: string }) {
  return (
    <Tip text={text} className="decoration-dotted underline-offset-4 [text-decoration-line:underline]">
      {label}
    </Tip>
  );
}
