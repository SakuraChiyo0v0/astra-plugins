export const schema = `
CREATE SCHEMA storage;
REVOKE ALL ON SCHEMA storage FROM PUBLIC;
CREATE TABLE storage.catalog_revision (revision integer PRIMARY KEY);
INSERT INTO storage.catalog_revision VALUES (1);
CREATE TABLE storage.audience (
  reader oid NOT NULL, role_name name NOT NULL, scope text NOT NULL,
  PRIMARY KEY(reader)
);
CREATE TABLE storage.root (
  rid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider text NOT NULL, account text NOT NULL, root_id text NOT NULL, scope text NOT NULL,
  zone text NOT NULL, tier text NOT NULL, purpose text NOT NULL,
  UNIQUE(provider, account, root_id, scope), UNIQUE(rid,scope)
);
CREATE TABLE storage.scan (
  rid bigint REFERENCES storage.root, sequence bigint CHECK(sequence>0),
  batch_id text NOT NULL, fingerprint text NOT NULL, observed_at timestamptz NOT NULL,
  coverage text NOT NULL CHECK(coverage IN ('complete','partial','failed')), reason text,
  PRIMARY KEY(rid,sequence), UNIQUE(rid,batch_id)
);
CREATE TABLE storage.asset (
  scope text, asset_id text, type text NOT NULL,
  PRIMARY KEY(scope,asset_id)
);
CREATE TABLE storage.version (
  scope text, asset_id text, version_id text, members jsonb,
  PRIMARY KEY(scope,asset_id,version_id),
  FOREIGN KEY(scope,asset_id) REFERENCES storage.asset
);
-- Immutable observations also form path history. Only the current pointer changes.
CREATE TABLE storage.entry (
  entry_id bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  rid bigint, sequence bigint, object_id text, path text NOT NULL, generation text,
  asset_id text NOT NULL, version_id text NOT NULL, bytes bigint CHECK(bytes>=0),
  detail jsonb NOT NULL, active boolean NOT NULL DEFAULT true, epoch bigint NOT NULL,
  PRIMARY KEY(rid,sequence,object_id),
  FOREIGN KEY(rid,sequence) REFERENCES storage.scan,
  namespace text NOT NULL,
  FOREIGN KEY(rid,namespace) REFERENCES storage.root(rid,scope),
  FOREIGN KEY(namespace,asset_id,version_id) REFERENCES storage.version
);
CREATE UNIQUE INDEX current_object ON storage.entry(rid,object_id) WHERE active;
CREATE UNIQUE INDEX current_path ON storage.entry(rid,md5(path)) WHERE active;
CREATE INDEX by_version ON storage.entry(rid,asset_id,version_id) WHERE active;
CREATE TABLE storage.evidence (
  rid bigint, sequence bigint, object_id text, epoch bigint NOT NULL,
  checked_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
  result text NOT NULL, expected text NOT NULL, actual text NOT NULL, member_checks jsonb,
  PRIMARY KEY(rid,sequence,object_id),
  FOREIGN KEY(rid,sequence,object_id) REFERENCES storage.entry
);
CREATE INDEX latest_check ON storage.evidence(rid,object_id,epoch,checked_at DESC);
CREATE VIEW storage.scan_state WITH (security_barrier=true) AS
 SELECT r.rid AS row_id,scope,provider,account,root_id,zone,tier,purpose,s.sequence,s.observed_at,s.coverage,s.reason,
   (SELECT max(sequence) FROM storage.scan WHERE rid=r.rid AND coverage='complete') AS last_complete
 FROM storage.root r CROSS JOIN LATERAL
 (SELECT * FROM storage.scan WHERE rid=r.rid ORDER BY sequence DESC LIMIT 1) s;
CREATE VIEW storage.snapshot WITH (security_barrier=true) AS
 SELECT e.entry_id AS row_id,r.rid AS root_key,r.scope,r.provider,r.account,r.root_id,r.zone,r.tier,r.purpose,
 e.object_id,e.generation,e.detail->>'kind' AS kind,e.bytes::text AS bytes,
 e.asset_id,e.version_id,e.detail->>'title' AS title,e.detail->>'type' AS type,
 ARRAY(SELECT jsonb_array_elements_text(e.detail->'tags')) AS tags,
 e.detail->'dependencies' AS dependencies,
 s.observed_at,c.coverage,
 coalesce(c.coverage='complete' AND v.result='restored' AND v.expected=v.actual
   AND now() >= v.checked_at AND now() < v.expires_at, false) AS verified,v.expires_at,
 (SELECT encode(sha256(convert_to(members::text,'UTF8')),'hex') FROM storage.version
   WHERE scope=e.namespace AND asset_id=e.asset_id AND version_id=e.version_id) AS manifest_key,
 e.detail->>'license' AS license,coalesce(e.detail->'refs','[]'::jsonb) AS refs
 FROM storage.root r JOIN storage.entry e USING(rid)
 JOIN storage.scan s USING(rid,sequence)
 JOIN storage.scan_state c USING(scope,provider,account,root_id)
 LEFT JOIN LATERAL (
   SELECT * FROM storage.evidence WHERE rid=e.rid AND object_id=e.object_id AND epoch=e.epoch
   ORDER BY checked_at DESC, (result='failed') DESC, sequence DESC LIMIT 1
 ) v ON true WHERE e.active;
CREATE TABLE storage.locations AS SELECT s.*,row_id AS version_key FROM storage.snapshot s WITH NO DATA;
ALTER TABLE storage.locations ADD PRIMARY KEY(row_id);
CREATE INDEX location_asset ON storage.locations(scope,asset_id,version_id);
CREATE TABLE storage.coverage AS SELECT * FROM storage.scan_state WITH NO DATA;
ALTER TABLE storage.coverage ADD PRIMARY KEY(row_id);
CREATE INDEX location_version ON storage.locations(scope,version_key);
CREATE TABLE storage.search (
  scope text NOT NULL, version_key bigint NOT NULL, tag text,
  ref_system text, ref_id text, term text
);
CREATE INDEX search_version ON storage.search(scope,version_key);
CREATE INDEX title_term ON storage.search(scope,term,version_key);
CREATE INDEX by_tag ON storage.search(scope,tag) WHERE tag IS NOT NULL;
CREATE INDEX by_ref ON storage.search(scope,ref_system,ref_id) WHERE ref_id IS NOT NULL;
CREATE FUNCTION storage.allowed_scope() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog AS $$
 SELECT scope FROM storage.audience WHERE role_name=session_user AND reader=session_user::regrole::oid
 $$;
REVOKE ALL ON FUNCTION storage.allowed_scope() FROM PUBLIC;
${['locations','coverage','search'].map(table => `
 ALTER TABLE storage.${table} ENABLE ROW LEVEL SECURITY;
 CREATE POLICY reader ON storage.${table} FOR SELECT
 USING (scope=(SELECT storage.allowed_scope()));`).join('')}
CREATE VIEW storage.policy WITH (security_barrier=true) AS
 SELECT scope,asset_id,version_id,
 CASE WHEN count(DISTINCT manifest_key) FILTER(WHERE verified AND expires_at>now() AND purpose='backup')=1
   THEN array_agg(DISTINCT zone ORDER BY zone) FILTER(WHERE verified AND expires_at>now() AND purpose='backup')
   ELSE '{}'::text[] END AS verified_zones
 FROM storage.locations WHERE scope=storage.allowed_scope() GROUP BY scope,asset_id,version_id;
REVOKE ALL ON ALL TABLES IN SCHEMA storage FROM PUBLIC;
`

// Each refresh only touches one root. Version keys never merge different visible metadata.
export const refresh = [
  `DELETE FROM storage.search WHERE (scope,version_key) IN
    (SELECT scope,version_key FROM storage.locations WHERE root_key=$1)`,
  `DELETE FROM storage.locations WHERE root_key=$1`,
  'DELETE FROM storage.coverage WHERE row_id=$1',
  'INSERT INTO storage.coverage SELECT * FROM storage.scan_state WHERE row_id=$1',
  `INSERT INTO storage.locations
    SELECT s.*,min(row_id) OVER (PARTITION BY asset_id,version_id,title,type,tags,refs)
    FROM storage.snapshot s WHERE root_key=$1`,
  `INSERT INTO storage.search
    SELECT DISTINCT l.scope,l.version_key,t.*
    FROM storage.locations l
    CROSS JOIN LATERAL (
      SELECT DISTINCT NULL::text AS tag,NULL::text AS ref_system,NULL::text AS ref_id,
        array_to_string(chars[i:i+n-1],'') AS term
        FROM (SELECT string_to_array(lower(normalize(l.title,NFKC)),NULL) AS chars) a
        CROSS JOIN generate_subscripts(chars,1) i CROSS JOIN generate_series(1,2) n
        WHERE l.row_id=l.version_key
      UNION ALL SELECT x,NULL,NULL,NULL FROM unnest(l.tags) x
      UNION ALL SELECT NULL,x->>'system',x->>'id',NULL FROM jsonb_array_elements(l.refs) x
    ) t WHERE l.root_key=$1`
]
