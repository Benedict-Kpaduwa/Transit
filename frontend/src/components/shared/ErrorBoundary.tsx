import { Component, type ErrorInfo, type ReactNode } from "react";

import { reportError } from "@/services/api";
import { t } from "@/lib/i18n";

interface Props {
  children?: ReactNode;
  fallback?: ReactNode;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught error:", error, errorInfo);
    reportError(error.message, `${error.stack ?? ""}\n${errorInfo.componentStack ?? ""}`);
  }

  public handleReset = () => {
    this.setState({ hasError: false, error: undefined });
    if (this.props.onReset) {
      this.props.onReset();
    }
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback !== undefined) return this.props.fallback;
      return (
        <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-lg text-red-400 text-xs">
          <p className="font-bold mb-1">{t("Component Error")}</p>
          <button 
            onClick={this.handleReset}
            className="underline hover:no-underline"
          >
            {t("Retry")}
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
