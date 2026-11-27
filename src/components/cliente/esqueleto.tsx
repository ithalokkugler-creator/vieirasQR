/** Esqueleto de carregamento (preparação, 9.6): o formato da página enquanto a mesa e o cardápio chegam. */
export function EsqueletoCardapio() {
  return (
    <main className="mx-auto w-full max-w-client px-4 pb-6" aria-busy="true">
      <p className="sr-only" role="status">
        Carregando o cardápio...
      </p>
      <div aria-hidden="true" className="space-y-4 pt-4">
        <div className="flex items-center justify-between">
          <div className="h-7 w-32 rounded-control bg-surface-2" />
          <div className="h-9 w-24 rounded-control bg-surface-2" />
        </div>
        <div className="h-12 w-full rounded-control bg-surface-2" />
        <div className="h-12 w-full rounded-control bg-surface-2" />
        <div className="flex gap-2 overflow-hidden">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-12 w-28 shrink-0 rounded-control bg-surface-2" />
          ))}
        </div>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex gap-3 rounded-card border-2 border-line bg-surface p-3">
            <div className="size-photo shrink-0 rounded-control bg-surface-2" />
            <div className="flex-1 space-y-2">
              <div className="h-5 w-3/4 rounded bg-surface-2" />
              <div className="h-4 w-full rounded bg-surface-2" />
              <div className="h-5 w-1/3 rounded bg-surface-2" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
