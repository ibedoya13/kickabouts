import { Layout } from '../components/Layout';
import { PlayerRadarChart, radarStyles } from '../components/PlayerRadar';
import { STAT_FIELDS, STAT_LABELS } from '../db/matches';
import type { UserRow, UserStatsAggregate } from '../db/users';
import { useNonce } from '../lib/nonce';
import type { SessionUser } from '../types';

interface UsersViewProps {
  users: UserRow[];
  error?: string;
  user?: SessionUser;
  /** Values from a failed create-user submission, echoed into the form. */
  formValues?: { email: string; username: string; role: string };
  /** Attempted usernames from a failed rename, by user id. */
  usernameAttempts?: Record<number, string>;
  /** Match-history stat averages per user id, for the radar dialogs. */
  statsByUser?: Record<number, UserStatsAggregate>;
}

/**
 * Dependency-free script that opens the per-user `<dialog>` from its manage
 * button, closes it on the backdrop, the close button or Escape, and asks for
 * confirmation before deactivating an account.
 */
const userDialogScript = `(function () {
  function openDialog(id) {
    var dialog = document.getElementById(id);
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }
  function closeDialog(dialog) {
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }
  Array.prototype.forEach.call(
    document.querySelectorAll('[data-dialog-target]'),
    function (trigger) {
      trigger.addEventListener('click', function () {
        openDialog(trigger.getAttribute('data-dialog-target'));
      });
    },
  );
  Array.prototype.forEach.call(
    document.querySelectorAll('[data-dialog-close]'),
    function (button) {
      button.addEventListener('click', function () {
        var dialog = button.closest('dialog');
        if (dialog) closeDialog(dialog);
      });
    },
  );
  Array.prototype.forEach.call(
    document.querySelectorAll('dialog.user-dialog'),
    function (dialog) {
      // A click on the backdrop reports the dialog element as the target.
      dialog.addEventListener('click', function (event) {
        if (event.target === dialog) closeDialog(dialog);
      });
    },
  );
  Array.prototype.forEach.call(
    document.querySelectorAll('form[data-confirm]'),
    function (form) {
      form.addEventListener('submit', function (event) {
        if (!window.confirm(form.getAttribute('data-confirm'))) {
          event.preventDefault();
        }
      });
    },
  );
})();`;

/**
 * Radar dialog for one user: average stats over their match history, or a
 * placeholder message when the player has no recorded stats yet.
 */
function UserRadarDialog({
  userId,
  username,
  aggregate,
}: {
  userId: number;
  username: string;
  aggregate?: UserStatsAggregate;
}) {
  const rounded = (value: number | null): string =>
    value === null ? '—' : String(Math.round(value));
  return (
    <dialog
      class="user-dialog radar-dialog"
      id={`user-radar-${userId}`}
      aria-label={`Radar de ${username}`}
    >
      <h3>Radar de {username}</h3>
      {aggregate ? (
        <>
          <p class="radar-meta">
            Promedio de {aggregate.matches} partido
            {aggregate.matches === 1 ? '' : 's'}
          </p>
          {aggregate.scoreAverage !== null ? (
            <p class="radar-meta">
              Puntos totales (promedio):{' '}
              <strong>{Math.round(aggregate.scoreAverage)}</strong>
            </p>
          ) : null}
          <div class="radar-layout">
            <PlayerRadarChart stats={aggregate.stats} />
            <ul class="radar-values">
              {STAT_FIELDS.map((field) => (
                <li key={field}>
                  <span>{STAT_LABELS[field]}</span>
                  <strong>{rounded(aggregate.stats[field])}</strong>
                </li>
              ))}
            </ul>
          </div>
        </>
      ) : (
        <p>Todavía no se han registrado estadísticas para este jugador.</p>
      )}
      <div class="dialog-actions">
        <button class="close-button" type="button" data-dialog-close>
          Cerrar
        </button>
      </div>
    </dialog>
  );
}

/** Admin-only user management panel: a compact list plus one dialog per user. */
export function UsersView({
  users,
  error,
  user,
  formValues,
  usernameAttempts,
  statsByUser,
}: UsersViewProps) {
  const nonce = useNonce();
  return (
    <Layout user={user}>
      <style nonce={nonce}>{`
        .user-list { list-style: none; margin: 1rem 0 0; padding: 0; }
        .user-list li { display: flex; align-items: center; gap: 1rem; padding: 0.6rem 0; border-bottom: 1px solid var(--kb-border); }
        .user-list li:last-child { border-bottom: none; }
        .user-list-name { display: flex; align-items: center; gap: 0.5rem; font-weight: 600; overflow-wrap: anywhere; }
        .user-badge { font-size: 0.7rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: var(--kb-competition-red); border: 1px solid currentColor; border-radius: 999px; padding: 0.05rem 0.45rem; }
        .manage-button { background: transparent; color: var(--kb-field-green); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.35rem 0.75rem; cursor: pointer; font: inherit; white-space: nowrap; }
        .manage-button:hover { border-color: var(--kb-field-green); }
        .user-dialog { background: var(--kb-medium-gray); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 12px; padding: 1.5rem; width: calc(100% - 2rem); max-width: 26rem; max-height: calc(100vh - 2rem); overflow: auto; margin: auto; }
        .user-dialog::backdrop { background: rgba(15, 23, 42, 0.75); }
        .user-dialog h3 { color: var(--kb-pure-white); margin-bottom: 0.75rem; overflow-wrap: anywhere; }
        .user-meta { display: grid; grid-template-columns: auto 1fr; gap: 0.35rem 1rem; margin-bottom: 1rem; font-size: 0.9rem; }
        .user-meta dt { color: var(--kb-fg-muted); }
        .user-meta dd { color: var(--kb-pure-white); overflow-wrap: anywhere; }
        .rename-form { margin-bottom: 1rem; }
        .field { display: flex; flex-direction: column; gap: 0.25rem; margin-bottom: 0.75rem; }
        .field input, .field select { background: var(--kb-dark-background); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.5rem; font: inherit; }
        .submit-button { background: var(--kb-field-green); color: var(--kb-dark-background); border: none; border-radius: 4px; padding: 0.5rem 1rem; cursor: pointer; font-weight: 600; font: inherit; }
        .delete-button { background: var(--kb-competition-red); color: var(--kb-pure-white); border: none; border-radius: 4px; padding: 0.35rem 0.75rem; cursor: pointer; font: inherit; white-space: nowrap; }
        .close-button { background: transparent; color: var(--kb-fg-muted); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.35rem 0.75rem; cursor: pointer; font: inherit; white-space: nowrap; }
        .close-button:hover { color: var(--kb-pure-white); }
        .dialog-actions { display: flex; justify-content: flex-end; align-items: center; gap: 0.5rem; }
        .form-error { color: var(--kb-competition-red); margin-bottom: 1rem; }
        .card h3 { color: var(--kb-pure-white); margin-bottom: 0.75rem; }
        .radar-button { margin-left: auto; background: transparent; color: var(--kb-field-green); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.35rem 0.75rem; cursor: pointer; font: inherit; white-space: nowrap; }
        .radar-button:hover { border-color: var(--kb-field-green); }
        .radar-meta { color: var(--kb-fg-muted); margin-bottom: 0.75rem; }
        .user-dialog.radar-dialog { max-width: 34rem; }
        ${radarStyles}
      `}</style>
      <div class="card">
        <h2>Gestión de usuarios</h2>
        {error ? <p class="form-error">{error}</p> : null}
        {users.length === 0 ? (
          <p>No hay usuarios registrados todavía.</p>
        ) : (
          <ul class="user-list">
            {users.map((row) => (
              <li>
                <span class="user-list-name">
                  {row.username}
                  {row.active ? null : (
                    <span class="user-badge">Dado de baja</span>
                  )}
                </span>
                <button
                  class="radar-button"
                  type="button"
                  aria-haspopup="dialog"
                  title={`Ver radar de ${row.username}`}
                  data-dialog-target={`user-radar-${row.id}`}
                >
                  Ver radar
                </button>
                <button
                  class="manage-button"
                  type="button"
                  aria-haspopup="dialog"
                  data-dialog-target={`user-${row.id}`}
                >
                  Gestionar
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {users.map((row) => (
        <>
          <dialog
            class="user-dialog"
            id={`user-${row.id}`}
            aria-labelledby={`user-${row.id}-title`}
          >
            <h3 id={`user-${row.id}-title`}>{row.username}</h3>
            <dl class="user-meta">
              <dt>Correo</dt>
              <dd>{row.email}</dd>
              <dt>Rol</dt>
              <dd>{row.role === 'admin' ? 'Administrador' : 'Jugador'}</dd>
              <dt>Ha iniciado sesión</dt>
              <dd>{row.googleSub === null ? 'No' : 'Sí'}</dd>
              <dt>Estado</dt>
              <dd>{row.active ? 'Activo' : 'Dado de baja'}</dd>
            </dl>
            <form
              class="rename-form"
              method="post"
              action={`/users/${row.id}/username`}
            >
              <label class="field">
                Nombre de usuario
                <input
                  name="username"
                  type="text"
                  value={usernameAttempts?.[row.id] ?? row.username}
                  minlength={3}
                  maxlength={16}
                  pattern="[A-Za-z0-9_-]+"
                  required
                  aria-label={`Nombre de usuario de ${row.username}`}
                />
              </label>
              <button class="submit-button" type="submit">
                Guardar nombre
              </button>
            </form>
            <div class="dialog-actions">
              {row.active && row.id !== user?.id ? (
                <form
                  method="post"
                  action={`/users/${row.id}/delete`}
                  data-confirm={`¿Dar de baja a ${row.username}? Su historial de partidos se conserva.`}
                >
                  <button class="delete-button" type="submit">
                    Dar de baja
                  </button>
                </form>
              ) : null}
              <button class="close-button" type="button" data-dialog-close>
                Cerrar
              </button>
            </div>
          </dialog>
          <UserRadarDialog
            userId={row.id}
            username={row.username}
            aggregate={statsByUser?.[row.id]}
          />
        </>
      ))}
      <div class="card">
        <h3>Nuevo usuario</h3>
        <form method="post" action="/users">
          <label class="field">
            Nombre de usuario del juego
            <input
              name="username"
              type="text"
              value={formValues?.username ?? ''}
              minlength={3}
              maxlength={16}
              pattern="[A-Za-z0-9_-]+"
              required
            />
          </label>
          <label class="field">
            Correo electrónico
            <input
              name="email"
              type="email"
              value={formValues?.email ?? ''}
              required
            />
          </label>
          <label class="field">
            Rol
            <select name="role">
              <option value="player" selected={formValues?.role !== 'admin'}>
                Jugador
              </option>
              <option value="admin" selected={formValues?.role === 'admin'}>
                Administrador
              </option>
            </select>
          </label>
          <button class="submit-button" type="submit">
            Crear usuario
          </button>
        </form>
      </div>
      <script
        nonce={nonce}
        dangerouslySetInnerHTML={{ __html: userDialogScript }}
      />
    </Layout>
  );
}
