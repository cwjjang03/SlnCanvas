# Embedded by Rust. All paths arrive as data, never as PowerShell source.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$ProgressPreference = 'SilentlyContinue'
$repo = 'cwjjang03/SlnCanvas'
$version = $env:SLNCANVAS_NEXT
$file = $env:SLNCANVAS_FILE
$app = $env:SLNCANVAS_APP
if ($env:SLNCANVAS_OP -eq 'apply') {
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $env:SLNCANVAS_HASH) {
        throw 'Downloaded file changed'
    }
    $current = (Get-Item -LiteralPath $app).VersionInfo
    $next = (Get-Item -LiteralPath $file).VersionInfo
    if ($current.ProductVersion -ne $env:SLNCANVAS_CURRENT -or
        $next.ProductName -ne 'SlnCanvas' -or $next.ProductVersion -ne $version -or
        [version]$version -le [version]$current.ProductVersion) {
        throw 'Unexpected application or version'
    }
    $installed = Get-AuthenticodeSignature -LiteralPath $app
    if ($installed.Status -ne 'NotSigned') {
        $signed = Get-AuthenticodeSignature -LiteralPath $file
        if ($installed.Status -ne 'Valid' -or $signed.Status -ne 'Valid' -or
            $installed.SignerCertificate.Thumbprint -ne $signed.SignerCertificate.Thumbprint) {
            throw 'Release signer mismatch'
        }
    }
    $backup = $app + '.previous'
    if (Test-Path -LiteralPath $backup) {
        $old = Get-Item -LiteralPath $backup -Force
        if (($old.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            $old.VersionInfo.ProductName -ne 'SlnCanvas') { throw 'Backup name occupied' }
    }
    [IO.File]::Replace($file, $app, $backup)
    return
}

Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$client = [Net.Http.HttpClient]::new()
try {
    $client.DefaultRequestHeaders.UserAgent.ParseAdd('SlnCanvas')
    if ($env:SLNCANVAS_OP -eq 'check') {
        $client.Timeout = [TimeSpan]::FromSeconds(12)
        $client.MaxResponseContentBufferSize = 1048576
        $response = $client.GetAsync('https://api.github.com/repos/' + $repo + '/releases/latest').GetAwaiter().GetResult()
        if ([int]$response.StatusCode -eq 404) { 'null'; return }
        $null = $response.EnsureSuccessStatusCode()
        $body = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
        [Console]::OpenStandardOutput().Write($body, 0, $body.Length)
    } elseif ($env:SLNCANVAS_OP -eq 'download') {
        $client.Timeout = [TimeSpan]::FromSeconds(120)
        $client.MaxResponseContentBufferSize = [long]$env:SLNCANVAS_SIZE
        $url = 'https://github.com/' + $repo + '/releases/download/v' + $version + '/SlnCanvas.exe'
        $data = $client.GetByteArrayAsync($url).GetAwaiter().GetResult()
        [Console]::OpenStandardOutput().Write($data, 0, $data.Length)
    } else { throw 'Invalid update operation' }
} finally { $client.Dispose() }
