param([string]$Check)
$ErrorActionPreference = 'Stop'
$base = 'C:\Users\Administrator\AppData\Local\Temp'
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User
$allowed = @($me.Value,'S-1-5-18','S-1-5-32-544')
if ($Check) {
  if ($Check -notmatch '^fams-r6-[a-z0-9]{8}(\\(a\.src|b\.link|c\.rep))?$') { throw 'invalid test path' }
  $item = Get-Item -LiteralPath (Join-Path $base $Check)
} else {
  $acl = New-Object Security.AccessControl.DirectorySecurity
  $acl.SetAccessRuleProtection($true,$false)
  $acl.SetOwner($me)
  foreach ($sid in $allowed) {
    $id = [Security.Principal.SecurityIdentifier]::new($sid)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
      $id,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
  }
  $name = 'fams-r6-' + [guid]::NewGuid().ToString('N').Substring(0,8)
  $dest = Join-Path $base $name
  if (Test-Path -LiteralPath $dest) { throw 'occupied' }
  $item = [IO.Directory]::CreateDirectory($dest,$acl)
}
if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'unexpected reparse point' }
$actual = Get-Acl -LiteralPath $item.FullName
$rules = @($actual.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
if ($item -is [IO.DirectoryInfo] -and !$actual.AreAccessRulesProtected) { throw 'inheritance enabled' }
if ($actual.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $me.Value) { throw 'owner mismatch' }
if ($rules.Count -ne $allowed.Count) { throw 'unexpected ACL size' }
foreach ($sid in $allowed) {
  $matching = @($rules | Where-Object { $_.IdentityReference.Value -eq $sid -and
    $_.AccessControlType -eq 'Allow' -and $_.FileSystemRights -eq 'FullControl' -and
    $_.PropagationFlags -eq 'None' })
  if ($matching.Count -ne 1) { throw 'unexpected ACE' }
}
$item.Name
