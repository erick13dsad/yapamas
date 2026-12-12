import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendly = 'Ocurrió un error inesperado al comunicarnos con el servidor.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed.error?.includes('Quota exceeded')) {
        friendly = 'Se alcanzó el límite diario gratuito de Firestore. Inténtalo nuevamente mañana.';
      } else if (parsed.error?.includes('Missing or insufficient permissions')) {
        friendly = `Permisos insuficientes para la operación (${parsed.operationType || 'acceso'} en ${parsed.path || 'datos'}).`;
      } else if (parsed.error) {
        friendly = parsed.error;
      }
    } catch {
      if (error.message) friendly = error.message;
    }
    return { hasError: true, message: friendly };
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="min-h-screen flex items-center justify-center p-page-margin bg-surface">
          <section className="w-full max-w-md p-gutter-xl rounded-lg bg-surface neu-raised flex flex-col items-center text-center gap-gutter-md">
            <div className="w-12 h-12 rounded bg-danger text-on-danger flex items-center justify-center">
              <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                error
              </span>
            </div>
            <h1 className="font-headline text-headline-md text-on-surface">
              No pudimos completar la acción
            </h1>
            <p className="font-body text-body-md text-on-surface-variant">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-gutter-lg rounded bg-primary text-on-primary font-label text-label-lg neu-primary"
            >
              Recargar aplicación
            </button>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}
