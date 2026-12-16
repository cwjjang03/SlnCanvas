# Run from an extracted official SlnCanvas ZIP. No elevation or background service.
[CmdletBinding()]
param(
    [ValidatePattern('^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$')][string]$Repository,
    [switch]$AutoUpdate,
    [switch]$NoShortcut
)
$ErrorActionPreference='Stop'
if ($AutoUpdate -and !$Repository) { throw 'AutoUpdate requires -Repository owner/repo' }
$source=Join-Path $PSScriptRoot 'SlnCanvas.exe'
$version=[version](Get-Item -LiteralPath $source).VersionInfo.ProductVersion
$base=Join-Path $env:LOCALAPPDATA 'Programs\SlnCanvas'
$dir=Join-Path $base $version.ToString()
$null=New-Item -Path $dir -ItemType Directory -Force
foreach($name in @('SlnCanvas.exe','SlnCanvasMcp.exe','README.md','README.ko.md','LICENSE','THIRD_PARTY_NOTICES.txt','Install.ps1','Launch.ps1','analysis','samples','docs')){
    $item=Join-Path $PSScriptRoot $name
    if(Test-Path -LiteralPath $item){
        if((Get-Item -LiteralPath $item).PSIsContainer){
            $dest=Join-Path $dir $name
            $null=New-Item -Path $dest -ItemType Directory -Force
            Get-ChildItem -LiteralPath $item | Copy-Item -Destination $dest -Recurse -Force
        } else {Copy-Item -LiteralPath $item -Destination $dir -Force}
    }
}
if(!$NoShortcut){
    $menu=[Environment]::GetFolderPath('Programs')
    $shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $menu 'SlnCanvas.lnk'))
    $shortcut.WorkingDirectory=$dir
    $shortcut.IconLocation=(Join-Path $dir 'SlnCanvas.exe')+',0'
    $shortcut.Arguments=''
    $shortcut.TargetPath=Join-Path $dir 'SlnCanvas.exe'
    if($Repository){
        $shortcut.TargetPath=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $shortcut.Arguments='-NoProfile -WindowStyle Hidden -File "'+(Join-Path $dir 'Launch.ps1')+'" -Repository '+$Repository
        if($AutoUpdate){$shortcut.Arguments+=' -AutoUpdate'}
    }
    $shortcut.Save()
}
Write-Output $dir
