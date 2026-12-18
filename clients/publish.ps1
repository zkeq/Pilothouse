param([string[]]$Names,[string]$Promote)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$siteId=(Get-Content -Raw "$root/.netlify/state.json" | ConvertFrom-Json).siteId
$token=$env:NETLIFY_AUTH_TOKEN
if (!$token) {
    $cfg=Get-Content -Raw "$env:APPDATA/netlify/Config/config.json" | ConvertFrom-Json
    $token=$cfg.users.($cfg.userId).auth.token
}
if(!$token){throw 'Netlify CLI not logged in'}
$headers=@{Authorization="Bearer $token"}
$api='https://api.netlify.com/api/v1'
function Invoke-SiteAPI($Path, $Method='GET', $Payload=$null) {
    $arguments=@{Uri="$api/$Path";Method=$Method;Headers=$headers;TimeoutSec=90}
    if($Payload){$arguments.Body=($Payload | ConvertTo-Json -Depth 8 -Compress);$arguments.ContentType='application/json'}
    Invoke-RestMethod @arguments
}
$site = Invoke-SiteAPI "sites/$siteId"
$feed = (Get-Content "$PSScriptRoot/desktop/mygo.json" -Raw | ConvertFrom-Json).updates.url
if ($site.ssl_url+'/clients' -ne $feed) {throw 'Wrong Netlify site'}
$live=$site.published_deploy.id
function Get-DeployFiles([string]$Id) {
    $seen=@{}
    for($page=1; ;$page++){
        $batch=Invoke-SiteAPI "deploys/$Id/files?per_page=100&page=$page"
        foreach($item in $batch){
            if(!$item.path -or $seen[$item.path]){throw 'Invalid deployment pagination'}
            $seen[$item.path]=$true
            $item
        }
        if($batch.Count -lt 100){break}
    }
    if(!$seen.Count){throw 'Empty deployment'}
}
$existing=@(Get-DeployFiles $live)
$files=@{}
foreach ($f in $existing) { $files[$f.path]=$f.sha }
if(!$files['/index.html'] -or !$files['/netlify.toml']){throw 'Missing SPA or config'}
$upload=@{}
foreach($name in $Names){
    if ($name -cnotmatch '^(pilothouse-[0-9a-z.-]+\.(apk|zip|dmg|exe|tar\.gz)|update-(android|darwin-universal|windows-amd64)\.json|index\.html|SHA256SUMS)$'){throw "Unexpected release file: $name"}
    $file=Get-Item -LiteralPath "$PSScriptRoot/out/$name"
    $sha=(Get-FileHash $file.FullName -Algorithm SHA1).Hash.ToLowerInvariant()
    $path="/clients/$name"
    $alias=$name -cin @('pilothouse-windows-x64.exe','pilothouse-macos-universal.zip','pilothouse-macos-universal.dmg','pilothouse-android.apk')
    if($files[$path] -and $files[$path] -ne $sha -and $name -like 'pilothouse-*' -and !$alias){throw "Bump version before replacing $path"}
    $files[$path]=$sha
    $upload[$sha]=@{source=$file.FullName;path=$path}
}
if (!$Names.Count){throw 'No files selected'}
if (!$Promote) {
    $draft=Invoke-SiteAPI "sites/$siteId/deploys" POST @{draft=$true;title='Pilothouse client release';files=$files}
    $id=$draft.id
    foreach ($sha in $draft.required) {
        $item=$upload[$sha]
        if (!$item) {throw "Unexpected missing file $sha"}
        Write-Output "Uploading $($item.path)"
        Invoke-RestMethod -Method Put -Headers $headers -Uri "$api/deploys/$id/files$($item.path)" -InFile $item.source -ContentType 'application/octet-stream' -TimeoutSec 180 | Out-Null
    }
    for ($i=0;$i -lt 40;$i++){
        $state=Invoke-SiteAPI "deploys/$id"
        if($state.state -in 'ready','error'){break}
        Start-Sleep -Seconds 2
    }
} else {
    if ($Promote -notmatch '^[a-f0-9]{24}$') {throw 'Invalid ID'}
    $id=$Promote
    $state=Invoke-SiteAPI "deploys/$id"
}
if($state.state -ne 'ready' -or $state.site_id -ne $siteId){throw "Draft not ready: $id"}
$check=@(Get-DeployFiles $id)
if($check.Count -ne $files.Count){throw "File count changed in $id"}
foreach($f in $check){ if($files[$f.path] -ne $f.sha){throw "File mismatch: $($f.path)"} }
Write-Output "Verified $($files.Count) files. Previous deploy $live. Draft $id $($state.deploy_ssl_url)"
if($Promote) {
    if((Invoke-SiteAPI "sites/$siteId").published_deploy.id -ne $live){throw 'Site changed during deployment'}
    Invoke-SiteAPI "sites/$siteId/deploys/$id/restore" POST | Out-Null
    Write-Output "Published $feed"
}
