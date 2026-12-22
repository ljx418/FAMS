# Entry for a single, separate Windows capability check. Caller holds FAMS .serial.
[CmdletBinding()]
param([ValidateSet('Check','Load','Neutral','CheckDraft','Draft','CheckSix','Six')][string]$Mode='Check')
$six=$Mode -in @('CheckSix','Six')
$draft=$six -or ($Mode -in @('CheckDraft','Draft'))
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$root = (Get-Location).ProviderPath
$bin = Join-Path $env:LOCALAPPDATA "Programs\Ollama\lib\ollama"
$exe = Join-Path $bin "llama-server.exe"
$cuda = Join-Path $bin "cuda_v12"
$node = Join-Path $env:ProgramFiles "nodejs\node.exe"
$store = Join-Path $env:USERPROFILE ".ollama\models"
$manifest = Join-Path $store "manifests\registry.ollama.ai\library\gemma4\26b"
$port = 11593
$label = 'PRECHECK'
$child = $null
$provider = $null
$report = $null
$failure = $null
$weight = $null
$baseline = $null
$owned = $false
$client = $null
$diagnostic=[ordered]@{line=0;health=0;samples=0;ramProbes=0;lowRam=0;minRam=0;minCommit=0;minGpu=0;exit=$null;reason='none'}

function Check([bool]$ok) {
  if (!$ok) {
    $diagnostic.line=(Get-PSCallStack)[1].ScriptLineNumber
    throw 'CHECK_FAILED'
  }
}
function Check-Physical {
  $free=[int][math]::Floor($memory.AvailablePhysicalMemory/1MB)
  $diagnostic.ramProbes++
  if ($diagnostic.ramProbes -eq 1 -or $free -lt $diagnostic.lowRam) { $diagnostic.lowRam=$free }
  if ($free -lt 5120) { $diagnostic.reason='low_ram'; throw 'LOW_RAM' }
}
function Wait-Protected($proc) {
  for ($tick=0; $tick -lt 15; $tick++) {
    Check-Physical
    if ($proc.WaitForExit(100)) { return $true }
  }
  return $false
}
function Dumps {
  $path=Join-Path $env:LOCALAPPDATA 'CrashDumps'
  if (!(Test-Path -LiteralPath $path)) { return 'none' }
  return (@(Get-ChildItem -LiteralPath $path -File -Filter *.dmp |
    Sort-Object Name | ForEach-Object { $_.Name + ':' + $_.Length + ':' + $_.LastWriteTimeUtc.Ticks }) -join '|')
}
function Listeners([int]$number) {
  @(Get-NetTCPConnection -State Listen | Where-Object LocalPort -eq $number)
}
function Metrics {
  $os=Get-CimInstance Win32_OperatingSystem
  $commit=Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory
  $gpu=@(& "$env:SystemRoot\System32\nvidia-smi.exe" --query-gpu=memory.free,utilization.gpu --format=csv,noheader,nounits)
  Check ($LASTEXITCODE -eq 0 -and $gpu.Count -eq 1 -and $gpu[0] -match '^\s*\d+,\s*\d+\s*$')
  $parts=$gpu[0].Split(',')
  return [ordered]@{ram=[int][math]::Floor($os.FreePhysicalMemory/1024)
    commit=[int][math]::Floor(($commit.CommitLimit-$commit.CommittedBytes)/1MB)
    disk=[int][math]::Floor((Get-PSDrive C).Free/1GB)
    gpu=[int]$parts[0]; busy=[int]$parts[1]}
}
function Start-Private($file,$arguments,$vars) {
  $si=New-Object System.Diagnostics.ProcessStartInfo
  $si.FileName=$file
  $si.WorkingDirectory=$root
  $si.Arguments=$arguments
  $si.UseShellExecute=$false
  $si.CreateNoWindow=$true
  $si.RedirectStandardOutput=$true
  $si.RedirectStandardError=$true
  $si.EnvironmentVariables.Clear()
  $si.EnvironmentVariables["SystemRoot"]=$env:SystemRoot
  foreach($key in $vars.Keys){$si.EnvironmentVariables[$key]=$vars[$key]}
  return [Diagnostics.Process]::Start($si)
}
function Retire($proc) {
  if ($null -eq $proc) { return }
  if (!$proc.HasExited) { $proc.Kill() }
  Check ($proc.WaitForExit(4000) -and $proc.HasExited)
  $proc.Dispose()
}
function Check-Running {
  Check-Physical
  Check ($null -ne $provider -and !$provider.HasExited)
  $rows=@(Listeners $port)
  Check ($rows.Count -eq 1 -and $rows[0].LocalAddress -eq '127.0.0.1' -and $rows[0].OwningProcess -eq $provider.Id)
  $m=Metrics
  $diagnostic.samples++
  foreach($k in @('Ram','Commit','Gpu')) {
    if($diagnostic.samples -eq 1 -or $m[$k] -lt $diagnostic["min$k"]){$diagnostic["min$k"]=$m[$k]}
  }
  Check ($m.ram -ge 3072)
  Check ($m.commit -ge 8192)
  Check ($m.disk -ge 20)
  Check ($m.gpu -ge 1024)
  Check ($baseline -ceq (Dumps))
}
try {
  Check ($PSVersionTable.PSVersion.Major -ge 5 -and $env:OS -eq 'Windows_NT')
  Check ((Join-Path $root 'docs\development\m3\r6\e48\regression\position') -eq $PSScriptRoot)
  $baseline=Dumps
  $label='INSTALLATION'
  Check ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -eq '6282245909F84C746E92F9A69038E90F93F447EA8247E153EC9058203AB839B7')
  Check ((Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash -eq '5571076F3D70050487B26B341705799E0AB29B808164F90D20D4CF84F699D251')
  $catalog=Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
  foreach($item in @($catalog.config)+@($catalog.layers)){
    Check ($item.digest -cmatch '^sha256:[a-f0-9]{64}$')
    $f=Get-Item -LiteralPath (Join-Path $store ('blobs\'+$item.digest.Replace(':','-')))
    Check ($f.Length -eq $item.size -and !($f.Attributes -band [IO.FileAttributes]::ReparsePoint))
    if ($item.mediaType -eq 'application/vnd.ollama.image.model'){ $weight=$f }
  }
  Check ($weight.Length -eq 17987569344)
  $label='EXCLUSIVE_DEVICE'
  $before=Metrics
  Check ($before.ram -ge 8192 -and $before.commit -ge 24576 -and $before.disk -ge 20 -and $before.busy -lt 50)
  Check ($before.gpu -ge [math]::Ceiling($weight.Length/1MB)+3072)
  Check (@(Listeners $port).Count -eq 0)
  $existing=@(Listeners 11592)
  Add-Type -AssemblyName System.Net.Http
  $handler=New-Object System.Net.Http.HttpClientHandler
  $handler.AllowAutoRedirect=$false
  $handler.UseProxy=$false
  $client=New-Object System.Net.Http.HttpClient($handler)
  $client.Timeout=[TimeSpan]::FromSeconds(3)
  if($existing.Count -gt 0){
    Check ($existing.Count -eq 1 -and $existing[0].LocalAddress -eq '127.0.0.1')
    Check ((Get-Process -Id $existing[0].OwningProcess).Path -eq (Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'))
    $active=$client.GetStringAsync("http://127.0.0.1:11592/api/ps").GetAwaiter().GetResult() | ConvertFrom-Json
    Check ($null -ne $active.models -and @($active.models).Count -eq 0)
  }
  $label='DEVICE_CHECK'
  $vars=@{ PATH="$cuda;$bin;$env:SystemRoot\System32"; GGML_BACKEND_PATH=(Join-Path $cuda 'ggml-cuda.dll'); CUDA_CACHE_DISABLE='1' }
  $child=Start-Private $exe '--offline --list-devices' $vars
  Check ($child.WaitForExit(5000) -and $child.ExitCode -eq 0)
  Check (($child.StandardOutput.ReadToEnd()+$child.StandardError.ReadToEnd()) -match 'CUDA0: NVIDIA GeForce RTX 4090')
  Retire $child
  $child=$null
  $probe=Join-Path $PSScriptRoot 'local-summary-check.mjs'
  $nodeArgs='--max-old-space-size=128 --permission'
  foreach ($name in @($probe,(Join-Path $PSScriptRoot 'local-summary.mjs'),(Join-Path $PSScriptRoot 'native-chat.mjs'),
      (Join-Path $PSScriptRoot 'draft-format.mjs'),(Join-Path $PSScriptRoot 'draft-sample.mjs'),
      (Join-Path $PSScriptRoot 'draft-contract.mjs'),(Join-Path $PSScriptRoot 'draft-capacity.mjs'),
      (Join-Path $PSScriptRoot 'reference-shape.mjs'),
      "$root\backend\dist\services\review\dailyReviewSynthesisService.js","$root\backend\dist\config\llmConfig.js","$root\backend\node_modules")){
    $nodeArgs+=' --allow-fs-read="'+$name+'"'
  }
  $nodeArgs+=' "'+$probe+'"'
  $label='CONTROL'
  $controlArg=if ($six) {' --check-six'} elseif ($draft) {' --check-draft'} else {' --check'}
  $child=Start-Private $node ($nodeArgs+$controlArg) @{}
  Check ($child.WaitForExit(12000) -and $child.ExitCode -eq 0)
  $control=$child.StandardOutput.ReadToEnd() | ConvertFrom-Json
  Check ($control.ok -eq $true -and $control.providerCalls -eq 0 -and $control.httpStatus -eq 400)
  Retire $child
  $child=$null
  $label='CONTROL_COMPLETE'
  $report=$control
  if($Mode -notin @('Check','CheckDraft','CheckSix')){
    $label='OWNED_LOADING'
    $random=[byte[]]::new(32)
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
    try {$rng.GetBytes($random)} finally {$rng.Dispose()}
    $token=([BitConverter]::ToString($random)).Replace('-','').ToLowerInvariant()
    $vars['LLAMA_API_KEY']=$token
    # Avoid staging the entire GGUF into the Windows file mapping before GPU upload.
    Add-Type -AssemblyName Microsoft.VisualBasic
    $memory=New-Object Microsoft.VisualBasic.Devices.ComputerInfo
    Check-Physical
    Check ($diagnostic.lowRam -ge 10240)
    $options='--offline --host 127.0.0.1 --port 11593 --alias gemma4:26b --no-ui --no-slots --no-mmproj --no-cache-prompt --cache-ram 0 --no-warmup --no-context-shift --reasoning off --log-verbosity 2 --threads-http 2 -t 2 -tb 2 -c 4096 -np 1 -b 256 -ub 128 -n 512 --load-mode none --device CUDA0 -ngl all --fit off'
    if ($six) { $options=$options.Replace(' -n 512 ', ' -n 1024 ') }
    Check (@(Listeners $port).Count -eq 0 -and $baseline -ceq (Dumps))
    $provider=Start-Private $exe ($options+' -m "'+$weight.FullName+'"') $vars
    $owned=$true
    $stdout=$provider.StandardOutput.ReadToEndAsync()
    $stderr=$provider.StandardError.ReadToEndAsync()
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $client.DefaultRequestHeaders.Authorization=New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer',$token)
    $ready=$false
    do {
      if($provider.HasExited){$label='LOADER_EXIT';throw 'STOP'}
      $rows=@(Listeners $port)
      if ($rows.Count -gt 0) {
        Check-Running
        $response=$client.GetAsync("http://127.0.0.1:11593/health").GetAwaiter().GetResult()
        try {
          $diagnostic.health=[int]$response.StatusCode
          Check ([int]$response.StatusCode -in @(200,503))
          if ([int]$response.StatusCode -eq 200) {
            $ready=($response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json).status -eq 'ok'
          }
        } finally { $response.Dispose() }
      } else { Check ($baseline -ceq (Dumps)) }
      if(!$ready){Check (!(Wait-Protected $provider))}
    } while (!$ready -and $clock.Elapsed.TotalSeconds -lt 75)
    Check ($ready -and $clock.Elapsed.TotalSeconds -lt 80)
    $loadMs=$clock.ElapsedMilliseconds
    $label='PROVIDER_IDENTITY'
    Check-Running
    $actual=$client.GetStringAsync("http://127.0.0.1:11593/v1/models").GetAwaiter().GetResult() | ConvertFrom-Json
    Check (@($actual.data).Count -eq 1 -and $actual.data[0].id -ceq 'gemma4:26b')
    if ($Mode -eq 'Load'){
      $label='LOADED_WITHOUT_INFERENCE'
      $report=[ordered]@{mode='load-only';providerCalls=0;loadMs=$loadMs}
    } else {
    $label='INFERENCE'
    $inferArg=if ($six) {' --six-once'} elseif ($draft) {' --draft-once'} else {' --native-once'}
    $child=Start-Private $node ($nodeArgs+$inferArg) @{FAMS_PROBE_LOCAL_TOKEN=$token}
    $clock.Restart()
    while (!(Wait-Protected $child)) {
      Check-Running
      Check ($clock.Elapsed.TotalSeconds -lt 100)
    }
    $result=$child.StandardOutput.ReadToEnd() | ConvertFrom-Json
    if($child.ExitCode -ne 0 -or $result.ok -ne $true) {
      if ($result.code -cmatch '^[A-Z][A-Z0-9_]{1,63}$') { $label=$result.code }
      throw 'NO_INFERENCE'
    }
    Check ($result.providerCalls -eq 1 -and $result.requestCount -eq 1 -and $result.actualWorkflow -eq $false)
    Check ($result.contentHash -cmatch '^[a-f0-9]{64}$' -and $result.elapsedMs -gt 0)
    Check-Running
    $expected=if ($six) {'synthetic-six'} elseif ($draft) {'synthetic-draft'} else {'neutral-only'}
    Check ($result.mode -ceq $expected)
    $label='INFERENCE_COMPLETE'
    $report=[ordered]@{mode=$expected;providerCalls=1;loadMs=$loadMs;inferenceMs=$result.elapsedMs;digest=$result.contentHash;workflow=$false}
    if ($draft) { $report.tokens=$result.tokens }
    }
  }
} catch {
  $failure=$label
  if ($diagnostic.line -eq 0) { $diagnostic.line=$_.InvocationInfo.ScriptLineNumber }
  if ($owned -and $provider.HasExited) {
    $diagnostic.exit=$provider.ExitCode
    if ($null -ne $stderr -and $stderr.IsCompleted) {
      $text=$stderr.Result
      foreach($kind in @('out of memory','allocat(e|ion)','unsupported','not found','failed to load model','invalid argument','bind failed','GGUF','CUDA','error')){
        if ($text -match $kind){$diagnostic.reason=$kind;break}
      }
    }
  }
} finally {
  if ($null -ne $client){$client.Dispose()}
  try { Retire $child } catch { $failure='CHILD_RELEASE' }
  try { Retire $provider } catch { $failure='PROVIDER_RELEASE' }
}
$released=$false
try {
  $released= !$owned -or (@(Listeners $port).Count -eq 0)
  Check ($released -and $baseline -ceq (Dumps))
  $after=Metrics
  Check ($after.gpu -ge 3072 -and $after.ram -ge 3072)
} catch { $released=$false }
if ($null -ne $failure -or !$released) {
  [ordered]@{ok=$false;stage=$label;failure=$failure;diagnostic=$diagnostic;released=$released} | ConvertTo-Json -Depth 4 -Compress
  exit 1
}
[ordered]@{ok=$true;result=$report;before=$before;after=$after;diagnostic=$diagnostic;released=$released} | ConvertTo-Json -Depth 4 -Compress
