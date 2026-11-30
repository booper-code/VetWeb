param([ValidateSet('windows', 'linux')][string]$AdoptExisting)

$ErrorActionPreference = 'Stop'
$arguments = @()
if ($AdoptExisting) {
    $arguments += '--adopt-existing', $AdoptExisting
}

node (Join-Path $PSScriptRoot 'switch-os.mjs') windows @arguments
exit $LASTEXITCODE
