param(
  [Parameter(Mandatory = $true)]
  [string]$AntiCensorPath,
  [int]$Limit = 30,
  [switch]$All,
  [int]$CandidateLimit = 10,
  [string]$Market = 'US',
  [int]$CheckpointEvery = 25,
  [string]$ResumeRunId
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $AntiCensorPath).Path
$mergedPath = Join-Path $root 'data\merged.json'
$matchesPath = Join-Path $root 'data\spotify-matches.json'
$envPath = Join-Path $root '.env'
$resultsRoot = Join-Path $PSScriptRoot 'results'

if (-not (Test-Path -LiteralPath $root -PathType Container)) { throw "AntiCensor path is not a directory: $AntiCensorPath" }
foreach ($path in @($mergedPath, $matchesPath, $envPath)) {
  if (-not (Test-Path -LiteralPath $path)) { throw "Required file not found: $path" }
}
if (-not $All -and $Limit -lt 1) { throw 'Limit must be greater than zero.' }
if ($CandidateLimit -lt 1 -or $CandidateLimit -gt 50) { throw 'CandidateLimit must be between 1 and 50.' }
if ($CheckpointEvery -lt 1) { throw 'CheckpointEvery must be greater than zero.' }
if ($Market -notmatch '^[A-Za-z]{2}$') { throw 'Market must be a two-letter country code.' }
if ($ResumeRunId -and $ResumeRunId -notmatch '^\d{8}-\d{6}-\d{3}$') { throw 'ResumeRunId has an invalid format.' }

function Normalize([string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value)) { return '' }
  $form = $Value.ToLowerInvariant().Normalize([Text.NormalizationForm]::FormD)
  $form = [regex]::Replace($form, '\p{Mn}', '')
  $form = $form -replace '&amp;|&', ' '
  return (([regex]::Replace($form, '[^\p{L}\p{Nd}]+', ' ')) -replace '\s+', ' ').Trim()
}

function Test-ArtistMatch($SourceArtists, $SpotifyArtists) {
  $source = @($SourceArtists | ForEach-Object { if ($_ -is [string]) { Normalize $_ } else { Normalize ([string]$_.name) } } | Where-Object { $_ })
  $spotify = @($SpotifyArtists | ForEach-Object { Normalize ([string]$_.name) } | Where-Object { $_ })
  foreach ($sourceArtist in $source) {
    foreach ($spotifyArtist in $spotify) {
      if ($sourceArtist -eq $spotifyArtist) { return $true }
    }
  }
  return $false
}

function Get-HttpStatus($ErrorRecord) {
  try {
    $statusCode = $ErrorRecord.Exception.Response.StatusCode
    if ($null -eq $statusCode) { return 0 }
    try { return [Convert]::ToInt32($statusCode) } catch { }
    $numericStatus = 0
    if ([int]::TryParse([string]$statusCode, [ref]$numericStatus)) { return $numericStatus }
    return 0
  } catch {
    return 0
  }
}

function Invoke-SpotifyHttpRequest([string]$Method, [string]$Uri, $Headers, [string]$ContentType, [string]$Body) {
  $parameters = @{ Method = $Method; Uri = $Uri; Headers = $Headers; TimeoutSec = 30 }
  if ($PSBoundParameters.ContainsKey('ContentType') -and $ContentType) { $parameters.ContentType = $ContentType }
  if ($PSBoundParameters.ContainsKey('Body')) { $parameters.Body = $Body }
  return Invoke-RestMethod @parameters
}

$envLines = Get-Content -LiteralPath $envPath -Encoding UTF8
$clientId = (($envLines | Where-Object { $_ -match '^\s*SPOTIFY_CLIENT_ID\s*=' } | Select-Object -First 1) -replace '^\s*SPOTIFY_CLIENT_ID\s*=\s*', '').Trim().Trim('"', "'")
$clientSecret = (($envLines | Where-Object { $_ -match '^\s*SPOTIFY_CLIENT_SECRET\s*=' } | Select-Object -First 1) -replace '^\s*SPOTIFY_CLIENT_SECRET\s*=\s*', '').Trim().Trim('"', "'")
if (-not $clientId -or -not $clientSecret) { throw 'Spotify credentials are missing from the root .env file.' }

New-Item -ItemType Directory -Path $resultsRoot -Force | Out-Null
$script:headers = $null

function Get-SpotifyToken {
  $basic = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("${clientId}:${clientSecret}"))
  $tokenResponse = Invoke-SpotifyHttpRequest -Method Post -Uri 'https://accounts.spotify.com/api/token' `
    -Headers @{ Authorization = "Basic $basic" } -ContentType 'application/x-www-form-urlencoded' `
    -Body 'grant_type=client_credentials'
  if (-not $tokenResponse.access_token) { throw 'Spotify OAuth did not return an access token.' }
  return [string]$tokenResponse.access_token
}

$tracks = @(ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($mergedPath, [Text.Encoding]::UTF8)) | ForEach-Object { $_ })
$knownMatches = @(ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($matchesPath, [Text.Encoding]::UTF8)) | ForEach-Object { $_ })
foreach ($track in $tracks) {
  if (-not $track.id -or -not $track.t -or -not $track.a -or -not $track.url) {
    throw 'The AntiCensor catalog contains a row missing id, title, artists, or replacement URL.'
  }
}
$knownIds = @{}
foreach ($match in $knownMatches) {
  if ($match.yandex_id) { $knownIds[[string]$match.yandex_id] = $true }
}

$allUnlinked = @($tracks | Where-Object { -not $knownIds.ContainsKey([string]$_.id) })
$todo = $allUnlinked
if (-not $All) { $todo = @($todo | Select-Object -First $Limit) }
if ($todo.Count -eq 0) { throw 'No unlinked tracks found in data/merged.json.' }
$selectedCount = $todo.Count
$selectionHash = [Convert]::ToBase64String([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes((@($todo | ForEach-Object { [string]$_.id }) -join "`n"))))
$catalogHash = (Get-FileHash -LiteralPath $mergedPath -Algorithm SHA256).Hash
$matchesHash = (Get-FileHash -LiteralPath $matchesPath -Algorithm SHA256).Hash

$runId = if ($ResumeRunId) { $ResumeRunId } else { (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss-fff') }
$runDir = Join-Path $resultsRoot $runId
if ($ResumeRunId) {
  if (-not (Test-Path -LiteralPath $runDir)) { throw "Resume run not found: $runDir" }
  $summaryPath = Join-Path $runDir 'summary.json'
  $resultsPath = Join-Path $runDir 'results.json'
  if (-not (Test-Path $summaryPath) -or -not (Test-Path $resultsPath)) { throw 'Resume run has no saved checkpoint files.' }
  $previousSummary = Get-Content -LiteralPath $summaryPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($previousSummary.market -ne $Market -or $previousSummary.source_catalog_count -ne $tracks.Count -or $previousSummary.requested_tracks -ne $selectedCount) {
    throw 'Resume run parameters do not match the current market, catalog size, or selected track count.'
  }
  if ($previousSummary.candidate_limit -and $previousSummary.candidate_limit -ne $CandidateLimit) {
    throw 'Resume run candidate limit does not match the saved checkpoint.'
  }
  if ($previousSummary.selection_sha256 -and $previousSummary.selection_sha256 -ne $selectionHash) {
    throw 'The selected source ID list changed since this run started.'
  }
  if (($previousSummary.source_catalog_sha256 -and $previousSummary.source_catalog_sha256 -ne $catalogHash) -or
      ($previousSummary.matches_sha256 -and $previousSummary.matches_sha256 -ne $matchesHash)) {
    throw 'The source catalog or existing Spotify matches changed since this run started.'
  }
} else {
  New-Item -ItemType Directory -Path $runDir -Force | Out-Null
}
$output = New-Object System.Collections.Generic.List[object]
$utf8 = New-Object Text.UTF8Encoding($false)
if ($ResumeRunId) {
  $savedRows = @(ConvertFrom-Json -InputObject ([IO.File]::ReadAllText((Join-Path $runDir 'results.json'), [Text.Encoding]::UTF8)) | ForEach-Object { $_ })
  foreach ($row in $savedRows) { $output.Add($row) }
  if ($output.Count -gt $todo.Count) { throw 'Saved checkpoint contains more tracks than the current run selection.' }
  $completedIds = @{}
  foreach ($row in $output) {
    if (-not $row.source_id -or -not ($allUnlinked.id -contains [string]$row.source_id)) {
      throw "Checkpoint contains a source ID that is no longer in the unlinked catalog: $($row.source_id)"
    }
    if ($completedIds.ContainsKey([string]$row.source_id)) {
      throw "Checkpoint contains duplicate source ID: $($row.source_id)"
    }
    if ($row.confidence -ne 'retry') { $completedIds[[string]$row.source_id] = $true }
  }
  $todo = @($todo | Where-Object { -not $completedIds.ContainsKey([string]$_.id) })
}
if ($todo.Count -eq 0) { throw 'This run already has results for every selected track.' }
if (@($todo | Where-Object { -not $_.source_id }).Count -gt 0) {
  $newToken = Get-SpotifyToken
  $script:headers = @{ Authorization = "Bearer $newToken" }
}

function Save-Checkpoint {
  $resultRows = $output.ToArray()
  $reviewLines = @($resultRows | ForEach-Object { ConvertTo-Json -InputObject $_ -Depth 8 -Compress })
  $summary = [pscustomobject]@{
    run_id = $runId
    market = $Market
    candidate_limit = $CandidateLimit
    selection_sha256 = $selectionHash
    source_catalog_count = $tracks.Count
    source_catalog_sha256 = $catalogHash
    matches_sha256 = $matchesHash
    existing_spotify_links = $knownMatches.Count
    unique_linked_yandex_ids = $knownIds.Count
    requested_tracks = $selectedCount
    attempted_tracks = $resultRows.Count
    completed_tracks = @($resultRows | Where-Object confidence -ne 'retry').Count
    high_candidates = @($resultRows | Where-Object confidence -eq 'high').Count
    manual_review = @($resultRows | Where-Object confidence -eq 'review').Count
    no_candidates = @($resultRows | Where-Object confidence -eq 'none').Count
    retry = @($resultRows | Where-Object confidence -eq 'retry').Count
    generated_at_utc = (Get-Date).ToUniversalTime().ToString('o')
  }

  $resultsPath = Join-Path $runDir 'results.json'
  $reviewPath = Join-Path $runDir 'review.jsonl'
  $summaryPath = Join-Path $runDir 'summary.json'
  $resultsTemp = "$resultsPath.tmp"
  $reviewTemp = "$reviewPath.tmp"
  $summaryTemp = "$summaryPath.tmp"
  [IO.File]::WriteAllText($resultsTemp, (ConvertTo-Json -InputObject $resultRows -Depth 10), $utf8)
  [IO.File]::WriteAllLines($reviewTemp, [string[]]$reviewLines, $utf8)
  [IO.File]::WriteAllText($summaryTemp, (ConvertTo-Json -InputObject $summary -Depth 5), $utf8)
  Move-Item -LiteralPath $resultsTemp -Destination $resultsPath -Force
  Move-Item -LiteralPath $reviewTemp -Destination $reviewPath -Force
  Move-Item -LiteralPath $summaryTemp -Destination $summaryPath -Force
  return $summary
}

function Invoke-SpotifySearch([string]$Query) {
  $safeQuery = [regex]::Replace($Query, '[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]', ' ')
  $encodedQuery = [System.Net.WebUtility]::UrlEncode($safeQuery)
  $uri = "https://api.spotify.com/v1/search?q=$encodedQuery&type=track&limit=$CandidateLimit&market=$Market"
  $lastStatus = 0
  $lastReason = 'REQUEST_FAILED'
  $lastErrorCode = $null

  $refreshedToken = $false
  for ($attempt = 0; $attempt -lt 5; $attempt++) {
    try {
      $response = Invoke-SpotifyHttpRequest -Method Get -Uri $uri -Headers $script:headers
      return [pscustomobject]@{ response = $response; error_code = $null; reason = $null; retry_after = $null }
    } catch {
      $lastStatus = Get-HttpStatus $_
      $lastErrorCode = if ($lastStatus -eq 0) { 'TRANSPORT_ERROR' } else { $lastStatus }
      if ($lastStatus -eq 401 -and -not $refreshedToken) {
        $newToken = Get-SpotifyToken
        $script:headers = @{ Authorization = "Bearer $newToken" }
        $refreshedToken = $true
        $attempt--
      } elseif ($lastStatus -eq 429) {
        $retryAfter = $null
        $errorBody = ''
        try {
          $response = $_.Exception.Response
          if ($response.Headers['Retry-After']) { $retryAfter = [int]$response.Headers['Retry-After'] }
          $stream = $response.GetResponseStream()
          if ($stream) {
            $reader = New-Object IO.StreamReader($stream)
            $errorBody = $reader.ReadToEnd()
            $reader.Dispose()
          }
        } catch { }
        $errorObject = $null
        if ($errorBody) { try { $errorObject = $errorBody | ConvertFrom-Json } catch { } }
        if ($errorObject.error.reason -eq 'QUOTA_EXCEEDED') {
          return [pscustomobject]@{ response = $null; error_code = 429; reason = 'QUOTA_EXCEEDED'; retry_after = $retryAfter }
        }
        if ($errorObject.error.reason) { $lastReason = [string]$errorObject.error.reason }
        return [pscustomobject]@{ response = $null; error_code = 429; reason = 'RATE_LIMIT'; retry_after = $retryAfter }
      } elseif ($lastStatus -eq 0) {
        $lastReason = 'TRANSPORT_ERROR'
      } elseif ($attempt -lt 4) {
        Start-Sleep -Seconds ([Math]::Min(2 * ($attempt + 1), 8))
      }
    }
  }

  return [pscustomobject]@{ response = $null; error_code = $lastErrorCode; reason = $lastReason; retry_after = $null }
}

for ($index = 0; $index -lt $todo.Count; $index++) {
  $track = $todo[$index]
  $title = [string]$track.t
  $artists = @($track.a)
  $fullQuery = ((@($title) + $artists) -join ' ').Trim()
  $search = Invoke-SpotifySearch $fullQuery
  $response = $search.response
  $errorCode = $search.error_code
  $errorReason = $search.reason
  $retryAfter = $search.retry_after
  $searchMethod = 'title_and_artists'

  if ($response -and @($response.tracks.items).Count -eq 0) {
    $searchMethod = 'title_only_fallback'
    $search = Invoke-SpotifySearch $title
    $response = $search.response
    $errorCode = $search.error_code
    $errorReason = $search.reason
    $retryAfter = $search.retry_after
  }

  $candidates = @()
  if ($response -and $response.tracks) {
    foreach ($item in @($response.tracks.items)) {
      $normalizedTitle = Normalize ([string]$item.name)
      $sourceTitle = Normalize $title
      $exactTitle = $normalizedTitle -eq $sourceTitle
      $maskedTitle = $false
      if ($title -match '[*#]') {
        $parts = [regex]::Split($title.ToLowerInvariant(), '([*#]+)')
        $pattern = '^'
        foreach ($part in $parts) {
          if ($part -match '^[*#]+$') { $pattern += '.*' }
          elseif ($part) { $pattern += [regex]::Escape((Normalize $part)) }
        }
        $maskedTitle = $normalizedTitle -match ($pattern + '$')
      }

      $artistMatch = Test-ArtistMatch $artists @($item.artists)
      $titleMatch = if ($exactTitle) { 'exact' } elseif ($maskedTitle) { 'masked' } else { 'different' }
      $score = if (($exactTitle -or $maskedTitle) -and $artistMatch) { 1.0 } elseif ($exactTitle -or $maskedTitle) { 0.65 } elseif ($artistMatch) { 0.35 } else { 0.1 }
      $candidates += [pscustomobject]@{
        spotify_id = [string]$item.id
        spotify_url = "https://open.spotify.com/track/$($item.id)"
        title = [string]$item.name
        artists = @($item.artists | ForEach-Object { [string]$_.name })
        album = [string]$item.album.name
        duration_ms = [int]$item.duration_ms
        explicit = [bool]$item.explicit
        title_match = $titleMatch
        artist_match = $artistMatch
        source_artist_match = $artistMatch
        score = $score
      }
    }
  }

  $candidates = @($candidates | Sort-Object @{ Expression = 'score'; Descending = $true }, @{ Expression = 'artist_match'; Descending = $true })
  $strongCandidates = @($candidates | Where-Object { $_.score -eq 1.0 -and $_.artist_match })
  $confidence = if ($null -ne $errorCode) { 'retry' } elseif ($strongCandidates.Count -eq 1) { 'high' } elseif ($candidates.Count -gt 0) { 'review' } else { 'none' }

  $newRow = [pscustomobject]@{
    id = [string]$track.id
    source_id = [string]$track.id
    title = $title
    artists = $artists
    replacement_url = [string]$track.url
    confidence = $confidence
    search_method = $searchMethod
    error_code = $errorCode
    error_reason = $errorReason
    retry_after_seconds = $retryAfter
    auto_candidate = if ($confidence -eq 'high') { [string]$strongCandidates[0].spotify_id } else { $null }
    candidates = $candidates
  }
  for ($rowIndex = $output.Count - 1; $rowIndex -ge 0; $rowIndex--) {
    if ([string]$output[$rowIndex].source_id -eq [string]$track.id) { $output.RemoveAt($rowIndex) }
  }
  $output.Add($newRow)

  if ($errorCode -and -not $errorReason) {
    $summary = Save-Checkpoint
    Write-Warning "Spotify request failed for source $($track.id) with HTTP/status $errorCode. Checkpoint saved; continuing with the next track."
  }

  if ($errorReason) {
    $summary = Save-Checkpoint
    Write-Warning "Spotify returned $errorReason. Checkpoint saved; stopping so this result can be retried. Retry-After: $retryAfter seconds."
    break
  }

  if (($output.Count % $CheckpointEvery) -eq 0 -or ($index + 1) -eq $todo.Count) {
    $summary = Save-Checkpoint
  }

  if ((($index + 1) % 10) -eq 0 -or ($index + 1) -eq $todo.Count) {
    $done = $index + 1
    $completed = $output.ToArray()
    $highCount = @($completed | Where-Object confidence -eq 'high').Count
    $reviewCount = @($completed | Where-Object confidence -eq 'review').Count
    $noneCount = @($completed | Where-Object confidence -eq 'none').Count
    $retryCount = @($completed | Where-Object confidence -eq 'retry').Count
    $completedCount = @($completed | Where-Object confidence -ne 'retry').Count
    Write-Host "[$completedCount/$selectedCount complete; $retryCount retry] high=$highCount review=$reviewCount none=$noneCount"
  }
}

$summary = Save-Checkpoint
$summary | Format-List
"results=$runDir"
