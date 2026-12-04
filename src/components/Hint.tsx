/** Column label with a native tooltip and a dotted underline that signals it. */
export function Hint({ label, text }: { label: string; text: string }) {
  return (
    <abbr title={text} className="cursor-help no-underline decoration-dotted underline-offset-4 [text-decoration-line:underline]">
      {label}
    </abbr>
  );
}
