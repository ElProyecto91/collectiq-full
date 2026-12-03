import { Component, type ErrorInfo, type ReactNode } from 'react';

import { useI18n } from '@/i18n';
import { reportError } from '@/lib/error-reporter';

function Fallback() {
  const { t } = useI18n();
  return (
    <div role="alert" className="min-h-screen bg-[#0a0a0f] text-white flex flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-base font-bold">{t.common.somethingWentWrong}</p>
      <p className="text-sm text-gray-400">{t.common.safeErrorMsg}</p>
      <button
        onClick={() => window.location.reload()}
        className="mt-2 px-5 py-2.5 rounded-xl bg-white/10 text-sm font-bold active:scale-95"
      >
        {t.common.tryAgain}
      </button>
    </div>
  );
}

/** Catches render errors: reports them (admin panel → Errores) and shows a way out instead of a white screen. */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError({
      kind: 'react',
      message: `${error.name}: ${error.message}`,
      detail: `${error.stack ?? ''}\n\nComponentes:${info.componentStack ?? ''}`,
    });
  }

  render() {
    return this.state.failed ? <Fallback /> : this.props.children;
  }
}
