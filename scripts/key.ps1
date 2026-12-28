# PowerShell 7，签名需在维护者本机上手动执行。私钥只以 Windows 当前用户保护的密文落盘。
param([Parameter(Mandatory)][ValidateSet('init','sign','sign-stable','sign-cli')][string]$Action,
      [ValidatePattern('^[0-9a-f]{64}$')][string]$ExpectedDigest)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw '需要 Windows 当前用户的 DPAPI' }
$gitDir = git rev-parse --absolute-git-dir
if ($LASTEXITCODE -ne 0 -or !$gitDir) { throw '需要在插件仓根目录运行' }
$keyPath = Join-Path $gitDir 'astra-preview.dpapi'
$mode = [Security.Cryptography.DataProtectionScope]::CurrentUser
if ($Action -eq 'init') {
    if ((Test-Path -LiteralPath $keyPath) -or (Test-Path -LiteralPath 'registry/root.json')) {
        throw '已存在签名材料，禁止原地替换'
    }
    $encoded = & node scripts/sign.mjs init
    if ($LASTEXITCODE -ne 0 -or !$encoded) { throw '生成失败' }
    $bytes = [Convert]::FromBase64String($encoded)
    try {
        $protected = [Security.Cryptography.ProtectedData]::Protect($bytes,$null,$mode)
        $f = [IO.File]::Open($keyPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
        try { $f.Write($protected,0,$protected.Length) } finally { $f.Dispose() }
    } finally {
        [Array]::Clear($bytes,0,$bytes.Length)
        $encoded = $null
    }
    Write-Output '签名材料已在本机初始化，只有公钥可以提交。'
} else {
    if ($Action -in @('sign-stable','sign-cli') -and !$ExpectedDigest) { throw '请先核对待签名材料及 SHA-256' }
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($keyPath),$null,$mode)
    try {
        [Convert]::ToBase64String($bytes) | & node scripts/sign.mjs $Action $ExpectedDigest
        if ($LASTEXITCODE -ne 0) { throw '签名失败' }
    } finally { [Array]::Clear($bytes,0,$bytes.Length) }
}
