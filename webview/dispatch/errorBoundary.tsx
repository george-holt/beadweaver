import { Component, type ComponentChildren } from 'preact';
import { errorReport, type ErrorWhere, type WebviewErrorMessage } from '../../src/views/webviewErrors';

interface Props {
  post: (m: WebviewErrorMessage) => void;
  where: () => ErrorWhere;
  onReload: () => void;
  children?: ComponentChildren;
}

/** Around the whole Dispatch page (bw-eekz): a render error shows this fallback and is reported, never a half-drawn page. */
export class ErrorBoundary extends Component<Props, { error?: unknown }> {
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown) {
    this.props.post(errorReport(error, this.props.where(), 'render'));
    this.setState({ error });
  }

  render() {
    const { error } = this.state;
    if (error === undefined) {
      return <>{this.props.children}</>;
    }
    return (
      <div class="page-error" role="alert">
        <p>
          Something went wrong - <button onClick={this.props.onReload}>Reload view</button>
        </p>
        <pre>{error instanceof Error ? error.message : String(error)}</pre>
        <p class="note">The error is in Output › Beadweaver.</p>
      </div>
    );
  }
}
