# Render recorded TestGarden events using Windows Media Foundation.
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
Add-Type -AssemblyName System.Drawing
$dir=(Resolve-Path ".testgarden/release").Path
$frameDir=Join-Path $dir "frames"
[void][IO.Directory]::CreateDirectory($frameDir)
$script:number=0
function Write-Label($value,$x,$y,$size,$color,$font="Segoe UI") {
  $face=[Drawing.Font]::new($font,$size,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
  $brush=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($color))
  $g.DrawString([string]$value,$face,$brush,$x,$y)
  $brush.Dispose()
  $face.Dispose()
}
function Add-Scene($section,$heading,$caption,$lines,$seconds) {
  $script:number++
  $image=[Drawing.Bitmap]::new(1280,720)
  $g=[Drawing.Graphics]::FromImage($image)
  $g.TextRenderingHint="AntiAliasGridFit"
  $g.Clear([Drawing.ColorTranslator]::FromHtml("#0B2825"))
  Write-Label "TESTGARDEN    /    NIGHT SHIFT" 65 49 23 "#BCEE8C" "Consolas"
  Write-Label ("{0:00}   {1}" -f $script:number,$section) 842 49 22 "#C0D7CA" "Consolas"
  Write-Label $heading 60 118 50 "#F7F7EC" "Georgia"
  Write-Label $caption 63 207 27 "#BED3CC"
  $y=307
  foreach($line in $lines) {
    $color=if($y -eq 307){"#BCEE8C"}else{"#F7F7EC"}
    Write-Label $line 66 $y 25 $color "Consolas"
    $y+=49
  }
  Write-Label "EVIDENCE REPLAY     /     Recorded events and source excerpts     /     UTC" 66 643 20 "#A3BDB1" "Consolas"
  $path=Join-Path $frameDir "$script:number.png"
  $image.Save($path,[Drawing.Imaging.ImageFormat]::Png)
  $image.Save((Join-Path $frameDir "$script:number.bmp"),[Drawing.Imaging.ImageFormat]::Bmp)
  $g.Dispose()
  $image.Dispose()
}
$recovery=(Get-ChildItem .testgarden/recovery-*/recovery.json | Sort-Object LastWriteTime -Descending | Select-Object -First 1)
$r=Get-Content $recovery.FullName -Raw | ConvertFrom-Json
$events=Get-Content (Join-Path $recovery.DirectoryName 'runs/m3-evidence.jsonl') | ForEach-Object {$_ | ConvertFrom-Json}
$probes=Get-Content .testgarden/probes/run.jsonl | ForEach-Object {$_ | ConvertFrom-Json} | Where-Object event -eq verified
$mutation=Get-Content .testgarden/shift/events.jsonl | ForEach-Object {$_ | ConvertFrom-Json} | Where-Object { $_.event -eq 'result' -and $_.hits.Count -gt 0 } | Select-Object -First 1
Add-Scene "THE JOB" "Would these tests catch a regression?" "TestGarden checks a Python version library while its developer is away." @(
"SemVerLite    /    11 original tests",
"              +   106 pre-generated tests in 12 modules",
"",
"Introduce one change in a disposable copy.",
"Compare what each suite detects. Keep the evidence.") 8
$source=Get-Content src/m3/workflow.ts | Where-Object {$_ -match 'toolStep\("m3_' } | ForEach-Object { $_.Trim() }
Add-Scene "TIRION BUILD" "What Tirion helped build" "The TypeScript workflow gives Omega three steps, each backed by a tool." (@("src/m3/workflow.ts","") + $source) 8
Add-Scene "OMEGA AGENTS" "One agent chooses. Another checks." "Scout hands a reproducible batch to Verifier, which uses a numeric oracle." (@("Deterministic policies   /   seed   operator   cases   disagreements") + @($probes | Select-Object -First 4 | ForEach-Object { "{0}     {1,6}     {2,4}       {3,8}    {4,7}" -f $_.time,$_.seed,$_.operator,$_.cases,$_.mismatches })) 8
Add-Scene "MUTATION TEST" "Five modules detect one change" "A flipped condition in the constraint parser breaks real pytest assertions." @(
$mutation.time,$mutation.job,("Caught by   " + ($mutation.hits -join "   ")),"","The baseline also caught this one. No extra credit.") 8
Add-Scene "INTERRUPT" "Stop the worker mid-run" "The recovery harness terminates its own Node child after three saved results." (@("python recovery.py") + @($events | Where-Object event -eq 'verification.result' | Select-Object -First 3 | ForEach-Object { "$($_.timestamp)    $($_.taskId)   $($_.status)" }) + @("$($r.stopped)    STOP   PID $($r.pid)")) 8
Add-Scene "RESTART" "Use the same checkpoint" "A fresh process reads the durable task records before dispatching tests." (@("RESUME    $($r.resumed)") + @($events | Where-Object event -eq 'task.skipped' | ForEach-Object { "$($_.timestamp)    $($_.taskId)   skipped" }) + @("Completed tasks repeated    $($r.repeated.Count)")) 8
Add-Scene "RESULT" "Twelve verified. Zero repeated." "The audit trail records each decision, including work that was skipped." @(
$r.completed,$events[-2].detail,"","Inspect the mutation ledger for survivors.",
"Replay a boundary check with its seed and operator.") 7


