# Puts the script in CS2's cfg folder. If a compiled copy that matches execperience.vjs lies next to this file,
# it is simply copied (no Workshop Tools needed). Otherwise it is compiled with Valve's own compiler, and the
# compiled copy is kept here, so other PCs don't need the tools.
# It only adds two files there: execperience.vjs_c and execperience.cfg. Delete them to uninstall.
#   install.bat                      finds CS2 by itself
#   install.bat -Cs2 "D:\...\Counter-Strike Global Offensive"
param([string]$Cs2 = "")
$ErrorActionPreference = "Stop"
$name = "execperience"

function Find-Cs2 {
    $steam = (Get-ItemProperty -Path "HKCU:\Software\Valve\Steam" -ErrorAction SilentlyContinue).SteamPath
    if (-not $steam) { return "" }
    $folders = @($steam)
    $list = Join-Path $steam "steamapps\libraryfolders.vdf"
    if (Test-Path -LiteralPath $list) {
        foreach ($line in Get-Content -LiteralPath $list -Encoding UTF8) {
            if ($line -match '"path"\s+"(.+)"') { $folders += $Matches[1].Replace('\\', '\') }
        }
    }
    foreach ($f in $folders) {
        $p = Join-Path $f "steamapps\common\Counter-Strike Global Offensive"
        if (Test-Path -LiteralPath (Join-Path $p "game\csgo\cfg")) { return $p }
    }
    return ""
}

try {
    if (-not $Cs2) { $Cs2 = Find-Cs2 }
    if (-not $Cs2) { throw "Can't find CS2. Run: install.bat -Cs2 ""X:\path\to\Counter-Strike Global Offensive""" }
    Write-Host "CS2: $Cs2"

    $cfg = Join-Path $Cs2 "game\csgo\cfg"
    $ready = Join-Path $PSScriptRoot "$name.vjs_c"
    $stamp = "$ready.sha256"
    $hash = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot "$name.vjs") -Algorithm SHA256).Hash
    $usable = (Test-Path -LiteralPath $ready) -and (Test-Path -LiteralPath $stamp) -and ((Get-Content -LiteralPath $stamp -TotalCount 1).Trim() -eq $hash)

    if ($usable) {
        Write-Host "Using the compiled copy."
    }
    else {
        $compiler = Join-Path $Cs2 "game\bin\win64\resourcecompiler.exe"
        if (-not (Test-Path -LiteralPath $compiler)) {
            throw "The Workshop Tools are missing. Steam > Counter-Strike 2 > Properties > DLC > tick the Workshop Tools, wait for the download, run this again."
        }

        $rel = "csgo_addons\cs_script_demo\maps\scripts"
        $content = Join-Path $Cs2 "content\$rel"
        $source = Join-Path $content "$name.vjs"
        $compiled = Join-Path $Cs2 "game\$rel\$name.vjs_c"

        New-Item -ItemType Directory -Force -Path $content | Out-Null
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot "$name.vjs") -Destination $source -Force
        if (Test-Path -LiteralPath $compiled) { Remove-Item -LiteralPath $compiled -Force }

        Write-Host "Compiling..."
        $ErrorActionPreference = "Continue"   # the compiler writes harmless notes to stderr
        $log = & $compiler -f -i $source 2>&1 | Out-String
        $ErrorActionPreference = "Stop"
        if (-not (Test-Path -LiteralPath $compiled)) { Write-Host $log; throw "Compiling failed. Copy the text above and open an issue with it." }

        Copy-Item -LiteralPath $compiled -Destination $ready -Force
        Set-Content -LiteralPath $stamp -Value $hash -Encoding ASCII
    }

    Copy-Item -LiteralPath $ready -Destination $cfg -Force
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "execperience.cfg") -Destination $cfg -Force

    Write-Host ""
    Write-Host "Installed." -ForegroundColor Green
    if (Get-Process -Name "cs2" -ErrorAction SilentlyContinue) { Write-Host "CS2 is running: restart it, or it keeps using the old version." -ForegroundColor Yellow }
    Write-Host "1. Start CS2, then an offline match with bots (Competitive) on Mirage, Ancient or Dust2."
    Write-Host "2. When the first round is live, open the console and type:  exec execperience"
    Write-Host "3. In chat, the first time:  !selftest     then:  !a_exec"
}
catch {
    Write-Host ""
    Write-Host "NOT INSTALLED: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
