import { Component } from 'react';

// Una excepción al dibujar no debe dejar la página en blanco.
export default class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    const es = document.documentElement.lang !== 'en';
    return (
      <div className="crash" role="alert">
        <h1>{es ? 'Algo ha fallado' : 'Something went wrong'}</h1>
        <p>{es ? 'La herramienta ha encontrado un error y no puede continuar.' : 'The tool hit an error and cannot continue.'}</p>
        <pre>{String(this.state.error?.message ?? this.state.error)}</pre>
        <button type="button" className="btn btn--primary btn--md" onClick={() => window.location.reload()}>
          {es ? 'Recargar' : 'Reload'}
        </button>
      </div>
    );
  }
}
