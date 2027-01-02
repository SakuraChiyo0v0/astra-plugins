#!/usr/bin/python3 -I
"""Root-only NAS plugin index signer. No imports from the build tree."""
import argparse
import base64
import datetime as dt
import fcntl
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

from cryptography.hazmat.primitives import serialization as ser

ROOT = Path('/var/lib/astra-plugin-release')
REPO = 'SakuraChiyo0v0/astra-plugins'
PREFIX = b'astra-plugin-index/v2\n'
KEY_ID = '2d4c90ac3cdd940a91599ea299fb3255d97c100be9a09603a3360993438009a2'
BASE = {
    'stable': (14, '1777677fb5a412006aaf5d45abf24a471092cc588e977b7296a63c0b1b2dd8d9'),
    'preview': (2, 'b8d575b9a3efe79cc218d3c1d7f7cff54333498784c544ac072062c70f072236'),
}
LIMIT = 768000


def check(condition, message):
    if not condition:
        raise SystemExit(message)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def encoded(data):
    return base64.b64encode(data).decode('ascii')


def public():
    doc = json.loads((ROOT / 'public.json').read_bytes())
    der = base64.b64decode(doc['spki'], validate=True)
    check(sha(der) == doc['keyId'] == KEY_ID, 'plugin issuer mismatch')
    return ser.load_der_public_key(der)


def verify(box):
    check(box['schemaVersion'] == 2 and box['keyId'] == KEY_ID, 'wrong issuer')
    raw = base64.b64decode(box['signed'], validate=True)
    public().verify(base64.b64decode(box['signature'], validate=True), PREFIX + raw)
    return raw


def previous(channel, sequence):
    base, digest = BASE[channel]
    check(base < sequence <= 2147483647, 'historical or invalid sequence')
    if sequence == base + 1:
        raw = (ROOT / (channel + '-base.json')).read_bytes()
        check(sha(raw) == digest, 'wrong bootstrap history')
    else:
        path = ROOT / f'{channel}-{sequence - 1}.json'
        check(path.is_file(), 'previous signed index missing')
        raw = verify(json.loads(path.read_bytes()))
    old = json.loads(raw)
    check(old['sequence'] == sequence - 1 and old['channel'] == channel, 'non-contiguous history')
    return old


def validate(raw, channel, sequence, digest):
    check(len(raw) <= LIMIT and sha(raw) == digest, 'reviewed SHA-256 required')
    doc = json.loads(raw)
    check((json.dumps(doc, indent=2, ensure_ascii=False, allow_nan=False) + '\n').encode() == raw,
          'expected original UTF-8 payload')
    check(set(doc) == {'repository', 'channel', 'sequence', 'issuedAt', 'expiresAt', 'packages', 'presets', 'revoked'}
          and doc['repository'] == REPO and doc['channel'] == channel
          and type(doc['sequence']) is int and doc['sequence'] == sequence, 'wrong signing target')
    old = previous(channel, sequence)
    now = dt.datetime.now(dt.timezone.utc)
    start, end = map(dt.datetime.fromisoformat, (doc['issuedAt'], doc['expiresAt']))
    check(dt.datetime.fromisoformat(old['issuedAt']) <= start <= now + dt.timedelta(minutes=5)
          and end > now and start < end <= start + dt.timedelta(days=180), 'invalid issue window')
    pkgs = doc['packages']
    count = len(old['packages'])
    check(type(pkgs) is list and count <= len(pkgs) <= 1024
          and json.dumps(pkgs[:count], sort_keys=True) == json.dumps(old['packages'], sort_keys=True),
          'rewritten package history')
    check(type(doc['revoked']) is list and set(old['revoked']) <= set(doc['revoked']) <= {p['sha256'] for p in pkgs},
          'invalid revocation history')
    check(isinstance(doc['presets'], dict) and len({(p['id'], p['version']) for p in pkgs}) == len(pkgs),
          'bad presets or duplicate package')
    for p in pkgs[count:]:
        name, version = p['id'], p['version']
        check(re.fullmatch('[a-z][a-z0-9-]*', name) and re.fullmatch(r'\d+\.\d+\.\d+', version)
              and re.fullmatch('[0-9a-f]{64}', p['sha256']), 'invalid package')
        tag = f'stable-{sequence}' if channel == 'stable' else f'{name}-v{version}'
        check(p.get('releaseTag', tag) == tag
              and p['url'] == f'https://github.com/{REPO}/releases/download/{tag}/{name}-{version}.tar.gz',
              'unexpected package location')


def issue(raw):
    key = ser.load_der_private_key((Path(os.environ['CREDENTIALS_DIRECTORY']) / 'astra-plugins').read_bytes(), None)
    return dict(schemaVersion=2, keyId=KEY_ID, signed=encoded(raw), signature=encoded(key.sign(PREFIX + raw)))


def main():
    os.umask(0o077)
    check(os.geteuid() == 0, 'NAS administrator required')
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['check', 'sign', '_issue'])
    parser.add_argument('channel', choices=BASE)
    parser.add_argument('sequence', type=int)
    parser.add_argument('digest')
    a = parser.parse_args()
    raw = sys.stdin.buffer.read(LIMIT + 1)
    if a.action == '_issue':
        validate(raw, a.channel, a.sequence, a.digest)
        print(json.dumps(issue(raw)))
        return
    with (ROOT / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        record = ROOT / f'{a.channel}-{a.sequence}.json'
        if record.exists():
            box = json.loads(record.read_bytes())
            check(sha(raw) == a.digest and verify(box) == raw, 'sequence already signed with another digest')
        else:
            validate(raw, a.channel, a.sequence, a.digest)
            public()
            if a.action == 'sign':
                cmd = ['/usr/bin/systemd-run', '-q', '--collect', '--wait', '--pipe']
                for opt in ['LoadCredentialEncrypted=astra-plugins:' + str(ROOT / 'issuer.cred'),
                            'PrivateNetwork=yes', 'PrivateTmp=yes', 'ProtectSystem=strict', 'ProtectHome=yes',
                            'NoNewPrivileges=yes', 'LimitCORE=0', 'InaccessiblePaths=/var/lib/astra-release']:
                    cmd += ['-p', opt]
                cmd += ['/usr/bin/python3', '-I', str(Path(__file__).resolve()), '_issue',
                        a.channel, str(a.sequence), a.digest]
                box = json.loads(subprocess.check_output(cmd, input=raw, timeout=45))
                check(verify(box) == raw, 'signature did not verify')
                tmp = record.with_suffix('.tmp')
                with tmp.open('x') as f:
                    print(json.dumps(box, indent=2), file=f)
                    f.flush()
                    os.fsync(f.fileno())
                os.link(tmp, record)
                tmp.unlink()
                with (ROOT / 'history.jsonl').open('a') as log:
                    print(json.dumps(dict(time=dt.datetime.now(dt.timezone.utc).isoformat(),
                                          channel=a.channel, sequence=a.sequence, digest=a.digest, keyId=KEY_ID)), file=log)
        if a.action == 'check':
            print(json.dumps(dict(ok=True, keyId=KEY_ID, signed=record.exists())))
        else:
            print(json.dumps(box, indent=2))


if __name__ == '__main__':
    main()
