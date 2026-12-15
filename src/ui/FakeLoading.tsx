import { Loader2 } from "lucide-react";
import { Skeleton } from "@/ui/primitives";

/**
 * Вечная загрузка вместо приложения.
 *
 * Показывается заблокированным логинам (`lib/blocked.ts`): выглядит как обычный
 * экран загрузки, чтобы не было видно самого факта блокировки.
 */
export function FakeLoading() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col gap-10 px-6 py-16">
      <div className="flex flex-col gap-4">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-12 w-2/3" />
      </div>

      <div className="flex items-center gap-3 text-body-sm text-muted">
        <Loader2 className="spin h-4 w-4" strokeWidth={1.5} />
        загружаем данные…
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-28 w-full" />
        ))}
      </div>

      <div className="flex flex-col gap-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    </div>
  );
}
