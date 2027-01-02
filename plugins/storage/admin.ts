import { localTarget } from './target.ts'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { parseBatch, migrate, importBatch, grantScope, grantReaderScope, type Access } from './catalog/index.ts'

const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
async function main() {
  const [action, ...args] = process.argv.slice(2)
  if (action === 'dry-run' && args.length === 1) {
    const batch = parseBatch(json(args[0]!))
    return { validated: batch.observations.length, coverage: batch.coverage }
  }
  const [flag, target, apply] = args.splice(-3)
  const [first, second] = args
  if (flag !== '--target' || apply !== '--apply' || !target) throw Error()
  if (action === 'migrate' && !args.length) return connect(target, migrate)
  if ((action === 'grant' || action === 'grant-reader') && first === target + '_read' && second && args.length === 2) {
    return connect(target, async client => {
      const reader = await client.query(
        'SELECT 1 FROM pg_roles WHERE rolname=$1 AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication) AND NOT pg_has_role(oid,current_user,\'MEMBER\')', [first])
      if (!reader.rowCount) throw Error()
      const grant = action === 'grant-reader' ? grantReaderScope : grantScope
      return grant(client, first, second)
    })
  }
  if (action === 'import' && first && second && args.length === 2) {
    const batch = parseBatch(json(first))
    const access: Access = json(second)
    if (access.write !== true || !Array.isArray(access.roots)) throw Error()
    return connect(target, client => importBatch(client, batch, access))
  }
  throw Error()
}
async function connect<T>(target:string, run: (client: pg.Client) => Promise<T>) {
  const { port } = localTarget('admin', target)
  const client = new pg.Client({ connectionTimeoutMillis: 5000 })
  try {
    await client.connect()
    const {rowCount} = await client.query(`
      SELECT 1 FROM pg_catalog.pg_database d JOIN pg_catalog.pg_roles r ON r.oid=d.datdba
      WHERE d.datname=current_database() AND current_database()=$1 AND r.rolname=$1
        AND session_user=current_user AND current_user=$1
        AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
        AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=$2::int
        AND current_setting('server_version_num')::int BETWEEN 160000 AND 169999`, [target, port])
    if (rowCount !== 1) throw Error()
    return await run(client)
  } finally {
    await client.end()
  }
}
main().then(data => console.log(JSON.stringify({ ok: true, data }))).catch(error => {
  const code = error instanceof pg.DatabaseError ? error.code : 'LOCAL_INPUT_OR_CONNECTION'
  console.error(JSON.stringify({ ok: false, code }))
  process.exitCode = 1
})
