[CmdletBinding()]
param([switch]$Public,[string]$SignerThumbprint)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try{
 $env:CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$env:USERPROFILE=/user"+[char]31+"--remap-path-prefix=$(Get-Location)=/src"
 $env:CFLAGS='/DNDEBUG'
 $env:PYTHONUTF8='1'
 function Invoke-CheckedBuild {
   param([string]$Program,[string[]]$Arguments)
   & $Program @Arguments
   if($LASTEXITCODE -ne 0){throw "$Program failed with $LASTEXITCODE"}
 }
 Invoke-CheckedBuild cargo @('fetch','--target','x86_64-pc-windows-msvc','--locked')
 Invoke-CheckedBuild python @('qa/notices.py')
 Invoke-CheckedBuild dotnet @('build','analysis','-c','Release','-o','target/release/analysis','--nologo')
 Invoke-CheckedBuild npm.cmd @('run','release')
 Invoke-CheckedBuild cargo @('test','--release','--locked')
 Invoke-CheckedBuild cargo @('clippy','--release','--all-targets','--locked','--','-D','warnings')
 $version=(Get-Content package.json -Raw|ConvertFrom-Json).version+'.'+[int]$env:SLNCANVAS_BUILD
 foreach($name in @('SlnCanvas.exe','SlnCanvasMcp.exe')){
   if((Get-Item -LiteralPath "target/release/$name").VersionInfo.ProductVersion -ne $version){throw "Version mismatch in $name"}
 }
 if($SignerThumbprint){
   $cert=Get-Item -LiteralPath "Cert:\CurrentUser\My\$SignerThumbprint"
   foreach($file in @('target/release/SlnCanvas.exe','target/release/SlnCanvasMcp.exe','target/release/analysis/Sln.Semantics.dll','tools/Install.ps1','tools/Launch.ps1')){
     $result=Set-AuthenticodeSignature -FilePath $file -Certificate $cert -HashAlgorithm SHA256
     if($result.Status -ne 'Valid'){throw "Signature failed for $file"}
   }
 }
 $options=@('tools/package.py')
 if($Public){$options+='--public'}
 Invoke-CheckedBuild python $options
} finally{Pop-Location}
