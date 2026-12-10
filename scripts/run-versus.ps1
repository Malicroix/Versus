$env:PORT = "3000"
$root = "C:\FREON\GIT\Versus"
$log = Join-Path $root "versus.log"
Set-Location $root

function Log($m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $m" | Out-File -FilePath $log -Append -Encoding utf8 }

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) {
    foreach ($p in @("C:\Program Files\nodejs\node.exe", "C:\Program Files (x86)\nodejs\node.exe", "$env:LOCALAPPDATA\Programs\nodejs\node.exe", "$env:APPDATA\nvm\current\node.exe", "C:\nvm4w\nodejs\node.exe")) {
        if (Test-Path $p) { $node = $p; break }
    }
}
Log "Demarrage - utilisateur: $env:USERNAME - node: $node"
if (-not $node -or -not (Test-Path $node)) { Log "ERREUR : node.exe introuvable. Installez Node.js (https://nodejs.org)."; exit 1 }

# Relance le serveur s'il s'arrete
while ($true) {
    & $node --watch-path=server.js "server.js" *>> $log
    Log "Le serveur s'est arrete (code $LASTEXITCODE), relance dans 5 s"
    Start-Sleep -Seconds 5
}
