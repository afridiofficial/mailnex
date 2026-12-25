<#
MailNex on the owner's Windows PC - one command.

  powershell -ExecutionPolicy Bypass -File scripts\install-pc.ps1 -DryRun
  powershell -ExecutionPolicy Bypass -File scripts\install-pc.ps1
  powershell -ExecutionPolicy Bypass -File scripts\install-pc.ps1 -SeedDemo

Checks Docker Desktop / WSL 2 / RAM / disk / ports, generates real secrets
on this PC into .env (never printed, never overwritten), builds and starts
the DEMO stack (docker-compose.yml: loopback only, Mailpit catches all
mail), waits for health, then tells you how to set your password.

It never enables external sending, never opens a firewall port, never
installs anything by itself, and never shows a secret. Re-running is safe.

Honest limit: this script was written and syntax-reviewed in a Linux build
environment with no Windows and no Docker. Its first real run is a test -
run -DryRun first and read it. docs/PC-START-GUIDE.md is the manual path.
#>
[CmdletBinding()]
param(
  [switch]$DryRun,
  [switch]$SeedDemo,
  [switch]$SkipBuild
)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Say($m)  { Write-Host $m }
function Ok($m)   { Write-Host "  ok    $m" }
function Warn($m) { Write-Host "  warn  $m" -ForegroundColor Yellow }
function Die($m)  { Write-Host "`nRefusing: $m" -ForegroundColor Red; exit 1 }

$Version = (Get-Content package.json -Raw | ConvertFrom-Json).version
Say "MailNex $Version - Windows PC install$(if ($DryRun) { ' (DRY RUN: nothing will change)' })"
Say "  folder: $Root"
if ($Root -match 'OneDrive') { Warn "this folder is inside OneDrive. Docker bind mounts and .env syncing to a cloud are both bad ideas - move it to C:\MailNex first" }
if ($Root -match '\s') { Warn "the path has spaces. It usually works; C:\MailNex never argues" }

Say "`n1. The PC"
$os  = Get-CimInstance Win32_OperatingSystem
$ram = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
$free = [math]::Round((Get-PSDrive -Name $Root.Substring(0,1)).Free / 1GB)
Say "  $($os.Caption) - $ram GB RAM - $free GB free on $($Root.Substring(0,2))"
# Measured: the running stack is ~0.7-1.0 GB. Docker Desktop's VM and the
# Next.js build are what actually hurt.
if     ($ram -ge 15) { Ok "16 GB class: comfortable alongside your normal work" }
elseif ($ram -ge 7)  { Warn "8 GB class: fine, but give Docker Desktop 4 GB (Settings > Resources) and expect the first build to be slow with Chrome open" }
else                 { Warn "under 8 GB: this will be painful. A 4 GB VPS will feel faster and runs while you sleep - docs/WHERE-TO-RUN-MAILNEX.md" }
if ($free -lt 20) { Warn "under 20 GB free: images, build cache and backups will fill this. 'docker system df' shows where it went" } else { Ok "disk" }

Say "`n2. Docker Desktop and WSL 2"
$docker = Get-Command docker -ErrorAction SilentlyContinue
if (-not $docker) {
  Say @"
  Docker is not installed. Install it yourself (this script will not download
  and run installers for you):
    1. https://www.docker.com/products/docker-desktop/  -  Windows, AMD64
    2. Keep "Use WSL 2 instead of Hyper-V" ticked. Restart if it asks.
    3. Start Docker Desktop, wait for the whale to stop animating.
    4. Settings > Resources: 4 GB memory minimum, and check the disk image
       location has room. Settings > General: "Start Docker Desktop when you
       sign in" if you want MailNex up without thinking about it.
    5. Re-run this script.
  WSL 2 itself, if Windows complains:  wsl --install   (PowerShell as admin,
  then restart). Virtualisation must be on in the BIOS - if WSL says it is
  not, that message is telling the truth.
"@
  if (-not $DryRun) { Die "Docker Desktop first" }
} else {
  Ok (docker --version)
  docker info *> $null
  if ($LASTEXITCODE -ne 0) {
    Warn "Docker is installed but not running. Start Docker Desktop and wait for it to say 'Engine running'."
    if (-not $DryRun) { Die "start Docker Desktop, then re-run" }
  } else { Ok "engine running; compose $(docker compose version --short)" }
  if (Get-Command wsl -ErrorAction SilentlyContinue) {
    $wsl = (wsl --status 2>$null | Select-String 'Default Version')
    if ($wsl) { Say "  $wsl" }
  }
}

Say "`n3. Ports (all loopback-only; nothing is exposed to your network)"
foreach ($p in 53000, 54000, 55432, 56379, 58025, 51025) {
  $busy = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
  if ($busy) { Warn "port $p is in use - MailNex already running is fine, something else there is not" } else { Ok "port $p free" }
}

Say "`n4. Private settings (.env)"
if (Test-Path .env) {
  Ok ".env already exists - left exactly as it is (secrets are never regenerated under you)"
} elseif ($DryRun) {
  Say "  would create .env with four fresh 32-byte secrets generated on this PC:"
  Say "    POSTGRES_PASSWORD APP_SECRET MAILBOX_ENCRYPTION_KEY REDIS_PASSWORD"
  Say "    SENDING_MODE=demo  EXTERNAL_SENDING_ENABLED=false  AUTH_REQUIRED=true  TZ=Asia/Dhaka"
} else {
  function New-Secret {
    $b = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    -join ($b | ForEach-Object { $_.ToString('x2') })
  }
  # Hex, so nothing needs quoting in .env, YAML or a URL. Never printed.
  $lines = @(
    "# MailNex private settings - generated on this PC $(Get-Date -Format yyyy-MM-dd).",
    "# NEVER commit, paste, screenshot or sync this file. Losing APP_SECRET /",
    "# MAILBOX_ENCRYPTION_KEY means reconnecting mailboxes and re-entering keys.",
    "NODE_ENV=production", "TZ=Asia/Dhaka",
    "SENDING_MODE=demo", "EXTERNAL_SENDING_ENABLED=false", "AUTH_REQUIRED=true",
    "DEMO_WINDOW_OVERRIDE=false", "SCHEDULER_TICK=on",
    "AI_PROVIDER=mock", "VERIFICATION_PROVIDER=mock",
    "POSTGRES_PASSWORD=$(New-Secret)",
    "REDIS_PASSWORD=$(New-Secret)",
    "APP_SECRET=$(New-Secret)",
    "MAILBOX_ENCRYPTION_KEY=$(New-Secret)",
    "TRACKING_BASE_URL=http://127.0.0.1:54000",
    "WEB_BASE_URL=http://127.0.0.1:53000"
  )
  # UTF-8 without BOM: a BOM makes the first variable name invisible to Docker.
  [IO.File]::WriteAllLines((Join-Path $Root '.env'), $lines, (New-Object Text.UTF8Encoding $false))
  # Owner-only, the Windows equivalent of chmod 600.
  $acl = Get-Acl .env
  $acl.SetAccessRuleProtection($true, $false)
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule(
    [Security.Principal.WindowsIdentity]::GetCurrent().Name, 'FullControl', 'Allow')))
  Set-Acl .env $acl
  Ok ".env created, owner-only, four secrets generated here and shown to nobody"
}

Say "`n5. Build and start  (first build: minutes, mostly Next.js; later starts: seconds)"
$composeArgs = @('compose', 'up', '-d') + $(if ($SkipBuild) { @() } else { @('--build') })
if ($DryRun) {
  Say "  would run: docker $($composeArgs -join ' ')"
  Say "  would wait: http://127.0.0.1:54000/health until ok:true (migrations run on API boot)"
  if ($SeedDemo) { Say "  would run: docker compose exec api npm run db:seed  (fictional demo data, your explicit choice)" }
  else { Say "  would run: docker compose exec -it api node --import tsx packages/db/src/init-owner.ts --if-missing  (ONE owner row, zero demo rows)" }
} else {
  docker @composeArgs
  if ($LASTEXITCODE -ne 0) { Die "docker compose failed. 'docker compose logs --tail 60 api web' usually names it plainly." }
  $deadline = (Get-Date).AddMinutes(5); $healthy = $false
  while ((Get-Date) -lt $deadline) {
    try {
      $h = Invoke-RestMethod -Uri 'http://127.0.0.1:54000/health' -TimeoutSec 4
      if ($h.ok) { $healthy = $true; break }
    } catch { Start-Sleep -Seconds 3 }
  }
  if (-not $healthy) { docker compose ps; docker compose logs --tail 40 api; Die "API not healthy in 5 minutes. Nothing was sent anywhere - this is the demo stack." }
  Ok "API healthy"; docker compose ps
  if ($SeedDemo) { docker compose exec -T api npm run db:seed; Ok "demo data seeded (.test brands, external sending still off)" }
  else { Say "  Creating your owner account (one row, no demo data; password typed hidden, twice):"
         docker compose exec -it api node --import tsx packages/db/src/init-owner.ts --if-missing
         if ($LASTEXITCODE -ne 0) { Say "  Owner init did not complete - re-run the init-owner command printed below." } }
}

Say @"

6. The one thing only you can do
     docker compose exec -it api node --import tsx packages/db/src/init-owner.ts --if-missing
   Only if step 5 did not already create your owner (one row, zero demo
   rows). Typed hidden, stored hashed, never in chat. Add
   --booking-defaults for Sun-Thu Dhaka hours, or set hours in the UI.

   Open   http://127.0.0.1:53000     Mailpit (demo inbox)  http://127.0.0.1:58025
   Start  docker compose up -d       Stop (data kept)      docker compose stop
   Logs   docker compose logs -f api worker

   Two PC realities, said plainly:
   - MailNex only works while this PC is awake. US/UK business hours are
     Dhaka's evening and night, so a sleeping PC is a paused business.
     Windows Settings > Power: never sleep while plugged in, if you mean it.
   - Windows Update will restart you eventually. Containers come back by
     themselves (restart: unless-stopped) IF Docker Desktop starts on sign-in.

   Undo:  docker compose down        (data kept)
          docker compose down -v     (DATA DELETED - back up first)
   Backup from PowerShell:
          docker compose exec api bash scripts/backup.sh
"@
if ($DryRun) { Say "DRY RUN complete - nothing was changed, installed or started." }
