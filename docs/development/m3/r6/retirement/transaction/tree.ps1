param([string]$Name)

$ErrorActionPreference = 'Stop'

function Fail($m, $c) {
  [Console]::Error.WriteLine($m)
  exit $c
}

$base = 'C:\Users\Administrator\AppData\Local\Temp'

try {
  if ([string]::IsNullOrEmpty($Name) -or -not ($Name -cmatch '^fams-r6-[0-9a-f]{8}\z')) { Fail 'bad name' 2 }

  $root = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($base, $Name))
  if ([System.IO.Path]::GetDirectoryName($root) -cne $base) { Fail 'bad root' 2 }
  if (-not [System.IO.Directory]::Exists($root)) { Fail 'no root' 1 }

  $rp = [System.IO.FileAttributes]::ReparsePoint
  if (([System.IO.File]::GetAttributes($root) -band $rp) -ne 0) { Fail 'reparse root' 1 }

  $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $want = @('S-1-5-18', 'S-1-5-32-544', $me)
  $sidT = [System.Security.Principal.SecurityIdentifier]
  $ff = [int][System.Security.AccessControl.FileSystemRights]::FullControl
  $allow = [System.Security.AccessControl.AccessControlType]::Allow
  $dInh = [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
  $nInh = [System.Security.AccessControl.InheritanceFlags]::None
  $nProp = [System.Security.AccessControl.PropagationFlags]::None

  function Check($p, $isDir, $isRoot) {
    if ($isDir) { $a = (New-Object System.IO.DirectoryInfo $p).GetAccessControl() }
    else { $a = (New-Object System.IO.FileInfo $p).GetAccessControl() }

    if ($a.GetOwner($sidT).Value -cne $me) { Fail "owner $p" 1 }
    if ($a.AreAccessRulesProtected -ne $isRoot) { Fail "inherit $p" 1 }

    $r = $a.GetAccessRules($true, $true, $sidT)
    if ($r.Count -ne 3) { Fail "rules $p" 1 }

    $inh = $nInh
    if ($isDir) { $inh = $dInh }
    $seen = @{}
    foreach ($x in $r) {
      if ($x.IsInherited -ne (-not $isRoot)) { Fail "inherited $p" 1 }
      if ($x.AccessControlType -ne $allow) { Fail "type $p" 1 }
      if ([int]$x.FileSystemRights -ne $ff) { Fail "rights $p" 1 }
      if ($x.InheritanceFlags -ne $inh) { Fail "flags $p" 1 }
      if ($x.PropagationFlags -ne $nProp) { Fail "prop $p" 1 }
      $s = $x.IdentityReference.Value
      if ($want -cnotcontains $s) { Fail "sid $p" 1 }
      if ($seen.ContainsKey($s)) { Fail "dup $p" 1 }
      $seen[$s] = 1
    }
    if ($seen.Count -ne 3) { Fail "sidset $p" 1 }
  }

  Check $root $true $true
  $dirs = 1
  $files = 0
  $stack = New-Object 'System.Collections.Generic.Stack[string]'
  $stack.Push($root)

  while ($stack.Count -gt 0) {
    $d = $stack.Pop()
    $kids = (New-Object System.IO.DirectoryInfo $d).GetFileSystemInfos()
    foreach ($k in $kids) {
      $fp = $k.FullName
      if (($k.Attributes -band $rp) -ne 0) { Fail "reparse $fp" 1 }
      if ($k -is [System.IO.DirectoryInfo]) {
        Check $fp $true $false
        $dirs++
        $stack.Push($fp)
      } else {
        Check $fp $false $false
        $files++
      }
    }
  }

  Write-Output ('{"files":' + $files + ',"dirs":' + $dirs + '}')
  exit 0
} catch {
  Fail $_.Exception.Message 1
}
