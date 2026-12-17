param(
    [Parameter(Mandatory = $true)][string]$TextFile,
    [Parameter(Mandatory = $true)][string]$OutFile,
    [string]$Voice = "Microsoft Yaoyao",
    [int]$Rate = 2
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$text = [System.IO.File]::ReadAllText($TextFile, [System.Text.Encoding]::UTF8)
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $voices = $synth.GetInstalledVoices()
    $chosen = $voices | Where-Object { $_.VoiceInfo.Name -eq $Voice -and $_.Enabled } | Select-Object -First 1
    if (-not $chosen) { $chosen = $voices | Where-Object { $_.VoiceInfo.Culture.Name -like "zh-CN*" -and $_.Enabled } | Select-Object -First 1 }
    if (-not $chosen) { $chosen = $voices | Where-Object { $_.Enabled } | Select-Object -First 1 }
    if ($chosen) {
        try { $synth.SelectVoice($chosen.VoiceInfo.Name) } catch {
            # Some OneCore voices are listed but cannot be selected by the
            # desktop SAPI stack. Fall back to the default enabled voice.
            foreach ($alt in ($voices | Where-Object { $_.Enabled })) {
                try { $synth.SelectVoice($alt.VoiceInfo.Name); $chosen = $alt; break } catch {}
            }
        }
    }
    $synth.Rate = [Math]::Max(-10, [Math]::Min(10, $Rate))
    $synth.SetOutputToWaveFile($OutFile)
    $synth.Speak($text)
    $synth.SetOutputToNull()
    @{ ok = $true; voice = $chosen.VoiceInfo.Name; file = $OutFile } | ConvertTo-Json -Compress
} finally {
    $synth.Dispose()
}
