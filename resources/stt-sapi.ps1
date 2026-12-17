param(
    [Parameter(Mandatory = $true)][string]$WavFile,
    [string]$Culture = "zh-CN"
)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$engine = $null
try {
    $ri = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() |
        Where-Object { $_.Culture.Name -eq $Culture } | Select-Object -First 1
    if (-not $ri) { $ri = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | Select-Object -First 1 }
    if (-not $ri) { throw "no speech recognizer installed" }
    $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new([System.Globalization.CultureInfo]::new($ri.Culture.Name))
    $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    $engine.SetInputToWaveFile((Resolve-Path -LiteralPath $WavFile).Path)
    $pieces = @()
    $bestConf = 0.0
    for ($i = 0; $i -lt 20; $i++) {
        try { $r = $engine.Recognize() } catch { break }
        if ($null -eq $r) { break }
        $t = $r.Text.Trim()
        if ($t -ne "") {
            $pieces += $t
            if ($r.Confidence -gt $bestConf) { $bestConf = $r.Confidence }
        }
    }
    @{ ok = $true; text = ($pieces -join ""); confidence = [Math]::Round($bestConf, 3); recognizer = $ri.Name } | ConvertTo-Json -Compress
} finally {
    if ($engine) { $engine.Dispose() }
}
