param([string]$Revision = 'origin/main')
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '../..')
$stage = $null
try {
    git fetch origin main
    if ($LASTEXITCODE) { throw 'Cannot fetch main' }
    $sha = git rev-parse --verify --end-of-options "$Revision^{commit}"
    if ($LASTEXITCODE -or $sha -notmatch '^[0-9a-f]{40}$') { throw 'Invalid revision' }
    git merge-base --is-ancestor $sha origin/main
    if ($LASTEXITCODE) { throw 'Revision must belong to main' }
    $stage = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('sector64-release-' + [guid]::NewGuid()))
    $archive = Join-Path $stage.FullName 'source.tar'
    git archive --format=tar "--output=$archive" $sha
    if ($LASTEXITCODE) { throw 'Cannot archive release' }
    tar -xf $archive -C $stage.FullName
    if ($LASTEXITCODE) { throw 'Cannot unpack release' }
    Push-Location $stage.FullName
    try {
        node --test tests/bot.test.mjs
        if ($LASTEXITCODE) { throw 'Release tests failed' }
    } finally { Pop-Location }
    $stamp = [DateTime]::UtcNow.ToString("yyyyMMdd'T'HHmmssfff'Z'")
    git push origin "${sha}:refs/tags/selectel-release/$stamp"
    if ($LASTEXITCODE) { throw 'Could not publish release tag' }
    Write-Output "Requested $sha ($stamp)"
} finally {
    if ($stage) {
        $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
        if ($stage.Parent.FullName -eq $tempRoot -and $stage.Name -match '^sector64-release-[0-9a-f-]{36}$') {
            Remove-Item -LiteralPath $stage.FullName -Recurse -Force
        }
    }
    Pop-Location
}
