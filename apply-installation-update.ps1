$src = Join-Path $PSScriptRoot "release\win-unpacked\resources\app.asar"
$dst = Join-Path $env:ProgramFiles "Anubis Player\resources\app.asar"

if (-not (Test-Path -LiteralPath $src)) {
    throw "Update package not found: $src. Build the app first with npm run pack."
}
if (-not (Test-Path -LiteralPath (Split-Path -Parent $dst))) {
    throw "Anubis Player is not installed in the default Program Files location: $(Split-Path -Parent $dst)"
}

try {
    Copy-Item -LiteralPath $src -Destination $dst -Force -ErrorAction Stop
    Write-Host "Anubis Player updated successfully." -ForegroundColor Green
} catch {
    Write-Error "Could not update Anubis Player. Close the app and run this script as Administrator. $($_.Exception.Message)"
    exit 1
}
