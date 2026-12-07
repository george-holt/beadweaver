# Runs INSIDE Windows Sandbox (bw-egej.11): installs VS Code and the packaged .vsix on a clean Windows, opens a folder,
# shows the Beadweaver sidebar and screenshots it, twice: with nothing else installed, then with git, bd and Claude Code.
# Reads C:\bw-stage\config.json, writes C:\bw-stage\out\{log.txt,result.json,*.png}; the host copies them out afterwards.
param([string]$Stage = 'C:\bw-stage')
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue' # the download progress bar makes Invoke-WebRequest many times slower
$out = Join-Path $Stage 'out'
New-Item -ItemType Directory -Force $out | Out-Null
$log = Join-Path $out 'log.txt'
function Log([string]$m) { "$(Get-Date -Format o) $m" | Add-Content -Path $log }
$config = Get-Content (Join-Path $Stage 'config.json') -Raw | ConvertFrom-Json
$results = @()

function Step($steps, [string]$name, [scriptblock]$body) {
  Log "step $name ..."
  try {
    & $body | ForEach-Object { Log "  $_" }
    Log "step $name ok"
    $steps.Add([pscustomobject]@{ name = $name; status = 'ok' })
  } catch {
    Log "step $name FAILED: $($_.Exception.Message)"
    $steps.Add([pscustomobject]@{ name = $name; status = 'failed'; detail = $_.Exception.Message })
  }
}

function Download([string]$url, [string]$file) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Log "  downloading $url"
  Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing -TimeoutSec 600
  Log "  downloaded $((Get-Item $file).Length) bytes"
}

# Runs an installer and waits at most 10 minutes: a hung installer fails its step instead of holding the whole run.
function RunInstaller([string]$file, [string[]]$installerArgs) {
  $p = Start-Process $file -ArgumentList $installerArgs -PassThru
  if (-not $p.WaitForExit(600000)) { $p.Kill(); throw "$file did not finish in 10 minutes" }
}

# The latest release asset of a GitHub repo whose name matches a pattern, downloaded to $file.
function DownloadAsset([string]$repo, [string]$pattern, [string]$file) {
  $rel = Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest" -Headers @{ 'User-Agent' = 'beadweaver-clean-windows' }
  $asset = $rel.assets | Where-Object { $_.name -match $pattern } | Select-Object -First 1
  if (-not $asset) { throw "no asset matching $pattern in $repo" }
  Download $asset.browser_download_url $file
}

function AddToPath([string]$dir) { $env:Path = "$dir;$env:Path" }

function Shot([string]$name) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  [System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save((Join-Path $out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

$codeDir = Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code'
$code = Join-Path $codeDir 'bin\code.cmd'
$codeExe = Join-Path $codeDir 'Code.exe' # launched directly: code.cmd opens a console window that covers the screenshot

# A fresh VS Code opens a first-run welcome ("Sign in to use GitHub Copilot") over everything; it would hide the sidebar and swallow
# the keystrokes below. The settings stay what a clean machine has except for those first-run prompts.
$userDir = Join-Path $env:APPDATA 'Code\User'
New-Item -ItemType Directory -Force $userDir | Out-Null
Set-Content (Join-Path $userDir 'settings.json') (@{
  'workbench.startupEditor' = 'none'
  'workbench.welcomePage.walkthroughs.openOnInstall' = $false
  'chat.disableAIFeatures' = $true
  'telemetry.telemetryLevel' = 'off'
  'update.mode' = 'none'
  'extensions.autoUpdate' = $false
} | ConvertTo-Json)

Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class BwWin { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); }'

foreach ($scenario in $config.scenarios) {
  $steps = New-Object System.Collections.Generic.List[object]
  Log "== scenario $($scenario.id): $($scenario.title)"

  if ($scenario.installTools) {
    Step $steps 'install-git' {
      $f = Join-Path $env:TEMP 'git.exe'
      DownloadAsset 'git-for-windows/git' '^Git-.*-64-bit\.exe$' $f
      RunInstaller $f @('/VERYSILENT', '/NORESTART')
      AddToPath 'C:\Program Files\Git\cmd'
      git --version
    }
    Step $steps 'install-bd' {
      $f = Join-Path $env:TEMP 'bd.zip'
      DownloadAsset 'gastownhall/beads' 'windows_amd64\.zip$' $f
      $dir = 'C:\tools\bd'
      Expand-Archive $f -DestinationPath $dir -Force
      $exe = Get-ChildItem $dir -Recurse -Filter bd.exe | Select-Object -First 1
      if (-not $exe) { throw 'bd.exe not in the archive' }
      AddToPath $exe.DirectoryName
      bd version
    }
    Step $steps 'install-claude' {
      Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression
      AddToPath (Join-Path $env:USERPROFILE '.local\bin')
      claude --version
    }
  }

  if (-not (Test-Path $code)) {
    Step $steps 'install-vscode' {
      $f = Join-Path $env:TEMP 'vscode.exe'
      Download 'https://update.code.visualstudio.com/latest/win32-x64-user/stable' $f
      RunInstaller $f @('/VERYSILENT', '/NORESTART', '/MERGETASKS=!runcode')
      if (-not (Test-Path $code)) { throw "VS Code not at $code" }
    }
  } else {
    $steps.Add([pscustomobject]@{ name = 'install-vscode'; status = 'ok'; detail = 'already installed by an earlier scenario' })
  }

  Step $steps 'install-vsix' {
    & $code --install-extension (Join-Path $Stage $config.vsixFile) --force 2>&1
    if ($LASTEXITCODE -ne 0) { throw "code --install-extension exit $LASTEXITCODE" }
    if (-not ((& $code --list-extensions) -contains $config.extensionId)) { throw "$($config.extensionId) not listed after install" }
  }

  $folder = "C:\work\$($scenario.id)"
  Step $steps 'open-folder' {
    New-Item -ItemType Directory -Force $folder | Out-Null
    Set-Content (Join-Path $folder 'README.md') 'a folder with nothing in it'
    Start-Process $codeExe -ArgumentList '--disable-workspace-trust', "`"$folder`""
    Start-Sleep -Seconds 30
  }

  Step $steps 'show-sidebar' {
    Add-Type -AssemblyName System.Windows.Forms, Microsoft.VisualBasic
    $p = Get-Process Code -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if (-not $p) { throw 'no VS Code window' }
    [BwWin]::ShowWindow($p.MainWindowHandle, 3) | Out-Null # maximize
    [Microsoft.VisualBasic.Interaction]::AppActivate($p.Id) 2>$null
    Start-Sleep -Seconds 2
    1..3 | ForEach-Object { [System.Windows.Forms.SendKeys]::SendWait('{ESC}'); Start-Sleep -Milliseconds 500 } # dismiss any dialog still open
    [System.Windows.Forms.SendKeys]::SendWait('^+p')
    Start-Sleep -Seconds 2
    [System.Windows.Forms.SendKeys]::SendWait('View: Show Beadweaver{ENTER}')
    Start-Sleep -Seconds 10
  }

  Step $steps 'screenshot' {
    Shot "$($scenario.id)-sidebar"
    if (-not (Test-Path (Join-Path $out "$($scenario.id)-sidebar.png"))) { throw 'screenshot not written' }
  }

  Get-Process Code -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 3
  $results += [pscustomobject]@{ id = $scenario.id; steps = $steps }
}

[pscustomobject]@{ finishedAt = (Get-Date -Format o); scenarios = $results } | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $out 'result.json')
Log 'done'
Stop-Computer -Force
