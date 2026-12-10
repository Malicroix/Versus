# Installe Versus comme Classroom : tache planifiee lancee a l'ouverture de session.
# A executer une fois (clic droit > Executer avec PowerShell, idealement en administrateur pour le pare-feu).
Start-Transcript -Path "C:\FREON\GIT\Versus\install.log" -Force | Out-Null
$script = "C:\FREON\GIT\Versus\scripts\run-versus.ps1"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName "VersusWeb" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null

try {
    if (-not (Get-NetFirewallRule -DisplayName "Versus 3000" -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -DisplayName "Versus 3000" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private | Out-Null
    }
    Write-Host "Pare-feu : port 3000 ouvert sur le reseau prive."
} catch {
    Write-Host "Pare-feu non modifie (relancez en administrateur pour l'acces depuis d'autres appareils)."
}

Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*server.js*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-ScheduledTask -TaskName "VersusWeb"

$ok = $false
for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Seconds 1
    try { Invoke-WebRequest "http://localhost:3000" -UseBasicParsing -TimeoutSec 2 | Out-Null; $ok = $true; break } catch {}
}
if ($ok) {
    Write-Host "Versus est lance : http://localhost:3000" -ForegroundColor Green
    Start-Process "http://localhost:3000"
} else {
    Write-Host "Le serveur ne repond pas. Etat de la tache :" -ForegroundColor Red
    Get-ScheduledTask -TaskName "VersusWeb" | Get-ScheduledTaskInfo | Format-List LastRunTime, LastTaskResult
    $log = "C:\FREON\GIT\Versus\versus.log"
    if (Test-Path $log) { Write-Host "--- versus.log ---"; Get-Content $log -Tail 30 }
}

Write-Host ""
Write-Host "node trouve par l'installateur : $((Get-Command node.exe -ErrorAction SilentlyContinue).Source)"
Stop-Transcript | Out-Null
