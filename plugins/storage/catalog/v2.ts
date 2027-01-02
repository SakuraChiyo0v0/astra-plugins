// Resolve identifiers only from active, co-observed directory entries. A later
// partial scan of either side breaks the link until both are observed together.
// Prefix matching checks ancestry without interpreting '%' or '_' as wildcards.
const resolveParents = `
  UPDATE storage.locations child
  SET parent_asset_id=parent.asset_id, parent_version_id=parent.version_id
  FROM storage.entry c
  JOIN storage.entry p ON p.rid=c.rid AND p.sequence=c.sequence
    AND p.namespace=c.namespace AND p.object_id=c.detail->>'parentId'
  JOIN storage.locations parent ON parent.row_id=p.entry_id AND parent.root_key=p.rid
    AND parent.scope=p.namespace AND parent.kind='directory'
  WHERE child.row_id=c.entry_id AND child.root_key=c.rid AND child.scope=c.namespace
    AND child.kind IN ('file','directory') AND c.active AND p.active
    AND p.detail->>'kind'='directory' AND starts_with(c.path,p.path || '/')
    AND child.asset_id<>parent.asset_id
    AND parent.asset_id NOT IN (p.path,p.object_id)
    AND parent.version_id NOT IN (p.path,p.object_id)`

// v1 refresh replaces the current rows for this root, so unresolved links
// start NULL both on upgrade and on every subsequent scan.
export const refreshParents = resolveParents + ' AND child.root_key=$1'

export const upgradeToV2 = `
  ALTER TABLE storage.locations
    ADD COLUMN parent_asset_id text,
    ADD COLUMN parent_version_id text;
  ${resolveParents};
  CREATE INDEX location_parent ON storage.locations(scope,parent_asset_id,parent_version_id,version_key)
    WHERE parent_asset_id IS NOT NULL;
  UPDATE storage.catalog_revision SET revision=2 WHERE revision=1;
`

// Include grants left by a removed audience binding and grants to renamed
// logins. Preserve owner access for recovery. Never cascade into other ACLs.
export const revokeReaders = `
  DO $revoke$
  DECLARE recipient text;
  BEGIN
    FOR recipient IN
      WITH grants AS (
        SELECT nspacl AS acl FROM pg_namespace WHERE nspname='storage'
        UNION ALL SELECT proacl FROM pg_proc WHERE oid='storage.allowed_scope()'::regprocedure
        UNION ALL SELECT relacl FROM pg_class WHERE relnamespace='storage'::regnamespace
          AND relname IN ('search','locations','coverage','policy')
      )
      SELECT 'PUBLIC'
      UNION ALL
      SELECT quote_ident(rolname) FROM pg_roles
      WHERE rolname<>current_user AND oid IN (
        SELECT grantee FROM grants CROSS JOIN LATERAL aclexplode(acl)
      )
    LOOP
      EXECUTE 'REVOKE ALL ON SCHEMA storage FROM ' || recipient;
      EXECUTE 'REVOKE ALL ON FUNCTION storage.allowed_scope() FROM ' || recipient;
      EXECUTE 'REVOKE ALL ON storage.search,storage.locations,storage.coverage,storage.policy FROM ' || recipient;
    END LOOP;
  END $revoke$;
  DELETE FROM storage.audience;
`
