import { Layout } from '../components/Layout';

interface NotAuthorizedViewProps {
  email: string;
}

/** Shown after a successful Google login when the email is not registered. */
export function NotAuthorizedView({ email }: NotAuthorizedViewProps) {
  return (
    <Layout>
      <div class="card">
        <h2>Acceso no autorizado</h2>
        <p>
          La cuenta <strong>{email}</strong> no está registrada en Kickabouts.
          Pide a un administrador que dé de alta tu correo e inténtalo de nuevo.
        </p>
        <p>
          <a href="/">Volver al inicio</a>
        </p>
      </div>
    </Layout>
  );
}
