export default function Home() {
  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-6 px-6 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element -- export estático sin loader de imágenes, ver next.config.ts */}
      <img
        src="/marca.png"
        alt="La Galería"
        width={128}
        height={128}
        className="rounded-[var(--radius-lg)]"
      />
      <h1 className="text-[length:var(--font-size-3xl)] font-semibold text-[color:var(--color-text-primary)]">
        Bienvenido al Panel de control de pizzería La Galería
      </h1>
    </main>
  );
}
