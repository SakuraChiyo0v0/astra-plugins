/** Separate operator-approved target from the connection selected by libpq. */
export function localTarget(mode: 'admin' | 'test', requested: string | undefined, env = process.env) {
  const { PGHOST, PGDATABASE, PGUSER, PGPORT, PGPASSFILE, PGOPTIONS, PGPASSWORD } = env
  const expected = mode === 'admin' ? env.STORAGE_ADMIN_TARGET : env.STORAGE_TEST_TARGET
  if (!requested || !/^[a-z][a-z0-9_]{0,57}$/.test(requested) || requested.startsWith('pg_') ||
      ['postgres','template0','template1'].includes(requested) ||
      (mode === 'test' && !requested.endsWith('test')) ||
      !PGPORT || !/^[1-9]\d{3,4}$/.test(PGPORT) || Number(PGPORT) > 65535 ||
      expected !== requested + ':' + PGPORT || PGHOST !== '127.0.0.1' ||
      PGDATABASE !== requested || PGUSER !== requested || !PGPASSFILE || PGOPTIONS || PGPASSWORD)
    throw Error('Expected an explicitly approved local PostgreSQL target')
  return { database: requested, port: Number(PGPORT), reader: requested + '_read' }
}
