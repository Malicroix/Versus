Write-Host "Redemarrage de Versus..."
Get-CimInstance Win32_Process | Where-Object {
    ($_.Name -eq "powershell.exe" -and $_.CommandLine -like "*run-versus.ps1*") -or
    ($_.Name -eq "node.exe" -and $_.CommandLine -like "*server.js*")
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 1
Start-ScheduledTask -TaskName "VersusWeb"
Start-Sleep -Seconds 3
Start-Process "http://localhost:3000"
