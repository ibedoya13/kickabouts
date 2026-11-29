import { Layout } from '../components/Layout';
import type { UserRow } from '../db/users';
import { useNonce } from '../lib/nonce';
import type { SessionUser } from '../types';

interface UsersViewProps {
  users: UserRow[];
  error?: string;
  user?: SessionUser;
}

/** Admin-only user management panel. */
export function UsersView({ users, error, user }: UsersViewProps) {
  const nonce = useNonce();
  return (
    <Layout user={user}>
      <style nonce={nonce}>{`
        .users-table { width: 100%; border-collapse: collapse; margin-top: 1rem; }
        .users-table th, .users-table td { text-align: left; padding: 0.5rem 0.75rem; border-bottom: 1px solid var(--kb-border); }
        .users-table th { color: var(--kb-field-green); font-weight: 600; }
        .users-table form { margin: 0; }
        .field { display: flex; flex-direction: column; gap: 0.25rem; margin-bottom: 0.75rem; }
        .field input, .field select { background: var(--kb-dark-background); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.5rem; }
        .delete-button { background: var(--kb-competition-red); color: var(--kb-pure-white); border: none; border-radius: 4px; padding: 0.35rem 0.75rem; cursor: pointer; }
        .submit-button { background: var(--kb-field-green); color: var(--kb-dark-background); border: none; border-radius: 4px; padding: 0.5rem 1rem; cursor: pointer; font-weight: 600; }
        .form-error { color: var(--kb-competition-red); margin-bottom: 1rem; }
      `}</style>
      <div class="card">
        <h2>Gestión de usuarios</h2>
        {error ? <p class="form-error">{error}</p> : null}
        {users.length === 0 ? (
          <p>No hay usuarios registrados todavía.</p>
        ) : (
          <table class="users-table">
            <thead>
              <tr>
                <th>Correo</th>
                <th>Nombre</th>
                <th>Rol</th>
                <th>Ha iniciado sesión</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td>{user.email}</td>
                  <td>{user.displayName}</td>
                  <td>{user.role === 'admin' ? 'Administrador' : 'Jugador'}</td>
                  <td>{user.googleSub === null ? 'No' : 'Sí'}</td>
                  <td>{user.active ? 'Activo' : 'Dado de baja'}</td>
                  <td>
                    {user.active ? (
                      <form method="post" action={`/users/${user.id}/delete`}>
                        <button class="delete-button" type="submit">
                          Dar de baja
                        </button>
                      </form>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div class="card">
        <h3>Nuevo usuario</h3>
        <form method="post" action="/users">
          <label class="field">
            Correo electrónico
            <input name="email" type="email" required />
          </label>
          <label class="field">
            Nombre
            <input name="display_name" type="text" required />
          </label>
          <label class="field">
            Rol
            <select name="role">
              <option value="player">Jugador</option>
              <option value="admin">Administrador</option>
            </select>
          </label>
          <button class="submit-button" type="submit">
            Crear usuario
          </button>
        </form>
      </div>
    </Layout>
  );
}
