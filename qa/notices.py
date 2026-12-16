"""Collect license texts from the exact installed packages used for a Windows build."""
from pathlib import Path
from collections import defaultdict
import subprocess,json

root=Path(__file__).resolve().parents[1]
packages=[]
for key,meta in json.loads((root/'package-lock.json').read_text(encoding='utf-8'))['packages'].items():
    if not key or meta.get('dev'):continue
    path=root/key
    if not path.is_dir():continue
    packages.append((key.split('node_modules/')[-1]+' '+meta['version'],meta.get('license') or '',path))
cargo=json.loads(subprocess.check_output(['cargo','metadata','--filter-platform','x86_64-pc-windows-msvc','--format-version','1','--offline','--locked'],cwd=root))
for meta in cargo['packages']:
    if meta.get('source'):
        packages.append((meta['name']+' '+meta['version'],meta.get('license') or '',Path(meta['manifest_path']).parent))
groups=defaultdict(list)
elk=json.loads((root/'node_modules/elkjs/package.json').read_text(encoding='utf-8'))
assert elk['version']=='0.12.2', 'Verify source revision before changing elkjs'
contents=['SlnCanvas | Third-party notices',
    'elkjs 0.12.2 is distributed under EPL-2.0. The layout worker is bundled unchanged.',
    'Source for this version: https://github.com/kieler/elkjs/tree/4ef2a1def157aab8a5ba6ae0807f888c982f8f7d',
    'Published package: https://registry.npmjs.org/elkjs/-/elkjs-0.12.2.tgz',
    'Eclipse Layout Kernel sources: https://github.com/eclipse-elk/elk',
    'License: https://www.eclipse.org/org/documents/epl-2.0/EPL-2.0.html\n']
for name,license_id,path in sorted(packages,key=lambda x:x[0].lower()):
    contents.append(f'{name}    {license_id}')
    for item in sorted(path.iterdir()):
        if not (item.is_file() and item.name.upper().startswith(('LICENSE','LICENCE','COPYING','NOTICE','COPYRIGHT'))) or item.suffix=='.spdx':
            continue
        text=item.read_text(encoding='utf-8',errors='replace').strip()
        if text:groups[text].append(name)
for block,names in groups.items():
    contents.extend(['','='*72,', '.join(names),'',block])
output=root/'THIRD_PARTY_NOTICES.txt'
output.write_text('\n'.join(contents),encoding='utf-8')
print(len(packages),'installed packages,',len(groups),'distinct license and notice texts')
