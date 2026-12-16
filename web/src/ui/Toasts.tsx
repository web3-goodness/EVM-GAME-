import { useMemo, useState } from "react";

export interface Toast {
  id: number;
  text: string;
  kind: "success" | "error" | "info";
}

let nextId = 1;

export function useToasts() {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useMemo(
    () => (text: string, kind: Toast["kind"] = "info") => {
      const id = nextId++;
      setItems((xs) => [...xs.slice(-3), { id, text, kind }]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), kind === "error" ? 6000 : 3500);
    },
    [],
  );
  return useMemo(() => ({ items, push }), [items, push]);
}

export function Toasts({ items }: { items: Toast[] }) {
  return (
    <div className="toasts">
      {items.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
