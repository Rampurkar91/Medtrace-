import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './auth';
import { Alert, Button } from './components';
import { I18nProvider } from './i18n';
import { ToastProvider } from './components';
import './styles.css';

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('MedTrace UI error:', error, info); }
  render() {
    if (this.state.error) {
      return (
        <div className="fatal-error">
          <Alert tone="danger" title="MedTrace interface error">{this.state.error.message}</Alert>
          <Button onClick={() => window.location.reload()}>Reload workspace</Button>
        </div>
      );
    }
    return this.props.children;
  }
}

const root = document.getElementById('root');
if (!root) throw new Error('Root element is missing.');

createRoot(root).render(
  <StrictMode>
    <AppErrorBoundary>
      <I18nProvider>
        <AuthProvider>
          <ToastProvider>
            <BrowserRouter>
              <App />
            </BrowserRouter>
          </ToastProvider>
        </AuthProvider>
      </I18nProvider>
    </AppErrorBoundary>
  </StrictMode>,
);
