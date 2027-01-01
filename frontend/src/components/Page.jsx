/* The frame around every page: name at the top, title, then the content. */
export function Page({ title, intro, children }) {
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <a href="#/" className="text-xl font-bold">EvalAI</a>
          <nav className="flex gap-5 font-semibold text-brand">
            <a href="#/teacher" className="underline-offset-4 hover:underline">Your exams</a>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
        {title && <h1 className="text-3xl sm:text-4xl">{title}</h1>}
        {intro && <p className="mt-2 max-w-2xl text-lg text-muted">{intro}</p>}
        <div className={title ? 'mt-7 space-y-6' : 'space-y-6'}>{children}</div>
      </main>
    </div>
  );
}
