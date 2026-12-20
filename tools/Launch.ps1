# Opt-in release checks. Only updates from the configured repository are considered.
param(
 [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$')][string]$Repository,
 [switch]$AutoUpdate
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$exe=Join-Path $PSScriptRoot 'SlnCanvas.exe'
$version=[version](Get-Item -LiteralPath $exe).VersionInfo.ProductVersion
$state=Join-Path $PSScriptRoot 'update.log'
try {
  if(!(Test-Path -LiteralPath $state) -or (Get-Item -LiteralPath $state).LastWriteTime -lt (Get-Date).AddDays(-1)){
    $release=Invoke-RestMethod -Uri "https://api.github.com/repos/$Repository/releases/latest" -TimeoutSec 6
    $tag=[string]$release.tag_name
    if($tag -notmatch '^v?\d+\.\d+\.\d+(?:\.\d+)?$'){throw 'Expected a release tag like v1.0.0'}
    Set-Content -LiteralPath $state -Value "Latest release $tag"
    $newVersion=[version]$tag.TrimStart('v')
    if($newVersion -gt $version){
      $page="https://github.com/$Repository/releases/tag/$tag"
      $updated=$false
      if($AutoUpdate){
        $asset=$release.assets | Where-Object name -eq 'SlnCanvas-win-x64.zip' | Select-Object -First 1
        if($asset.digest -notmatch '^sha256:[0-9a-f]{64}$'){throw 'No GitHub SHA-256 digest'}
        $work=Join-Path $env:TEMP ('SlnCanvas-'+[guid]::NewGuid())
        $null=New-Item -Path $work -ItemType Directory
        $zip=Join-Path $work 'candidate.zip'
        Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$Repository/releases/download/$tag/SlnCanvas-win-x64.zip" -OutFile $zip -TimeoutSec 60
        if(('sha256:'+(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash) -ne $asset.digest){throw 'Digest mismatch'}
        $dest=Join-Path $work 'release'
        Expand-Archive -LiteralPath $zip -DestinationPath $dest
        $candidate=Join-Path $dest 'SlnCanvas.exe'
        if([version](Get-Item -LiteralPath $candidate).VersionInfo.ProductVersion -ne $newVersion){throw 'Unexpected version'}
        $installed=Get-AuthenticodeSignature -LiteralPath $exe
        $signed=Get-AuthenticodeSignature -LiteralPath $candidate
        # An unsigned release always needs manual review.
        if($installed.Status -eq 'Valid' -and $signed.Status -eq 'Valid' -and $installed.SignerCertificate.Thumbprint -eq $signed.SignerCertificate.Thumbprint){
           $components=@('Install.ps1','Launch.ps1','SlnCanvasMcp.exe','analysis\Sln.Semantics.dll')
           foreach($file in $components){
             $sig=Get-AuthenticodeSignature -LiteralPath (Join-Path $dest $file)
             if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Thumbprint -ne $installed.SignerCertificate.Thumbprint){ throw 'Release signer mismatch' }
           }
           $folder=& (Join-Path $dest 'Install.ps1') -Repository $Repository -AutoUpdate
           $exe=Join-Path $folder 'SlnCanvas.exe'
           $updated=$true
        }
      }
      if(!$updated){
        $shell=New-Object -ComObject WScript.Shell
        if($shell.Popup("SlnCanvas $tag is available. Open its release page?",15,'SlnCanvas',4) -eq 6){
          Start-Process -FilePath $page -WindowStyle Normal
        }
      }
    }
  }
} catch {Set-Content -LiteralPath $state -Value $_.Exception.Message}
Start-Process -FilePath $exe -WindowStyle Normal
