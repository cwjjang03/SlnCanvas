"""Build a portable ZIP and an allowlisted source ZIP, then read back every entry."""
import hashlib, json, os, re, sys, subprocess, zipfile
from pathlib import Path
import tomllib

root=Path(__file__).resolve().parents[1]
os.chdir(root)
out=root/'out'
out.mkdir(exist_ok=True)
metadata=tomllib.loads(Path('Cargo.toml').read_text('utf-8'))['package']
version=metadata['version']
assert version==json.loads(Path('package.json').read_text('utf-8'))['version']
top=['README.md','README.ko.md','THIRD_PARTY_NOTICES.txt','LICENSE']
assert metadata.get('license')==json.loads(Path('package.json').read_text('utf-8'))['license']=='MIT'
assert Path('LICENSE').read_text('utf-8').startswith('MIT License')
if '--public' in sys.argv:
    assert all('[MIT' in Path(f).read_text('utf-8') for f in ['README.md','README.ko.md'])
def collect(*folders):
    for folder in folders:
        for path in Path(folder).rglob('*'):
            if path.is_file() and not set(path.parts)&{'bin','obj','target','node_modules','tmp','__pycache__'}:
                yield path
def digest(b):return hashlib.sha256(b).hexdigest()
def check(path,data):
    # The public repository owner may share a prefix with a Windows login.
    # Ignore only the public owner/repository literal, including in the bundled updater.
    data=data.replace(b'cwjjang03/SlnCanvas', b'')
    needles=[os.environ['USERPROFILE'],os.environ.get('USERNAME','')]
    for value in needles:
        if len(value)>4:
            for encoding in ['utf-8','utf-16-le']:
                if value.lower().encode(encoding) in data.lower():
                    raise ValueError(f'Private build identity in {path}')
    if path.endswith(('.exe','.dll')):
        for encoding in ['utf-8','utf-16-le']:
            if 'c:\\users\\'.encode(encoding) in data.lower():
                raise ValueError(f'Windows profile path in {path}')
    if path.endswith(('.js','.html','.md','.py','.rs','.cs','.ps1','.txt','.json','.cpp','.h')):
        if re.search(rb'[A-Za-z]:[\\/](?:Users|Documents and Settings)[\\/]',data,re.I):
            raise ValueError(f'Absolute machine path in {path}')
def package(name,files):
    target=out/name
    with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED,compresslevel=7) as z:
        for name,path in sorted(files.items()):
            check(name,path.read_bytes())
            z.write(path,name)
    with zipfile.ZipFile(target) as z:
        assert set(z.namelist())==set(files)
        for name,path in files.items():
            data=z.read(name)
            assert digest(data)==digest(path.read_bytes())
            check(name,data)
    checksum=digest(target.read_bytes())
    print(target.name,len(files),'entries',checksum)
    (out/(target.name+'.sha256')).write_text(f'{checksum}  {target.name}\n',encoding='ascii')
shared={path.as_posix():path for path in [*map(Path,top),*collect('samples','docs')]}
binaries=['SlnCanvas.exe','SlnCanvasMcp.exe','analysis/Sln.Semantics.dll','analysis/Sln.Semantics.deps.json','analysis/Sln.Semantics.runtimeconfig.json']
binary={**shared,**{name:Path('target/release')/name for name in binaries},**{p:Path('tools')/p for p in ['Install.ps1','Launch.ps1']}}
source={**shared,**{p.as_posix():p for p in collect('ui','src','example','tools','.github')}}
for p in ['Cargo.toml','Cargo.lock','package.json','package-lock.json','build.rs','bundle.mjs','.gitignore','analysis/Program.cs','analysis/Sln.Semantics.csproj','src/bin/SlnCanvasMcp.rs','qa/notices.py','qa/smoke.py','qa/layout.py','qa/features.py','qa/navigation.py','qa/research.py','qa/portable.py','qa/probe.py','qa/updates.py','qa/local_ai.py','qa/accounts.py','CONTRIBUTING.md','SECURITY.md','CHANGELOG.md']:
    source[p]=Path(p)
standalone=out/'SlnCanvas.exe'
data=binary[standalone.name].read_bytes()
check(standalone.name,data)
standalone.write_bytes(data)
assert digest(standalone.read_bytes())==digest(data)
(out/'SlnCanvas.exe.sha256').write_text(f'{digest(data)}  SlnCanvas.exe\n',encoding='ascii')
print(standalone.name,len(data),'bytes',digest(data))
package('SlnCanvas-win-x64.zip',binary)
package('SlnCanvas-source.zip',source)
