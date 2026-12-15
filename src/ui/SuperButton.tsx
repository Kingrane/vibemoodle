import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronLeft, ClipboardCopy, KeyRound, Loader2, Paperclip, Sparkles, Timer, X } from "lucide-react";
import type { MoodleModule } from "@/api/types";
import { gatherMaterial } from "@/api/material";
import { buildAgentPrompt } from "@/api/agentPrompt";
import { askSolver, SOLVER_LOGIN, SOLVER_READY } from "@/api/inception";
import { useSession } from "@/session/useSession";
import { cx } from "@/lib/cx";
import { copyText } from "@/lib/clipboard";
import { SECRET_LOCKED, SECRET_PASSWORD } from "@/lib/promptGate";
import { PasswordDialog } from "@/ui/PasswordDialog";
import { PillButton } from "@/ui/primitives";
import { SuperConfig } from "@/ui/SuperConfig";

/** Пароль на «секретную кнопку» спрашиваем один раз за загрузку приложения. */
let secretUnlocked = false;

interface SolverState {
  status: "idle" | "loading" | "done" | "error";
  answer: string;
  error?: string;
  /** Полное время ответа модели, мс. */
  ms?: number;
  /** Время до первого фрагмента — тот самый «time to first token», мс. */
  firstMs?: number;
}

/** 531 → «531 мс», 1410 → «1,4 с». */
function formatMs(ms: number): string {
  return ms < 1000
    ? `${Math.round(ms)} мс`
    : `${(ms / 1000).toFixed(1).replace(".", ",")} с`;
}

/** Текстовая заготовка (bits.cpp и подобное), которую подкладываем модели. */
interface Attachment {
  name: string;
  text: string;
}

const FIELD =
  "w-full resize-y rounded-card border border-line bg-transparent px-3 py-2 text-body-sm outline-none transition-colors duration-300 placeholder:text-muted/50 focus:border-cream";

type CopyState = "idle" | "busy" | "done" | "fail";

const COPY_LABEL: Record<CopyState, string> = {
  idle: "секретная кнопка",
  busy: "собираю промпт…",
  done: "промпт скопирован",
  fail: "не удалось скопировать",
};

/** Минимальная разметка ответа: ```-блоки как код, остальное как текст. */
function AnswerView({ text }: { text: string }) {
  const parts = text.split("```");
  return (
    <div className="flex flex-col gap-4">
      {parts.map((part, i) => {
        if (i % 2 === 1) {
          const code = part.replace(/^[a-zA-Z0-9+#-]*\n/, "").replace(/\s+$/, "");
          return (
            <pre
              key={i}
              className="overflow-x-auto rounded-card border border-line bg-canvas p-4 text-caption leading-relaxed"
            >
              <code className="font-mono">{code}</code>
            </pre>
          );
        }
        const body = part.trim();
        if (!body) return null;
        return (
          <p key={i} className="whitespace-pre-wrap text-body-sm text-muted">
            {body}
          </p>
        );
      })}
    </div>
  );
}

/**
 * Две кнопки на странице материала.
 *
 * «Супер кнопка» — мгновенный ответ модели: видна только SOLVER_LOGIN (ключ
 * оплачивает владелец), логин перепроверяется на каждый клик. Открывает панель и
 * сразу отправляет материал в модель.
 * «Секретная кнопка» — собирает самодостаточный промпт из условия задания и
 * копирует его в буфер, чтобы отдать агенту-кодеру. Если в env задан
 * `VITE_SECRET_PASSWORD` — сначала спрашиваем пароль (один раз за сессию).
 *
 * Панель не показывается до нажатия: её открывает «супер кнопка», а еле заметная
 * стрелка у края — только открывает, без запроса (там же лежат заготовки).
 */
export function SuperButton({
  cm,
  mod,
  token,
}: {
  cm: MoodleModule;
  mod?: MoodleModule;
  token: string;
}) {
  const username = useSession((s) => s.username);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<SolverState>({ status: "idle", answer: "" });
  const [files, setFiles] = useState<Attachment[]>([]);
  const [paste, setPaste] = useState("");
  const [copy, setCopy] = useState<CopyState>("idle");
  /** Пароль на «секретную кнопку» уже введён (живёт до перезагрузки страницы). */
  const [unlocked, setUnlocked] = useState(secretUnlocked);
  const [askPassword, setAskPassword] = useState(false);
  /** Ручной фолбэк: браузер не дал буфер — показываем текст для выделения. */
  const [manual, setManual] = useState(false);
  const [promptText, setPromptText] = useState("");
  /**
   * Материал тянем сразу при открытии страницы: Safari не разрешает писать в
   * буфер после await, поэтому на клик текст обязан быть уже готовым.
   */
  const [material, setMaterial] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let alive = true;
    setMaterial(null);
    gatherMaterial(token, cm, mod)
      .then((text) => {
        if (alive) setMaterial(text);
      })
      .catch(() => {
        // Не дотянулись — не блокируем кнопку: промпт соберётся по названию.
        if (alive) setMaterial("");
      });
    return () => {
      alive = false;
    };
  }, [token, cm, mod]);

  /** Заготовки одним блоком: и для модели, и для промпта агенту. */
  const extraContext = () =>
    [...files.map((f) => `--- ${f.name} ---\n${f.text}`), paste.trim()]
      .filter(Boolean)
      .join("\n\n");

  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const read = await Promise.all(
      Array.from(list).map(async (file) => ({ name: file.name, text: await file.text() })),
    );
    setFiles((prev) => [...prev, ...read]);
  };

  useEffect(() => {
    if (!open && !manual) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setManual(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, manual]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ status: "loading", answer: "" });
    try {
      // Кэш материала используем только если он непустой, иначе тянем заново.
      const text = material || (await gatherMaterial(token, cm, mod));
      // Заготовки со страницы сдаются вместе с текстом материала.
      const extra = extraContext();
      const question = [
        text || cm.name,
        extra && `Заготовки от студента:\n${extra}`,
      ]
        .filter(Boolean)
        .join("\n\n");

      // Замеряем именно запрос к модели — без времени сбора текста из Moodle.
      const started = performance.now();
      let first: number | undefined;
      const answer = await askSolver(
        { title: cm.name, material: question },
        (partial) => {
          first ??= performance.now() - started;
          setState({ status: "loading", answer: partial, firstMs: first });
        },
        controller.signal,
      );
      setState({
        status: "done",
        answer,
        ms: performance.now() - started,
        firstMs: first,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setState({
        status: "error",
        answer: "",
        error: err instanceof Error ? err.message : "Не удалось получить ответ.",
      });
    }
  };

  const copyPrompt = () => {
    if (material === null) return;
    // Ни одного await до copyText: Safari отклоняет запись, если жест израсходован.
    const prompt = buildAgentPrompt({
      title: cm.name,
      material,
      attachments: extraContext(),
    });
    setPromptText(prompt);
    setCopy("busy");
    copyText(prompt)
      .then(() => setCopy("done"))
      .catch(() => {
        setCopy("fail");
        setManual(true);
      });
  };

  // Выделяем сразу: на телефоне останется только «копировать» в меню выделения.
  useEffect(() => {
    if (!manual) return;
    promptRef.current?.focus();
    promptRef.current?.select();
  }, [manual]);

  useEffect(() => {
    if (copy !== "done" && copy !== "fail") return;
    const timer = setTimeout(() => setCopy("idle"), 2500);
    return () => clearTimeout(timer);
  }, [copy]);

  /** Решать моделью может только владелец ключа; остальным остаётся промпт. */
  const canSolve = SOLVER_READY && username?.toLowerCase() === SOLVER_LOGIN;
  const busy = state.status === "loading";

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 self-start">
        {/* «Супер кнопка» — только владельцу ключа; логин перепроверяем и на клик. */}
        {canSolve && (
          <PillButton
            onClick={() => {
              if (username?.toLowerCase() !== SOLVER_LOGIN) return;
              setOpen(true);
              void run();
            }}
          >
            <Sparkles className="h-4 w-4 text-lilac" strokeWidth={1.5} />
            супер кнопка
          </PillButton>
        )}

        {/* «Секретная кнопка» — копирует промпт для агента; пароль из env, если задан. */}
        <PillButton
          onClick={() => {
            if (SECRET_LOCKED && !unlocked) {
              setAskPassword(true);
              return;
            }
            copyPrompt();
          }}
          disabled={material === null || copy === "busy"}
        >
          {copy === "done" ? (
            <Check className="h-4 w-4 text-green" strokeWidth={1.5} />
          ) : SECRET_LOCKED && !unlocked ? (
            <KeyRound className="h-4 w-4 text-muted" strokeWidth={1.5} />
          ) : (
            <ClipboardCopy className="h-4 w-4" strokeWidth={1.5} />
          )}
          {material === null ? COPY_LABEL.busy : COPY_LABEL[copy]}
        </PillButton>

        {/* «Супер кнопка 2» — конфиг opencode по паролю из env. */}
        <SuperConfig />
      </div>

      {/* Панель уходит в портал: внутри .reveal есть will-change: transform,
          который превратил бы предка в containing block и «fixed» считался бы
          от блока Reveal, а не от окна. */}
      {createPortal(
        <>
          <div
            aria-hidden={!open}
            onClick={() => setOpen(false)}
            className={cx(
              "fixed inset-0 z-40 bg-canvas/70 backdrop-blur-sm transition-opacity duration-300",
              open ? "opacity-100" : "pointer-events-none opacity-0",
            )}
          />

          {/* Еле заметная стрелка у правого края: открывает панель без запроса. */}
          <button
            type="button"
            aria-label="Открыть супер ассистента"
            aria-hidden={open}
            tabIndex={open ? -1 : 0}
            onClick={() => setOpen(true)}
            className={cx(
              "fixed right-0 top-1/2 z-40 -translate-y-1/2 rounded-l-pill border border-r-0 border-line bg-panel/70 py-4 pl-1.5 pr-1 text-muted backdrop-blur-sm transition-[opacity,translate] duration-300 [transition-timing-function:var(--ease-out-expo)] hover:text-cream",
              open ? "pointer-events-none translate-x-full opacity-0" : "opacity-25 hover:opacity-100",
            )}
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={1.5} />
          </button>

          <aside
            aria-hidden={!open}
            className={cx(
              "fixed right-0 top-0 z-50 flex h-dvh w-full max-w-[560px] flex-col border-l border-line bg-panel transition-[translate] duration-500 [transition-timing-function:var(--ease-out-expo)]",
              open ? "translate-x-0" : "translate-x-[calc(100%+2rem)]",
            )}
          >
            <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
              <div className="flex flex-col gap-2">
                <span className="eyebrow">супер ассистент</span>
                <span className="text-caption text-muted">
                  5 секунд и готово
                </span>
              </div>
              <button
                type="button"
                aria-label="Закрыть"
                onClick={() => setOpen(false)}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line text-muted transition-colors duration-300 hover:text-cream"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-6">
              <span className="text-caption text-muted">материал</span>
              <p className="mt-1 text-body-sm">{cm.name}</p>

              <div className="mt-6">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-caption text-muted">заготовки · необязательно</span>
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 text-caption text-muted transition-colors duration-300 hover:text-cream"
                  >
                    <Paperclip className="h-3.5 w-3.5" strokeWidth={1.5} />
                    прикрепить файл
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void addFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </div>

                {files.length > 0 && (
                  <ul className="mt-3 flex flex-col">
                    {files.map((file, i) => (
                      <li
                        key={`${file.name}-${i}`}
                        className="flex items-center gap-3 border-b border-line py-2 last:border-b-0"
                      >
                        <Paperclip className="h-4 w-4 shrink-0 text-muted" strokeWidth={1.5} />
                        <span className="min-w-0 flex-1 truncate text-body-sm">{file.name}</span>
                        <span className="shrink-0 text-caption text-muted/70">
                          {file.text.length} симв.
                        </span>
                        <button
                          type="button"
                          aria-label={`Убрать ${file.name}`}
                          onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                          className="shrink-0 text-muted transition-colors duration-300 hover:text-pink"
                        >
                          <X className="h-4 w-4" strokeWidth={1.5} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <textarea
                  value={paste}
                  onChange={(e) => setPaste(e.target.value)}
                  rows={3}
                  placeholder="…или вставьте содержимое файла текстом"
                  className={cx(FIELD, "mt-3")}
                />
              </div>

              <div className={cx("mt-6 border-t border-line pt-6", !canSolve && "hidden")}>
                {busy && !state.answer && (
                  <div className="flex items-center gap-3 text-body-sm text-muted">
                    <Loader2 className="spin h-4 w-4" strokeWidth={1.5} />
                    супер скорость
                  </div>
                )}

                {state.status === "error" && (
                  <p className="flex items-start gap-2 text-body-sm text-pink">
                    {state.error}
                  </p>
                )}

                {(state.ms != null || state.firstMs != null) && (
                  <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption">
                    {state.ms != null && (
                      <span className="inline-flex items-center gap-1.5 text-green">
                        <Timer className="h-3.5 w-3.5" strokeWidth={1.5} />
                        ответ за {formatMs(state.ms)}
                      </span>
                    )}
                    {state.firstMs != null && (
                      <span className="text-muted">
                        первый фрагмент {formatMs(state.firstMs)}
                      </span>
                    )}
                  </div>
                )}

                {state.answer && <AnswerView text={state.answer} />}

                {busy && state.answer && (
                  <span className="mt-3 inline-block h-4 w-1 animate-pulse bg-lilac align-middle" />
                )}

                {state.status === "idle" && (
                  <p className="text-body-sm text-muted">
                    Нажмите «супер кнопку», чтобы получить решение.
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 border-t border-line px-6 py-4">
              {canSolve && (
                <PillButton primary onClick={run} disabled={busy}>
                  <Sparkles className="h-4 w-4" strokeWidth={1.5} />
                  {busy ? "решаю…" : state.answer ? "решить ещё раз" : "решить"}
                </PillButton>
              )}

              <span className="text-caption text-muted">
                :)
              </span>
            </div>
          </aside>
        </>,
        document.body,
      )}

      {/* Если буфер недоступен (http, вебвью на телефоне) — текст всё равно
          можно забрать: поле уже выделено, остаётся «копировать». */}
      {manual &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Промпт для агента"
            onClick={() => setManual(false)}
            className="fixed inset-0 z-[60] flex items-end justify-center bg-canvas/80 p-4 backdrop-blur-sm sm:items-center"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[85dvh] w-full max-w-[560px] flex-col rounded-card border border-line bg-panel"
            >
              <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
                <div className="flex flex-col gap-2">
                  <span className="eyebrow">промпт</span>
                  <span className="text-caption text-muted">
                    буфер обмена недоступен — выделите текст и скопируйте вручную
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Закрыть"
                  onClick={() => setManual(false)}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line text-muted transition-colors duration-300 hover:text-cream"
                >
                  <X className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </div>

              <div className="flex min-h-0 flex-1 px-5 py-4">
                <textarea
                  ref={promptRef}
                  readOnly
                  value={promptText}
                  onFocus={(e) => e.target.select()}
                  className={cx(FIELD, "min-h-40 flex-1 font-mono text-caption")}
                />
              </div>

              <div className="flex flex-wrap items-center gap-4 border-t border-line px-5 py-4">
                <PillButton
                  onClick={() => {
                    copyText(promptText)
                      .then(() => {
                        setCopy("done");
                        setManual(false);
                      })
                      .catch(() => setCopy("fail"));
                  }}
                >
                  <ClipboardCopy className="h-4 w-4" strokeWidth={1.5} />
                  скопировать ещё раз
                </PillButton>
                <span className="text-caption text-muted">{promptText.length} симв.</span>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Пароль на «секретную кнопку»: сверяем синхронно, чтобы копирование
          ушло в том же жесте (иначе Safari отклонит запись в буфер). */}
      <PasswordDialog
        open={askPassword}
        eyebrow="секретная кнопка"
        hint="промпт для агента · пароль из env"
        password={SECRET_PASSWORD}
        onClose={() => setAskPassword(false)}
        onSuccess={() => {
          secretUnlocked = true;
          setUnlocked(true);
          setAskPassword(false);
          copyPrompt();
        }}
      />
    </>
  );
}
