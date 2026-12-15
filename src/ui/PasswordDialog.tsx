import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { KeyRound, X } from "lucide-react";
import { PillButton } from "@/ui/primitives";

const FIELD =
  "w-full resize-y rounded-card border border-line bg-transparent px-3 py-2 text-body-sm outline-none transition-colors duration-300 placeholder:text-muted/50 focus:border-cream";

/**
 * Модалка ввода пароля — как у «супер кнопки 2», но переиспользуемая.
 *
 * Пароль сверяется синхронно в обработчике клика, поэтому `onSuccess` может
 * сразу писать в буфер: Safari считает жест израсходованным после первого await.
 */
export function PasswordDialog({
  open,
  eyebrow,
  hint,
  password,
  onSuccess,
  onClose,
}: {
  open: boolean;
  eyebrow: string;
  hint: string;
  password: string;
  onSuccess: () => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setValue("");
    setError("");
    inputRef.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
    // onClose только закрывает модалку — перезапускать эффект на каждый рендер не нужно.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const unlock = () => {
    if (value !== password) {
      setError("неверный пароль");
      return;
    }
    setError("");
    onSuccess();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={eyebrow}
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-end justify-center bg-canvas/80 p-4 backdrop-blur-sm sm:items-center"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex w-full max-w-[420px] flex-col rounded-card border border-line bg-panel"
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="flex flex-col gap-2">
            <span className="eyebrow">{eyebrow}</span>
            <span className="text-caption text-muted">{hint}</span>
          </div>
          <button
            type="button"
            aria-label="Закрыть"
            onClick={onClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line text-muted transition-colors duration-300 hover:text-cream"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            unlock();
          }}
          className="flex flex-col gap-3 px-5 py-4"
        >
          <span className="text-caption text-muted">пароль</span>
          <input
            ref={inputRef}
            type="password"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError("");
            }}
            placeholder="введите пароль"
            aria-label="Пароль"
            className={FIELD}
          />
          {error && <p className="text-caption text-pink">{error}</p>}
        </form>

        <div className="flex flex-wrap items-center gap-4 border-t border-line px-5 py-4">
          <PillButton primary onClick={unlock}>
            <KeyRound className="h-4 w-4" strokeWidth={1.5} />
            открыть
          </PillButton>
          <span className="text-caption text-muted">пароль из env</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
