"""Offline candidate transport/build. No application imports or financial execution."""
import os, sys, tarfile, json, hashlib, subprocess
from pathlib import Path
assert os.environ.get('FAMS_RESEARCH_SANDBOX') == 'offline-v1'
assert not Path('/proc/net/route').read_text().splitlines()[1:]
root = Path('/work')
ledger = json.loads(Path('/repo/docs/audits/qqq-research/647_LAYOUT_REPAIR_ATTEMPT_LEDGER.json').read_bytes())
assert ledger['state'] == 'C0_IMPLEMENTING' and ledger['C0'] == 1 and ledger['owner'] == 'Codex/root'
assert len(os.sched_getaffinity(0)) >= 1
os.sched_setaffinity(0, {min(os.sched_getaffinity(0))})
total = 0
with tarfile.open(fileobj=sys.stdin.buffer, mode='r|') as archive:
    for item in archive:
        p = Path(item.name)
        assert not p.is_absolute() and '..' not in p.parts and p.parts[0] == 'frontend'
        assert item.isfile() and not (root/p).exists()
        total += item.size
        assert total <= 600*1024**2
        dest = root/p
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(archive.extractfile(item).read())
        dest.chmod(item.mode & 0o700)
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
for name, m in {**ledger['frontendSnapshot'], **ledger['dependencies']}.items():
    assert sha(root/name) == m['sha256'] and (root/name).stat().st_size == m['bytes'], name
for name, m in ledger['sourceIdentities'].items():
    assert sha(Path('/repo')/name) == m['sha256'], name
(root/'stage-at-start.json').write_text(json.dumps(ledger, indent=2))
code = Path('/repo/backend/scripts/research/qqq-research/fixed_restyle')
panel = root/'frontend/src/qqq-app-integration/UsIndexResearchPage.tsx'
panel.write_bytes((code/'Panel.tsx').read_bytes())
tailwind = root/'frontend/tailwind.config.js'
before = tailwind.read_text()
assert before.count('content: [') == 1 and before.count('  ],\n  theme:') == 1
tailwind.write_text(before.replace('content: [', 'content: {\n    relative: true,\n    files: [', 1).replace('  ],\n  theme:', '    ],\n  },\n  theme:', 1))
# Vite config imports only these already accepted read-only adapters.
for name in ['app_integration/accepted-app-adapter.mjs', 'deployment_v2/adapter.mjs', 'feedback_revision/adapter.mjs']:
    dest = root/'backend/scripts/research/qqq-research'/name
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes((Path('/repo/backend/scripts/research/qqq-research')/name).read_bytes())
with (root/'build.stdout').open('x') as out, (root/'build.stderr').open('x') as err:
    p = subprocess.run(['node', str(code/'build.mjs')], stdout=out, stderr=err)
print((root/'build.stdout').read_text(), flush=True)
if p.returncode:
    print((root/'build.stderr').read_text(), flush=True)
raise SystemExit(p.returncode)
